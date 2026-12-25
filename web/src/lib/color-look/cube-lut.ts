export type ColorLookPaletteRole = "shadow" | "midshadow" | "midtone" | "highlight" | "accent";

export type ColorLookPaletteEntry = {
    role: ColorLookPaletteRole;
    hex: string;
    weight: number;
};

export type ColorLookLutSource = "auto_oklab" | "custom_cube";

export type ColorLookItem = {
    id: string;
    name: string;
    category: string;
    description: string;
    sourceAssetId: string | null;
    sourceAssetName: string;
    palette: ColorLookPaletteEntry[];
    promptFragment: string;
    recommendedLighting: string;
    lightingKeywords: string;
    lutSize: number;
    lutSource: ColorLookLutSource;
    lutSha256: string;
    defaultIntensity: number;
    defaultSkinProtection: number;
    defaultSubjectProtection: number;
    tags: string[];
    ownerName: string;
    createdAt: string;
    updatedAt: string;
};

export type ParsedCubeLut = {
    title: string;
    size: number;
    domainMin: [number, number, number];
    domainMax: [number, number, number];
    /** 按 Adobe .cube 标准顺序存储：R 最快、G 次之、B 最慢 */
    data: Float32Array;
};

export type ExtractedColorLook = {
    lut: ParsedCubeLut;
    cubeText: string;
    palette: ColorLookPaletteEntry[];
    recommendedLighting: string;
    lightingKeywords: string;
    promptFragment: string;
};

export type ApplyCubeLutOptions = {
    intensity: number;
    skinProtection: number;
    subjectProtection: number;
    subjectMask?: Uint8ClampedArray | null;
};

const MIN_LUT_SIZE = 17;
const MAX_LUT_SIZE = 65;

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

function clamp01(value: number): number {
    return clamp(value, 0, 1);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
    if (edge0 === edge1) return x >= edge1 ? 1 : 0;
    const t = clamp01((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
}

function srgbChannelToLinear(c: number): number {
    const v = clamp01(c);
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function linearChannelToSrgb(c: number): number {
    const v = clamp01(c);
    return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
}

export function srgbToOklab(r: number, g: number, b: number): [number, number, number] {
    const lr = srgbChannelToLinear(r);
    const lg = srgbChannelToLinear(g);
    const lb = srgbChannelToLinear(b);

    const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
    const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
    const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

    const lRoot = Math.cbrt(Math.max(0, l));
    const mRoot = Math.cbrt(Math.max(0, m));
    const sRoot = Math.cbrt(Math.max(0, s));

    return [
        0.2104542553 * lRoot + 0.7936177850 * mRoot - 0.0040720468 * sRoot,
        1.9779984951 * lRoot - 2.4285922050 * mRoot + 0.4505937099 * sRoot,
        0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.8086757660 * sRoot,
    ];
}

export function oklabToSrgb(L: number, a: number, b: number): [number, number, number] {
    const lRoot = L + 0.3963377774 * a + 0.2158037573 * b;
    const mRoot = L - 0.1055613458 * a - 0.0638541728 * b;
    const sRoot = L - 0.0894841775 * a - 1.2914855480 * b;

    const l = lRoot * lRoot * lRoot;
    const m = mRoot * mRoot * mRoot;
    const s = sRoot * sRoot * sRoot;

    const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

    return [
        linearChannelToSrgb(lr),
        linearChannelToSrgb(lg),
        linearChannelToSrgb(lb),
    ];
}

function rgb01ToHex(r: number, g: number, b: number): string {
    const toByte = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
    return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function oklabToHex(L: number, a: number, b: number): string {
    const [r, g, bl] = oklabToSrgb(L, a, b);
    return rgb01ToHex(r, g, bl);
}

function parseTuple3(parts: string[], label: string): [number, number, number] {
    if (parts.length !== 3) {
        throw new Error(`Invalid ${label}: expected 3 numeric values`);
    }
    const nums = parts.map((item) => Number(item));
    if (nums.some((n) => !Number.isFinite(n))) {
        throw new Error(`Invalid ${label}: non-finite number`);
    }
    return [nums[0], nums[1], nums[2]];
}

export function parseCubeLut(text: string): ParsedCubeLut {
    if (typeof text !== "string" || !text.trim()) {
        throw new Error("Empty .cube LUT content");
    }

    let title = "";
    let size: number | null = null;
    let domainMin: [number, number, number] = [0, 0, 0];
    let domainMax: [number, number, number] = [1, 1, 1];
    const values: number[] = [];

    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
        const rawLine = lines[i].trim();
        if (!rawLine || rawLine.startsWith("#")) continue;

        if (/^TITLE(?:\s|$)/i.test(rawLine)) {
            const rest = rawLine.slice(5).trim();
            title = rest.replace(/^["']|["']$/g, "");
            continue;
        }

        const cleanLine = rawLine.replace(/\s+#.*$/, "").trim();
        if (!cleanLine) continue;

        const tokens = cleanLine.split(/\s+/);
        const keyword = tokens[0].toUpperCase();

        if (keyword === "LUT_1D_SIZE" || keyword === "LUT_1D_INPUT_RANGE") {
            throw new Error("Unsupported 1D .cube LUT: only 3D LUT is supported");
        }
        if (keyword === "LUT_3D_SIZE") {
            if (tokens.length !== 2) throw new Error("Invalid LUT_3D_SIZE line");
            const parsed = Number(tokens[1]);
            if (!Number.isInteger(parsed) || parsed < MIN_LUT_SIZE || parsed > MAX_LUT_SIZE) {
                throw new Error(`Invalid LUT_3D_SIZE ${tokens[1]}: expected integer in ${MIN_LUT_SIZE}..${MAX_LUT_SIZE}`);
            }
            size = parsed;
            continue;
        }
        if (keyword === "DOMAIN_MIN") {
            domainMin = parseTuple3(tokens.slice(1), "DOMAIN_MIN");
            continue;
        }
        if (keyword === "DOMAIN_MAX") {
            domainMax = parseTuple3(tokens.slice(1), "DOMAIN_MAX");
            continue;
        }
        if (/^[A-Z_]+$/.test(keyword)) {
            continue;
        }

        const [r, g, b] = parseTuple3(tokens, `LUT entry at line ${i + 1}`);
        values.push(r, g, b);
    }

    if (size === null) {
        throw new Error("Missing LUT_3D_SIZE in .cube LUT");
    }
    for (let c = 0; c < 3; c += 1) {
        if (domainMax[c] <= domainMin[c]) {
            throw new Error(`Invalid .cube DOMAIN range on channel ${c}`);
        }
    }

    const expectedEntries = size * size * size;
    const actualEntries = values.length / 3;
    if (actualEntries !== expectedEntries) {
        throw new Error(`Invalid .cube LUT entry count: expected ${expectedEntries}, got ${actualEntries}`);
    }

    return {
        title,
        size,
        domainMin,
        domainMax,
        data: Float32Array.from(values),
    };
}

export function serializeCubeLut(lut: ParsedCubeLut): string {
    const { size, domainMin, domainMax, data, title } = lut;
    if (!Number.isInteger(size) || size < MIN_LUT_SIZE || size > MAX_LUT_SIZE) {
        throw new Error(`Invalid LUT_3D_SIZE ${size}: expected integer in ${MIN_LUT_SIZE}..${MAX_LUT_SIZE}`);
    }
    const expectedLen = size * size * size * 3;
    if (data.length !== expectedLen) {
        throw new Error(`Invalid LUT data length: expected ${expectedLen}, got ${data.length}`);
    }

    const lines: string[] = [];
    if (title.trim()) {
        lines.push(`TITLE "${title.replace(/"/g, "'").trim()}"`);
    }
    lines.push(`LUT_3D_SIZE ${size}`);
    if (domainMin[0] !== 0 || domainMin[1] !== 0 || domainMin[2] !== 0) {
        lines.push(`DOMAIN_MIN ${domainMin[0].toFixed(6)} ${domainMin[1].toFixed(6)} ${domainMin[2].toFixed(6)}`);
    }
    if (domainMax[0] !== 1 || domainMax[1] !== 1 || domainMax[2] !== 1) {
        lines.push(`DOMAIN_MAX ${domainMax[0].toFixed(6)} ${domainMax[1].toFixed(6)} ${domainMax[2].toFixed(6)}`);
    }

    for (let i = 0; i < data.length; i += 3) {
        lines.push(`${data[i].toFixed(6)} ${data[i + 1].toFixed(6)} ${data[i + 2].toFixed(6)}`);
    }
    return `${lines.join("\n")}\n`;
}

type OklabSample = {
    L: number;
    a: number;
    b: number;
    C: number;
};

type ZoneStats = {
    count: number;
    weightSum: number;
    L: number;
    a: number;
    b: number;
};

function accumulateZone(samples: OklabSample[], weightFn: (L: number) => number): ZoneStats {
    let weightSum = 0;
    let count = 0;
    let sumL = 0;
    let sumA = 0;
    let sumB = 0;
    for (const s of samples) {
        const w = weightFn(s.L);
        if (w <= 0.001) continue;
        count += 1;
        weightSum += w;
        sumL += s.L * w;
        sumA += s.a * w;
        sumB += s.b * w;
    }
    if (weightSum <= 0) {
        return { count: 0, weightSum: 0, L: 0.5, a: 0, b: 0 };
    }
    return {
        count,
        weightSum,
        L: sumL / weightSum,
        a: sumA / weightSum,
        b: sumB / weightSum,
    };
}

function percentileSorted(sorted: number[], p: number): number {
    if (!sorted.length) return 0.5;
    const idx = clamp01(p) * (sorted.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(sorted.length - 1, lo + 1);
    const frac = idx - lo;
    return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function buildPaletteFromSamples(samples: OklabSample[]): ColorLookPaletteEntry[] {
    if (!samples.length) {
        return [
            { role: "shadow", hex: "#1b1d21", weight: 0.2 },
            { role: "midshadow", hex: "#434852", weight: 0.2 },
            { role: "midtone", hex: "#7e848f", weight: 0.25 },
            { role: "highlight", hex: "#d9dde3", weight: 0.2 },
            { role: "accent", hex: "#8a99ad", weight: 0.15 },
        ];
    }

    const buckets: Array<{ role: ColorLookPaletteRole; minL: number; maxL: number; fallbackL: number }> = [
        { role: "shadow", minL: 0, maxL: 0.30, fallbackL: 0.20 },
        { role: "midshadow", minL: 0.30, maxL: 0.50, fallbackL: 0.40 },
        { role: "midtone", minL: 0.50, maxL: 0.72, fallbackL: 0.60 },
        { role: "highlight", minL: 0.72, maxL: 1.01, fallbackL: 0.84 },
    ];

    let meanA = 0;
    let meanB = 0;
    for (const s of samples) {
        meanA += s.a;
        meanB += s.b;
    }
    meanA /= samples.length;
    meanB /= samples.length;

    const bucketColors: Array<{ role: ColorLookPaletteRole; L: number; a: number; b: number; count: number }> = [];
    for (const bucket of buckets) {
        const list = samples.filter((s) => s.L >= bucket.minL && s.L < bucket.maxL);
        if (list.length > 0) {
            let sumL = 0;
            let sumA = 0;
            let sumB = 0;
            let wSum = 0;
            for (const s of list) {
                const w = 1 + s.C * 2.5;
                sumL += s.L * w;
                sumA += s.a * w;
                sumB += s.b * w;
                wSum += w;
            }
            bucketColors.push({
                role: bucket.role,
                L: sumL / wSum,
                a: sumA / wSum,
                b: sumB / wSum,
                count: list.length,
            });
        } else {
            bucketColors.push({
                role: bucket.role,
                L: bucket.fallbackL,
                a: meanA * 0.7,
                b: meanB * 0.7,
                count: 0,
            });
        }
    }

    // 保证 4 个影调槽位亮度严格递增，避免极窄动态范围图片出现次序翻转
    bucketColors.sort((x, y) => x.L - y.L);
    for (let i = 1; i < bucketColors.length; i += 1) {
        if (bucketColors[i].L <= bucketColors[i - 1].L + 0.03) {
            bucketColors[i].L = clamp(bucketColors[i - 1].L + 0.05, 0.08, 0.96);
        }
    }
    bucketColors[0].role = "shadow";
    bucketColors[1].role = "midshadow";
    bucketColors[2].role = "midtone";
    bucketColors[3].role = "highlight";

    let accentL = 0.58;
    let accentA = meanA;
    let accentB = meanB;
    let bestScore = -1;
    for (const s of samples) {
        const distFromMean = Math.hypot(s.a - meanA, s.b - meanB);
        const midWeight = 1 - Math.abs(s.L - 0.55) * 0.7;
        const score = (s.C * 1.4 + distFromMean * 0.8) * Math.max(0.2, midWeight);
        if (score > bestScore) {
            bestScore = score;
            accentL = s.L;
            accentA = s.a;
            accentB = s.b;
        }
    }
    if (Math.hypot(accentA, accentB) < 0.015) {
        accentL = clamp(bucketColors[2].L, 0.42, 0.68);
        accentA = meanA * 1.2;
        accentB = meanB * 1.2;
    }

    const totalBucketCount = bucketColors.reduce((acc, item) => acc + item.count, 0) || 1;
    const rawWeights = bucketColors.map((item) => Math.max(0.08, (item.count / totalBucketCount) * 0.85));
    const accentWeight = 0.15;
    const sumWeights = rawWeights.reduce((acc, w) => acc + w, 0) + accentWeight;

    const palette: ColorLookPaletteEntry[] = bucketColors.map((item, idx) => ({
        role: item.role,
        hex: oklabToHex(item.L, item.a, item.b),
        weight: Number((rawWeights[idx] / sumWeights).toFixed(3)),
    }));
    palette.push({
        role: "accent",
        hex: oklabToHex(accentL, accentA, accentB),
        weight: Number((accentWeight / sumWeights).toFixed(3)),
    });

    const roundDiff = Number((1 - palette.reduce((acc, p) => acc + p.weight, 0)).toFixed(3));
    palette[2].weight = Number((palette[2].weight + roundDiff).toFixed(3));
    return palette;
}

function classifyLighting(stats: {
    meanL: number;
    contrast: number;
    highlightRatio: number;
    meanA: number;
    meanB: number;
    meanC: number;
    palette: ColorLookPaletteEntry[];
}): { recommendedLighting: string; lightingKeywords: string; promptFragment: string } {
    const { meanL, contrast, highlightRatio, meanA, meanB, meanC, palette } = stats;
    const isWarm = meanB >= 0.015;
    const isCool = meanB <= -0.015;
    const isLowSat = meanC < 0.055;
    const isHighContrast = contrast >= 0.44;
    const isCrispHighlight = highlightRatio >= 0.07 || contrast >= 0.50;
    const isDark = meanL < 0.42;
    const isBright = meanL > 0.62;

    let recommendedLighting: string;
    let lightingKeywords: string;
    let gradeDesc: string;

    if (isDark && isLowSat && isCool) {
        recommendedLighting = "低饱和冷调暗光";
        lightingKeywords = "low-key cool ambient lighting, desaturated shadows, muted highlights";
        gradeDesc = "moody low-key cool blue-slate shadow cast, restrained saturation, deep velvety blacks";
    } else if (isHighContrast && isCrispHighlight && !isWarm) {
        recommendedLighting = "正面硬直闪 / 高光利落";
        lightingKeywords = "hard direct flash, crisp specular highlights, clean punchy contrast";
        gradeDesc = "crisp high-contrast tonal curve, clean neutral-cool highlights, tight shadow falloff";
    } else if (isWarm && (isDark || isHighContrast)) {
        recommendedLighting = "暖调胶片侧逆光";
        lightingKeywords = "warm filmic side-backlight, golden rim glow, rich shadow depth";
        gradeDesc = "warm amber-brown filmic tone, lifted sepia shadows, creamy highlight roll-off, subtle 35mm grain";
    } else if (isBright && isWarm && !isHighContrast) {
        recommendedLighting = "通透自然暖日光";
        lightingKeywords = "airy warm natural daylight, gentle soft shadows, luminous highlights";
        gradeDesc = "clean luminous daylight warmth, open airy midtones, delicate golden highlight sheen";
    } else if (!isHighContrast && isLowSat) {
        recommendedLighting = "柔和漫反射棚光";
        lightingKeywords = "soft diffused studio lighting, smooth tonal roll-off, balanced neutral fill";
        gradeDesc = "soft low-contrast studio tonal balance, gentle neutral shadow transition, restrained color cast";
    } else if (isWarm) {
        recommendedLighting = "柔和暖调质感棚光";
        lightingKeywords = "warm softbox studio lighting, smooth shadow wrap, refined amber midtones";
        gradeDesc = "warm organic color grading, rich midtone density, smooth highlight shoulder";
    } else if (isCool) {
        recommendedLighting = "清冷柔光质感棚拍";
        lightingKeywords = "cool diffused editorial lighting, clean silver highlights, subtle slate shadows";
        gradeDesc = "clean editorial cool-neutral color grading, crisp tonal separation, subtle cool shadows";
    } else {
        recommendedLighting = "柔和漫反射棚光";
        lightingKeywords = "balanced diffused studio lighting, clean contrast, natural tonal fidelity";
        gradeDesc = "balanced editorial tonal curve, clean neutral highlights, smooth organic shadow depth";
    }

    const tintParts: string[] = [];
    if (meanB > 0.02) tintParts.push("warm amber-gold bias");
    else if (meanB < -0.02) tintParts.push("cool cyan-blue bias");
    if (meanA > 0.02) tintParts.push("subtle magenta-rose warmth");
    else if (meanA < -0.02) tintParts.push("subtle emerald-olive cast");

    const hexList = palette.map((p) => p.hex).join(", ");
    const promptFragment = [
        gradeDesc,
        ...(tintParts.length ? [tintParts.join(" with ")] : []),
        `lighting style: ${lightingKeywords}`,
        `color palette anchors (${hexList})`,
        "pure color grading, lighting, contrast and subtle film grain only",
    ].join(", ");

    return { recommendedLighting, lightingKeywords, promptFragment };
}

export function extractColorLookFromPixels(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    options?: { title?: string; lutSize?: number },
): ExtractedColorLook {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
        throw new Error("Invalid image dimensions for Color Look extraction");
    }
    const pixelCount = width * height;
    if (rgba.length < pixelCount * 4) {
        throw new Error("RGBA buffer length is smaller than width * height * 4");
    }

    const lutSize = clamp(Math.round(options?.lutSize ?? 33), MIN_LUT_SIZE, MAX_LUT_SIZE);
    const title = options?.title?.trim() || "Extracted Color Look";

    const maxSamples = 16000;
    const stride = Math.max(1, Math.floor(Math.sqrt(pixelCount / maxSamples)));
    const samples: OklabSample[] = [];
    const lightnessValues: number[] = [];

    for (let y = 0; y < height; y += stride) {
        for (let x = 0; x < width; x += stride) {
            const idx = (y * width + x) * 4;
            if (rgba[idx + 3] < 16) continue;
            const [L, a, b] = srgbToOklab(rgba[idx] / 255, rgba[idx + 1] / 255, rgba[idx + 2] / 255);
            samples.push({ L, a, b, C: Math.hypot(a, b) });
            lightnessValues.push(L);
        }
    }

    lightnessValues.sort((x, y) => x - y);
    const p05 = percentileSorted(lightnessValues, 0.05);
    const p10 = percentileSorted(lightnessValues, 0.10);
    const p50 = percentileSorted(lightnessValues, 0.50);
    const p90 = percentileSorted(lightnessValues, 0.90);
    const p95 = percentileSorted(lightnessValues, 0.95);

    const shadowZone = accumulateZone(samples, (L) => 1 - smoothstep(0.18, 0.44, L));
    const midZone = accumulateZone(samples, (L) => smoothstep(0.18, 0.42, L) * (1 - smoothstep(0.58, 0.82, L)));
    const highZone = accumulateZone(samples, (L) => smoothstep(0.56, 0.84, L));

    const meanL = samples.length ? samples.reduce((acc, s) => acc + s.L, 0) / samples.length : 0.5;
    const meanA = samples.length ? samples.reduce((acc, s) => acc + s.a, 0) / samples.length : 0;
    const meanB = samples.length ? samples.reduce((acc, s) => acc + s.b, 0) / samples.length : 0;
    const meanC = samples.length ? samples.reduce((acc, s) => acc + s.C, 0) / samples.length : 0;
    const highlightRatio = samples.length ? samples.filter((s) => s.L > 0.84).length / samples.length : 0;
    const contrast = Math.max(0.08, p90 - p10);

    const blackLift = clamp((p05 - 0.04) * 0.22, -0.025, 0.045);
    const whiteCeiling = clamp(1 - (0.97 - p95) * 0.12, 0.94, 1.0);
    const contrastGain = clamp(0.88 + (contrast - 0.36) * 0.45, 0.88, 1.18);
    const midShift = clamp((p50 - 0.5) * 0.14, -0.045, 0.045);
    const chromaGain = clamp(0.85 + (meanC - 0.055) * 2.4, 0.78, 1.24);

    const shadowShiftA = clamp(shadowZone.a * 0.58, -0.075, 0.075);
    const shadowShiftB = clamp(shadowZone.b * 0.58, -0.075, 0.075);
    const midShiftA = clamp(midZone.a * 0.48, -0.065, 0.065);
    const midShiftB = clamp(midZone.b * 0.48, -0.065, 0.065);
    const highShiftA = clamp(highZone.a * 0.42, -0.055, 0.055);
    const highShiftB = clamp(highZone.b * 0.42, -0.055, 0.055);

    const data = new Float32Array(lutSize * lutSize * lutSize * 3);
    const denom = lutSize - 1;
    let ptr = 0;

    for (let bIdx = 0; bIdx < lutSize; bIdx += 1) {
        const bi = bIdx / denom;
        for (let gIdx = 0; gIdx < lutSize; gIdx += 1) {
            const gi = gIdx / denom;
            for (let rIdx = 0; rIdx < lutSize; rIdx += 1) {
                const ri = rIdx / denom;
                const [L, a, b] = srgbToOklab(ri, gi, bi);

                const centered = L - 0.5;
                const sCurve = 0.5 + (centered * contrastGain) / (1 + Math.abs(centered) * 0.25 * (contrastGain - 1));
                const bellMid = Math.sin(clamp01(L) * Math.PI);
                const mappedL = clamp01(
                    blackLift + (whiteCeiling - blackLift) * clamp01(sCurve + midShift * bellMid),
                );

                const wShadow = 1 - smoothstep(0.15, 0.48, L);
                const wHigh = smoothstep(0.52, 0.85, L);
                const wMid = Math.max(0, 1 - wShadow - wHigh);
                const endpointFade = smoothstep(0.01, 0.12, L) * (1 - smoothstep(0.88, 0.99, L));

                const targetA = a * chromaGain + (wShadow * shadowShiftA + wMid * midShiftA + wHigh * highShiftA) * endpointFade;
                const targetB = b * chromaGain + (wShadow * shadowShiftB + wMid * midShiftB + wHigh * highShiftB) * endpointFade;

                const [ro, go, bo] = oklabToSrgb(mappedL, targetA, targetB);
                data[ptr] = ro;
                data[ptr + 1] = go;
                data[ptr + 2] = bo;
                ptr += 3;
            }
        }
    }

    const lut: ParsedCubeLut = {
        title,
        size: lutSize,
        domainMin: [0, 0, 0],
        domainMax: [1, 1, 1],
        data,
    };
    const cubeText = serializeCubeLut(lut);
    const palette = buildPaletteFromSamples(samples);
    const { recommendedLighting, lightingKeywords, promptFragment } = classifyLighting({
        meanL,
        contrast,
        highlightRatio,
        meanA,
        meanB,
        meanC,
        palette,
    });

    return {
        lut,
        cubeText,
        palette,
        recommendedLighting,
        lightingKeywords,
        promptFragment,
    };
}

function sampleCubeTrilinear(lut: ParsedCubeLut, r: number, g: number, b: number): [number, number, number] {
    const { size, domainMin, domainMax, data } = lut;
    const nr = clamp01((r - domainMin[0]) / (domainMax[0] - domainMin[0]));
    const ng = clamp01((g - domainMin[1]) / (domainMax[1] - domainMin[1]));
    const nb = clamp01((b - domainMin[2]) / (domainMax[2] - domainMin[2]));

    const maxIdx = size - 1;
    const fr = nr * maxIdx;
    const fg = ng * maxIdx;
    const fb = nb * maxIdx;

    const r0 = Math.floor(fr);
    const g0 = Math.floor(fg);
    const b0 = Math.floor(fb);
    const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
    const g1 = g0 < maxIdx ? g0 + 1 : maxIdx;
    const b1 = b0 < maxIdx ? b0 + 1 : maxIdx;

    const dr = fr - r0;
    const dg = fg - g0;
    const db = fb - b0;

    const size2 = size * size;
    const i000 = (b0 * size2 + g0 * size + r0) * 3;
    const i100 = (b0 * size2 + g0 * size + r1) * 3;
    const i010 = (b0 * size2 + g1 * size + r0) * 3;
    const i110 = (b0 * size2 + g1 * size + r1) * 3;
    const i001 = (b1 * size2 + g0 * size + r0) * 3;
    const i101 = (b1 * size2 + g0 * size + r1) * 3;
    const i011 = (b1 * size2 + g1 * size + r0) * 3;
    const i111 = (b1 * size2 + g1 * size + r1) * 3;

    const outR00 = data[i000] + (data[i100] - data[i000]) * dr;
    const outG00 = data[i000 + 1] + (data[i100 + 1] - data[i000 + 1]) * dr;
    const outB00 = data[i000 + 2] + (data[i100 + 2] - data[i000 + 2]) * dr;

    const outR10 = data[i010] + (data[i110] - data[i010]) * dr;
    const outG10 = data[i010 + 1] + (data[i110 + 1] - data[i010 + 1]) * dr;
    const outB10 = data[i010 + 2] + (data[i110 + 2] - data[i010 + 2]) * dr;

    const outR01 = data[i001] + (data[i101] - data[i001]) * dr;
    const outG01 = data[i001 + 1] + (data[i101 + 1] - data[i001 + 1]) * dr;
    const outB01 = data[i001 + 2] + (data[i101 + 2] - data[i001 + 2]) * dr;

    const outR11 = data[i011] + (data[i111] - data[i011]) * dr;
    const outG11 = data[i011 + 1] + (data[i111 + 1] - data[i011 + 1]) * dr;
    const outB11 = data[i011 + 2] + (data[i111 + 2] - data[i011 + 2]) * dr;

    const outR0 = outR00 + (outR10 - outR00) * dg;
    const outG0 = outG00 + (outG10 - outG00) * dg;
    const outB0 = outB00 + (outB10 - outB00) * dg;

    const outR1 = outR01 + (outR11 - outR01) * dg;
    const outG1 = outG01 + (outG11 - outG01) * dg;
    const outB1 = outB01 + (outB11 - outB01) * dg;

    return [
        clamp01(outR0 + (outR1 - outR0) * db),
        clamp01(outG0 + (outG1 - outG0) * db),
        clamp01(outB0 + (outB1 - outB0) * db),
    ];
}

/** 基于 YCbCr + 亮度门控的肤色扇区平滑高斯权重 [0, 1] */
function computeSkinWeight(r255: number, g255: number, b255: number): number {
    if (r255 <= b255 + 8 || r255 < g255 - 4) return 0;
    const cb = 128 - 0.168736 * r255 - 0.331264 * g255 + 0.5 * b255;
    const cr = 128 + 0.5 * r255 - 0.418688 * g255 - 0.081312 * b255;

    const dCb = (cb - 106) / 17;
    const dCr = (cr - 152) / 17;
    const ycbcrGauss = Math.exp(-0.5 * (dCb * dCb + dCr * dCr));
    if (ycbcrGauss < 0.02) return 0;

    const luma = (0.299 * r255 + 0.587 * g255 + 0.114 * b255) / 255;
    const lumaGate = smoothstep(0.10, 0.25, luma) * (1 - smoothstep(0.92, 0.99, luma));
    return clamp01(ycbcrGauss * lumaGate);
}

/** 无主体遮罩时，保护极低饱和度的亮白与深黑中性区域，避免白鞋/黑包被环境色染黄染棕 */
function computeNeutralSubjectFactor(r01: number, g01: number, b01: number, subjectProtection: number): number {
    const maxC = Math.max(r01, g01, b01);
    const minC = Math.min(r01, g01, b01);
    const spread = maxC - minC;
    const luma = 0.2126 * r01 + 0.7152 * g01 + 0.0722 * b01;

    const neutrality = 1 - smoothstep(0.03, 0.14, spread);
    if (neutrality <= 0.001) return 1;

    const brightWhite = smoothstep(0.70, 0.92, luma);
    const deepBlack = 1 - smoothstep(0.06, 0.24, luma);
    const extremeWeight = neutrality * Math.max(brightWhite, deepBlack);
    return 1 - subjectProtection * 0.68 * extremeWeight;
}

export function applyCubeLutToImageData(
    source: ImageData | { data: Uint8ClampedArray; width: number; height: number },
    lut: ParsedCubeLut,
    options: ApplyCubeLutOptions,
): Uint8ClampedArray {
    const { data: src, width, height } = source;
    const pixelCount = width * height;
    if (src.length < pixelCount * 4) {
        throw new Error("Source image buffer length is smaller than width * height * 4");
    }

    const intensity = clamp01(options.intensity);
    const out = new Uint8ClampedArray(src.length);
    if (intensity <= 0) {
        out.set(src);
        return out;
    }

    const skinProtection = clamp01(options.skinProtection);
    const subjectProtection = clamp01(options.subjectProtection);
    const mask = options.subjectMask ?? null;
    const maskMode: "none" | "single" | "rgba" = !mask
        ? "none"
        : mask.length >= pixelCount * 4
            ? "rgba"
            : mask.length >= pixelCount
                ? "single"
                : "none";

    for (let i = 0; i < pixelCount; i += 1) {
        const idx = i * 4;
        const r255 = src[idx];
        const g255 = src[idx + 1];
        const b255 = src[idx + 2];
        const a255 = src[idx + 3];

        if (a255 === 0) {
            out[idx] = r255;
            out[idx + 1] = g255;
            out[idx + 2] = b255;
            out[idx + 3] = 0;
            continue;
        }

        const r01 = r255 / 255;
        const g01 = g255 / 255;
        const b01 = b255 / 255;
        const [lr, lg, lb] = sampleCubeTrilinear(lut, r01, g01, b01);

        let weight = intensity;
        if (skinProtection > 0) {
            const skinWeight = computeSkinWeight(r255, g255, b255);
            if (skinWeight > 0) {
                weight *= 1 - skinProtection * 0.85 * skinWeight;
            }
        }
        if (subjectProtection > 0) {
            if (maskMode !== "none" && mask) {
                const maskVal = (maskMode === "rgba" ? mask[idx + 3] : mask[i]) / 255;
                weight *= 1 - maskVal * subjectProtection * 0.72;
            } else {
                weight *= computeNeutralSubjectFactor(r01, g01, b01, subjectProtection);
            }
        }

        const inv = 1 - weight;
        out[idx] = Math.round(clamp01(r01 * inv + lr * weight) * 255);
        out[idx + 1] = Math.round(clamp01(g01 * inv + lg * weight) * 255);
        out[idx + 2] = Math.round(clamp01(b01 * inv + lb * weight) * 255);
        out[idx + 3] = a255;
    }

    return out;
}

export function renderColorLookSwatchDataUrl(palette: ColorLookPaletteEntry[], _name?: string): string {
    if (typeof document === "undefined") {
        throw new Error("renderColorLookSwatchDataUrl requires a browser DOM Canvas environment");
    }
    const size = 512;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
        throw new Error("Failed to acquire 2D context for Color Look swatch");
    }

    const byRole = new Map(palette.map((item) => [item.role, item.hex]));
    const shadow = byRole.get("shadow") || palette[0]?.hex || "#18181b";
    const midshadow = byRole.get("midshadow") || palette[1]?.hex || "#3f3f46";
    const midtone = byRole.get("midtone") || palette[2]?.hex || "#71717a";
    const highlight = byRole.get("highlight") || palette[3]?.hex || "#e4e4e7";
    const accent = byRole.get("accent") || palette[4]?.hex || midtone;

    const bgGrad = ctx.createLinearGradient(0, size, size, 0);
    bgGrad.addColorStop(0, shadow);
    bgGrad.addColorStop(0.32, midshadow);
    bgGrad.addColorStop(0.68, midtone);
    bgGrad.addColorStop(1, highlight);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, size, size);

    const orbGrad = ctx.createRadialGradient(size * 0.38, size * 0.36, 12, size * 0.5, size * 0.48, size * 0.46);
    orbGrad.addColorStop(0, highlight);
    orbGrad.addColorStop(0.45, accent);
    orbGrad.addColorStop(0.82, midshadow);
    orbGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = 0.78;
    ctx.fillStyle = orbGrad;
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.45, size * 0.44, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    const swatches = [shadow, midshadow, midtone, highlight, accent];
    const barH = 56;
    const stepW = size / swatches.length;
    for (let i = 0; i < swatches.length; i += 1) {
        ctx.fillStyle = swatches[i];
        ctx.fillRect(i * stepW, size - barH, stepW + 1, barH);
    }

    return canvas.toDataURL("image/png");
}

export function formatColorLookUpstreamPrompt(look: {
    name: string;
    promptFragment: string;
    recommendedLighting?: string;
    lightingKeywords?: string;
    palette?: ColorLookPaletteEntry[];
}): string {
    const lines: string[] = [
        `[Color Look / 色调与光影参考：${look.name.trim() || "未命名色调"}]`,
    ];
    if (look.recommendedLighting?.trim() || look.lightingKeywords?.trim()) {
        const lightingLabel = [look.recommendedLighting?.trim(), look.lightingKeywords?.trim()].filter(Boolean).join(" | ");
        lines.push(`- 推荐光型：${lightingLabel}`);
    }
    if (look.promptFragment?.trim()) {
        lines.push(`- 影调与色彩氛围：${look.promptFragment.trim()}`);
    }
    if (look.palette?.length) {
        const paletteDesc = look.palette
            .map((entry) => `${entry.role}:${entry.hex}`)
            .join(", ");
        lines.push(`- 核心色盘锚点：${paletteDesc}`);
    }
    lines.push("- 约束：仅继承上述光影方向、对比度、色温、影调与胶片颗粒氛围，严禁复制参考图中的人物、服装、商品或构图内容。");
    return lines.join("\n");
}
