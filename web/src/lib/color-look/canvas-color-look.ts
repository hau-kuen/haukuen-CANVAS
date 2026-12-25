import { nanoid } from "nanoid";
import {
    applyCubeLutToImageData,
    extractColorLookFromPixels,
    type ColorLookItem,
    type ColorLookPaletteEntry,
    type ExtractedColorLook,
    type ParsedCubeLut,
} from "@/lib/color-look/cube-lut";
import { fetchAssetHubColorLooks } from "@/services/api/asset-hub";
import { resolveVisionModelConfig } from "@/services/api/canvas-image-inspect";
import { requestImageQuestion } from "@/services/api/image";
import { getImageBlob, getProxyUrl, resolveImageUrl } from "@/services/image-storage";
import { useColorLookStore } from "@/stores/use-color-look-store";
import { resolveModelForCapability, resolveEffectiveConfig, useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

export {
    COLOR_GRADING_DEFAULT_SIZE,
    COLOR_GRADING_NODE_TYPE,
    COLOR_LOOK_DEFAULT_SIZE,
    COLOR_LOOK_NODE_TYPE,
    PALETTE_ROLE_LABELS,
    buildColorGradingNode,
    buildColorLookNodeFromItem,
    type ColorGradingNodeMetadata,
    type ColorLookNodeMetadata,
} from "@/lib/color-look/color-look-nodes";

export type DecodedBitmap = {
    source: CanvasImageSource;
    width: number;
    height: number;
    release: () => void;
};

export async function readCanvasImageBlob(
    storageKey?: string,
    url?: string,
    options?: { signal?: AbortSignal },
): Promise<Blob> {
    if (storageKey && !storageKey.startsWith("server:")) {
        const localBlob = await getImageBlob(storageKey).catch(() => null);
        if (localBlob) return localBlob;
    }
    const resolved = await resolveImageUrl(storageKey, url || "");
    const target = resolved || url || "";
    if (!target) {
        throw new Error("缺少可用图片资源地址");
    }
    const fetchUrl = target.startsWith("http") ? getProxyUrl(target) : target;
    const response = await fetch(fetchUrl, { signal: options?.signal });
    if (!response.ok) {
        throw new Error(`读取图片失败：HTTP ${response.status}`);
    }
    return response.blob();
}

export function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("读取图片 DataURL 失败"));
        reader.readAsDataURL(blob);
    });
}

export async function decodeImageBlob(blob: Blob): Promise<DecodedBitmap> {
    if (typeof createImageBitmap === "function") {
        try {
            const bitmap = await createImageBitmap(blob);
            return {
                source: bitmap,
                width: Math.max(1, bitmap.width),
                height: Math.max(1, bitmap.height),
                release: () => bitmap.close(),
            };
        } catch {
            // 回退至 <img> 解码以兼容特殊图片格式
        }
    }
    const objectUrl = URL.createObjectURL(blob);
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error("无法解码图片像素数据"));
            el.src = objectUrl;
        });
        return {
            source: img,
            width: Math.max(1, img.naturalWidth || img.width),
            height: Math.max(1, img.naturalHeight || img.height),
            release: () => URL.revokeObjectURL(objectUrl),
        };
    } catch (error) {
        URL.revokeObjectURL(objectUrl);
        throw error;
    }
}

export async function extractColorLookFromImageBlob(
    blob: Blob,
    options?: { name?: string },
): Promise<ExtractedColorLook> {
    const decoded = await decodeImageBlob(blob);
    try {
        const maxEdge = 256;
        const scale = Math.min(1, maxEdge / Math.max(decoded.width, decoded.height));
        const width = Math.max(1, Math.round(decoded.width * scale));
        const height = Math.max(1, Math.round(decoded.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
            throw new Error("浏览器 Canvas 上下文不可用");
        }
        ctx.drawImage(decoded.source, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        return extractColorLookFromPixels(imageData.data, width, height, {
            title: options?.name,
        });
    } finally {
        decoded.release();
    }
}

export async function bakeLutOnImageBlob(
    blob: Blob,
    lut: ParsedCubeLut,
    options: {
        intensity: number;
        skinProtection: number;
        subjectProtection: number;
        subjectMaskBlob?: Blob | null;
        fileName?: string;
    },
): Promise<{ file: File; width: number; height: number }> {
    const decoded = await decodeImageBlob(blob);
    let decodedMask: DecodedBitmap | null = null;
    try {
        const width = decoded.width;
        const height = decoded.height;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
            throw new Error("浏览器 Canvas 上下文不可用");
        }
        ctx.drawImage(decoded.source, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);

        let subjectMask: Uint8ClampedArray | null = null;
        if (options.subjectMaskBlob) {
            decodedMask = await decodeImageBlob(options.subjectMaskBlob);
            const maskCanvas = document.createElement("canvas");
            maskCanvas.width = width;
            maskCanvas.height = height;
            const maskCtx = maskCanvas.getContext("2d", { willReadFrequently: true });
            if (maskCtx) {
                maskCtx.clearRect(0, 0, width, height);
                maskCtx.drawImage(decodedMask.source, 0, 0, width, height);
                subjectMask = maskCtx.getImageData(0, 0, width, height).data;
            }
        }

        const graded = applyCubeLutToImageData(imageData, lut, {
            intensity: options.intensity,
            skinProtection: options.skinProtection,
            subjectProtection: options.subjectProtection,
            subjectMask,
        });

        const outImageData = new ImageData(new Uint8ClampedArray(graded), width, height);
        ctx.putImageData(outImageData, 0, 0);

        const pngBlob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((res) => (res ? resolve(res) : reject(new Error("导出调色 PNG 失败"))), "image/png");
        });
        const baseName = (options.fileName || "color-graded").replace(/\.[^/.]+$/, "");
        const file = new File([pngBlob], `${baseName}.png`, { type: "image/png" });
        return { file, width, height };
    } finally {
        decoded.release();
        decodedMask?.release();
    }
}

function parseJsonObjectFromText(raw: string): Record<string, unknown> {
    const trimmed = raw.trim();
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start < 0 || end <= start) {
        throw new Error("模型未返回有效 JSON 格式的光影分析结果");
    }
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("模型返回的光影分析结构无效");
    }
    return parsed as Record<string, unknown>;
}

export function resolveEffectiveAiConfigForVision() {
    const store = useConfigStore.getState();
    const { token, user } = useUserStore.getState();
    const modelChannel = store.publicSettings?.modelChannel || null;
    const canUseRemoteChannel = Boolean(token && user && (user.role === "admin" || modelChannel?.allowUserRemoteChannel === true));
    const baseConfig = resolveEffectiveConfig(store.config, modelChannel, canUseRemoteChannel);
    const resolvedVision = resolveVisionModelConfig(baseConfig);
    if (resolvedVision) {
        return resolvedVision.config;
    }
    const fallbackModel = resolveModelForCapability(baseConfig, undefined, "text");
    if (!fallbackModel) {
        throw new Error("请先在设置中配置支持视觉或文本分析的模型");
    }
    return { ...baseConfig, model: fallbackModel, textModel: fallbackModel };
}

export async function refineColorLookPromptWithVlm(
    imageDataUrl: string,
    current: { recommendedLighting?: string; palette?: ColorLookPaletteEntry[] },
    signal?: AbortSignal,
): Promise<{ recommendedLighting: string; lightingKeywords: string; promptFragment: string }> {
    if (!imageDataUrl.trim()) {
        throw new Error("缺少参考图片数据，无法提炼光影词");
    }
    const visionConfig = resolveEffectiveAiConfigForVision();

    const paletteHint = current.palette?.length
        ? current.palette.map((item) => `${item.role}:${item.hex}`).join(", ")
        : "";
    const instruction = [
        "你是一位资深商业摄影指导与电影调色师。请分析这张参考图的布光物理与影调色彩风格。",
        "【硬性隔离要求】必须彻底剥离画面中的所有人物、模特、五官、姿势、服装、鞋包、商品、道具、建筑景物和构图内容！",
        "只提取以下纯粹光学与调色维度：",
        "1. recommendedLighting（简短中文光型标签，如：正面硬直闪 / 暖调胶片侧逆光 / 清冷柔光棚拍 / 霓虹双色轮廓光）",
        "2. lightingKeywords（英文布光与光质关键词，描述主光方向、软硬光质、光比、轮廓光与阴影过渡）",
        "3. promptFragment（可直接注入生图模型的英文调色与光影氛围片段，覆盖黑位/高光滚降、色温偏色、对比度曲线、颗粒质感与色盘氛围，严禁出现任何人物/物体/场景名词）",
        current.recommendedLighting ? `当前初判光型参考：${current.recommendedLighting}` : "",
        paletteHint ? `已提取 5 色锚点参考：${paletteHint}` : "",
        '严格只输出一个纯 JSON 对象，不要附加任何解释：{"recommendedLighting":"...","lightingKeywords":"...","promptFragment":"..."}',
    ].filter(Boolean).join("\n");

    let latest = "";
    const answer = await requestImageQuestion(
        visionConfig,
        [
            {
                role: "user",
                content: [
                    { type: "text", text: instruction },
                    { type: "image_url", image_url: { url: imageDataUrl } },
                ],
            },
        ],
        (delta) => {
            latest = delta;
        },
        signal,
    );

    const parsed = parseJsonObjectFromText(answer || latest);
    const recommendedLighting = String(parsed.recommendedLighting || "").trim();
    const lightingKeywords = String(parsed.lightingKeywords || "").trim();
    const promptFragment = String(parsed.promptFragment || "").trim();
    if (!promptFragment) {
        throw new Error("模型未生成有效的光影色调描述词，请重试");
    }
    return {
        recommendedLighting: recommendedLighting || current.recommendedLighting || "商业影棚光",
        lightingKeywords,
        promptFragment,
    };
}

export function buildLocalColorLookItem(
    extracted: ExtractedColorLook,
    options: { name: string; category?: string; sourceAssetName?: string },
): ColorLookItem {
    const now = new Date().toISOString();
    return {
        id: `local-look-${nanoid(8)}`,
        name: options.name.trim() || "提取色调卡",
        category: options.category?.trim() || "画布提取",
        description: "",
        sourceAssetId: null,
        sourceAssetName: options.sourceAssetName || "",
        palette: extracted.palette,
        promptFragment: extracted.promptFragment,
        recommendedLighting: extracted.recommendedLighting,
        lightingKeywords: extracted.lightingKeywords,
        lutSize: extracted.lut.size,
        lutSource: "auto_oklab",
        lutSha256: "",
        defaultIntensity: 0.85,
        defaultSkinProtection: 0.7,
        defaultSubjectProtection: 0.65,
        tags: [],
        ownerName: "本地",
        createdAt: now,
        updatedAt: now,
    };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    try {
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
    } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

export type ColorLookCatalogEntry = {
    item: ColorLookItem;
    source: "hub" | "local";
};

export async function fetchMergedColorLooks(signal?: AbortSignal, token?: string): Promise<ColorLookCatalogEntry[]> {
    const authToken = token ?? useUserStore.getState().token;
    const hubLooks = authToken
        ? await fetchAssetHubColorLooks({}, signal, authToken).catch(() => [] as ColorLookItem[])
        : [];
    const localLooks = useColorLookStore.getState().localLooks;
    const seen = new Set<string>();
    const merged: ColorLookCatalogEntry[] = [];
    for (const item of hubLooks) {
        if (!item?.id || seen.has(`hub:${item.id}`)) continue;
        seen.add(`hub:${item.id}`);
        merged.push({ item, source: "hub" });
    }
    for (const item of localLooks) {
        if (!item?.id || seen.has(`local:${item.id}`)) continue;
        seen.add(`local:${item.id}`);
        merged.push({ item, source: "local" });
    }
    return merged;
}

export async function decodeScaledImageData(blob: Blob, maxEdge: number): Promise<ImageData> {
    const decoded = await decodeImageBlob(blob);
    try {
        const scale = Math.min(1, maxEdge / Math.max(decoded.width, decoded.height));
        const width = Math.max(1, Math.round(decoded.width * scale));
        const height = Math.max(1, Math.round(decoded.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("浏览器 Canvas 上下文不可用");
        ctx.drawImage(decoded.source, 0, 0, width, height);
        return ctx.getImageData(0, 0, width, height);
    } finally {
        decoded.release();
    }
}

export async function decodeAlignedMaskData(blob: Blob, width: number, height: number): Promise<Uint8ClampedArray> {
    const decoded = await decodeImageBlob(blob);
    try {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("浏览器 Canvas 上下文不可用");
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(decoded.source, 0, 0, width, height);
        return ctx.getImageData(0, 0, width, height).data;
    } finally {
        decoded.release();
    }
}

export function renderLutPreviewToCanvas(
    canvas: HTMLCanvasElement,
    baseImageData: ImageData,
    lut: ParsedCubeLut | null,
    options: {
        intensity: number;
        skinProtection: number;
        subjectProtection: number;
        subjectMask?: Uint8ClampedArray | null;
    },
): void {
    const { width, height } = baseImageData;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (!lut || options.intensity <= 0) {
        ctx.putImageData(baseImageData, 0, 0);
        return;
    }
    const graded = applyCubeLutToImageData(baseImageData, lut, options);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(graded), width, height), 0, 0);
}
