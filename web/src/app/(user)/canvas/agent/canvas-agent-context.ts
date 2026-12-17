import { isGlmTtsModel } from "@/lib/audio-generation";
import { isGrok2APITtsConfig } from "@/lib/grok-tts";
import { isGeminiConfig, isGeminiTtsModel } from "@/lib/gemini";
import { findClothingEditTarget, findPhotoBaseTarget, findProductEditTarget } from "@/lib/soul-outfit";
import { resolveVisionModelConfig } from "@/services/api/canvas-image-inspect";
import { type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasAgentState, type CanvasConnection, type CanvasCropSource, type CanvasNodeData, type CanvasNodeQaVerdict, type ViewportTransform } from "../types";

export type CanvasAgentContextNode = {
    id: string;
    type: CanvasNodeType;
    title: string;
    bounds?: { x: number; y: number; w: number; h: number };
    inViewport?: boolean;
    pinned?: boolean;
    qaVerdict?: CanvasNodeQaVerdict;
    hasColorGrade?: boolean;
    cropSource?: CanvasCropSource;
    visualSummary?: string;
    assetType?: string;
    text?: string;
    mediaUrl?: string;
    hasMedia?: boolean;
    status?: string;
    prompt?: string;
    model?: string;
    size?: string;
    seconds?: string;
    generateAudio?: string;
    taskId?: string;
    error?: string;
    groupId?: string;
};

export type CanvasAgentContextMemory = {
    category: string;
    title: string;
    content: string;
};

export type CanvasAgentContextBrandKit = {
    name: string;
    summary?: string;
    palette?: string[];
    tone?: string;
    logoNotes?: string;
    forbidden?: string;
};

export type CanvasAgentContextSoulId = {
    id: string;
    name: string;
    status: string;
};

export type CanvasAgentContextAssetLibrary = {
    totalImages: number;
    withPromptCount: number;
    categories: string[];
    tags: string[];
};

export type CanvasAgentContext = {
    project: {
        id: string;
        title: string;
        nodeCount: number;
        connectionCount: number;
    };
    agentState: CanvasAgentState;
    userMemories?: CanvasAgentContextMemory[];
    brandKit?: CanvasAgentContextBrandKit;
    soulIds?: CanvasAgentContextSoulId[];
    assetLibrary?: CanvasAgentContextAssetLibrary;
    selectedNodeIds: string[];
    viewport?: { x: number; y: number; width: number; height: number; zoom: number };
    nodes: CanvasAgentContextNode[];
    connections: CanvasConnection[];
    generation: {
        autoGenerateMedia: boolean;
        textModel: string;
        imageModel: string;
        videoModel: string;
        audioModel: string;
        imageQuality: string;
        imageSize: string;
        videoQuality: string;
        videoSize: string;
        imageCount: string;
        videoSeconds: string;
        videoGenerateAudio: string;
        audioVoice: string;
        audioLanguage: string;
        audioFormat: string;
        audioSpeed: string;
        availableRoles?: {
            photoBase?: string;
            productEdit?: string;
            clothingEdit?: string;
            vision?: string;
        };
    };
    tasks: Array<{
        nodeId: string;
        type: CanvasNodeType;
        status: string;
        taskId: string;
        progress?: number;
        error?: string;
    }>;
};

type BuildCanvasAgentContextInput = {
    projectId: string;
    projectTitle: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    selectedNodeIds: Iterable<string>;
    viewport?: ViewportTransform;
    viewportSize?: { width: number; height: number };
    config: AiConfig;
    autoGenerateMedia: boolean;
    agentState: CanvasAgentState;
    userMemories?: CanvasAgentContextMemory[];
    brandKit?: CanvasAgentContextBrandKit;
    soulIds?: CanvasAgentContextSoulId[];
    assetLibrary?: CanvasAgentContextAssetLibrary;
    visionModel?: string;
    visionChannelId?: string;
};

const MAX_CONTEXT_NODES = 120;
const MAX_TEXT_LENGTH = 4000;

export function buildCanvasAgentContext(input: BuildCanvasAgentContextInput): CanvasAgentContext {
    const selectedNodeIds = Array.from(input.selectedNodeIds);
    const prioritizedIds = new Set<string>([
        ...selectedNodeIds,
        ...input.agentState.approvedNodeIds,
        ...input.agentState.referenceNodeIds,
    ]);
    input.connections.forEach((connection) => {
        if (prioritizedIds.has(connection.fromNodeId) || prioritizedIds.has(connection.toNodeId)) {
            prioritizedIds.add(connection.fromNodeId);
            prioritizedIds.add(connection.toNodeId);
        }
    });
    input.nodes.forEach((node) => {
        if (node.metadata?.status === "loading" || node.metadata?.status === "error") prioritizedIds.add(node.id);
    });

    const orderedNodes = [
        ...input.nodes.filter((node) => prioritizedIds.has(node.id)),
        ...input.nodes.filter((node) => !prioritizedIds.has(node.id)),
    ].slice(0, MAX_CONTEXT_NODES);
    const includedIds = new Set(orderedNodes.map((node) => node.id));
    const videoModel = input.config.videoModel || input.config.model;
    const audioModel = input.config.audioModel;
    const audioConfig = { ...input.config, model: audioModel, activeChannelId: input.config.audioChannelId || input.config.activeChannelId };
    const grokTts = isGrok2APITtsConfig(audioConfig, audioModel);

    const viewportRect = input.viewport && input.viewportSize
        ? (() => {
            const zoom = Math.max(0.05, input.viewport.k || 1);
            return {
                x: Math.round(-input.viewport.x / zoom) || 0,
                y: Math.round(-input.viewport.y / zoom) || 0,
                width: Math.round(input.viewportSize.width / zoom),
                height: Math.round(input.viewportSize.height / zoom),
                zoom: Number(zoom.toFixed(2)),
            };
        })()
        : undefined;

    const photoBaseModel = findPhotoBaseTarget(input.config)?.model || "";
    const productEditModel = findProductEditTarget(input.config)?.model || "";
    const clothingEditModel = findClothingEditTarget(input.config)?.model || "";
    const visionTarget = resolveVisionModelConfig(input.config, input.visionModel, input.visionChannelId);
    const availableRoles = {
        ...(photoBaseModel ? { photoBase: photoBaseModel } : {}),
        ...(productEditModel ? { productEdit: productEditModel } : {}),
        ...(clothingEditModel ? { clothingEdit: clothingEditModel } : {}),
        ...(visionTarget?.model ? { vision: visionTarget.model } : {}),
    };

    return {
        project: {
            id: input.projectId,
            title: input.projectTitle,
            nodeCount: input.nodes.length,
            connectionCount: input.connections.length,
        },
        agentState: input.agentState,
        ...(input.userMemories?.length ? { userMemories: input.userMemories.slice(0, 20) } : {}),
        ...(input.brandKit ? { brandKit: input.brandKit } : {}),
        ...(input.soulIds?.length ? { soulIds: input.soulIds.slice(0, 20) } : {}),
        ...(input.assetLibrary && input.assetLibrary.totalImages > 0 ? { assetLibrary: input.assetLibrary } : {}),
        selectedNodeIds,
        ...(viewportRect ? { viewport: viewportRect } : {}),
        nodes: orderedNodes.map((node) => summarizeNode(node, viewportRect)),
        connections: input.connections.filter((connection) => includedIds.has(connection.fromNodeId) && includedIds.has(connection.toNodeId)),
        generation: {
            autoGenerateMedia: input.autoGenerateMedia,
            textModel: input.config.textModel || input.config.model,
            imageModel: input.config.imageModel || input.config.model,
            videoModel,
            audioModel,
            imageQuality: input.config.quality,
            imageSize: input.config.size,
            videoQuality: input.config.vquality,
            videoSize: input.config.videoSize,
            imageCount: input.config.canvasImageCount || input.config.count,
            videoSeconds: input.config.videoSeconds,
            videoGenerateAudio: input.config.videoGenerateAudio,
            audioVoice: isGeminiTtsModel(audioModel) && isGeminiConfig(audioConfig, audioModel) ? input.config.geminiTtsVoice : isGlmTtsModel(audioModel) ? input.config.glmTtsVoice : grokTts ? input.config.grokTtsVoice : input.config.audioVoice,
            audioLanguage: grokTts ? input.config.grokTtsLanguage : "",
            audioFormat: isGlmTtsModel(audioModel) ? input.config.glmTtsFormat : grokTts ? input.config.grokTtsFormat : input.config.audioFormat,
            audioSpeed: isGlmTtsModel(audioModel) ? input.config.glmTtsSpeed : grokTts ? input.config.grokTtsSpeed : input.config.audioSpeed,
            ...(Object.keys(availableRoles).length ? { availableRoles } : {}),
        },
        tasks: orderedNodes.flatMap((node) => {
            const taskId = mediaTaskId(node);
            if (!taskId) return [];
            return [
                {
                    nodeId: node.id,
                    type: node.type,
                    status: node.metadata?.status || "idle",
                    taskId,
                    progress: node.metadata?.progress,
                    error: node.metadata?.errorDetails,
                },
            ];
        }),
    };
}

export function serializeCanvasAgentContext(context: CanvasAgentContext) {
    return JSON.stringify(context);
}

function summarizeNode(node: CanvasNodeData, viewport?: { x: number; y: number; width: number; height: number }): CanvasAgentContextNode {
    const content = node.metadata?.content || "";
    const isText = node.type === CanvasNodeType.Text;
    const mediaUrl = !isText && content && !content.startsWith("data:") ? content : undefined;
    const bounds = {
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
        w: Math.round(node.width),
        h: Math.round(node.height),
    };
    const inViewport = viewport
        ? bounds.x + bounds.w >= viewport.x && bounds.x <= viewport.x + viewport.width && bounds.y + bounds.h >= viewport.y && bounds.y <= viewport.y + viewport.height
        : undefined;
    return {
        id: node.id,
        type: node.type,
        title: node.title,
        bounds,
        ...(inViewport !== undefined ? { inViewport } : {}),
        ...(node.metadata?.pinned ? { pinned: true } : {}),
        ...(node.metadata?.qaReview?.verdict ? { qaVerdict: node.metadata.qaReview.verdict } : {}),
        ...(node.metadata?.colorGrade?.enabled ? { hasColorGrade: true } : {}),
        ...(node.metadata?.cropSource ? { cropSource: node.metadata.cropSource } : {}),
        ...(node.metadata?.visualSummary?.summary ? { visualSummary: node.metadata.visualSummary.summary } : {}),
        ...(node.metadata?.visualSummary?.assetType ? { assetType: node.metadata.visualSummary.assetType } : {}),
        text: isText && content ? content.slice(0, MAX_TEXT_LENGTH) : undefined,
        mediaUrl,
        hasMedia: !isText ? Boolean(content) : undefined,
        status: node.metadata?.status,
        prompt: node.metadata?.prompt?.slice(0, MAX_TEXT_LENGTH),
        model: node.metadata?.model,
        size: node.metadata?.size,
        seconds: node.metadata?.seconds,
        generateAudio: node.metadata?.generateAudio,
        taskId: mediaTaskId(node) || undefined,
        error: node.metadata?.errorDetails,
        groupId: node.metadata?.groupId,
    };
}

function mediaTaskId(node: CanvasNodeData) {
    if (node.type === CanvasNodeType.Video) return node.metadata?.videoTaskId || "";
    if (node.type === CanvasNodeType.Audio) return node.metadata?.audioTaskId || "";
    if (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama) return node.metadata?.imageTaskId || "";
    return "";
}
