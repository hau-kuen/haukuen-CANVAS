import { nanoid } from "nanoid";
import { NODE_SPECS } from "@/app/(user)/canvas/constants";
import {
    CanvasNodeType,
    type CanvasConnection,
    type CanvasNodeData,
    type CanvasNodeMetadata,
    type CanvasNodeStatus,
    type Position,
} from "@/app/(user)/canvas/types";
import { nodeSizeFromRatio } from "@/app/(user)/canvas/utils/canvas-node-size";
import {
    COLOR_GRADING_DEFAULT_SIZE,
    buildColorGradingNode,
    buildColorLookNodeFromItem,
} from "@/lib/color-look/color-look-nodes";
import type { ColorLookItem } from "@/lib/color-look/cube-lut";

export type PoseFraming = "full_body" | "three_quarter" | "half_body" | "close_up" | "detail";
export type PoseCategory = "standing" | "walking" | "sitting" | "squatting" | "jumping" | "turning" | "leaning" | "hand_detail";
export type PoseCameraAngle = "low_angle" | "eye_level" | "high_angle" | "three_quarter_side" | "back_view";
export type PoseFocusTarget = "footwear" | "apparel" | "accessories" | "full_look" | "duo";

export type PoseItem = {
    id: string;
    assetId: string;
    assetSha256: string;
    name: string;
    framing: PoseFraming;
    poseCategory: PoseCategory;
    cameraAngle: PoseCameraAngle;
    focusTarget: PoseFocusTarget;
    posePrompt: string;
    notes: string;
    tags: string[];
    width: number | null;
    height: number | null;
    ownerName: string;
    createdAt: string;
    updatedAt: string;
    thumbProxyUrl?: string;
    fileProxyUrl?: string;
};

export const POSE_CARD_NODE_TYPE = CanvasNodeType.PoseCard;
export const POSE_CARD_DEFAULT_SIZE = { width: 280, height: 330 } as const;

export type PoseTransferMode = "visual_and_text" | "text_only";

export type PoseCardMetadataInput = {
    poseId?: string;
    poseAssetId?: string;
    poseAssetSha256?: string;
    assetId?: string;
    assetSha256?: string;
    source?: "hub" | "local";
    name?: string;
    framing?: PoseFraming;
    poseFraming?: PoseFraming;
    poseCategory?: PoseCategory;
    cameraAngle?: PoseCameraAngle;
    poseCameraAngle?: PoseCameraAngle;
    focusTarget?: PoseFocusTarget;
    poseFocusTarget?: PoseFocusTarget;
    posePrompt?: string;
    notes?: string;
    poseNotes?: string;
    tags?: string[];
    transferMode?: PoseTransferMode;
    poseTransferMode?: PoseTransferMode;
    storageKey?: string;
    content?: string;
    naturalWidth?: number;
    naturalHeight?: number;
    mimeType?: string;
    status?: CanvasNodeStatus;
};

export const POSE_FRAMING_OPTIONS: ReadonlyArray<{ value: PoseFraming; label: string; en: string }> = [
    { value: "full_body", label: "全身", en: "full-body framing including shoes on ground" },
    { value: "three_quarter", label: "七分身", en: "three-quarter knee-up editorial framing" },
    { value: "half_body", label: "半身", en: "half-body waist-up framing" },
    { value: "close_up", label: "特写", en: "tight close-up framing" },
    { value: "detail", label: "局部特写", en: "macro detail framing" },
];

export const POSE_CATEGORY_OPTIONS: ReadonlyArray<{ value: PoseCategory; label: string; en: string }> = [
    { value: "standing", label: "站姿", en: "standing posture" },
    { value: "walking", label: "行走", en: "dynamic walking stride" },
    { value: "sitting", label: "坐姿", en: "seated posture" },
    { value: "squatting", label: "蹲姿", en: "crouching / squatting posture" },
    { value: "jumping", label: "跳跃", en: "airborne jumping posture" },
    { value: "turning", label: "转身回眸", en: "over-the-shoulder turning pose" },
    { value: "leaning", label: "倚靠", en: "relaxed leaning posture" },
    { value: "hand_detail", label: "手部特写", en: "expressive hand and wrist gesture" },
];

export const POSE_CAMERA_ANGLE_OPTIONS: ReadonlyArray<{ value: PoseCameraAngle; label: string; en: string }> = [
    { value: "low_angle", label: "低机位仰拍", en: "low-angle upward camera perspective" },
    { value: "eye_level", label: "平视机位", en: "eye-level straight camera perspective" },
    { value: "high_angle", label: "高机位俯拍", en: "high-angle downward camera perspective" },
    { value: "three_quarter_side", label: "3/4 侧机位", en: "three-quarter side camera angle" },
    { value: "back_view", label: "背面视角", en: "rear back-view camera perspective" },
];

export const POSE_FOCUS_TARGET_OPTIONS: ReadonlyArray<{ value: PoseFocusTarget; label: string; en: string }> = [
    { value: "footwear", label: "突出鞋款", en: "emphasizing footwear silhouette and stance" },
    { value: "apparel", label: "突出服装", en: "emphasizing garment drape and silhouette" },
    { value: "accessories", label: "突出配饰", en: "emphasizing accessories and hand props" },
    { value: "full_look", label: "全身穿搭", en: "balanced full-look editorial presentation" },
    { value: "duo", label: "双人互动", en: "coordinated two-subject interaction" },
];

export const POSE_FRAMING_LABELS = Object.fromEntries(
    POSE_FRAMING_OPTIONS.map((o) => [o.value, o.label]),
) as Record<PoseFraming, string>;

export const POSE_CATEGORY_LABELS = Object.fromEntries(
    POSE_CATEGORY_OPTIONS.map((o) => [o.value, o.label]),
) as Record<PoseCategory, string>;

export const POSE_CAMERA_ANGLE_LABELS = Object.fromEntries(
    POSE_CAMERA_ANGLE_OPTIONS.map((o) => [o.value, o.label]),
) as Record<PoseCameraAngle, string>;

export const POSE_FOCUS_TARGET_LABELS = Object.fromEntries(
    POSE_FOCUS_TARGET_OPTIONS.map((o) => [o.value, o.label]),
) as Record<PoseFocusTarget, string>;

const POSE_FRAMING_EN = Object.fromEntries(
    POSE_FRAMING_OPTIONS.map((o) => [o.value, o.en]),
) as Record<PoseFraming, string>;

const POSE_CATEGORY_EN = Object.fromEntries(
    POSE_CATEGORY_OPTIONS.map((o) => [o.value, o.en]),
) as Record<PoseCategory, string>;

const POSE_CAMERA_ANGLE_EN = Object.fromEntries(
    POSE_CAMERA_ANGLE_OPTIONS.map((o) => [o.value, o.en]),
) as Record<PoseCameraAngle, string>;

const POSE_FOCUS_TARGET_EN = Object.fromEntries(
    POSE_FOCUS_TARGET_OPTIONS.map((o) => [o.value, o.en]),
) as Record<PoseFocusTarget, string>;

export function normalizePoseFraming(value: unknown): PoseFraming {
    return typeof value === "string" && value in POSE_FRAMING_LABELS
        ? (value as PoseFraming)
        : "full_body";
}

export function normalizePoseCategory(value: unknown): PoseCategory {
    return typeof value === "string" && value in POSE_CATEGORY_LABELS
        ? (value as PoseCategory)
        : "standing";
}

export function normalizePoseCameraAngle(value: unknown): PoseCameraAngle {
    return typeof value === "string" && value in POSE_CAMERA_ANGLE_LABELS
        ? (value as PoseCameraAngle)
        : "eye_level";
}

export function normalizePoseFocusTarget(value: unknown): PoseFocusTarget {
    return typeof value === "string" && value in POSE_FOCUS_TARGET_LABELS
        ? (value as PoseFocusTarget)
        : "full_look";
}

export function readPoseMetadataFields(meta: Partial<PoseCardMetadataInput & CanvasNodeMetadata> = {}) {
    return {
        name: String(meta.name || "").trim(),
        poseId: meta.poseId,
        poseAssetId: meta.poseAssetId || meta.assetId || meta.hubAssetId,
        poseAssetSha256: meta.poseAssetSha256 || meta.assetSha256 || meta.hubSha256,
        framing: normalizePoseFraming(meta.poseFraming ?? meta.framing),
        poseCategory: normalizePoseCategory(meta.poseCategory),
        cameraAngle: normalizePoseCameraAngle(meta.poseCameraAngle ?? meta.cameraAngle),
        focusTarget: normalizePoseFocusTarget(meta.poseFocusTarget ?? meta.focusTarget),
        posePrompt: String(meta.posePrompt || "").trim(),
        notes: String(meta.poseNotes ?? meta.notes ?? "").trim(),
        transferMode: (meta.poseTransferMode ?? meta.transferMode) === "text_only" ? ("text_only" as const) : ("visual_and_text" as const),
    };
}

export function formatPoseDimensionSummary(
    meta: Partial<PoseCardMetadataInput & CanvasNodeMetadata>,
): string {
    const resolved = readPoseMetadataFields(meta);
    return `${POSE_FRAMING_LABELS[resolved.framing]} · ${POSE_CATEGORY_LABELS[resolved.poseCategory]} · ${POSE_CAMERA_ANGLE_LABELS[resolved.cameraAngle]}`;
}

export function buildPoseCardNode(
    center: Position,
    partial: PoseCardMetadataInput = {},
): CanvasNodeData {
    const width = POSE_CARD_DEFAULT_SIZE.width;
    const height = POSE_CARD_DEFAULT_SIZE.height;
    const resolved = readPoseMetadataFields(partial);
    const name = resolved.name || "动作参考卡";

    const metadata: CanvasNodeMetadata = {
        ...(resolved.poseId ? { poseId: resolved.poseId } : {}),
        ...(resolved.poseAssetId ? { poseAssetId: resolved.poseAssetId, hubAssetId: resolved.poseAssetId } : {}),
        ...(resolved.poseAssetSha256 ? { poseAssetSha256: resolved.poseAssetSha256, hubSha256: resolved.poseAssetSha256 } : {}),
        source: partial.source ?? (resolved.poseId ? "hub" : "local"),
        name,
        poseFraming: resolved.framing,
        poseCategory: resolved.poseCategory,
        poseCameraAngle: resolved.cameraAngle,
        poseFocusTarget: resolved.focusTarget,
        posePrompt: resolved.posePrompt,
        poseNotes: resolved.notes,
        tags: Array.isArray(partial.tags) ? partial.tags : [],
        poseTransferMode: resolved.transferMode,
        ...(partial.storageKey ? { storageKey: partial.storageKey } : {}),
        ...(partial.content ? { content: partial.content } : {}),
        ...(partial.mimeType ? { mimeType: partial.mimeType } : {}),
        ...(typeof partial.naturalWidth === "number" ? { naturalWidth: partial.naturalWidth } : {}),
        ...(typeof partial.naturalHeight === "number" ? { naturalHeight: partial.naturalHeight } : {}),
        status: partial.status ?? (partial.storageKey || partial.content || resolved.posePrompt ? "success" : "idle"),
    };

    return {
        id: `pose-card-${nanoid(8)}`,
        type: POSE_CARD_NODE_TYPE,
        title: name,
        position: {
            x: Math.round(center.x - width / 2),
            y: Math.round(center.y - height / 2),
        },
        width,
        height,
        metadata,
    };
}

export function buildPoseCardNodeFromItem(
    item: PoseItem,
    center: Position,
    options?: {
        storageKey?: string;
        previewUrl?: string;
        mimeType?: string;
        transferMode?: PoseTransferMode;
        source?: "hub" | "local";
    },
): CanvasNodeData {
    return buildPoseCardNode(center, {
        poseId: item.id,
        poseAssetId: item.assetId,
        poseAssetSha256: item.assetSha256,
        source: options?.source ?? "hub",
        name: item.name || "动作参考卡",
        poseFraming: item.framing,
        poseCategory: item.poseCategory,
        poseCameraAngle: item.cameraAngle,
        poseFocusTarget: item.focusTarget,
        posePrompt: item.posePrompt,
        poseNotes: item.notes,
        tags: item.tags,
        poseTransferMode: options?.transferMode ?? "visual_and_text",
        storageKey: options?.storageKey,
        content: options?.previewUrl,
        mimeType: options?.mimeType,
        naturalWidth: typeof item.width === "number" ? item.width : undefined,
        naturalHeight: typeof item.height === "number" ? item.height : undefined,
        status: "success",
    });
}

/**
 * 动作参考卡上游提示词构造器：
 * - `includeVisualReference = true`（视觉+文字双锁）：明确绑定动作参考图编号，要求 1:1 复刻骨骼重心/关节/手势/机位，
 *   并写死绝对禁令防止原参考图人脸、发型、服装、鞋款与背景串入成片。
 * - `includeVisualReference = false`（纯姿态文字 / 下游为 Soul 2.0）：仅输出剥离穿搭与背景的纯解剖物理姿态与机位控制词。
 */
export function formatPoseUpstreamPrompt(
    meta: Partial<PoseCardMetadataInput & CanvasNodeMetadata>,
    options?: {
        includeVisualReference?: boolean;
        referenceLabel?: string;
    },
): string {
    const resolved = readPoseMetadataFields(meta);
    const framingLabel = POSE_FRAMING_LABELS[resolved.framing];
    const categoryLabel = POSE_CATEGORY_LABELS[resolved.poseCategory];
    const angleLabel = POSE_CAMERA_ANGLE_LABELS[resolved.cameraAngle];
    const focusLabel = POSE_FOCUS_TARGET_LABELS[resolved.focusTarget];

    const enSkeletonHint = [
        POSE_FRAMING_EN[resolved.framing],
        POSE_CATEGORY_EN[resolved.poseCategory],
        POSE_CAMERA_ANGLE_EN[resolved.cameraAngle],
        POSE_FOCUS_TARGET_EN[resolved.focusTarget],
    ].join(", ");

    const includeVisual = Boolean(options?.includeVisualReference);
    const refLabel = options?.referenceLabel?.trim();

    if (includeVisual) {
        return [
            `【动作与机位精准复刻（严禁串图）】${resolved.name ? `动作卡：${resolved.name}` : ""}`,
            refLabel ? `动作骨架参考图：${refLabel}（仅提取该图的纯人体骨架姿态与机位透视）。` : "请结合附带的动作骨架参考图执行姿态复刻。",
            "核心要求：1:1 精确复刻参考图的骨骼重心分布、脊柱与躯干倾角、双肩与髋部扭转、左右臂肘腕关节位置、手部指节动作、双腿迈步或屈膝站位、头颈朝向与镜头机位透视。",
            `四维动作规格：景别=${framingLabel}｜动作=${categoryLabel}｜机位=${angleLabel}｜焦点=${focusLabel}`,
            `纯解剖学姿态与机位英文描述：${resolved.posePrompt ? `${resolved.posePrompt}; ` : ""}${enSkeletonHint}.`,
            resolved.notes ? `美术动作备注：${resolved.notes}` : "",
            "【硬性隔离禁令】绝对禁止复制该动作参考图的人物五官、发型、肤色、服装、鞋款、配饰、背景与色调；以上主体与场景外观必须完全服从源主图或文本指定。",
        ]
            .filter(Boolean)
            .join("\n");
    }

    return [
        `【纯姿态与机位控制（无原图参考）】${resolved.name ? `动作卡：${resolved.name}` : ""}`,
        `四维动作规格：景别=${framingLabel}｜动作=${categoryLabel}｜机位=${angleLabel}｜焦点=${focusLabel}`,
        `Pure anatomical pose & camera control (subject-agnostic, clothing-agnostic, background-agnostic): ${resolved.posePrompt ? `${resolved.posePrompt}; ` : ""}${enSkeletonHint}.`,
        resolved.notes ? `动作重心备注：${resolved.notes}` : "",
    ]
        .filter(Boolean)
        .join("\n");
}

export type PoseSwapTarget =
    | {
          kind: "node";
          nodeId: string;
          title?: string;
          meta: Partial<CanvasNodeMetadata>;
      }
    | {
          kind: "hub";
          item: PoseItem;
          storageKey?: string;
          previewUrl?: string;
          mimeType?: string;
      };

export type PoseSwapColorLookBinding =
    | {
          kind: "node";
          nodeId: string;
          item?: Partial<ColorLookItem>;
      }
    | {
          kind: "item";
          item: ColorLookItem;
          source: "hub" | "local";
          cubeText?: string;
          sourceStorageKey?: string;
      };

export type BuildPoseSwapOptions = {
    sourceNode: Pick<CanvasNodeData, "id" | "title" | "position" | "width" | "height">;
    poses: PoseSwapTarget[];
    model: string;
    quality?: string;
    size?: string;
    colorLook?: PoseSwapColorLookBinding;
    attachColorGrading?: boolean;
};

export type BuildPoseSwapResult = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    groupId?: string;
    poseCardNodeIds: string[];
    shotNodeIds: string[];
    lookNodeId?: string;
    gradingNodeId?: string;
    focusNodeId: string;
};

/**
 * 基于「源定稿人物/穿搭图片节点」+「1–4 个目标动作」+「可选 Color Look」
 * 在源图右侧铺出严格无重叠的多姿态 Lookbook 换动作工作流（多张自动编组）。
 */
export function buildPoseSwapGraph(options: BuildPoseSwapOptions): BuildPoseSwapResult {
    const {
        sourceNode,
        poses,
        model,
        quality = "high",
        size = "3:4",
        colorLook,
        attachColorGrading = true,
    } = options;

    const selectedPoses = poses.slice(0, 4);
    if (!selectedPoses.length) {
        throw new Error("请至少选择 1 个目标动作");
    }

    const anchorCenterY = Math.round(sourceNode.position.y + sourceNode.height / 2);
    const colGap = 120;
    const rowGap = 64;

    const createdPoseCards: CanvasNodeData[] = [];
    const poseCardIdByIndex: string[] = [];
    const poseMetaByIndex: Array<Partial<CanvasNodeMetadata & PoseCardMetadataInput>> = [];

    for (const target of selectedPoses) {
        if (target.kind === "node") {
            poseCardIdByIndex.push(target.nodeId);
            poseMetaByIndex.push({ name: target.title, ...target.meta });
        } else {
            const node = buildPoseCardNodeFromItem(
                target.item,
                { x: 0, y: 0 },
                {
                    storageKey: target.storageKey,
                    previewUrl: target.previewUrl,
                    mimeType: target.mimeType,
                    transferMode: "visual_and_text",
                    source: "hub",
                },
            );
            createdPoseCards.push(node);
            poseCardIdByIndex.push(node.id);
            poseMetaByIndex.push(node.metadata ?? {});
        }
    }

    let createdLookNode: CanvasNodeData | null = null;
    let lookNodeId: string | undefined;
    if (colorLook?.kind === "item") {
        createdLookNode = buildColorLookNodeFromItem(colorLook.item, { x: 0, y: 0 }, {
            source: colorLook.source,
            cubeText: colorLook.cubeText,
            sourceStorageKey: colorLook.sourceStorageKey,
        });
        lookNodeId = createdLookNode.id;
    } else if (colorLook?.kind === "node") {
        lookNodeId = colorLook.nodeId;
    }

    // 第 1 列：本次新建的 Pose 参考卡 + 可选新建 Color Look 卡
    const col1Nodes: CanvasNodeData[] = [
        ...createdPoseCards,
        ...(createdLookNode ? [createdLookNode] : []),
    ];
    const col1X = Math.round(sourceNode.position.x + sourceNode.width + colGap);
    let col1MaxWidth = 0;
    if (col1Nodes.length) {
        col1MaxWidth = Math.max(...col1Nodes.map((n) => n.width));
        const col1TotalHeight =
            col1Nodes.reduce((sum, n) => sum + n.height, 0) +
            Math.max(0, col1Nodes.length - 1) * rowGap;
        const col1CenterX = Math.round(col1X + col1MaxWidth / 2);
        let cursorY = Math.round(anchorCenterY - col1TotalHeight / 2);
        for (const node of col1Nodes) {
            node.position = {
                x: Math.round(col1CenterX - node.width / 2),
                y: cursorY,
            };
            cursorY += node.height + rowGap;
        }
    }

    // 第 2 列：1–4 个换动作生图节点
    const imgSpec = NODE_SPECS[CanvasNodeType.Image];
    const sized = nodeSizeFromRatio(size, imgSpec.width, imgSpec.height);
    const shotWidth = sized?.width ?? imgSpec.width;
    const shotHeight = sized?.height ?? imgSpec.height;
    const col2X = col1Nodes.length ? col1X + col1MaxWidth + colGap : col1X;
    const col2TotalHeight =
        selectedPoses.length * shotHeight + Math.max(0, selectedPoses.length - 1) * rowGap;

    let shotCursorY = Math.round(anchorCenterY - col2TotalHeight / 2);
    const shotNodes: CanvasNodeData[] = selectedPoses.map((_, index) => {
        const y = shotCursorY;
        shotCursorY += shotHeight + rowGap;
        const poseMeta = poseMetaByIndex[index] ?? {};
        const poseTitle = String(poseMeta.name || "").trim() || `动作 ${index + 1}`;
        const dimSummary = formatPoseDimensionSummary(poseMeta);
        const prompt = [
            "Commercial fashion Lookbook pose swap.",
            "Strict identity & product lock: keep the exact person (face, facial features, skin tone, hairstyle), full outfit (garment silhouette, fabric texture, prints, seams, buttons/zippers), and footwear (last shape, sole tread, brand LOGO) from 图片1 unchanged.",
            `Target pose (${dimSummary}): replicate the exact skeletal posture, limb placement, hand gesture, and camera perspective specified by the connected Pose Card.`,
            "Anti-contamination rule: never copy any face, hair, clothing, shoes, accessories, or background from the pose reference image.",
            lookNodeId ? "Follow the lighting direction and color mood of the connected Color Look card." : "",
        ]
            .filter(Boolean)
            .join(" ");

        return {
            id: `image-${nanoid(8)}`,
            type: CanvasNodeType.Image,
            title: `${index + 1}. ${poseTitle}`,
            position: {
                x: col2X,
                y,
            },
            width: shotWidth,
            height: shotHeight,
            metadata: {
                ...imgSpec.metadata,
                status: "idle",
                ...(model ? { model } : {}),
                size,
                quality,
                count: 1,
                prompt,
                composerContent: prompt,
            },
        };
    });

    // 第 3 列：可选统一 ColorGrading 节点
    let gradingNode: CanvasNodeData | null = null;
    if (lookNodeId && attachColorGrading) {
        const lookItem = colorLook?.item;
        const col3X = col2X + shotWidth + 140;
        const gradingCenter: Position = {
            x: Math.round(col3X + COLOR_GRADING_DEFAULT_SIZE.width / 2),
            y: anchorCenterY,
        };
        gradingNode = buildColorGradingNode(gradingCenter, {
            selectedLookId: lookItem?.id,
            selectedLookSource: colorLook?.kind === "item" ? colorLook.source : "hub",
            intensity: Math.round(((lookItem?.defaultIntensity ?? 0.85) as number) * 100),
            skinProtection: Math.round(((lookItem?.defaultSkinProtection ?? 0.7) as number) * 100),
            subjectProtection: Math.round(((lookItem?.defaultSubjectProtection ?? 0.65) as number) * 100),
            title: `${sourceNode.title || "Lookbook"} · 统一调色`,
        });
    }

    const childNodes: CanvasNodeData[] = [
        ...col1Nodes,
        ...shotNodes,
        ...(gradingNode ? [gradingNode] : []),
    ];

    const edges: Array<[fromNodeId: string, toNodeId: string]> = [];
    shotNodes.forEach((shot, index) => {
        // 先连源人物/穿搭图（成为 图片1），再连动作卡（成为 图片2），最后可选连 Color Look
        edges.push([sourceNode.id, shot.id]);
        edges.push([poseCardIdByIndex[index], shot.id]);
        if (lookNodeId) {
            edges.push([lookNodeId, shot.id]);
        }
    });

    if (gradingNode && lookNodeId) {
        edges.push([lookNodeId, gradingNode.id]);
        for (const shot of shotNodes) {
            edges.push([shot.id, gradingNode.id]);
        }
    }

    const connections: CanvasConnection[] = edges.map(([fromNodeId, toNodeId]) => ({
        id: `edge-${nanoid(8)}`,
        fromNodeId,
        toNodeId,
    }));

    let groupId: string | undefined;
    let finalNodes = childNodes;
    if (shotNodes.length > 1) {
        groupId = `group-${nanoid(8)}`;
        const pad = 28;
        const minX = Math.min(...childNodes.map((n) => n.position.x));
        const minY = Math.min(...childNodes.map((n) => n.position.y));
        const maxX = Math.max(...childNodes.map((n) => n.position.x + n.width));
        const maxY = Math.max(...childNodes.map((n) => n.position.y + n.height));
        const groupNode: CanvasNodeData = {
            id: groupId,
            type: CanvasNodeType.Group,
            title: `换动作 Lookbook · ${sourceNode.title?.trim() || "多姿态套图"}`,
            position: { x: minX - pad, y: minY - pad },
            width: maxX - minX + pad * 2,
            height: maxY - minY + pad * 2,
            metadata: { status: "idle" },
        };
        finalNodes = [
            groupNode,
            ...childNodes.map((n) => ({ ...n, metadata: { ...n.metadata, groupId } })),
        ];
    }

    return {
        nodes: finalNodes,
        connections,
        ...(groupId ? { groupId } : {}),
        poseCardNodeIds: poseCardIdByIndex,
        shotNodeIds: shotNodes.map((n) => n.id),
        ...(lookNodeId ? { lookNodeId } : {}),
        ...(gradingNode ? { gradingNodeId: gradingNode.id } : {}),
        focusNodeId: shotNodes[0].id,
    };
}
