import type { CanvasNodeColorGrade } from "../types";

export type ParsedCubeLut = {
    title: string;
    size: number;
    domainMin: [number, number, number];
    domainMax: [number, number, number];
    /** Packed RGB floats in [0, 1], length = size^3 * 3, indexed as ((b * size + g) * size + r) * 3 */
    table: Float32Array;
};

export const DEFAULT_COLOR_GRADE: CanvasNodeColorGrade = {
    enabled: false,
    exposure: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    tint: 0,
    highlights: 0,
    shadows: 0,
    grain: 0,
    lutStrength: 100,
};

export const COLOR_GRADE_PRESETS: Array<{ id: string; label: string; patch: Partial<CanvasNodeColorGrade> }> = [
    {
        id: "neutral",
        label: "原片还原",
        patch: { exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0, grain: 0, lutStrength: 100 },
    },
    {
        id: "sport_crisp",
        label: "科技冷峻",
        patch: { exposure: 6, contrast: 18, saturation: -8, temperature: -16, tint: 4, highlights: -10, shadows: 12, grain: 8 },
    },
    {
        id: "warm_editorial",
        label: "暖阳胶片",
        patch: { exposure: 4, contrast: 10, saturation: 8, temperature: 18, tint: 6, highlights: -14, shadows: 14, grain: 18 },
    },
    {
        id: "rich_film_dehaze",
        label: "浓郁去灰胶片",
        patch: { exposure: -6, contrast: 22, saturation: 14, temperature: 8, tint: 2, highlights: -16, shadows: -14, grain: 16 },
    },
    {
        id: "urban_matte",
        label: "高级灰哑光",
        patch: { exposure: -4, contrast: -8, saturation: -24, temperature: -6, tint: 2, highlights: -18, shadows: 22, grain: 14 },
    },
    {
        id: "neon_pop",
        label: "高反差潮酷",
        patch: { exposure: 2, contrast: 28, saturation: 18, temperature: -10, tint: 12, highlights: 8, shadows: -12, grain: 10 },
    },
];

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

export function normalizeColorGrade(input?: Partial<CanvasNodeColorGrade> | null): CanvasNodeColorGrade {
    const src = input ?? {};
    const grade: CanvasNodeColorGrade = {
        enabled: src.enabled ?? false,
        exposure: clamp(Number(src.exposure) || 0, -100, 100),
        contrast: clamp(Number(src.contrast) || 0, -100, 100),
        saturation: clamp(Number(src.saturation) || 0, -100, 100),
        temperature: clamp(Number(src.temperature) || 0, -100, 100),
        tint: clamp(Number(src.tint) || 0, -100, 100),
        highlights: clamp(Number(src.highlights) || 0, -100, 100),
        shadows: clamp(Number(src.shadows) || 0, -100, 100),
        grain: clamp(Number(src.grain) || 0, 0, 100),
        lutName: typeof src.lutName === "string" && src.lutName.trim() ? src.lutName.trim() : undefined,
        lutSize: typeof src.lutSize === "number" && Number.isFinite(src.lutSize) ? src.lutSize : undefined,
        lutCubeText: typeof src.lutCubeText === "string" && src.lutCubeText.trim() ? src.lutCubeText : undefined,
        lutStrength: clamp(src.lutStrength === undefined ? 100 : Number(src.lutStrength) || 0, 0, 100),
        protectMaskDataUrl: typeof src.protectMaskDataUrl === "string" && src.protectMaskDataUrl.trim() ? src.protectMaskDataUrl : undefined,
        referenceLookNodeId: typeof src.referenceLookNodeId === "string" && src.referenceLookNodeId.trim() ? src.referenceLookNodeId.trim() : undefined,
    };
    return grade;
}

export function isColorGradeActive(grade?: CanvasNodeColorGrade | null): boolean {
    if (!grade || !grade.enabled) return false;
    return (
        grade.exposure !== 0 ||
        grade.contrast !== 0 ||
        grade.saturation !== 0 ||
        grade.temperature !== 0 ||
        grade.tint !== 0 ||
        grade.highlights !== 0 ||
        grade.shadows !== 0 ||
        grade.grain > 0 ||
        Boolean(grade.lutCubeText && (grade.lutStrength ?? 100) > 0)
    );
}

export function needsPixelColorGrading(grade?: CanvasNodeColorGrade | null): boolean {
    if (!isColorGradeActive(grade)) return false;
    if (!grade) return false;
    return Boolean(
        grade.lutCubeText ||
        grade.protectMaskDataUrl ||
        grade.highlights !== 0 ||
        grade.shadows !== 0 ||
        grade.temperature !== 0 ||
        grade.tint !== 0 ||
        grade.grain > 0,
    );
}

/** Fast CSS filter approximation for simple slider-only grades without LUT/mask/highlights/shadows. */
export function buildColorGradeCssFilter(grade?: CanvasNodeColorGrade | null): string | undefined {
    if (!isColorGradeActive(grade) || !grade) return undefined;
    const brightness = clamp(Math.pow(2, (grade.exposure / 100) * 1.1), 0.25, 2.5);
    const contrast = clamp(1 + grade.contrast / 100, 0.2, 2.5);
    const saturate = clamp(1 + grade.saturation / 100, 0, 2.5);
    return `brightness(${brightness.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${saturate.toFixed(3)})`;
}

export function summarizeColorGrade(grade?: CanvasNodeColorGrade | null): string {
    if (!isColorGradeActive(grade) || !grade) return "未调色";
    const parts: string[] = [];
    if (grade.lutName) parts.push(`LUT:${grade.lutName}`);
    if (grade.exposure) parts.push(`曝光${grade.exposure > 0 ? "+" : ""}${grade.exposure}`);
    if (grade.contrast) parts.push(`对比${grade.contrast > 0 ? "+" : ""}${grade.contrast}`);
    if (grade.temperature) parts.push(`色温${grade.temperature > 0 ? "+" : ""}${grade.temperature}`);
    if (grade.saturation) parts.push(`饱和${grade.saturation > 0 ? "+" : ""}${grade.saturation}`);
    if (grade.highlights) parts.push(`高光${grade.highlights > 0 ? "+" : ""}${grade.highlights}`);
    if (grade.shadows) parts.push(`阴影${grade.shadows > 0 ? "+" : ""}${grade.shadows}`);
    if (grade.grain) parts.push(`颗粒${grade.grain}`);
    if (grade.protectMaskDataUrl) parts.push("主体保护");
    return parts.slice(0, 4).join(" · ") || "已调色";
}

/**
 * Parses an Adobe .cube 3D LUT file into a compact Float32Array table.
 */
export function parseCubeLut(cubeText: string): ParsedCubeLut {
    const lines = cubeText.split(/\r?\n/);
    let title = "Custom LUT";
    let size = 0;
    let domainMin: [number, number, number] = [0, 0, 0];
    let domainMax: [number, number, number] = [1, 1, 1];
    const values: number[] = [];

    for (const rawLine of lines) {
        const line = rawLine.replace(/#.*$/, "").trim();
        if (!line) continue;

        if (/^TITLE\b/i.test(line)) {
            const match = line.match(/^TITLE\s+"?([^"]+)"?/i);
            if (match?.[1]) title = match[1].trim();
            continue;
        }
        if (/^LUT_3D_SIZE\b/i.test(line)) {
            const parsed = Number.parseInt(line.split(/\s+/)[1] || "", 10);
            if (!Number.isFinite(parsed) || parsed < 2 || parsed > 65) {
                throw new Error("无效的 LUT_3D_SIZE（仅支持 2-65）");
            }
            size = parsed;
            continue;
        }
        if (/^LUT_1D_SIZE\b/i.test(line)) {
            throw new Error("当前仅支持 3D .cube LUT 文件");
        }
        if (/^DOMAIN_MIN\b/i.test(line)) {
            const parts = line.split(/\s+/).slice(1).map(Number);
            if (parts.length === 3 && parts.every(Number.isFinite)) {
                domainMin = [parts[0], parts[1], parts[2]];
            }
            continue;
        }
        if (/^DOMAIN_MAX\b/i.test(line)) {
            const parts = line.split(/\s+/).slice(1).map(Number);
            if (parts.length === 3 && parts.every(Number.isFinite)) {
                domainMax = [parts[0], parts[1], parts[2]];
            }
            continue;
        }

        const tokens = line.split(/\s+/);
        if (tokens.length >= 3) {
            const r = Number(tokens[0]);
            const g = Number(tokens[1]);
            const b = Number(tokens[2]);
            if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
                values.push(clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1));
            }
        }
    }

    if (size < 2) {
        const inferred = Math.round(Math.cbrt(values.length / 3));
        if (inferred >= 2 && inferred * inferred * inferred * 3 === values.length) {
            size = inferred;
        } else {
            throw new Error(".cube 文件缺少 LUT_3D_SIZE 声明");
        }
    }

    const expected = size * size * size * 3;
    if (values.length < expected) {
        throw new Error(`.cube 数据不完整：需要 ${size * size * size} 组 RGB，实际 ${Math.floor(values.length / 3)} 组`);
    }

    return {
        title,
        size,
        domainMin,
        domainMax,
        table: new Float32Array(values.slice(0, expected)),
    };
}

export function sampleCubeLut(lut: ParsedCubeLut, rIn: number, gIn: number, bIn: number): [number, number, number] {
    const s = lut.size;
    const maxIdx = s - 1;
    const nr = clamp((rIn - lut.domainMin[0]) / Math.max(1e-6, lut.domainMax[0] - lut.domainMin[0]), 0, 1) * maxIdx;
    const ng = clamp((gIn - lut.domainMin[1]) / Math.max(1e-6, lut.domainMax[1] - lut.domainMin[1]), 0, 1) * maxIdx;
    const nb = clamp((bIn - lut.domainMin[2]) / Math.max(1e-6, lut.domainMax[2] - lut.domainMin[2]), 0, 1) * maxIdx;

    const r0 = Math.floor(nr);
    const g0 = Math.floor(ng);
    const b0 = Math.floor(nb);
    const r1 = Math.min(r0 + 1, maxIdx);
    const g1 = Math.min(g0 + 1, maxIdx);
    const b1 = Math.min(b0 + 1, maxIdx);
    const fr = nr - r0;
    const fg = ng - g0;
    const fb = nb - b0;

    const idx = (ri: number, gi: number, bi: number) => ((bi * s + gi) * s + ri) * 3;
    const t = lut.table;

    const c000 = idx(r0, g0, b0);
    const c100 = idx(r1, g0, b0);
    const c010 = idx(r0, g1, b0);
    const c110 = idx(r1, g1, b0);
    const c001 = idx(r0, g0, b1);
    const c101 = idx(r1, g0, b1);
    const c011 = idx(r0, g1, b1);
    const c111 = idx(r1, g1, b1);

    const out: [number, number, number] = [0, 0, 0];
    for (let ch = 0; ch < 3; ch += 1) {
        const c00 = t[c000 + ch] * (1 - fr) + t[c100 + ch] * fr;
        const c10 = t[c010 + ch] * (1 - fr) + t[c110 + ch] * fr;
        const c01 = t[c001 + ch] * (1 - fr) + t[c101 + ch] * fr;
        const c11 = t[c011 + ch] * (1 - fr) + t[c111 + ch] * fr;
        const c0 = c00 * (1 - fg) + c10 * fg;
        const c1 = c01 * (1 - fg) + c11 * fg;
        out[ch] = clamp(c0 * (1 - fb) + c1 * fb, 0, 1);
    }
    return out;
}

function hashGrain(pixelIndex: number): number {
    let x = (pixelIndex ^ 0x9e3779b9) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
    x = (x ^ (x >>> 16)) >>> 0;
    return (x / 0xffffffff) * 2 - 1;
}

/**
 * Applies non-destructive color grading parameters, optional 3D LUT, and optional subject-protection mask
 * in-place on an RGBA buffer.
 */
export function applyColorGradeToRgba(
    data: Uint8ClampedArray,
    rawGrade: CanvasNodeColorGrade,
    options?: { lut?: ParsedCubeLut | null; protectMaskRgba?: Uint8ClampedArray | null },
): Uint8ClampedArray {
    const grade = normalizeColorGrade(rawGrade);
    if (!isColorGradeActive(grade)) return data;

    const exposureMul = Math.pow(2, (grade.exposure / 100) * 1.5);
    const contrastFactor = grade.contrast >= 0 ? 1 + (grade.contrast / 100) * 1.15 : 1 + (grade.contrast / 100) * 0.75;
    const satFactor = 1 + grade.saturation / 100;
    const tempShift = (grade.temperature / 100) * 0.14;
    const tintShift = (grade.tint / 100) * 0.12;
    const hiShift = (grade.highlights / 100) * 0.35;
    const shShift = (grade.shadows / 100) * 0.35;
    const grainAmp = (grade.grain / 100) * 0.11;
    const lut = options?.lut ?? (grade.lutCubeText ? safeParseLut(grade.lutCubeText) : null);
    const lutMix = lut ? clamp((grade.lutStrength ?? 100) / 100, 0, 1) : 0;
    const mask = options?.protectMaskRgba ?? null;

    for (let i = 0; i < data.length; i += 4) {
        const origR = data[i] / 255;
        const origG = data[i + 1] / 255;
        const origB = data[i + 2] / 255;

        let r = origR * exposureMul;
        let g = origG * exposureMul;
        let b = origB * exposureMul;

        // Temperature (warm = +R/-B) & Tint (magenta = +R/+B/-G)
        if (tempShift !== 0 || tintShift !== 0) {
            r += tempShift + tintShift * 0.45;
            g -= tintShift * 0.55;
            b -= tempShift - tintShift * 0.45;
        }

        r = clamp(r, 0, 1);
        g = clamp(g, 0, 1);
        b = clamp(b, 0, 1);

        // Highlights & Shadows weighted by Rec.709 luminance
        if (hiShift !== 0 || shShift !== 0) {
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            const hiWeight = lum * lum;
            const shWeight = (1 - lum) * (1 - lum);
            const delta = hiShift * hiWeight + shShift * shWeight;
            r = clamp(r + delta, 0, 1);
            g = clamp(g + delta, 0, 1);
            b = clamp(b + delta, 0, 1);
        }

        // Contrast around midpoint 0.5
        if (contrastFactor !== 1) {
            r = clamp((r - 0.5) * contrastFactor + 0.5, 0, 1);
            g = clamp((g - 0.5) * contrastFactor + 0.5, 0, 1);
            b = clamp((b - 0.5) * contrastFactor + 0.5, 0, 1);
        }

        // Saturation
        if (satFactor !== 1) {
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            r = clamp(lum + (r - lum) * satFactor, 0, 1);
            g = clamp(lum + (g - lum) * satFactor, 0, 1);
            b = clamp(lum + (b - lum) * satFactor, 0, 1);
        }

        // 3D LUT trilinear lookup
        if (lut && lutMix > 0) {
            const [lr, lg, lb] = sampleCubeLut(lut, r, g, b);
            r = r * (1 - lutMix) + lr * lutMix;
            g = g * (1 - lutMix) + lg * lutMix;
            b = b * (1 - lutMix) + lb * lutMix;
        }

        // Film grain
        if (grainAmp > 0) {
            const noise = hashGrain(i >> 2) * grainAmp;
            r = clamp(r + noise, 0, 1);
            g = clamp(g + noise, 0, 1);
            b = clamp(b + noise, 0, 1);
        }

        // Subject protection mask: alpha (and brightness) keeps original pixel untouched
        if (mask && i + 3 < mask.length) {
            const maskAlpha = mask[i + 3] / 255;
            if (maskAlpha > 0) {
                const protect = clamp(maskAlpha, 0, 1);
                r = r * (1 - protect) + origR * protect;
                g = g * (1 - protect) + origG * protect;
                b = b * (1 - protect) + origB * protect;
            }
        }

        data[i] = Math.round(clamp(r, 0, 1) * 255);
        data[i + 1] = Math.round(clamp(g, 0, 1) * 255);
        data[i + 2] = Math.round(clamp(b, 0, 1) * 255);
    }

    return data;
}

const lutCache = new Map<string, ParsedCubeLut | null>();

function safeParseLut(cubeText: string): ParsedCubeLut | null {
    const key = `${cubeText.length}:${cubeText.slice(0, 64)}`;
    if (lutCache.has(key)) return lutCache.get(key) ?? null;
    try {
        const parsed = parseCubeLut(cubeText);
        if (lutCache.size > 12) lutCache.clear();
        lutCache.set(key, parsed);
        return parsed;
    } catch {
        lutCache.set(key, null);
        return null;
    }
}

async function loadHtmlImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        if (!src.startsWith("data:") && !src.startsWith("blob:")) {
            img.crossOrigin = "anonymous";
        }
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("无法加载图片进行调色渲染"));
        img.src = src;
    });
}

/**
 * Renders a color-graded PNG/JPEG data URL in browser using Canvas 2D.
 */
export async function renderColorGradedImageDataUrl(
    imageSrc: string,
    rawGrade: CanvasNodeColorGrade,
    options?: { maxDimension?: number; mimeType?: "image/png" | "image/jpeg"; quality?: number },
): Promise<{ dataUrl: string; width: number; height: number }> {
    if (typeof document === "undefined") {
        throw new Error("调色渲染仅在浏览器环境中可用");
    }
    const grade = normalizeColorGrade(rawGrade);
    const img = await loadHtmlImage(imageSrc);
    const naturalWidth = Math.max(1, img.naturalWidth || img.width);
    const naturalHeight = Math.max(1, img.naturalHeight || img.height);
    const maxDim = options?.maxDimension ?? 0;
    const scale = maxDim > 0 && Math.max(naturalWidth, naturalHeight) > maxDim
        ? maxDim / Math.max(naturalWidth, naturalHeight)
        : 1;
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("浏览器 Canvas 上下文不可用");
    ctx.drawImage(img, 0, 0, width, height);

    if (isColorGradeActive(grade)) {
        let protectMaskRgba: Uint8ClampedArray | null = null;
        if (grade.protectMaskDataUrl) {
            try {
                const maskImg = await loadHtmlImage(grade.protectMaskDataUrl);
                const maskCanvas = document.createElement("canvas");
                maskCanvas.width = width;
                maskCanvas.height = height;
                const maskCtx = maskCanvas.getContext("2d", { willReadFrequently: true });
                if (maskCtx) {
                    maskCtx.drawImage(maskImg, 0, 0, width, height);
                    protectMaskRgba = maskCtx.getImageData(0, 0, width, height).data;
                }
            } catch {
                protectMaskRgba = null;
            }
        }

        const imageData = ctx.getImageData(0, 0, width, height);
        applyColorGradeToRgba(imageData.data, grade, { protectMaskRgba });
        ctx.putImageData(imageData, 0, 0);
    }

    const mimeType = options?.mimeType ?? "image/png";
    const dataUrl = mimeType === "image/jpeg"
        ? canvas.toDataURL("image/jpeg", options?.quality ?? 0.92)
        : canvas.toDataURL("image/png");
    return { dataUrl, width, height };
}
