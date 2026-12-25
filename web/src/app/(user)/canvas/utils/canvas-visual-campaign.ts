import { nanoid } from "nanoid";
import { NODE_SPECS } from "../constants";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type Position } from "../types";
import { nodeSizeFromRatio } from "./canvas-node-size";
import {
    COLOR_GRADING_DEFAULT_SIZE,
    COLOR_LOOK_DEFAULT_SIZE,
    buildColorGradingNode,
    buildColorLookNodeFromItem,
} from "@/lib/color-look/color-look-nodes";
import { resolveEffectiveAiConfigForVision } from "@/lib/color-look/canvas-color-look";
import { extractColorLookFromPixels, type ColorLookItem, type ColorLookPaletteEntry } from "@/lib/color-look/cube-lut";
import { requestImageQuestion } from "@/services/api/image";

export type CampaignShotId =
    | "closeup-product"
    | "motion-blur-mid"
    | "editorial-body-tension"
    | "ad-kv-negative-space"
    | "profile-rim-light"
    | "wide-hero-kv";

export type CampaignShotPreset = {
    id: CampaignShotId;
    label: string;
    badge: string;
    ratio: "3:4" | "16:9";
    defaultSelected: boolean;
    description: string;
    cameraDirective: string;
};

export const CAMPAIGN_SHOT_PRESETS: CampaignShotPreset[] = [
    {
        id: "closeup-product",
        label: "极近材质 / 单品特写",
        badge: "3:4 · 微距特写",
        ratio: "3:4",
        defaultSelected: true,
        description: "85mm/100mm 微距锁焦核心单品、金属五金、面料织纹与真实肌理",
        cameraDirective:
            "Extreme close-up editorial product & material macro framing, 85mm to 100mm macro lens with tack-sharp focus on core product stitching, metallic specular reflections, fabric weave and natural tactile imperfections, shallow depth of field.",
    },
    {
        id: "motion-blur-mid",
        label: "慢门动态模糊中景",
        badge: "3:4 · 慢门闪光",
        ratio: "3:4",
        defaultSelected: true,
        description: "slow-shutter flash motion blur 前后拖影，主体局部高光冻结锐利",
        cameraDirective:
            "Medium dynamic editorial shot using slow-shutter rear-curtain flash motion blur, subtle kinetic light trails and trailing movement around edges while keeping the hero focal plane razor-sharp with crisp flash specular highlights.",
    },
    {
        id: "editorial-body-tension",
        label: "广角肢体张力全/半身",
        badge: "3:4 · 28mm 仰拍",
        ratio: "3:4",
        defaultSelected: true,
        description: "28mm/35mm 微仰拍 + 非对称雕塑姿态 + 利落硬投影",
        cameraDirective:
            "Wide-angle 28mm to 35mm slightly low-angle editorial three-quarter or full-body composition, asymmetric sculptural body tension and dynamic diagonal posture casting crisp hard shadows across the floor and backdrop.",
    },
    {
        id: "ad-kv-negative-space",
        label: "品牌广告留白 KV",
        badge: "3:4 · 顶部 25% 留白",
        ratio: "3:4",
        defaultSelected: true,
        description: "顶部预留 25% 干净标题负空间，适合灯箱/海报/社媒封面压字",
        cameraDirective:
            "Commercial campaign poster key visual layout, clean top 25% uncluttered negative space reserved for headline typography, hero subject anchored cleanly in the lower two-thirds with balanced graphic contrast.",
    },
    {
        id: "profile-rim-light",
        label: "3/4 侧颜 / 轮廓硬光特写",
        badge: "3:4 · 轮廓硬光",
        ratio: "3:4",
        defaultSelected: false,
        description: "强调侧向轮廓高光、表面微凹凸肌理与立体阴影落差",
        cameraDirective:
            "Three-quarter profile tight portrait or sculpted angle focusing on razor-sharp rim light tracing edges, authentic skin pores or matte material micro-texture, and deep directional shadow falloff.",
    },
    {
        id: "wide-hero-kv",
        label: "16:9 官网横版主 KV",
        badge: "16:9 · 右侧 35% 留白",
        ratio: "16:9",
        defaultSelected: false,
        description: "主体居左三分之一，右侧预留 35% 干净梯度文案区",
        cameraDirective:
            "16:9 widescreen flagship campaign hero banner, primary subject positioned cleanly on the left one-third visual anchor, right 35% reserved as smooth gradient negative space for campaign copywriting.",
    },
];

export type VisualDirectionBlueprint = {
    title: string;
    fullReversePrompt: string;
    promptFragment: string;
    recommendedLighting: string;
    lightingKeywords: string;
    antiPlasticAnchors: string;
    styleAnchors: string;
    backdropAndPalette: string;
    cameraAndGrain: string;
};

export type BuildCampaignExtensionOptions = {
    sourceNode: Pick<CanvasNodeData, "id" | "title" | "position" | "width" | "height">;
    blueprint: VisualDirectionBlueprint;
    extractedLook: {
        item: ColorLookItem;
        source: "hub" | "local";
        cubeText?: string;
        sourceStorageKey?: string;
    };
    selectedShots: CampaignShotId[];
    subjectOverride?: string;
    model: string;
    quality: string;
    attachSwatchReference?: boolean;
};

export type BuildCampaignExtensionResult = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    groupId: string;
    lookNodeId: string;
    gradingNodeId: string;
    shotNodeIds: string[];
    focusNodeId: string;
};

export function buildFallbackVisualBlueprint(
    extracted?: {
        recommendedLighting?: string;
        lightingKeywords?: string;
        promptFragment?: string;
        palette?: ColorLookPaletteEntry[];
    },
    title?: string,
): VisualDirectionBlueprint {
    const cleanTitle = (title || "").trim() || "参考图视觉基因";
    const recommendedLighting = extracted?.recommendedLighting?.trim() || "正面硬直闪 / 棚拍硬光";
    const lightingKeywords =
        extracted?.lightingKeywords?.trim() || "crisp directional studio flash, controlled specular falloff, sculpted shadow edges";
    const paletteHint = extracted?.palette?.length
        ? extracted.palette.map((item) => item.hex.toUpperCase()).join(", ")
        : "neutral charcoal, warm alabaster, muted metallic silver";
    const promptFragment =
        extracted?.promptFragment?.trim() ||
        `${lightingKeywords}, rich filmic tonal curve, authentic fine 35mm film grain, disciplined color palette anchors (${paletteHint})`;

    return {
        title: cleanTitle,
        recommendedLighting,
        lightingKeywords,
        promptFragment,
        antiPlasticAnchors:
            "真实皮肤毛孔与轻微汗湿/油脂微高光、织物纱线与金属漫反射、闪光灯边缘硬阴影衰减、保留有机 35mm 胶片颗粒（严禁磨皮塑料感）",
        styleAnchors: `以「${recommendedLighting}」为核心光型前提，严格收敛到 5 色主色盘（${paletteHint}），避免廉价多色杂光`,
        backdropAndPalette: `纯净建筑感纹理背景，色彩锁定 ${paletteHint}`,
        cameraAndGrain: "中画幅/35mm 定焦质感，自然光学暗角与细密银盐胶片颗粒",
        fullReversePrompt: `High-fashion editorial commercial photography, ${promptFragment}, authentic skin pores and natural micro-sheen, tangible fabric weave and matte surface reflections, raw analog 35mm film grain, sharp focal plane.`,
    };
}

function parseJsonObjectFromText(raw: string): Record<string, unknown> {
    const trimmed = raw.trim();
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start < 0 || end <= start) {
        throw new Error("模型未返回有效 JSON 格式的视觉基因分析结果");
    }
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("模型返回的视觉基因结构无效");
    }
    return parsed as Record<string, unknown>;
}

function readStringField(record: Record<string, unknown>, key: string, fallback = ""): string {
    const value = record[key];
    return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export async function analyzeReferenceVisualBlueprint(
    imageDataUrl: string,
    signal?: AbortSignal,
): Promise<VisualDirectionBlueprint> {
    if (!imageDataUrl.trim()) {
        throw new Error("缺少参考图片数据，无法拆解视觉基因");
    }
    const visionConfig = resolveEffectiveAiConfigForVision();

    const instruction = [
        "你是一位资深商业时尚摄影指导（Creative Director）与电影调色师。请深度拆解这张参考图之所以具有真实广告/胶片高级感的底层视觉基因。",
        "请严格输出包含以下 9 个字段的纯 JSON 对象：",
        "1. title：简短中文视觉方向命名（4–12 字，如「硬闪冷调银盐工业风」「暖棕胶片慢门松弛感」）",
        "2. fullReversePrompt：可直接用于 Soul 2.0 / Nano Banana 的完整英文生图提示词（70–130 词），必须包含去 AI 塑料感的物理肌理细节（真实毛孔、微弱油光/汗湿反光、织物纱线纹理、硬闪落影、胶片颗粒与具体镜头焦段）",
        "3. promptFragment：给 Color Look 色调卡挂载的纯光影/影调/色盘/颗粒英文语义（40–80 词）。【硬性隔离】彻底剔除人物、五官、姿势、服装、鞋包、商品与建筑道具名词，只写光比、黑位/高光滚降、色温偏色、颗粒规格与色彩氛围！",
        "4. recommendedLighting：简短中文光型前提标签（如「正面硬直闪」「低位轮廓硬光」「黄金时刻侧逆暖光」「阴天高反差漫射光」）",
        "5. lightingKeywords：英文光型前提词（描述主光方向、硬软光质、光比与阴影衰减）",
        "6. antiPlasticAnchors：中文说明为什么这张图没有 AI 塑料感（真实毛孔/油光微高光/织物金属漫反射/硬闪边缘落影/胶片颗粒）",
        "7. styleAnchors：中文核心风格与色盘收敛锚点说明（点明视觉情绪与禁止出现的多余风格干扰）",
        "8. backdropAndPalette：中文背景材质与色盘收敛规则（收敛为 3–5 个主从色，避免花哨杂色）",
        "9. cameraAndGrain：中文推荐焦段、景深与胶片颗粒规格",
        "严格只输出一个 JSON 对象，不要附加 markdown 之外的多余解释。",
    ].join("\n");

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
    const fallback = buildFallbackVisualBlueprint();
    const promptFragment = readStringField(parsed, "promptFragment");
    const fullReversePrompt = readStringField(parsed, "fullReversePrompt");
    if (!promptFragment && !fullReversePrompt) {
        throw new Error("模型未返回有效的视觉基因描述，请重试");
    }

    return {
        title: readStringField(parsed, "title", fallback.title),
        fullReversePrompt: fullReversePrompt || promptFragment || fallback.fullReversePrompt,
        promptFragment: promptFragment || fallback.promptFragment,
        recommendedLighting: readStringField(parsed, "recommendedLighting", fallback.recommendedLighting),
        lightingKeywords: readStringField(parsed, "lightingKeywords", fallback.lightingKeywords),
        antiPlasticAnchors: readStringField(parsed, "antiPlasticAnchors", fallback.antiPlasticAnchors),
        styleAnchors: readStringField(parsed, "styleAnchors", fallback.styleAnchors),
        backdropAndPalette: readStringField(parsed, "backdropAndPalette", fallback.backdropAndPalette),
        cameraAndGrain: readStringField(parsed, "cameraAndGrain", fallback.cameraAndGrain),
    };
}

function buildShotPrompt(
    preset: CampaignShotPreset,
    blueprint: VisualDirectionBlueprint,
    subjectOverride?: string,
): string {
    const cleanSubject = (subjectOverride || "").trim();
    const subjectLine = cleanSubject
        ? `Hero subject & styling replacement: ${cleanSubject}, rendered with natural weight, authentic fabric/material creases, and locked surface detail.`
        : "Maintain the visual DNA, editorial styling mood, and subject-material realism established in the core visual direction.";

    return [
        "Commercial fashion campaign frame.",
        subjectLine,
        `Shot composition & lens: ${preset.cameraDirective}`,
        `Lighting prerequisite: ${blueprint.lightingKeywords || blueprint.recommendedLighting}.`,
        `Color, tone & film grain DNA: ${blueprint.promptFragment}.`,
        `Backdrop & palette discipline: ${blueprint.backdropAndPalette}.`,
        `Anti-AI-plastic physical realism: ${blueprint.antiPlasticAnchors}; visible natural skin pores or tactile weave, calibrated specular highlights, crisp contact shadows, organic film grain (${blueprint.cameraAndGrain}).`,
    ]
        .filter(Boolean)
        .join(" ");
}

function buildBlueprintNoteContent(blueprint: VisualDirectionBlueprint, subjectOverride?: string): string {
    const lines = [
        `【视觉基因方向】${blueprint.title}`,
        `1. 光型前提：${blueprint.recommendedLighting}${blueprint.lightingKeywords ? `（${blueprint.lightingKeywords}）` : ""}`,
        `2. 去 AI 塑料感锚点：${blueprint.antiPlasticAnchors}`,
        `3. 背景与色盘收敛：${blueprint.backdropAndPalette}`,
        `4. 镜头与颗粒规格：${blueprint.cameraAndGrain}`,
        `5. 核心风格收敛：${blueprint.styleAnchors}`,
    ];
    if (subjectOverride?.trim()) {
        lines.push(`6. 主体替换指令：${subjectOverride.trim()}`);
    }
    return lines.join("\n");
}

function wrapNodesInGroup(
    groupTitle: string,
    childNodes: CanvasNodeData[],
    edges: Array<[fromNodeId: string, toNodeId: string]>,
    groupId: string,
): { nodes: CanvasNodeData[]; connections: CanvasConnection[] } {
    const pad = 28;
    const minX = Math.min(...childNodes.map((n) => n.position.x));
    const minY = Math.min(...childNodes.map((n) => n.position.y));
    const maxX = Math.max(...childNodes.map((n) => n.position.x + n.width));
    const maxY = Math.max(...childNodes.map((n) => n.position.y + n.height));

    const groupNode: CanvasNodeData = {
        id: groupId,
        type: CanvasNodeType.Group,
        title: groupTitle,
        position: { x: minX - pad, y: minY - pad },
        width: maxX - minX + pad * 2,
        height: maxY - minY + pad * 2,
        metadata: { status: "idle" },
    };

    const connections: CanvasConnection[] = edges.map(([fromNodeId, toNodeId]) => ({
        id: `edge-${nanoid(8)}`,
        fromNodeId,
        toNodeId,
    }));

    return {
        nodes: [groupNode, ...childNodes.map((n) => ({ ...n, metadata: { ...n.metadata, groupId } }))],
        connections,
    };
}

/**
 * 在源参考图右侧铺出清晰无重叠的三列 Campaign 延展工作流节点组：
 * 第 1 列：定稿｜视觉核心基因便签 + Color Look 色调光影卡
 * 第 2 列：2–6 个延展镜位生图节点（仅连自 Color Look，不传原图防构图污染）
 * 第 3 列：1 个 ColorGrading 非破坏性统一调色节点（连入第 1 列 Color Look + 第 2 列所有出片节点）
 */
export function buildCampaignExtensionNodes(options: BuildCampaignExtensionOptions): BuildCampaignExtensionResult {
    const {
        sourceNode,
        blueprint,
        extractedLook,
        selectedShots,
        subjectOverride,
        model,
        quality,
        attachSwatchReference = false,
    } = options;

    const presetMap = new Map(CAMPAIGN_SHOT_PRESETS.map((item) => [item.id, item]));
    const resolvedPresets = (selectedShots.length
        ? selectedShots.map((id) => presetMap.get(id)).filter((item): item is CampaignShotPreset => Boolean(item))
        : CAMPAIGN_SHOT_PRESETS.filter((item) => item.defaultSelected));
    const finalPresets = resolvedPresets.length ? resolvedPresets : CAMPAIGN_SHOT_PRESETS.slice(0, 4);

    const groupId = `group-${nanoid(8)}`;
    const groupTitle = `Campaign 延展 · ${blueprint.title.trim() || "同视觉基因"}`;
    const anchorCenterY = Math.round(sourceNode.position.y + sourceNode.height / 2);

    const noteSpec = NODE_SPECS[CanvasNodeType.Text];
    const noteWidth = noteSpec.width;
    const noteHeight = 270;
    const lookWidth = COLOR_LOOK_DEFAULT_SIZE.width;
    const lookHeight = COLOR_LOOK_DEFAULT_SIZE.height;
    const col1Width = Math.max(noteWidth, lookWidth);
    const col1Gap = 64;
    const col1TotalHeight = noteHeight + col1Gap + lookHeight;
    const col1X = Math.round(sourceNode.position.x + sourceNode.width + 120);
    const col1Top = Math.round(anchorCenterY - col1TotalHeight / 2);

    const noteNode: CanvasNodeData = {
        id: `text-${nanoid(8)}`,
        type: CanvasNodeType.Text,
        title: "定稿｜视觉核心基因",
        position: { x: col1X, y: col1Top },
        width: noteWidth,
        height: noteHeight,
        metadata: {
            ...noteSpec.metadata,
            content: buildBlueprintNoteContent(blueprint, subjectOverride),
            status: "success",
            fontSize: 13,
        },
    };

    const mergedLookItem: ColorLookItem = {
        ...extractedLook.item,
        name: blueprint.title.trim() || extractedLook.item.name,
        promptFragment: blueprint.promptFragment.trim() || extractedLook.item.promptFragment,
        recommendedLighting: blueprint.recommendedLighting.trim() || extractedLook.item.recommendedLighting,
        lightingKeywords: blueprint.lightingKeywords.trim() || extractedLook.item.lightingKeywords,
    };
    const lookCenter: Position = {
        x: Math.round(col1X + lookWidth / 2),
        y: Math.round(col1Top + noteHeight + col1Gap + lookHeight / 2),
    };
    const lookNode = buildColorLookNodeFromItem(mergedLookItem, lookCenter, {
        source: extractedLook.source,
        cubeText: extractedLook.cubeText,
        sourceStorageKey: extractedLook.sourceStorageKey,
    });
    lookNode.metadata = {
        ...lookNode.metadata,
        attachSwatchReference,
    };

    const imgSpec = NODE_SPECS[CanvasNodeType.Image];
    const shotGap = 64;
    const shotGeometries = finalPresets.map((preset) => {
        const sized = nodeSizeFromRatio(preset.ratio, imgSpec.width, imgSpec.height);
        return {
            preset,
            width: sized?.width ?? imgSpec.width,
            height: sized?.height ?? imgSpec.height,
        };
    });
    const col2MaxWidth = Math.max(...shotGeometries.map((item) => item.width));
    const col2TotalHeight =
        shotGeometries.reduce((sum, item) => sum + item.height, 0) +
        Math.max(0, shotGeometries.length - 1) * shotGap;
    const col2X = col1X + col1Width + 120;
    const col2CenterX = Math.round(col2X + col2MaxWidth / 2);

    let cursorY = Math.round(anchorCenterY - col2TotalHeight / 2);
    const shotNodes: CanvasNodeData[] = shotGeometries.map(({ preset, width, height }, index) => {
        const y = cursorY;
        cursorY += height + shotGap;
        const prompt = buildShotPrompt(preset, blueprint, subjectOverride);
        return {
            id: `image-${nanoid(8)}`,
            type: CanvasNodeType.Image,
            title: `${index + 1}. ${preset.label}`,
            position: {
                x: Math.round(col2CenterX - width / 2),
                y,
            },
            width,
            height,
            metadata: {
                ...imgSpec.metadata,
                status: "idle",
                ...(model ? { model } : {}),
                size: preset.ratio,
                quality: quality || "high",
                count: 1,
                prompt,
                composerContent: prompt,
            },
        };
    });

    const col3X = col2X + col2MaxWidth + 140;
    const gradingCenter: Position = {
        x: Math.round(col3X + COLOR_GRADING_DEFAULT_SIZE.width / 2),
        y: anchorCenterY,
    };
    const gradingNode = buildColorGradingNode(gradingCenter, {
        selectedLookId: mergedLookItem.id,
        selectedLookSource: extractedLook.source,
        intensity: Math.round((mergedLookItem.defaultIntensity ?? 0.85) * 100),
        skinProtection: Math.round((mergedLookItem.defaultSkinProtection ?? 0.7) * 100),
        subjectProtection: Math.round((mergedLookItem.defaultSubjectProtection ?? 0.65) * 100),
        title: `${blueprint.title || "Campaign"} · 统一调色`,
    });

    const edges: Array<[fromNodeId: string, toNodeId: string]> = [
        ...shotNodes.map((shot): [string, string] => [lookNode.id, shot.id]),
        [lookNode.id, gradingNode.id],
        ...shotNodes.map((shot): [string, string] => [shot.id, gradingNode.id]),
    ];

    const wrapped = wrapNodesInGroup(groupTitle, [noteNode, lookNode, ...shotNodes, gradingNode], edges, groupId);

    return {
        nodes: wrapped.nodes,
        connections: wrapped.connections,
        groupId,
        lookNodeId: lookNode.id,
        gradingNodeId: gradingNode.id,
        shotNodeIds: shotNodes.map((node) => node.id),
        focusNodeId: shotNodes[0]?.id ?? lookNode.id,
    };
}

let cachedPresetLookTemplate: { item: ColorLookItem; cubeText: string } | null = null;

export function getPresetEditorialColorLook(): { item: ColorLookItem; cubeText: string } {
    if (cachedPresetLookTemplate) return cachedPresetLookTemplate;
    const width = 16;
    const height = 16;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const idx = (y * width + x) * 4;
            const t = (x + y) / (width + height - 2);
            pixels[idx] = Math.round(28 + t * 192);
            pixels[idx + 1] = Math.round(30 + t * 168);
            pixels[idx + 2] = Math.round(38 + t * 142);
            pixels[idx + 3] = 255;
        }
    }
    const extracted = extractColorLookFromPixels(pixels, width, height, { title: "先锋银盐胶片" });
    const now = "2026-01-01T00:00:00.000Z";
    const item: ColorLookItem = {
        id: "preset-editorial-film",
        name: "先锋银盐冷暖胶片",
        category: "先锋美学",
        description: "去主体光影色调预设：正面硬直闪 + 微暖高光与冷炭暗部",
        sourceAssetId: null,
        sourceAssetName: "",
        palette: extracted.palette,
        promptFragment:
            "crisp directional studio flash, deep neutral charcoal shadows, subtle warm ivory highlight roll-off, calibrated contrast curve, fine organic 35mm film grain, disciplined monochrome-warm editorial palette",
        recommendedLighting: "正面硬直闪 / 棚拍硬光",
        lightingKeywords: "crisp directional hard flash, tight specular falloff, clean hard contact shadow",
        lutSize: extracted.lut.size,
        lutSource: "auto_oklab",
        lutSha256: "",
        defaultIntensity: 0.85,
        defaultSkinProtection: 0.72,
        defaultSubjectProtection: 0.7,
        tags: ["editorial", "campaign"],
        ownerName: "系统预设",
        createdAt: now,
        updatedAt: now,
    };
    cachedPresetLookTemplate = { item, cubeText: extracted.cubeText };
    return cachedPresetLookTemplate;
}

export type EditorialWorkflowPresetId = "editorial-campaign-suite" | "color-look-dual-pipeline";

export const EDITORIAL_WORKFLOW_PRESETS: Array<{
    id: EditorialWorkflowPresetId;
    title: string;
    description: string;
}> = [
    {
        id: "editorial-campaign-suite",
        title: "先锋美学反推延展统色流",
        description: "参考主视觉 → 去主体基因便签 + Color Look → 多镜位延展生图 → 非破坏性 LUT 统一调色",
    },
    {
        id: "color-look-dual-pipeline",
        title: "团队色调卡双端出片流",
        description: "主图参考 + Color Look 上游注入光影词 → 双端商业出片 → 下游 LUT 锁色统调",
    },
];

export function buildEditorialWorkflowPresetNodes(
    presetId: EditorialWorkflowPresetId,
    center: Position,
    options?: { model?: string; quality?: string },
): { nodes: CanvasNodeData[]; connections: CanvasConnection[]; focusNodeId: string } {
    const presetLook = getPresetEditorialColorLook();
    const imgSpec = NODE_SPECS[CanvasNodeType.Image];
    const textSpec = NODE_SPECS[CanvasNodeType.Text];
    const ratioSize = nodeSizeFromRatio("3:4", imgSpec.width, imgSpec.height) || { width: imgSpec.width, height: imgSpec.height };
    const model = options?.model || "";
    const quality = options?.quality || "high";
    const groupId = `group-${nanoid(8)}`;

    const makeText = (pos: Position, title: string, content: string): CanvasNodeData => ({
        id: `text-${nanoid(8)}`,
        type: CanvasNodeType.Text,
        title,
        position: { x: Math.round(pos.x - textSpec.width / 2), y: Math.round(pos.y - 115) },
        width: textSpec.width,
        height: 230,
        metadata: { ...textSpec.metadata, content, status: "success", fontSize: 13 },
    });

    const makeImage = (pos: Position, title: string, prompt = "", count = 1): CanvasNodeData => ({
        id: `image-${nanoid(8)}`,
        type: CanvasNodeType.Image,
        title,
        position: { x: Math.round(pos.x - ratioSize.width / 2), y: Math.round(pos.y - ratioSize.height / 2) },
        width: ratioSize.width,
        height: ratioSize.height,
        metadata: {
            ...imgSpec.metadata,
            status: "idle",
            ...(model ? { model } : {}),
            size: "3:4",
            quality,
            count,
            prompt,
            composerContent: prompt,
        },
    });

    if (presetId === "editorial-campaign-suite") {
        const refImage = makeImage({ x: center.x - 460, y: center.y - 310 }, "参考主视觉图（拖入）");
        const dnaNote = makeText(
            { x: center.x - 460, y: center.y },
            "定稿｜视觉核心基因",
            "1. 光型前提：正面硬直闪 / 棚拍硬光（决定色温与黑位层次成立）\n2. 去 AI 塑料感锚点：保留真实皮肤毛孔、微弱油光高光、织物纱线漫反射与 35mm 有机颗粒\n3. 色盘收敛：仅使用 3–5 个主从色调，禁止杂色灯污染\n4. 隔离铁律：参考图只做色卡/基因提纯，不直接连入下游延展生图节点",
        );
        const lookNode = buildColorLookNodeFromItem(
            presetLook.item,
            { x: center.x - 460, y: center.y + 325 },
            { source: "local", cubeText: presetLook.cubeText },
        );
        const shot1 = makeImage(
            { x: center.x + 40, y: center.y - 340 },
            "1. 极近材质 / 单品特写",
            "Extreme close-up editorial macro detail shot, 85mm lens focusing on tactile fabric stitching, brushed metal hardware and natural micro-imperfections, shallow depth of field, authentic film grain.",
        );
        const shot2 = makeImage(
            { x: center.x + 40, y: center.y },
            "2. 慢门动态模糊中景",
            "Medium dynamic editorial fashion frame using slow-shutter rear-curtain flash motion blur, kinetic movement trails with razor-sharp focal highlights on hero styling and natural skin pores.",
        );
        const shot3 = makeImage(
            { x: center.x + 40, y: center.y + 340 },
            "3. 广角肢体张力全/半身",
            "Wide-angle 28mm slightly low-angle editorial posture, asymmetric sculptural tension casting crisp hard shadows across clean architectural backdrop, authentic 35mm analog texture.",
        );
        const gradingNode = buildColorGradingNode(
            { x: center.x + 460, y: center.y },
            {
                selectedLookId: presetLook.item.id,
                selectedLookSource: "local",
                intensity: 85,
                skinProtection: 72,
                subjectProtection: 70,
                title: "Campaign 统一 LUT 调色",
            },
        );
        const wrapped = wrapNodesInGroup(
            "先锋美学反推延展统色流",
            [refImage, dnaNote, lookNode, shot1, shot2, shot3, gradingNode],
            [
                [refImage.id, lookNode.id],
                [lookNode.id, shot1.id],
                [lookNode.id, shot2.id],
                [lookNode.id, shot3.id],
                [lookNode.id, gradingNode.id],
                [shot1.id, gradingNode.id],
                [shot2.id, gradingNode.id],
                [shot3.id, gradingNode.id],
            ],
            groupId,
        );
        return { ...wrapped, focusNodeId: shot1.id };
    }

    const subjectRef = makeImage({ x: center.x - 460, y: center.y - 320 }, "核心产品 / 模特主体（拖入）");
    const lookNode = buildColorLookNodeFromItem(
        presetLook.item,
        { x: center.x - 460, y: center.y },
        { source: "local", cubeText: presetLook.cubeText },
    );
    const protectNote = makeText(
        { x: center.x - 460, y: center.y + 320 },
        "定稿｜一卡两用与锁色策略",
        "1. 上游控光影：Color Look 仅向上游生图注入去主体光影与色调词，绝不传入原图干扰主体\n2. 下游统色：同一张 Color Look 连入右侧 LUT 调色节点，1 秒无损统一整组影调\n3. 防白鞋拉黄：开启「肤色保护 75%」+「主体锁色 75%」，也可再连入透明抠图节点作为主体保护遮罩",
    );
    const genNode = makeImage(
        { x: center.x + 20, y: center.y },
        "双端可控商业出片（Banana / Soul）",
        "Place the hero footwear/apparel subject naturally into an editorial studio scene with authentic fabric weave, calibrated contact shadow and realistic surface reflections, preserving exact silhouette and logo.",
        2,
    );
    const gradingNode = buildColorGradingNode(
        { x: center.x + 440, y: center.y },
        {
            selectedLookId: presetLook.item.id,
            selectedLookSource: "local",
            intensity: 85,
            skinProtection: 75,
            subjectProtection: 75,
            title: "非破坏性 LUT 锁色统调",
        },
    );
    const wrapped = wrapNodesInGroup(
        "团队色调卡双端出片流",
        [subjectRef, lookNode, protectNote, genNode, gradingNode],
        [
            [subjectRef.id, genNode.id],
            [lookNode.id, genNode.id],
            [lookNode.id, gradingNode.id],
            [genNode.id, gradingNode.id],
        ],
        groupId,
    );
    return { ...wrapped, focusNodeId: genNode.id };
}
