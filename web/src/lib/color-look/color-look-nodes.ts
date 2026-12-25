import { nanoid } from "nanoid";
import { CanvasNodeType, type CanvasNodeData, type Position } from "@/app/(user)/canvas/types";
import type {
    ColorLookItem,
    ColorLookLutSource,
    ColorLookPaletteEntry,
} from "@/lib/color-look/cube-lut";

export const COLOR_LOOK_NODE_TYPE = CanvasNodeType.ColorLook;
export const COLOR_GRADING_NODE_TYPE = CanvasNodeType.ColorGrading;

export const COLOR_LOOK_DEFAULT_SIZE = { width: 320, height: 270 } as const;
export const COLOR_GRADING_DEFAULT_SIZE = { width: 360, height: 390 } as const;

export const PALETTE_ROLE_LABELS: Record<ColorLookPaletteEntry["role"], string> = {
    shadow: "暗部",
    midshadow: "次暗",
    midtone: "中间调",
    highlight: "高光",
    accent: "点缀",
};

export type ColorLookNodeMetadata = {
    lookId: string;
    source: "hub" | "local";
    name: string;
    category?: string;
    description?: string;
    palette: ColorLookPaletteEntry[];
    promptFragment: string;
    recommendedLighting?: string;
    lightingKeywords?: string;
    lutSize: number;
    lutSource: ColorLookLutSource;
    lutSha256?: string;
    cubeText?: string;
    sourceAssetId?: string | null;
    sourceAssetName?: string;
    sourceStorageKey?: string;
    defaultIntensity?: number;
    defaultSkinProtection?: number;
    defaultSubjectProtection?: number;
    attachSwatchReference?: boolean;
    tags?: string[];
    status?: "idle" | "success" | "loading" | "error";
};

export type ColorGradingNodeMetadata = {
    selectedLookId?: string;
    selectedLookSource?: "hub" | "local";
    intensity: number;
    skinProtection: number;
    subjectProtection: number;
    storageKey?: string;
    content?: string;
    naturalWidth?: number;
    naturalHeight?: number;
    bytes?: number;
    mimeType?: string;
    status?: "idle" | "success" | "loading" | "error";
};

function clampPercent(value: number | undefined, fallback: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
    return Math.max(0, Math.min(100, Math.round(value)));
}

export function buildColorLookNodeFromItem(
    item: ColorLookItem,
    center: Position,
    options?: {
        source?: "hub" | "local";
        cubeText?: string;
        sourceStorageKey?: string;
    },
): CanvasNodeData {
    const width = COLOR_LOOK_DEFAULT_SIZE.width;
    const height = COLOR_LOOK_DEFAULT_SIZE.height;
    const source = options?.source ?? "hub";
    const metadata: ColorLookNodeMetadata = {
        lookId: item.id,
        source,
        name: item.name || "色调卡",
        category: item.category || "",
        description: item.description || "",
        palette: item.palette?.length ? item.palette : [],
        promptFragment: item.promptFragment || "",
        recommendedLighting: item.recommendedLighting || "",
        lightingKeywords: item.lightingKeywords || "",
        lutSize: item.lutSize || 33,
        lutSource: item.lutSource || "auto_oklab",
        lutSha256: item.lutSha256 || "",
        ...(options?.cubeText ? { cubeText: options.cubeText } : {}),
        sourceAssetId: item.sourceAssetId ?? null,
        sourceAssetName: item.sourceAssetName || "",
        ...(options?.sourceStorageKey ? { sourceStorageKey: options.sourceStorageKey } : {}),
        defaultIntensity: typeof item.defaultIntensity === "number" ? item.defaultIntensity : 0.85,
        defaultSkinProtection: typeof item.defaultSkinProtection === "number" ? item.defaultSkinProtection : 0.7,
        defaultSubjectProtection: typeof item.defaultSubjectProtection === "number" ? item.defaultSubjectProtection : 0.65,
        attachSwatchReference: false,
        tags: item.tags ?? [],
        status: "success",
    };

    return {
        id: `color-look-${nanoid(8)}`,
        type: COLOR_LOOK_NODE_TYPE,
        title: item.name || "色调卡",
        position: {
            x: Math.round(center.x - width / 2),
            y: Math.round(center.y - height / 2),
        },
        width,
        height,
        metadata,
    };
}

export function buildColorGradingNode(
    center: Position,
    options?: {
        selectedLookId?: string;
        selectedLookSource?: "hub" | "local";
        intensity?: number;
        skinProtection?: number;
        subjectProtection?: number;
        title?: string;
    },
): CanvasNodeData {
    const width = COLOR_GRADING_DEFAULT_SIZE.width;
    const height = COLOR_GRADING_DEFAULT_SIZE.height;
    const metadata: ColorGradingNodeMetadata = {
        ...(options?.selectedLookId ? { selectedLookId: options.selectedLookId } : {}),
        ...(options?.selectedLookSource ? { selectedLookSource: options.selectedLookSource } : {}),
        intensity: clampPercent(options?.intensity, 85),
        skinProtection: clampPercent(options?.skinProtection, 70),
        subjectProtection: clampPercent(options?.subjectProtection, 65),
        status: "idle",
    };

    return {
        id: `color-grading-${nanoid(8)}`,
        type: COLOR_GRADING_NODE_TYPE,
        title: options?.title?.trim() || "LUT 调色",
        position: {
            x: Math.round(center.x - width / 2),
            y: Math.round(center.y - height / 2),
        },
        width,
        height,
        metadata,
    };
}
