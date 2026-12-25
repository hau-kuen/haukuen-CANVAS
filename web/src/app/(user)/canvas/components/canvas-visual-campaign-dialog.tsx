"use client";

import { useEffect, useMemo, useState } from "react";
import { App, Button, Modal } from "antd";
import { Check, Image as ImageIcon, Layers, LoaderCircle, Palette, Sparkles, Sun, WandSparkles } from "lucide-react";
import { nanoid } from "nanoid";
import { canvasThemes } from "@/lib/canvas-theme";
import {
    PALETTE_ROLE_LABELS,
    blobToDataUrl,
    buildLocalColorLookItem,
    extractColorLookFromImageBlob,
    readCanvasImageBlob,
} from "@/lib/color-look/canvas-color-look";
import { buildColorLookNodeFromItem, COLOR_LOOK_DEFAULT_SIZE } from "@/lib/color-look/color-look-nodes";
import type { ColorLookItem, ExtractedColorLook } from "@/lib/color-look/cube-lut";
import { isSoulImageModel } from "@/lib/soul-outfit";
import { createAssetHubColorLook, ensureAssetHubStatus } from "@/services/api/asset-hub";
import { useColorLookStore } from "@/stores/use-color-look-store";
import { selectableModelsByCapability, useEffectiveConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import type { CanvasConnection, CanvasNodeData, Position } from "../types";
import {
    CAMPAIGN_SHOT_PRESETS,
    analyzeReferenceVisualBlueprint,
    buildCampaignExtensionNodes,
    buildFallbackVisualBlueprint,
    type CampaignShotId,
    type VisualDirectionBlueprint,
} from "../utils/canvas-visual-campaign";

export type CanvasVisualCampaignDialogProps = {
    open: boolean;
    node: CanvasNodeData | null;
    onClose: () => void;
    onCreatedNodes: (payload: {
        nodes: CanvasNodeData[];
        connections: CanvasConnection[];
        focusNodeId: string;
        toastMessage: string;
    }) => void;
};

const DEFAULT_SHOT_IDS: CampaignShotId[] = CAMPAIGN_SHOT_PRESETS
    .filter((item) => item.defaultSelected)
    .map((item) => item.id);

function isNanoBananaModel(model: string) {
    return model.toLowerCase().includes("nano-banana") || model.toLowerCase().includes("nanobanana");
}

function pickPreferredImageModel(models: string[], predicate: (m: string) => boolean, fallback: string) {
    return models.find((m) => predicate(m)) || fallback;
}

export function CanvasVisualCampaignDialog({
    open,
    node,
    onClose,
    onCreatedNodes,
}: CanvasVisualCampaignDialogProps) {
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const token = useUserStore((state) => state.token);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    const imageModels = useMemo(() => selectableModelsByCapability(config, "image"), [config]);
    const defaultModel = useMemo(
        () =>
            pickPreferredImageModel(imageModels, isSoulImageModel, "") ||
            pickPreferredImageModel(imageModels, isNanoBananaModel, "") ||
            config.imageModel ||
            config.model ||
            "",
        [config.imageModel, config.model, imageModels],
    );

    const [extracted, setExtracted] = useState<ExtractedColorLook | null>(null);
    const [extractError, setExtractError] = useState("");
    const [extractingLook, setExtractingLook] = useState(false);
    const [analyzingAi, setAnalyzingAi] = useState(false);
    const [blueprint, setBlueprint] = useState<VisualDirectionBlueprint>(() => buildFallbackVisualBlueprint());
    const [selectedShots, setSelectedShots] = useState<CampaignShotId[]>(DEFAULT_SHOT_IDS);
    const [subjectOverride, setSubjectOverride] = useState("");
    const [selectedModel, setSelectedModel] = useState(defaultModel);
    const [hubOnline, setHubOnline] = useState(false);
    const [saveToHub, setSaveToHub] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    const storageKey = node?.metadata?.storageKey;
    const url = node?.metadata?.content;

    useEffect(() => {
        if (!open || !node) return;
        const baseTitle = node.title?.trim() ? `${node.title.trim()} · 基因` : "参考图视觉基因";
        setExtracted(null);
        setExtractError("");
        setBlueprint(buildFallbackVisualBlueprint(undefined, baseTitle));
        setSelectedShots(DEFAULT_SHOT_IDS);
        setSubjectOverride("");
        setSelectedModel(defaultModel);
        setSubmitting(false);
        setAnalyzingAi(false);

        const controller = new AbortController();
        if (token) {
            void ensureAssetHubStatus(token)
                .then((status) => {
                    if (controller.signal.aborted) return;
                    const online = Boolean(status.enabled && status.online);
                    setHubOnline(online);
                    setSaveToHub(online);
                })
                .catch(() => {
                    if (!controller.signal.aborted) {
                        setHubOnline(false);
                        setSaveToHub(false);
                    }
                });
        } else {
            setHubOnline(false);
            setSaveToHub(false);
        }

        if (storageKey || url) {
            setExtractingLook(true);
            void readCanvasImageBlob(storageKey, url, { signal: controller.signal })
                .then((blob) => extractColorLookFromImageBlob(blob, { name: baseTitle }))
                .then((result) => {
                    if (controller.signal.aborted) return;
                    setExtracted(result);
                    setBlueprint(buildFallbackVisualBlueprint(result, baseTitle));
                })
                .catch((error) => {
                    if (!controller.signal.aborted) {
                        setExtractError(error instanceof Error ? error.message : "提取色盘失败");
                    }
                })
                .finally(() => {
                    if (!controller.signal.aborted) setExtractingLook(false);
                });
        }

        return () => controller.abort();
    }, [open, node, storageKey, url, defaultModel, token]);

    const activeModel = selectedModel || defaultModel;

    const updateBlueprint = (patch: Partial<VisualDirectionBlueprint>) => {
        setBlueprint((prev) => ({ ...prev, ...patch }));
    };

    const toggleShot = (id: CampaignShotId) => {
        setSelectedShots((prev) =>
            prev.includes(id)
                ? prev.length > 1
                    ? prev.filter((item) => item !== id)
                    : prev
                : [...prev, id],
        );
    };

    const handleAnalyzeWithAi = async () => {
        if (analyzingAi || (!storageKey && !url)) return;
        setAnalyzingAi(true);
        try {
            const blob = await readCanvasImageBlob(storageKey, url);
            const dataUrl = await blobToDataUrl(blob);
            const result = await analyzeReferenceVisualBlueprint(dataUrl);
            setBlueprint(result);
            message.success("已完成 AI 视觉基因拆解与去主体光影提纯");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "AI 视觉基因拆解失败");
        } finally {
            setAnalyzingAi(false);
        }
    };

    const persistColorLook = async (): Promise<{
        item: ColorLookItem;
        source: "hub" | "local";
        cubeText: string;
    }> => {
        if (!extracted) {
            throw new Error("尚未完成参考图 5 色与 33³ LUT 提取，请稍候");
        }
        const lookName = blueprint.title.trim() || node?.title?.trim() || "视觉色调卡";
        const mergedExtracted: ExtractedColorLook = {
            ...extracted,
            recommendedLighting: blueprint.recommendedLighting.trim() || extracted.recommendedLighting,
            lightingKeywords: blueprint.lightingKeywords.trim() || extracted.lightingKeywords,
            promptFragment: blueprint.promptFragment.trim() || extracted.promptFragment,
        };

        if (saveToHub && hubOnline && token) {
            try {
                const created = await createAssetHubColorLook(
                    {
                        name: lookName,
                        category: "Campaign 基因",
                        description: blueprint.styleAnchors,
                        palette: mergedExtracted.palette,
                        promptFragment: mergedExtracted.promptFragment,
                        recommendedLighting: mergedExtracted.recommendedLighting,
                        lightingKeywords: mergedExtracted.lightingKeywords,
                        lutSize: mergedExtracted.lut.size,
                        lutSource: "auto_oklab",
                        cubeText: mergedExtracted.cubeText,
                        defaultIntensity: 0.85,
                        defaultSkinProtection: 0.7,
                        defaultSubjectProtection: 0.65,
                        tags: ["campaign", "editorial"],
                    },
                    undefined,
                    token,
                );
                return { item: created, source: "hub", cubeText: mergedExtracted.cubeText };
            } catch {
                // 团队图库写入失败时降级到本地色卡库，避免阻塞画布延展
            }
        }

        const localItem = useColorLookStore.getState().addLocalLook(
            buildLocalColorLookItem(mergedExtracted, {
                name: lookName,
                category: "Campaign 基因",
                sourceAssetName: node?.title || "",
            }),
            mergedExtracted.cubeText,
        );
        return { item: localItem, source: "local", cubeText: mergedExtracted.cubeText };
    };

    const handleCreateLookOnly = async () => {
        if (!node || !extracted || submitting) return;
        setSubmitting(true);
        try {
            const persisted = await persistColorLook();
            const center: Position = {
                x: Math.round(node.position.x + node.width + 120 + COLOR_LOOK_DEFAULT_SIZE.width / 2),
                y: Math.round(node.position.y + node.height / 2),
            };
            const lookNode = buildColorLookNodeFromItem(persisted.item, center, {
                source: persisted.source,
                cubeText: persisted.cubeText,
                sourceStorageKey: storageKey,
            });
            const conn: CanvasConnection = {
                id: `edge-${nanoid(8)}`,
                fromNodeId: node.id,
                toNodeId: lookNode.id,
            };
            onCreatedNodes({
                nodes: [lookNode],
                connections: [conn],
                focusNodeId: lookNode.id,
                toastMessage:
                    persisted.source === "hub"
                        ? "已沉淀到团队图库并放置 Color Look 卡片"
                        : "已保存到本地色卡库并放置 Color Look 卡片",
            });
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "创建 Color Look 卡片失败");
        } finally {
            setSubmitting(false);
        }
    };

    const handleBuildCampaignFlow = async () => {
        if (!node || !extracted || submitting) return;
        setSubmitting(true);
        try {
            const persisted = await persistColorLook();
            const result = buildCampaignExtensionNodes({
                sourceNode: node,
                blueprint,
                extractedLook: {
                    item: persisted.item,
                    source: persisted.source,
                    cubeText: persisted.cubeText,
                    sourceStorageKey: storageKey,
                },
                selectedShots,
                subjectOverride,
                model: activeModel,
                quality: config.quality || "high",
            });
            onCreatedNodes({
                nodes: result.nodes,
                connections: result.connections,
                focusNodeId: result.focusNodeId,
                toastMessage: `已铺出 ${result.shotNodeIds.length} 个镜位 Campaign 延展流并接入统一 LUT 调色`,
            });
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "生成 Campaign 延展流失败");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal
            open={open}
            title={(
                <div className="flex flex-col gap-0.5">
                    <span>参考图视觉基因拆解 &amp; Campaign 延展</span>
                    <span className="text-xs font-normal opacity-60">
                        秒级提取 5 色色盘与 33³ OKLab LUT，剥离人物主体后延展同视觉基因多镜位并接入统一非破坏性调色
                    </span>
                </div>
            )}
            onCancel={onClose}
            width={920}
            centered
            destroyOnHidden
            footer={
                <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button onClick={onClose}>取消</Button>
                    <Button
                        disabled={submitting || !extracted || !node}
                        onClick={() => void handleCreateLookOnly()}
                        icon={<Palette className="size-3.5" />}
                    >
                        仅创建 Color Look 卡
                    </Button>
                    <Button
                        type="primary"
                        loading={submitting}
                        disabled={!extracted || !node}
                        onClick={() => void handleBuildCampaignFlow()}
                        icon={<WandSparkles className="size-3.5" />}
                    >
                        一键铺出 Campaign 延展流
                    </Button>
                </div>
            }
        >
            <div className="mt-2 grid grid-cols-1 gap-4 text-sm md:grid-cols-[290px_1fr]" style={{ color: theme.node.text }}>
                {/* 左侧：参考图 + 秒级色盘 + AI 深度拆解 */}
                <div className="flex flex-col gap-2.5">
                    <div
                        className="flex h-[240px] w-full items-center justify-center overflow-hidden rounded-xl border"
                        style={{ borderColor: theme.node.stroke, background: theme.node.panel }}
                    >
                        {url ? (
                            <img src={url} alt={node?.title || "参考图"} className="max-h-full max-w-full object-contain" />
                        ) : (
                            <ImageIcon className="size-8 opacity-35" />
                        )}
                    </div>

                    <div className="rounded-xl border p-2.5" style={{ borderColor: theme.node.stroke, background: theme.node.panel }}>
                        <div className="mb-2 flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1 font-medium">
                                <Palette className="size-3.5" />
                                5 色色盘与 33³ LUT
                            </span>
                            {extractingLook ? (
                                <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: theme.node.muted }}>
                                    <LoaderCircle className="size-3 animate-spin" />
                                    提取中…
                                </span>
                            ) : extracted ? (
                                <span className="rounded border px-1.5 py-0.5 text-[10px]" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>
                                    {extracted.lut.size}³ OKLab
                                </span>
                            ) : null}
                        </div>

                        {extracted ? (
                            <div className="space-y-2">
                                <div className="flex h-6 w-full overflow-hidden rounded-lg border" style={{ borderColor: theme.node.stroke }}>
                                    {extracted.palette.map((entry, idx) => (
                                        <div
                                            key={`${entry.role}-${idx}`}
                                            className="h-full"
                                            style={{ backgroundColor: entry.hex, flexGrow: Math.max(0.14, entry.weight || 0.2) }}
                                            title={`${PALETTE_ROLE_LABELS[entry.role] || entry.role} · ${entry.hex.toUpperCase()} (${Math.round(entry.weight * 100)}%)`}
                                        />
                                    ))}
                                </div>
                                <div className="flex flex-wrap gap-1">
                                    {extracted.palette.map((entry, idx) => (
                                        <span
                                            key={`chip-${entry.role}-${idx}`}
                                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]"
                                            style={{ color: theme.node.muted }}
                                        >
                                            <span className="size-2 rounded-full" style={{ backgroundColor: entry.hex }} />
                                            {PALETTE_ROLE_LABELS[entry.role] || entry.role}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            <div className="py-2 text-xs" style={{ color: theme.node.muted }}>
                                {extractError || "等待读取参考图像素…"}
                            </div>
                        )}
                    </div>

                    <Button
                        block
                        loading={analyzingAi}
                        disabled={!storageKey && !url}
                        onClick={() => void handleAnalyzeWithAi()}
                        icon={<Sparkles className="size-3.5" />}
                    >
                        {analyzingAi ? "正在 AI 拆解视觉基因…" : "AI 深度拆解视觉基因"}
                    </Button>

                    <div className="rounded-xl border p-2.5 text-[11px] leading-4" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>
                        <div className="mb-1 font-medium" style={{ color: theme.node.text }}>
                            去 AI 塑料感 &amp; 镜头颗粒锚点
                        </div>
                        <div>{blueprint.antiPlasticAnchors}</div>
                        <div className="mt-1 opacity-85">{blueprint.cameraAndGrain}</div>
                    </div>
                </div>

                {/* 右侧：视觉基因编辑 + 镜位多选 + 模型/存库配置 */}
                <div className="flex min-w-0 flex-col gap-2.5">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="flex flex-col gap-1 text-xs">
                            <span style={{ color: theme.node.muted }}>视觉方向标题</span>
                            <input
                                type="text"
                                value={blueprint.title}
                                onChange={(e) => updateBlueprint({ title: e.target.value })}
                                placeholder="例如：硬闪冷调银盐工业风"
                                className="h-8 rounded-lg border bg-transparent px-2.5 text-xs outline-none"
                                style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                            />
                        </label>
                        <label className="flex flex-col gap-1 text-xs">
                            <span className="inline-flex items-center gap-1" style={{ color: theme.node.muted }}>
                                <Sun className="size-3" />
                                光型前提（决定色调是否成立）
                            </span>
                            <input
                                type="text"
                                value={blueprint.recommendedLighting}
                                onChange={(e) => updateBlueprint({ recommendedLighting: e.target.value })}
                                placeholder="正面硬直闪 / 侧逆暖阳"
                                className="h-8 rounded-lg border bg-transparent px-2.5 text-xs outline-none"
                                style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                            />
                        </label>
                    </div>

                    <label className="flex flex-col gap-1 text-xs">
                        <span style={{ color: theme.node.muted }}>
                            去主体纯光影与色盘语义（挂载到 Color Look 上游，严禁包含原图人物/单品）
                        </span>
                        <textarea
                            rows={2}
                            value={blueprint.promptFragment}
                            onChange={(e) => updateBlueprint({ promptFragment: e.target.value })}
                            className="thin-scrollbar w-full resize-none rounded-lg border bg-transparent px-2.5 py-1.5 text-xs leading-4 outline-none"
                            style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                        />
                    </label>

                    <label className="flex flex-col gap-1 text-xs">
                        <span style={{ color: theme.node.muted }}>替换主体 / 品牌单品（可选，留空沿用参考图调性）</span>
                        <input
                            type="text"
                            value={subjectOverride}
                            onChange={(e) => setSubjectOverride(e.target.value)}
                            placeholder="例如：换成银灰网面复古跑鞋 / 换成深灰机能夹克与做旧牛仔裤"
                            className="h-8 rounded-lg border bg-transparent px-2.5 text-xs outline-none"
                            style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                        />
                    </label>

                    <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1 font-medium" style={{ color: theme.node.muted }}>
                                <Layers className="size-3.5" />
                                Campaign 延展镜位（已选 {selectedShots.length} / {CAMPAIGN_SHOT_PRESETS.length}）
                            </span>
                            <span className="text-[11px]" style={{ color: theme.node.faint }}>
                                不直连原图防构图污染，出片后全部接入同一 LUT 统色
                            </span>
                        </div>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {CAMPAIGN_SHOT_PRESETS.map((preset) => {
                                const active = selectedShots.includes(preset.id);
                                return (
                                    <button
                                        key={preset.id}
                                        type="button"
                                        onClick={() => toggleShot(preset.id)}
                                        className="flex flex-col gap-1 rounded-xl border p-2 text-left transition-colors"
                                        style={{
                                            borderColor: active ? theme.node.activeStroke : theme.node.stroke,
                                            background: active ? theme.toolbar.activeBg : "transparent",
                                            color: active ? theme.toolbar.activeText : theme.node.text,
                                        }}
                                    >
                                        <div className="flex items-center justify-between gap-1.5">
                                            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                                                <span
                                                    className="inline-flex size-4 items-center justify-center rounded border"
                                                    style={{
                                                        borderColor: active ? theme.node.activeStroke : theme.node.stroke,
                                                    }}
                                                >
                                                    {active ? <Check className="size-3" /> : null}
                                                </span>
                                                {preset.label}
                                            </span>
                                            <span
                                                className="shrink-0 rounded border px-1.5 py-0.5 text-[10px]"
                                                style={{ borderColor: theme.node.stroke }}
                                            >
                                                {preset.badge}
                                            </span>
                                        </div>
                                        <div className="line-clamp-1 pl-5 text-[11px] opacity-80">
                                            {preset.description}
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                        style={{ borderColor: theme.node.stroke, color: theme.node.muted }}
                    >
                        <div className="flex min-w-0 items-center gap-2">
                            <span>生图模型：</span>
                            {imageModels.length ? (
                                <select
                                    aria-label="选择 Campaign 延展生图模型"
                                    value={activeModel}
                                    onChange={(e) => setSelectedModel(e.target.value)}
                                    className="h-7 max-w-[230px] rounded border px-2 text-xs outline-none"
                                    style={{ borderColor: theme.node.stroke, background: theme.toolbar.panel, color: theme.node.text }}
                                >
                                    {imageModels.map((m) => (
                                        <option key={m} value={m}>
                                            {m}
                                        </option>
                                    ))}
                                </select>
                            ) : (
                                <span className="truncate">{activeModel || "未配置生图模型"}</span>
                            )}
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
                            <input
                                type="checkbox"
                                checked={saveToHub}
                                disabled={!hubOnline}
                                onChange={(e) => setSaveToHub(e.target.checked)}
                                style={{ accentColor: theme.node.activeStroke }}
                            />
                            <span>
                                {hubOnline ? "同时将提取的 Color Look 沉淀到团队图库" : "团队图库离线（将存本地色卡库）"}
                            </span>
                        </label>
                    </div>
                </div>
            </div>
        </Modal>
    );
}
