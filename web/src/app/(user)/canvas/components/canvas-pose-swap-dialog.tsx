"use client";

import { useEffect, useMemo, useState } from "react";
import { App, Button, Modal } from "antd";
import { Check, Image as ImageIcon, LoaderCircle, Palette, PersonStanding, RotateCcw, Sparkles } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { fetchMergedColorLooks, type ColorLookCatalogEntry } from "@/lib/color-look/canvas-color-look";
import {
    POSE_CAMERA_ANGLE_OPTIONS,
    POSE_CATEGORY_OPTIONS,
    POSE_FOCUS_TARGET_LABELS,
    POSE_FOCUS_TARGET_OPTIONS,
    POSE_FRAMING_OPTIONS,
    buildPoseSwapGraph,
    formatPoseDimensionSummary,
    type PoseCameraAngle,
    type PoseCategory,
    type PoseFocusTarget,
    type PoseFraming,
    type PoseItem,
    type PoseSwapColorLookBinding,
    type PoseSwapTarget,
} from "@/lib/pose/pose-reference";
import { findClothingEditTarget, isSoulImageModel } from "@/lib/soul-outfit";
import {
    assetHubPoseThumbUrl,
    ensureAssetHubStatus,
    fetchAssetHubPoses,
    importAssetFromHub,
} from "@/services/api/asset-hub";
import { selectableModelsByCapability, useEffectiveConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type CanvasNodeMetadata } from "../types";

export type CanvasPoseSwapDialogProps = {
    open: boolean;
    node: CanvasNodeData | null;
    allNodes: CanvasNodeData[];
    projectId: string;
    projectTitle?: string;
    onClose: () => void;
    onCreatedNodes: (payload: {
        nodes: CanvasNodeData[];
        connections: CanvasConnection[];
        focusNodeId: string;
        toastMessage: string;
    }) => void;
};

type SelectablePoseEntry =
    | {
          key: string;
          kind: "node";
          node: CanvasNodeData;
          meta: Partial<CanvasNodeMetadata>;
      }
    | {
          key: string;
          kind: "hub";
          item: PoseItem;
      };

const RATIO_OPTIONS = ["3:4", "1:1", "4:3", "9:16", "16:9"] as const;

function isNanoBananaModel(model: string) {
    const key = model.toLowerCase();
    return key.includes("nano-banana") || key.includes("nanobanana");
}

export function CanvasPoseSwapDialog({
    open,
    node: sourceNode,
    allNodes,
    projectId,
    projectTitle,
    onClose,
    onCreatedNodes,
}: CanvasPoseSwapDialogProps) {
    const { message } = App.useApp();
    const config = useEffectiveConfig();
    const token = useUserStore((state) => state.token);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    const canvasPoseNodes = useMemo(
        () => allNodes.filter((n) => n.type === CanvasNodeType.PoseCard),
        [allNodes],
    );

    const canvasLookNodes = useMemo(
        () => allNodes.filter((n) => n.type === CanvasNodeType.ColorLook),
        [allNodes],
    );

    const imageModels = useMemo(() => selectableModelsByCapability(config, "image"), [config]);
    const defaultModel = useMemo(
        () =>
            findClothingEditTarget(config)?.model ||
            imageModels.find((m) => isNanoBananaModel(m)) ||
            config.imageModel ||
            config.model ||
            "",
        [config, imageModels],
    );

    const [hubOnline, setHubOnline] = useState(false);
    const [hubPoses, setHubPoses] = useState<PoseItem[]>([]);
    const [loadingPoses, setLoadingPoses] = useState(false);
    const [keyword, setKeyword] = useState("");
    const [framing, setFraming] = useState<PoseFraming | "">("");
    const [poseCategory, setPoseCategory] = useState<PoseCategory | "">("");
    const [cameraAngle, setCameraAngle] = useState<PoseCameraAngle | "">("");
    const [focusTarget, setFocusTarget] = useState<PoseFocusTarget | "">("");

    const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
    const [selectedModel, setSelectedModel] = useState(defaultModel);
    const [aspectRatio, setAspectRatio] = useState<string>("3:4");

    const [lookCatalog, setLookCatalog] = useState<ColorLookCatalogEntry[]>([]);
    const [bindColorLook, setBindColorLook] = useState(false);
    const [selectedLookKey, setSelectedLookKey] = useState("");
    const [attachColorGrading, setAttachColorGrading] = useState(true);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (!open || !sourceNode) return;
        setKeyword("");
        setFraming("");
        setPoseCategory("");
        setCameraAngle("");
        setFocusTarget("");
        setSelectedKeys([]);
        setSelectedModel(defaultModel);
        setAspectRatio(typeof sourceNode.metadata?.size === "string" && sourceNode.metadata.size ? sourceNode.metadata.size : "3:4");
        setSubmitting(false);

        const hasCanvasLook = canvasLookNodes.length > 0;
        setBindColorLook(hasCanvasLook);
        setAttachColorGrading(true);

        const controller = new AbortController();
        if (token) {
            void ensureAssetHubStatus(token)
                .then((status) => {
                    if (!controller.signal.aborted) {
                        setHubOnline(Boolean(status.enabled && status.online));
                    }
                })
                .catch(() => {
                    if (!controller.signal.aborted) setHubOnline(false);
                });
        } else {
            setHubOnline(false);
        }

        void fetchMergedColorLooks(controller.signal, token)
            .then((catalog) => {
                if (controller.signal.aborted) return;
                setLookCatalog(catalog);
                if (canvasLookNodes.length > 0) {
                    setSelectedLookKey(`canvas:${canvasLookNodes[0].id}`);
                } else if (catalog.length > 0) {
                    setSelectedLookKey(`${catalog[0].source}:${catalog[0].item.id}`);
                } else {
                    setSelectedLookKey("");
                }
            })
            .catch(() => {
                if (!controller.signal.aborted) setLookCatalog([]);
            });

        return () => controller.abort();
    }, [open, sourceNode, defaultModel, canvasLookNodes, token]);

    useEffect(() => {
        if (!open) return;
        if (!hubOnline || !token) {
            setHubPoses([]);
            return;
        }
        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            setLoadingPoses(true);
            void fetchAssetHubPoses(
                {
                    ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
                    ...(framing ? { framing } : {}),
                    ...(poseCategory ? { poseCategory } : {}),
                    ...(cameraAngle ? { cameraAngle } : {}),
                    ...(focusTarget ? { focusTarget } : {}),
                    limit: 60,
                },
                controller.signal,
                token,
            )
                .then((list) => {
                    if (!controller.signal.aborted) setHubPoses(list);
                })
                .catch(() => {
                    if (!controller.signal.aborted) setHubPoses([]);
                })
                .finally(() => {
                    if (!controller.signal.aborted) setLoadingPoses(false);
                });
        }, 160);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [open, hubOnline, token, keyword, framing, poseCategory, cameraAngle, focusTarget]);

    const selectableEntries = useMemo<SelectablePoseEntry[]>(() => {
        const q = keyword.trim().toLowerCase();
        const nodeEntries: SelectablePoseEntry[] = canvasPoseNodes
            .map((node) => ({
                key: `node:${node.id}`,
                kind: "node" as const,
                node,
                meta: node.metadata ?? {},
            }))
            .filter(({ node, meta }) => {
                if (framing && meta.poseFraming !== framing) return false;
                if (poseCategory && meta.poseCategory !== poseCategory) return false;
                if (cameraAngle && meta.poseCameraAngle !== cameraAngle) return false;
                if (focusTarget && meta.poseFocusTarget !== focusTarget) return false;
                if (q) {
                    const hay = `${node.title || ""} ${meta.name || ""} ${meta.posePrompt || ""} ${meta.poseNotes || ""}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                }
                return true;
            });

        const hubEntries: SelectablePoseEntry[] = hubPoses.map((item) => ({
            key: `hub:${item.id}`,
            kind: "hub" as const,
            item,
        }));

        return [...nodeEntries, ...hubEntries];
    }, [canvasPoseNodes, hubPoses, keyword, framing, poseCategory, cameraAngle, focusTarget]);

    const entryMap = useMemo(
        () => new Map(selectableEntries.map((entry) => [entry.key, entry])),
        [selectableEntries],
    );

    const togglePoseKey = (key: string) => {
        setSelectedKeys((prev) => {
            if (prev.includes(key)) {
                return prev.filter((item) => item !== key);
            }
            if (prev.length >= 4) {
                message.warning("单次最多勾选 4 个目标动作生成 Lookbook 套图");
                return prev;
            }
            return [...prev, key];
        });
    };

    const hasFilters = Boolean(keyword.trim() || framing || poseCategory || cameraAngle || focusTarget);
    const resetFilters = () => {
        setKeyword("");
        setFraming("");
        setPoseCategory("");
        setCameraAngle("");
        setFocusTarget("");
    };

    const thumbUrl = sourceNode?.metadata?.content || "";
    const activeModel = selectedModel || defaultModel;
    const isSoulSelected = Boolean(activeModel && isSoulImageModel(activeModel));

    const resolveSelectedColorLook = (): PoseSwapColorLookBinding | undefined => {
        if (!bindColorLook || !selectedLookKey) return undefined;
        if (selectedLookKey.startsWith("canvas:")) {
            const targetId = selectedLookKey.slice("canvas:".length);
            const lookNode = canvasLookNodes.find((n) => n.id === targetId);
            if (!lookNode) return undefined;
            const meta = lookNode.metadata ?? {};
            return {
                kind: "node",
                nodeId: lookNode.id,
                item: {
                    id: meta.lookId || lookNode.id,
                    name: meta.name || lookNode.title,
                    defaultIntensity: meta.defaultIntensity,
                    defaultSkinProtection: meta.defaultSkinProtection,
                    defaultSubjectProtection: meta.defaultSubjectProtection,
                },
            };
        }
        const entry = lookCatalog.find((item) => `${item.source}:${item.item.id}` === selectedLookKey);
        if (!entry) return undefined;
        return {
            kind: "item",
            item: entry.item,
            source: entry.source,
        };
    };

    const handleSubmit = async () => {
        if (!sourceNode || submitting) return;
        if (!selectedKeys.length) {
            message.warning("请先勾选 1–4 个目标动作");
            return;
        }
        setSubmitting(true);
        const hideLoading = message.loading(`正在构建 ${selectedKeys.length} 个姿态 Lookbook 工作流…`, 0);
        try {
            const targets: PoseSwapTarget[] = await Promise.all(
                selectedKeys.map(async (key): Promise<PoseSwapTarget> => {
                    const entry = entryMap.get(key);
                    if (!entry) {
                        throw new Error("选中的动作卡已失效，请重新选择");
                    }
                    if (entry.kind === "node") {
                        return {
                            kind: "node",
                            nodeId: entry.node.id,
                            title: entry.node.title,
                            meta: entry.meta,
                        };
                    }
                    let storageKey: string | undefined;
                    let previewUrl: string | undefined;
                    let mimeType: string | undefined;
                    if (entry.item.assetId && token) {
                        try {
                            const imported = await importAssetFromHub(token, {
                                assetId: entry.item.assetId,
                                projectId,
                                projectTitle: projectTitle || "",
                            });
                            storageKey = imported.storageKey || undefined;
                            previewUrl = imported.url || undefined;
                            mimeType = imported.mimeType || undefined;
                        } catch {
                            previewUrl = entry.item.fileProxyUrl || assetHubPoseThumbUrl(entry.item) || undefined;
                        }
                    }
                    return {
                        kind: "hub",
                        item: entry.item,
                        storageKey,
                        previewUrl,
                        mimeType,
                    };
                }),
            );

            const colorLook = resolveSelectedColorLook();
            const built = buildPoseSwapGraph({
                sourceNode,
                poses: targets,
                model: activeModel,
                quality: config.quality || "high",
                size: aspectRatio || "3:4",
                colorLook,
                attachColorGrading: Boolean(colorLook && attachColorGrading),
            });

            onCreatedNodes({
                nodes: built.nodes,
                connections: built.connections,
                focusNodeId: built.groupId ?? built.focusNodeId,
                toastMessage: `已铺出 ${built.shotNodeIds.length} 个姿态 Lookbook 节点${built.gradingNodeId ? "并接入统一 LUT 调色" : ""}`,
            });
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "构建换动作工作流失败");
        } finally {
            hideLoading();
            setSubmitting(false);
        }
    };

    return (
        <Modal
            title="换动作 · 多姿态 Lookbook 套图"
            open={open && Boolean(sourceNode)}
            onCancel={() => {
                if (!submitting) onClose();
            }}
            width={960}
            centered
            destroyOnHidden
            footer={[
                <Button key="cancel" onClick={onClose} disabled={submitting}>
                    取消
                </Button>,
                <Button
                    key="submit"
                    type="primary"
                    loading={submitting}
                    disabled={!selectedKeys.length || !sourceNode}
                    onClick={() => void handleSubmit()}
                    icon={<Sparkles className="size-3.5" />}
                >
                    一键生成多姿态套图
                </Button>,
            ]}
        >
            <div className="mb-3 text-xs" style={{ color: theme.node.muted }}>
                锁死源人物五官、服装版型与鞋款 LOGO，勾选 1–4 个目标动作一键生成多姿态套图并可选统一 Color Look 调色
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[270px_1fr]" style={{ color: theme.node.text }}>
                {/* 左侧：源人物/穿搭图 + 比例 + Color Look 统色绑定 */}
                <div className="flex flex-col gap-2.5">
                    <div
                        className="flex h-[240px] w-full items-center justify-center overflow-hidden rounded-xl border"
                        style={{ borderColor: theme.node.stroke, background: theme.node.panel }}
                    >
                        {thumbUrl ? (
                            <img src={thumbUrl} alt={sourceNode?.title || "源人物穿搭图"} className="max-h-full max-w-full object-contain" />
                        ) : (
                            <ImageIcon className="size-8 opacity-35" />
                        )}
                    </div>

                    <div className="rounded-xl border p-2.5 text-xs" style={{ borderColor: theme.node.stroke }}>
                        <div className="mb-1.5 font-medium">锁定源图外观（图片1）</div>
                        <p className="text-[11px] leading-4" style={{ color: theme.node.muted }}>
                            保持源图人物五官、发型、服装材质廓形、鞋楦与品牌 LOGO 不变；仅向动作卡借用骨架与机位透视。
                        </p>
                    </div>

                    <div className="rounded-xl border p-2.5 text-xs" style={{ borderColor: theme.node.stroke }}>
                        <div className="flex items-center justify-between">
                            <span className="font-medium">出图画幅比例</span>
                            <div className="flex gap-1">
                                {RATIO_OPTIONS.map((r) => (
                                    <button
                                        key={r}
                                        type="button"
                                        onClick={() => setAspectRatio(r)}
                                        className="rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors"
                                        style={{
                                            background: aspectRatio === r ? theme.toolbar.activeBg : "transparent",
                                            color: aspectRatio === r ? theme.toolbar.activeText : theme.node.muted,
                                        }}
                                    >
                                        {r}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    <div className="space-y-2 rounded-xl border p-2.5 text-xs" style={{ borderColor: theme.node.stroke }}>
                        <label className="flex cursor-pointer items-center gap-1.5 font-medium select-none">
                            <input
                                type="checkbox"
                                checked={bindColorLook}
                                onChange={(e) => setBindColorLook(e.target.checked)}
                                style={{ accentColor: theme.node.activeStroke }}
                            />
                            <Palette className="size-3.5" />
                            <span>沿用画布 / 团队 Color Look 统色</span>
                        </label>
                        {bindColorLook ? (
                            <div className="space-y-1.5 pt-0.5">
                                <select
                                    aria-label="选择统一调色 Color Look"
                                    value={selectedLookKey}
                                    onChange={(e) => setSelectedLookKey(e.target.value)}
                                    className="h-7 w-full rounded border px-2 text-xs outline-none"
                                    style={{ borderColor: theme.node.stroke, background: theme.toolbar.panel, color: theme.node.text }}
                                >
                                    {!canvasLookNodes.length && !lookCatalog.length ? (
                                        <option value="">暂无可用色调卡</option>
                                    ) : null}
                                    {canvasLookNodes.map((n) => (
                                        <option key={`canvas:${n.id}`} value={`canvas:${n.id}`}>
                                            [当前画布] {String(n.metadata?.name || n.title || "色调卡")}
                                        </option>
                                    ))}
                                    {lookCatalog.map((entry) => (
                                        <option key={`${entry.source}:${entry.item.id}`} value={`${entry.source}:${entry.item.id}`}>
                                            [{entry.source === "hub" ? "团队" : "本地"}] {entry.item.name}
                                        </option>
                                    ))}
                                </select>
                                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] select-none" style={{ color: theme.node.muted }}>
                                    <input
                                        type="checkbox"
                                        checked={attachColorGrading}
                                        onChange={(e) => setAttachColorGrading(e.target.checked)}
                                        style={{ accentColor: theme.node.activeStroke }}
                                    />
                                    <span>最右侧自动连入 ColorGrading 统一 LUT 调色</span>
                                </label>
                            </div>
                        ) : null}
                    </div>
                </div>

                {/* 右侧：四维胶囊快筛 + 动作网格（1–4 多选）+ 模型选择 */}
                <div className="flex min-w-0 flex-col gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <input
                            type="text"
                            value={keyword}
                            onChange={(e) => setKeyword(e.target.value)}
                            placeholder="搜索动作名称、姿态关键词或备注…"
                            className="h-8 min-w-[180px] flex-1 rounded-lg border bg-transparent px-2.5 text-xs outline-none"
                            style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                        />
                        {hasFilters ? (
                            <button
                                type="button"
                                onClick={resetFilters}
                                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                                style={{ color: theme.node.muted }}
                            >
                                <RotateCcw className="size-3.5" />
                                重置筛选
                            </button>
                        ) : null}
                        <span className="rounded-lg border px-2 py-1 text-xs font-medium" style={{ borderColor: theme.node.stroke }}>
                            已选 {selectedKeys.length} / 4
                        </span>
                    </div>

                    {/* 四维胶囊快筛 */}
                    <div className="space-y-1 rounded-xl border p-2 text-[11px]" style={{ borderColor: theme.node.stroke }}>
                        <PoseFilterRow
                            label="景别"
                            options={POSE_FRAMING_OPTIONS}
                            value={framing}
                            onChange={(v) => setFraming(v as PoseFraming | "")}
                            theme={theme}
                        />
                        <PoseFilterRow
                            label="动作"
                            options={POSE_CATEGORY_OPTIONS}
                            value={poseCategory}
                            onChange={(v) => setPoseCategory(v as PoseCategory | "")}
                            theme={theme}
                        />
                        <PoseFilterRow
                            label="机位"
                            options={POSE_CAMERA_ANGLE_OPTIONS}
                            value={cameraAngle}
                            onChange={(v) => setCameraAngle(v as PoseCameraAngle | "")}
                            theme={theme}
                        />
                        <PoseFilterRow
                            label="焦点"
                            options={POSE_FOCUS_TARGET_OPTIONS}
                            value={focusTarget}
                            onChange={(v) => setFocusTarget(v as PoseFocusTarget | "")}
                            theme={theme}
                        />
                    </div>

                    {/* 动作选择网格 */}
                    <div className="thin-scrollbar max-h-[300px] min-h-[200px] flex-1 overflow-y-auto pr-0.5">
                        {loadingPoses && !selectableEntries.length ? (
                            <div className="flex items-center justify-center py-12 text-xs" style={{ color: theme.node.muted }}>
                                <LoaderCircle className="mr-1.5 size-4 animate-spin" />
                                正在加载团队动作库…
                            </div>
                        ) : !selectableEntries.length ? (
                            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border py-10 text-center text-xs" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>
                                <PersonStanding className="size-6 opacity-40" />
                                <span>
                                    {hubOnline
                                        ? "暂无匹配动作，可在画布图片「转动作卡」或在图库收录动作"
                                        : "团队图库未连接，可先在画布添加动作卡再执行换动作"}
                                </span>
                            </div>
                        ) : (
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                {selectableEntries.map((entry) => {
                                    const active = selectedKeys.includes(entry.key);
                                    const order = selectedKeys.indexOf(entry.key) + 1;
                                    const title = entry.kind === "node" ? entry.meta.name || entry.node.title || "画布动作卡" : entry.item.name;
                                    const thumb =
                                        entry.kind === "node"
                                            ? entry.meta.content || (entry.meta.poseAssetId ? assetHubPoseThumbUrl({ assetId: entry.meta.poseAssetId }) : undefined)
                                            : assetHubPoseThumbUrl(entry.item) || undefined;
                                    const summary = entry.kind === "node" ? formatPoseDimensionSummary(entry.meta) : formatPoseDimensionSummary(entry.item);
                                    const focus = entry.kind === "node" ? entry.meta.poseFocusTarget : entry.item.focusTarget;
                                    return (
                                        <button
                                            key={entry.key}
                                            type="button"
                                            onClick={() => togglePoseKey(entry.key)}
                                            className="group relative flex flex-col overflow-hidden rounded-xl border text-left transition-colors"
                                            style={{
                                                borderColor: active ? theme.node.activeStroke : theme.node.stroke,
                                                background: active ? theme.toolbar.activeBg : theme.node.panel,
                                                color: active ? theme.toolbar.activeText : theme.node.text,
                                            }}
                                        >
                                            <div className="relative aspect-[4/3] w-full overflow-hidden bg-black/5">
                                                {thumb ? (
                                                    <img src={thumb} alt={title} loading="lazy" className="size-full object-contain" />
                                                ) : (
                                                    <div className="grid size-full place-items-center opacity-35">
                                                        <PersonStanding className="size-6" />
                                                    </div>
                                                )}
                                                <span className="absolute left-1.5 top-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-medium text-white">
                                                    {entry.kind === "node" ? "画布" : "团队"}
                                                </span>
                                                {focus ? (
                                                    <span className="absolute bottom-1 right-1 rounded bg-sky-600/85 px-1 py-0.5 text-[9px] text-white">
                                                        {POSE_FOCUS_TARGET_LABELS[focus]}
                                                    </span>
                                                ) : null}
                                                <span
                                                    className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full border text-[10px] font-semibold"
                                                    style={{
                                                        background: active ? theme.node.activeStroke : "rgba(0,0,0,0.45)",
                                                        borderColor: active ? theme.node.activeStroke : "rgba(255,255,255,0.65)",
                                                        color: active ? theme.node.panel : "#ffffff",
                                                    }}
                                                >
                                                    {active ? order : <Check className="size-3 opacity-0 group-hover:opacity-70" />}
                                                </span>
                                            </div>
                                            <div className="space-y-0.5 p-1.5">
                                                <div className="truncate text-xs font-medium">{title}</div>
                                                <div className="truncate text-[10px] opacity-75">{summary}</div>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    <div
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                        style={{ borderColor: theme.node.stroke, color: theme.node.muted }}
                    >
                        <div className="flex min-w-0 items-center gap-2">
                            <span>编辑生图模型：</span>
                            {imageModels.length ? (
                                <select
                                    aria-label="选择换动作编辑生图模型"
                                    value={activeModel}
                                    onChange={(e) => setSelectedModel(e.target.value)}
                                    className="h-7 max-w-[240px] rounded border px-2 text-xs outline-none"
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
                        <span className="text-[11px]" style={{ color: isSoulSelected ? "#f59e0b" : theme.node.faint }}>
                            {isSoulSelected
                                ? "注意：Soul 模型仅支持纯姿态文字，建议选 Nano Banana / GPT Image 锁定源图穿搭"
                                : "优选 Nano Banana / 编辑模型，双锁防串图自动隔离背景与人脸"}
                        </span>
                    </div>
                </div>
            </div>
        </Modal>
    );
}

function PoseFilterRow({
    label,
    options,
    value,
    onChange,
    theme,
}: {
    label: string;
    options: ReadonlyArray<{ value: string; label: string }>;
    value: string;
    onChange: (next: string) => void;
    theme: (typeof canvasThemes)[keyof typeof canvasThemes];
}) {
    return (
        <div className="flex flex-wrap items-center gap-1">
            <span className="w-8 shrink-0 font-medium" style={{ color: theme.node.muted }}>
                {label}
            </span>
            {options.map((opt) => {
                const active = value === opt.value;
                return (
                    <button
                        key={opt.value}
                        type="button"
                        onClick={() => onChange(active ? "" : opt.value)}
                        className="rounded-full px-2 py-0.5 text-[10px] transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                        style={{
                            background: active ? theme.toolbar.activeBg : "transparent",
                            color: active ? theme.toolbar.activeText : theme.node.muted,
                        }}
                    >
                        {opt.label}
                    </button>
                );
            })}
        </div>
    );
}
