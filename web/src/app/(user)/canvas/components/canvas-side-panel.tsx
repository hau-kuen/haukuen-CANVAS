"use client";

import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useParams } from "next/navigation";
import { App, Empty, Input, Pagination, Select, Spin, TreeSelect } from "antd";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight, Clapperboard, ExternalLink, Eye, FileText, Group, Image as ImageIcon, LoaderCircle, Music2, Palette, PersonStanding, Plus, RefreshCw, RotateCcw, Search, Settings2, SlidersHorizontal, Sparkles, Sun, Type, Upload, Video } from "lucide-react";
import { motion } from "motion/react";

import { AssetFormModal } from "@/components/assets/asset-form-modal";
import { PromptDetailDialog } from "@/components/prompts/prompt-detail-dialog";
import { useCopyText } from "@/hooks/use-copy-text";
import { canvasThemes, type CanvasTheme } from "@/lib/canvas-theme";
import { blobToDataUrl, readCanvasImageBlob } from "@/lib/color-look/canvas-color-look";
import { parseCubeLut, serializeCubeLut } from "@/lib/color-look/cube-lut";
import { analyzePoseWithVlm } from "@/lib/pose/canvas-pose-actions";
import {
    POSE_CAMERA_ANGLE_OPTIONS,
    POSE_CATEGORY_OPTIONS,
    POSE_FOCUS_TARGET_LABELS,
    POSE_FOCUS_TARGET_OPTIONS,
    POSE_FRAMING_OPTIONS,
    formatPoseDimensionSummary,
    type PoseCameraAngle,
    type PoseCategory,
    type PoseFocusTarget,
    type PoseFraming,
    type PoseItem,
} from "@/lib/pose/pose-reference";
import { cn } from "@/lib/utils";
import { fetchAssetLibrary, type AssetLibraryItem } from "@/services/api/assets";
import {
    assetHubPoseThumbUrl,
    createAssetHubColorLook,
    ensureAssetHubStatus,
    extractAssetHubColorLook,
    fetchAssetHubAssets,
    fetchAssetHubColorLooks,
    fetchAssetHubFolders,
    fetchAssetHubPoses,
    fetchAssetHubTags,
    getCachedAssetHubStatus,
    subscribeAssetHubStatus,
    upsertAssetHubPose,
    type AssetHubFolderNode,
    type AssetHubItem,
    type ColorLookItem,
} from "@/services/api/asset-hub";
import { fetchPrompts, type Prompt } from "@/services/api/prompts";
import { fetchTeamAssets, TEAM_ASSET_BUCKET_OPTIONS, type TeamAsset } from "@/services/api/team-assets";
import { writeAssetHubColorLookDragPayload, writeAssetHubPoseDragPayload, writeAssetHubSidebarDragPayload } from "../utils/asset-hub-drag";
import { EDITORIAL_WORKFLOW_PRESETS, type EditorialWorkflowPresetId } from "../utils/canvas-visual-campaign";
import { getImagePreviewRevision, previewUrlFor, subscribeImagePreviews } from "@/services/image-storage";
import { useAssetStore, type Asset } from "@/stores/use-asset-store";
import { useColorLookStore } from "@/stores/use-color-look-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";

import { CanvasNodeType, type CanvasNodeData } from "../types";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";
import type { InsertAssetPayload } from "./asset-picker-modal";

export const CANVAS_ASSET_DRAG_TYPE = "application/x-infinite-canvas-asset";

const PANEL_MOTION_SECONDS = 0.5;
const PANEL_EASE = [0.22, 1, 0.36, 1] as const;
const PANEL_MIN_WIDTH = 220;
const PANEL_MAX_WIDTH = 480;
const ASSET_PAGE_SIZE = 12;
const PROMPT_CACHE_TIME = 24 * 60 * 60 * 1000;

type PanelTab = "canvas" | "assets" | "prompts";

type Props = {
    nodes: CanvasNodeData[];
    selectedNodeIds: Set<string>;
    open: boolean;
    width: number;
    onWidthChange: (width: number) => void;
    onFocusNode: (nodeId: string) => void;
    onAssetDragStart: (payload: InsertAssetPayload) => void;
    onAssetDragEnd: () => void;
    onInsertAsset: (payload: InsertAssetPayload) => void;
    onInsertHubAsset?: (item: AssetHubItem) => void;
    onInsertColorLook?: (item: ColorLookItem, source: "hub" | "local", cubeText?: string) => void;
    onInsertPose?: (item: PoseItem) => void;
    onInsertEditorialPreset?: (presetId: EditorialWorkflowPresetId) => void;
};

const NODE_TYPE_ICON = {
    [CanvasNodeType.Image]: ImageIcon,
    [CanvasNodeType.Panorama]: ImageIcon,
    [CanvasNodeType.Video]: Video,
    [CanvasNodeType.Audio]: Music2,
    [CanvasNodeType.Text]: Type,
    [CanvasNodeType.Config]: Settings2,
    [CanvasNodeType.Director]: Clapperboard,
    [CanvasNodeType.Group]: Group,
    [CanvasNodeType.ColorLook]: Palette,
    [CanvasNodeType.ColorGrading]: SlidersHorizontal,
    [CanvasNodeType.PoseCard]: PersonStanding,
};

const NODE_TYPE_LABEL = {
    [CanvasNodeType.Image]: "图片",
    [CanvasNodeType.Panorama]: "全景图",
    [CanvasNodeType.Video]: "视频",
    [CanvasNodeType.Audio]: "音频",
    [CanvasNodeType.Text]: "文本",
    [CanvasNodeType.Config]: "生成配置",
    [CanvasNodeType.Director]: "导演台",
    [CanvasNodeType.Group]: "组",
    [CanvasNodeType.ColorLook]: "色调卡",
    [CanvasNodeType.ColorGrading]: "LUT 调色",
    [CanvasNodeType.PoseCard]: "动作卡",
};

const NODE_FILTER_OPTIONS = [
    { label: "全部", value: "all" },
    { label: "图片", value: CanvasNodeType.Image },
    { label: "全景图", value: CanvasNodeType.Panorama },
    { label: "文本", value: CanvasNodeType.Text },
    { label: "配置", value: CanvasNodeType.Config },
    { label: "视频", value: CanvasNodeType.Video },
    { label: "音频", value: CanvasNodeType.Audio },
    { label: "导演台", value: CanvasNodeType.Director },
    { label: "色调卡", value: CanvasNodeType.ColorLook },
    { label: "LUT 调色", value: CanvasNodeType.ColorGrading },
    { label: "动作卡", value: CanvasNodeType.PoseCard },
    { label: "组", value: CanvasNodeType.Group },
];

const ASSET_TYPE_OPTIONS = [
    { label: "全部", value: "" },
    { label: "文本", value: "text" },
    { label: "图片", value: "image" },
    { label: "视频", value: "video" },
    { label: "音频", value: "audio" },
];

const STATUS_COLOR: Record<string, string> = {
    success: "#22c55e",
    loading: "#f59e0b",
    error: "#ef4444",
};

export function CanvasSidePanel({ nodes, selectedNodeIds, open, width, onWidthChange, onFocusNode, onAssetDragStart, onAssetDragEnd, onInsertAsset, onInsertHubAsset, onInsertColorLook, onInsertPose, onInsertEditorialPreset }: Props) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [tab, setTab] = useState<PanelTab>("canvas");
    const [mounted, setMounted] = useState(open);
    const [closing, setClosing] = useState(false);
    const [resizing, setResizing] = useState(false);

    useEffect(() => {
        if (open) {
            setMounted(true);
            setClosing(false);
            return;
        }
        setClosing(true);
        const timer = window.setTimeout(() => {
            setMounted(false);
            setClosing(false);
        }, PANEL_MOTION_SECONDS * 1000);
        return () => window.clearTimeout(timer);
    }, [open]);

    const startResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
        event.preventDefault();
        const startX = event.clientX;
        const startWidth = width;
        const onMove = (moveEvent: PointerEvent) => onWidthChange(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, startWidth + moveEvent.clientX - startX)));
        const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            setResizing(false);
        };
        setResizing(true);
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
    };

    if (!mounted) return null;

    return (
        <motion.div
            className="relative z-[60] flex h-full shrink-0"
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: open ? width + 1 : 0, opacity: open ? 1 : 0 }}
            transition={{ duration: resizing ? 0 : PANEL_MOTION_SECONDS, ease: PANEL_EASE }}
            style={{ overflow: "clip", pointerEvents: closing ? "none" : undefined }}
        >
            <motion.aside
                className="relative flex h-full shrink-0 flex-col overflow-hidden border-r"
                initial={{ x: -48 }}
                animate={{ x: closing ? -28 : 0 }}
                transition={{ duration: resizing ? 0 : PANEL_MOTION_SECONDS, ease: PANEL_EASE }}
                style={{ width, background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                data-canvas-no-zoom
            >
                <div className="flex items-center gap-5 px-4 pt-3.5">
                    <PanelTabButton label="画布" active={tab === "canvas"} theme={theme} onClick={() => setTab("canvas")} />
                    <PanelTabButton label="资产" active={tab === "assets"} theme={theme} onClick={() => setTab("assets")} />
                    <PanelTabButton label="提示词库" active={tab === "prompts"} theme={theme} onClick={() => setTab("prompts")} />
                </div>
                <div className="mt-2 min-h-0 flex-1 overflow-hidden">
                    {tab === "canvas" ? (
                        <CanvasNodesTab nodes={nodes} selectedNodeIds={selectedNodeIds} onFocusNode={onFocusNode} theme={theme} onInsertEditorialPreset={onInsertEditorialPreset} />
                    ) : tab === "assets" ? (
                        <CanvasAssetsTab theme={theme} onAssetDragStart={onAssetDragStart} onAssetDragEnd={onAssetDragEnd} onInsertAsset={onInsertAsset} onInsertHubAsset={onInsertHubAsset} onInsertColorLook={onInsertColorLook} onInsertPose={onInsertPose} />
                    ) : (
                        <CanvasPromptsTab theme={theme} onInsert={onInsertAsset} />
                    )}
                </div>
                <button type="button" className="absolute inset-y-0 right-0 z-40 w-4 translate-x-1/2 cursor-col-resize" onPointerDown={startResize} aria-label="调整左侧面板宽度" />
            </motion.aside>
        </motion.div>
    );
}

function PanelTabButton({ label, active, theme, onClick }: { label: string; active: boolean; theme: CanvasTheme; onClick: () => void }) {
    return (
        <button type="button" onClick={onClick} className="relative pb-1.5 text-sm font-semibold transition-opacity" style={{ color: theme.node.text, opacity: active ? 1 : 0.45 }}>
            {label}
            {active ? <motion.span layoutId="sidePanelTabIndicator" className="absolute inset-x-0 -bottom-px h-0.5 rounded-full" style={{ background: theme.toolbar.activeText }} transition={{ type: "spring", stiffness: 500, damping: 34 }} /> : null}
        </button>
    );
}

function CanvasNodesTab({ nodes, selectedNodeIds, onFocusNode, theme, onInsertEditorialPreset }: { nodes: CanvasNodeData[]; selectedNodeIds: Set<string>; onFocusNode: (nodeId: string) => void; theme: CanvasTheme; onInsertEditorialPreset?: (presetId: EditorialWorkflowPresetId) => void }) {
    const projectId = useParams<{ id: string }>().id;
    const [keyword, setKeyword] = useState("");
    const [typeFilter, setTypeFilter] = useState<string>("all");
    const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
    const rowRefs = useRef<Record<string, HTMLButtonElement | null>>({});
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision, getImagePreviewRevision);

    const filtered = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        return nodes.filter((node) => {
            if (typeFilter !== "all" && node.type !== typeFilter) return false;
            return !query || [node.title, NODE_TYPE_LABEL[node.type], node.metadata?.content, node.metadata?.prompt].filter(Boolean).join(" ").toLowerCase().includes(query);
        });
    }, [keyword, nodes, typeFilter]);
    const treeRows = useMemo(() => {
        const filteredIds = new Set(filtered.map((node) => node.id));
        const groups = new Set(nodes.filter((node) => node.type === CanvasNodeType.Group).map((node) => node.id));
        const children = new Map<string, CanvasNodeData[]>();
        filtered.forEach((node) => {
            const groupId = node.metadata?.groupId;
            if (groupId && groups.has(groupId)) children.set(groupId, [...(children.get(groupId) || []), node]);
        });
        return nodes.flatMap((node) => {
            if (node.metadata?.groupId && groups.has(node.metadata.groupId)) return [];
            if (node.type !== CanvasNodeType.Group) return filteredIds.has(node.id) ? [{ node, depth: 0, hasChildren: false }] : [];
            const groupChildren = children.get(node.id) || [];
            if (!filteredIds.has(node.id) && !groupChildren.length) return [];
            return [{ node, depth: 0, hasChildren: groupChildren.length > 0 }, ...(collapsedGroups.has(node.id) ? [] : groupChildren.map((child) => ({ node: child, depth: 1, hasChildren: false })))];
        });
    }, [collapsedGroups, filtered, nodes]);

    useEffect(() => {
        const selectedId = Array.from(selectedNodeIds)[0];
        if (selectedId) rowRefs.current[selectedId]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, [selectedNodeIds]);

    return (
        <div className="flex h-full flex-col">
            <div className="flex items-center gap-2 px-3 pb-2.5 pt-1">
                <span className="text-xs font-medium opacity-60">画布元素</span>
                <span className="text-xs opacity-35">{nodes.length}</span>
                <Select size="small" variant="borderless" className="w-auto" popupMatchSelectWidth={false} value={typeFilter} onChange={setTypeFilter} options={NODE_FILTER_OPTIONS} />
            </div>
            <div className="px-3 pb-2.5">
                <Input size="small" allowClear prefix={<Search className="size-3.5 text-stone-400" />} placeholder="搜索节点" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {treeRows.length ? (
                    <div className="space-y-1.5">
                        {treeRows.map(({ node, depth, hasChildren }) => {
                            const Icon = NODE_TYPE_ICON[node.type] || FileText;
                            const hasImage = isCanvasImageNodeType(node.type) && node.metadata?.content;
                            const active = selectedNodeIds.has(node.id);
                            return (
                                <div key={node.id} className={cn("relative flex items-center rounded-lg transition", depth && "ml-5", active ? "" : "hover:bg-black/5 dark:hover:bg-white/5")} style={active ? { background: theme.toolbar.activeBg } : undefined}>
                                    {depth ? <span className="pointer-events-none absolute -left-3 top-[calc(-50%-0.4rem)] h-[calc(100%+0.4rem)] w-3 rounded-bl-md border-b border-l opacity-45" style={{ borderColor: theme.node.stroke }} /> : null}
                                    {node.type === CanvasNodeType.Group && hasChildren ? (
                                        <button type="button" onClick={() => setCollapsedGroups((current) => (current.has(node.id) ? new Set([...current].filter((id) => id !== node.id)) : new Set(current).add(node.id)))} className="ml-1 grid size-6 shrink-0 place-items-center opacity-55 transition hover:opacity-100" aria-label={node.title}>
                                            <ChevronRight className={cn("size-3.5 transition-transform", !collapsedGroups.has(node.id) && "rotate-90")} />
                                        </button>
                                    ) : null}
                                    <button
                                        ref={(element) => {
                                            rowRefs.current[node.id] = element;
                                        }}
                                        type="button"
                                        onClick={() => onFocusNode(node.id)}
                                        className={cn("flex min-w-0 flex-1 items-center gap-3 py-2 pr-2 text-left", node.type === CanvasNodeType.Group && hasChildren ? "pl-0" : "pl-2")}
                                    >
                                        <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md">
                                            {hasImage ? (
                                                <img
                                                    src={
                                                        previewUrlFor(
                                                            `canvas-node:${projectId}:${node.id}`,
                                                            `${node.metadata?.primaryImageId || ""}:${node.metadata?.imageTaskResultId || ""}:${node.metadata?.storageKey || node.metadata?.content}`,
                                                        ) || node.metadata?.content
                                                    }
                                                    alt={node.title}
                                                    className="size-full object-cover"
                                                />
                                            ) : (
                                                <Icon className="size-5 opacity-60" />
                                            )}
                                        </span>
                                        <span className="min-w-0 flex-1 space-y-0.5">
                                            <span className="block truncate text-sm font-medium leading-snug">{node.title || NODE_TYPE_LABEL[node.type] || "未命名节点"}</span>
                                            <span className="block truncate text-xs leading-snug opacity-50">{node.type === CanvasNodeType.Text ? node.metadata?.content || node.metadata?.prompt || "" : NODE_TYPE_LABEL[node.type] || node.type}</span>
                                        </span>
                                        {node.metadata?.status && node.metadata.status !== "idle" ? <span className="size-1.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR[node.metadata.status] || "transparent" }} /> : null}
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="pt-16 text-center text-sm opacity-40">{nodes.length ? "无匹配节点" : "画布暂无节点"}</div>
                )}
            </div>
            {onInsertEditorialPreset ? (
                <div className="shrink-0 border-t px-3 py-2" style={{ borderColor: theme.toolbar.border }}>
                    <div className="mb-1.5 flex items-center gap-1 text-[11px] font-medium opacity-70">
                        <Sparkles className="size-3" />
                        <span>先锋美学 / 统色工作流模板</span>
                    </div>
                    <div className="grid grid-cols-1 gap-1.5">
                        {EDITORIAL_WORKFLOW_PRESETS.map((preset) => (
                            <button
                                key={preset.id}
                                type="button"
                                onClick={() => onInsertEditorialPreset(preset.id)}
                                title={preset.description}
                                className="flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition hover:bg-black/5 dark:hover:bg-white/10"
                                style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                            >
                                <span className="truncate font-medium">{preset.title}</span>
                                <Plus className="size-3.5 shrink-0 opacity-65" />
                            </button>
                        ))}
                    </div>
                </div>
            ) : null}
        </div>
    );
}

const CanvasAssetsTab = memo(function CanvasAssetsTab({
    theme,
    onAssetDragStart,
    onAssetDragEnd,
    onInsertAsset,
    onInsertHubAsset,
    onInsertColorLook,
    onInsertPose,
}: {
    theme: CanvasTheme;
    onAssetDragStart: (payload: InsertAssetPayload) => void;
    onAssetDragEnd: () => void;
    onInsertAsset: (payload: InsertAssetPayload) => void;
    onInsertHubAsset?: (item: AssetHubItem) => void;
    onInsertColorLook?: (item: ColorLookItem, source: "hub" | "local", cubeText?: string) => void;
    onInsertPose?: (item: PoseItem) => void;
}) {
    const token = useUserStore((state) => state.token);
    const hubStatus = useSyncExternalStore(subscribeAssetHubStatus, getCachedAssetHubStatus, getCachedAssetHubStatus);
    const [source, setSource] = useState<"hub" | "team" | "mine" | "library">(
        token ? (hubStatus.enabled ? "hub" : "team") : "mine",
    );
    const [formOpen, setFormOpen] = useState(false);
    const autoSwitchedRef = useRef(false);

    useEffect(() => {
        if (!token) return;
        void ensureAssetHubStatus(token);
    }, [token]);

    useEffect(() => {
        if (hubStatus.enabled && hubStatus.online && !autoSwitchedRef.current && source === "team") {
            autoSwitchedRef.current = true;
            setSource("hub");
        }
    }, [hubStatus.enabled, hubStatus.online, source]);

    return (
        <div className="flex h-full flex-col">
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 px-3 pb-2 pt-1">
                {hubStatus.enabled ? (
                    <AssetSourceTab label="团队图库" active={source === "hub"} theme={theme} onClick={() => setSource("hub")} />
                ) : null}
                <AssetSourceTab label={hubStatus.enabled ? "内置库" : "团队图片库"} active={source === "team"} theme={theme} onClick={() => setSource("team")} />
                <AssetSourceTab label="我的素材" active={source === "mine"} theme={theme} onClick={() => setSource("mine")} />
                <AssetSourceTab label="公共库" active={source === "library"} theme={theme} onClick={() => setSource("library")} />
            </div>
            {source === "hub" && hubStatus.enabled ? (
                <AssetHubSideTab theme={theme} publicUrl={hubStatus.publicUrl} online={hubStatus.online} onInsertHubAsset={onInsertHubAsset} onInsertColorLook={onInsertColorLook} onInsertPose={onInsertPose} />
            ) : source === "team" ? (
                <TeamAssetsSideTab theme={theme} onAssetDragStart={onAssetDragStart} onAssetDragEnd={onAssetDragEnd} onInsertAsset={onInsertAsset} />
            ) : source === "mine" ? (
                <MyAssetsTab theme={theme} onAdd={() => setFormOpen(true)} onAssetDragStart={onAssetDragStart} onAssetDragEnd={onAssetDragEnd} />
            ) : (
                <LibraryAssetsTab theme={theme} onAssetDragStart={onAssetDragStart} onAssetDragEnd={onAssetDragEnd} />
            )}
            <AssetFormModal open={formOpen} onClose={() => setFormOpen(false)} />
        </div>
    );
});

type HubFolderTreeOption = {
    value: string;
    title: string;
    children?: HubFolderTreeOption[];
};

function toHubFolderTreeOptions(nodes: AssetHubFolderNode[]): HubFolderTreeOption[] {
    return nodes.map((node) => ({
        value: node.id,
        title: typeof node.assetCount === "number" ? `${node.name} (${node.assetCount})` : node.name,
        children: node.children?.length ? toHubFolderTreeOptions(node.children) : undefined,
    }));
}

function AssetHubSideTab({
    theme,
    publicUrl,
    online,
    onInsertHubAsset,
    onInsertColorLook,
    onInsertPose,
}: {
    theme: CanvasTheme;
    publicUrl: string;
    online: boolean;
    onInsertHubAsset?: (item: AssetHubItem) => void;
    onInsertColorLook?: (item: ColorLookItem, source: "hub" | "local", cubeText?: string) => void;
    onInsertPose?: (item: PoseItem) => void;
}) {
    const { message } = App.useApp();
    const token = useUserStore((state) => state.token);
    const localLooks = useColorLookStore((state) => state.localLooks);
    const [hubTab, setHubTab] = useState<"images" | "color-looks" | "poses">("images");
    const [viewMode, setViewMode] = useState<"all" | "canvas_auto">("all");
    const [keyword, setKeyword] = useState("");
    const [lookKeyword, setLookKeyword] = useState("");
    const [poseKeyword, setPoseKeyword] = useState("");
    const [poseFraming, setPoseFraming] = useState<PoseFraming | "">("");
    const [poseCategory, setPoseCategory] = useState<PoseCategory | "">("");
    const [poseCameraAngle, setPoseCameraAngle] = useState<PoseCameraAngle | "">("");
    const [poseFocusTarget, setPoseFocusTarget] = useState<PoseFocusTarget | "">("");
    const [folderId, setFolderId] = useState<string>("");
    const [selectedTag, setSelectedTag] = useState<string>("");
    const [items, setItems] = useState<AssetHubItem[]>([]);
    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [extractingAssetId, setExtractingAssetId] = useState<string | null>(null);
    const [collectingPoseAssetId, setCollectingPoseAssetId] = useState<string | null>(null);
    const [importingCube, setImportingCube] = useState(false);
    const cubeFileInputRef = useRef<HTMLInputElement>(null);

    const foldersQuery = useQuery({
        queryKey: ["canvas-side-hub-folders", token],
        queryFn: () => fetchAssetHubFolders(token),
        enabled: Boolean(token) && online,
        staleTime: 30_000,
        retry: false,
    });

    const tagsQuery = useQuery({
        queryKey: ["canvas-side-hub-tags", token],
        queryFn: () => fetchAssetHubTags(token),
        enabled: Boolean(token) && online,
        staleTime: 30_000,
        retry: false,
    });

    const assetsQuery = useQuery({
        queryKey: ["canvas-side-hub-assets", token, viewMode, keyword, folderId, selectedTag],
        queryFn: () =>
            fetchAssetHubAssets(token, {
                keyword,
                folderId: viewMode === "canvas_auto" ? undefined : folderId || undefined,
                includeSubfolders: Boolean(folderId),
                tag: selectedTag || undefined,
                sourceType: viewMode === "canvas_auto" ? "canvas_auto" : undefined,
                limit: 30,
            }),
        enabled: Boolean(token) && online && hubTab === "images",
        retry: false,
    });

    const colorLooksQuery = useQuery({
        queryKey: ["canvas-side-hub-color-looks", token, lookKeyword],
        queryFn: () =>
            fetchAssetHubColorLooks(
                lookKeyword.trim() ? { keyword: lookKeyword.trim() } : {},
                undefined,
                token,
            ),
        enabled: Boolean(token) && online && hubTab === "color-looks",
        retry: false,
    });

    const posesQuery = useQuery({
        queryKey: ["canvas-side-hub-poses", token, poseKeyword, poseFraming, poseCategory, poseCameraAngle, poseFocusTarget],
        queryFn: () =>
            fetchAssetHubPoses(
                {
                    ...(poseKeyword.trim() ? { keyword: poseKeyword.trim() } : {}),
                    ...(poseFraming ? { framing: poseFraming } : {}),
                    ...(poseCategory ? { poseCategory } : {}),
                    ...(poseCameraAngle ? { cameraAngle: poseCameraAngle } : {}),
                    ...(poseFocusTarget ? { focusTarget: poseFocusTarget } : {}),
                    limit: 60,
                },
                undefined,
                token,
            ),
        enabled: Boolean(token) && online && hubTab === "poses",
        retry: false,
    });

    const hubPoses = posesQuery.data ?? [];

    useEffect(() => {
        if (!assetsQuery.data) return;
        setItems(assetsQuery.data.items || []);
        setNextCursor(assetsQuery.data.nextCursor ?? null);
        setHasMore(Boolean(assetsQuery.data.hasMore));
    }, [assetsQuery.data]);

    const mergedColorLooks = useMemo(() => {
        const hubLooks = colorLooksQuery.data || [];
        const q = lookKeyword.trim().toLowerCase();
        const list: Array<{ item: ColorLookItem; source: "hub" | "local" }> = [
            ...hubLooks.map((item) => ({ item, source: "hub" as const })),
            ...localLooks.map((item) => ({ item, source: "local" as const })),
        ];
        if (!q) return list;
        return list.filter(({ item }) =>
            `${item.name} ${item.category} ${item.recommendedLighting} ${item.promptFragment}`.toLowerCase().includes(q),
        );
    }, [colorLooksQuery.data, localLooks, lookKeyword]);

    const handleExtractLookFromHubAsset = async (item: AssetHubItem) => {
        if (!token || extractingAssetId) return;
        setExtractingAssetId(item.id);
        try {
            const res = await extractAssetHubColorLook({ assetId: item.id, name: `${item.name} · 色调` }, undefined, token);
            let created = res.look ?? res.item ?? res.colorLook;
            if (!created) {
                created = await createAssetHubColorLook(
                    {
                        name: `${item.name} · 色调`,
                        category: "图库提取",
                        sourceAssetId: item.id,
                        sourceAssetName: item.name,
                        palette: res.palette,
                        promptFragment: res.promptFragment,
                        recommendedLighting: res.recommendedLighting,
                        lightingKeywords: res.lightingKeywords,
                        cubeText: res.cubeText,
                        lutSize: 33,
                        lutSource: "auto_oklab",
                    },
                    undefined,
                    token,
                );
            }
            void colorLooksQuery.refetch();
            onInsertColorLook?.(created, "hub", res.cubeText);
            message.success(`已提取「${created.name}」并放入画布`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "提取色调卡失败");
        } finally {
            setExtractingAssetId(null);
        }
    };

    const handleCollectPoseFromHubAsset = async (item: AssetHubItem) => {
        if (!token || collectingPoseAssetId) return;
        setCollectingPoseAssetId(item.id);
        try {
            let analyzed: {
                framing?: PoseFraming;
                poseCategory?: PoseCategory;
                cameraAngle?: PoseCameraAngle;
                focusTarget?: PoseFocusTarget;
                posePrompt?: string;
                notes?: string;
            } = {};
            const imgUrl = item.thumbProxyUrl || item.fileProxyUrl;
            if (imgUrl) {
                try {
                    const blob = await readCanvasImageBlob(undefined, imgUrl);
                    const dataUrl = await blobToDataUrl(blob);
                    analyzed = await analyzePoseWithVlm(dataUrl);
                } catch {
                    // 未配置视觉模型或分析失败时按基础信息收录，用户可在动作卡内补充拆解
                }
            }
            const created = await upsertAssetHubPose(
                {
                    assetId: item.id,
                    assetSha256: item.sha256,
                    name: `${item.name || "动作参考"}`,
                    framing: analyzed.framing || "full_body",
                    poseCategory: analyzed.poseCategory || "standing",
                    cameraAngle: analyzed.cameraAngle || "eye_level",
                    focusTarget: analyzed.focusTarget || "full_look",
                    posePrompt: analyzed.posePrompt || "",
                    notes: analyzed.notes || "",
                    tags: item.tags ?? [],
                    width: item.width,
                    height: item.height,
                },
                undefined,
                token,
            );
            void posesQuery.refetch();
            message.success(`已收录「${created.name}」到团队动作库`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "收录动作库失败");
        } finally {
            setCollectingPoseAssetId(null);
        }
    };

    const handleImportCubeLook = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file || importingCube) return;
        setImportingCube(true);
        try {
            const rawText = await file.text();
            const parsed = parseCubeLut(rawText);
            const cubeText = serializeCubeLut(parsed);
            const name = parsed.title || file.name.replace(/\.cube$/i, "") || "导入 .cube 色调";
            if (online && token) {
                const created = await createAssetHubColorLook(
                    {
                        name,
                        category: "精品 .cube",
                        lutSize: parsed.size,
                        lutSource: "custom_cube",
                        cubeText,
                        palette: [],
                        promptFragment: "custom 3D .cube LUT color grading",
                    },
                    undefined,
                    token,
                );
                void colorLooksQuery.refetch();
                message.success(`已导入「${created.name}」到团队色调库`);
            } else {
                const now = new Date().toISOString();
                const created = useColorLookStore.getState().addLocalLook(
                    {
                        id: `local-cube-${Date.now().toString(36)}`,
                        name,
                        category: "精品 .cube",
                        description: "",
                        sourceAssetId: null,
                        sourceAssetName: "",
                        palette: [],
                        promptFragment: "custom 3D .cube LUT color grading",
                        recommendedLighting: "",
                        lightingKeywords: "",
                        lutSize: parsed.size,
                        lutSource: "custom_cube",
                        lutSha256: "",
                        defaultIntensity: 0.85,
                        defaultSkinProtection: 0.7,
                        defaultSubjectProtection: 0.65,
                        tags: [],
                        ownerName: "本地",
                        createdAt: now,
                        updatedAt: now,
                    },
                    cubeText,
                );
                message.success(`已导入「${created.name}」到本地色调库`);
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导入 .cube 文件失败");
        } finally {
            setImportingCube(false);
        }
    };

    const folderTreeData = useMemo(() => toHubFolderTreeOptions(foldersQuery.data?.tree || []), [foldersQuery.data?.tree]);
    const tagOptions = useMemo(
        () => (tagsQuery.data?.items || []).map((tag) => ({ label: typeof tag.assetCount === "number" ? `${tag.name} (${tag.assetCount})` : tag.name, value: tag.name })),
        [tagsQuery.data?.items],
    );

    const handleLoadMore = async () => {
        if (!token || !nextCursor || loadingMore) return;
        setLoadingMore(true);
        try {
            const page = await fetchAssetHubAssets(token, {
                keyword,
                folderId: viewMode === "canvas_auto" ? undefined : folderId || undefined,
                includeSubfolders: Boolean(folderId),
                tag: selectedTag || undefined,
                sourceType: viewMode === "canvas_auto" ? "canvas_auto" : undefined,
                limit: 30,
                cursor: nextCursor,
            });
            setItems((prev) => {
                const seen = new Set(prev.map((it) => it.id));
                return [...prev, ...(page.items || []).filter((it) => !seen.has(it.id))];
            });
            setNextCursor(page.nextCursor ?? null);
            setHasMore(Boolean(page.hasMore));
        } finally {
            setLoadingMore(false);
        }
    };

    if (!token) {
        return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="请先登录后浏览团队图库" className="pt-16" />;
    }

    if (!online) {
        return (
            <div className="flex flex-col items-center justify-center gap-2 px-4 pt-16 text-center text-xs opacity-70">
                <div>团队图库服务暂未连接</div>
                <button
                    type="button"
                    onClick={() => void ensureAssetHubStatus(token, true)}
                    className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition hover:bg-black/5 dark:hover:bg-white/10"
                    style={{ borderColor: theme.toolbar.border }}
                >
                    <RefreshCw className="size-3" />
                    重新检测
                </button>
            </div>
        );
    }

    return (
        <>
            <div className="mx-3 mb-2 flex items-center gap-1 rounded-lg border p-0.5" style={{ borderColor: theme.node.stroke }}>
                {([
                    ["images", "图片"],
                    ["color-looks", "色调卡"],
                    ["poses", "动作库"],
                ] as const).map(([key, label]) => {
                    const active = hubTab === key;
                    return (
                        <button
                            key={key}
                            type="button"
                            onClick={() => setHubTab(key)}
                            className="flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                            style={{
                                background: active ? theme.toolbar.activeBg : "transparent",
                                color: active ? theme.toolbar.activeText : theme.node.muted,
                            }}
                        >
                            {label}
                        </button>
                    );
                })}
            </div>

            {hubTab === "poses" ? (
                <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex items-center gap-1.5 px-3 pb-2">
                        <Input
                            size="small"
                            allowClear
                            prefix={<Search className="size-3.5 text-stone-400" />}
                            placeholder="搜动作名称、骨骼词、备注"
                            value={poseKeyword}
                            onChange={(event) => setPoseKeyword(event.target.value)}
                        />
                        {(poseKeyword || poseFraming || poseCategory || poseCameraAngle || poseFocusTarget) ? (
                            <button
                                type="button"
                                title="重置动作筛选"
                                onClick={() => {
                                    setPoseKeyword("");
                                    setPoseFraming("");
                                    setPoseCategory("");
                                    setPoseCameraAngle("");
                                    setPoseFocusTarget("");
                                }}
                                className="grid size-6 shrink-0 place-items-center rounded-md opacity-65 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                            >
                                <RotateCcw className="size-3.5" />
                            </button>
                        ) : null}
                        <button
                            type="button"
                            title="刷新动作库"
                            onClick={() => void posesQuery.refetch()}
                            className="grid size-6 shrink-0 place-items-center rounded-md opacity-65 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                        >
                            <RefreshCw className="size-3.5" />
                        </button>
                    </div>
                    <div className="mx-3 mb-2 space-y-1 rounded-lg border p-1.5 text-[10px]" style={{ borderColor: theme.node.stroke }}>
                        <SidePoseFilterRow
                            label="景别"
                            options={POSE_FRAMING_OPTIONS}
                            value={poseFraming}
                            onChange={(v) => setPoseFraming(v as PoseFraming | "")}
                            theme={theme}
                        />
                        <SidePoseFilterRow
                            label="动作"
                            options={POSE_CATEGORY_OPTIONS}
                            value={poseCategory}
                            onChange={(v) => setPoseCategory(v as PoseCategory | "")}
                            theme={theme}
                        />
                        <SidePoseFilterRow
                            label="机位"
                            options={POSE_CAMERA_ANGLE_OPTIONS}
                            value={poseCameraAngle}
                            onChange={(v) => setPoseCameraAngle(v as PoseCameraAngle | "")}
                            theme={theme}
                        />
                        <SidePoseFilterRow
                            label="焦点"
                            options={POSE_FOCUS_TARGET_OPTIONS}
                            value={poseFocusTarget}
                            onChange={(v) => setPoseFocusTarget(v as PoseFocusTarget | "")}
                            theme={theme}
                        />
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
                        {posesQuery.isLoading && !hubPoses.length ? (
                            <div className="flex justify-center pt-16"><Spin size="small" /></div>
                        ) : hubPoses.length ? (
                            <div className="grid grid-cols-2 gap-2">
                                {hubPoses.map((pose) => {
                                    const thumb = assetHubPoseThumbUrl(pose);
                                    return (
                                        <div
                                            key={pose.id}
                                            draggable
                                            onDragStart={(event) => writeAssetHubPoseDragPayload(event.dataTransfer, pose)}
                                            onClick={() => onInsertPose?.(pose)}
                                            title={`点击或拖入画布：${pose.name}\n${formatPoseDimensionSummary(pose)}`}
                                            className="group cursor-pointer overflow-hidden rounded-xl border transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                                            style={{ borderColor: theme.node.stroke, background: theme.node.panel }}
                                        >
                                            <div className="relative aspect-[4/3] w-full overflow-hidden bg-black/5">
                                                {thumb ? (
                                                    <img src={thumb} alt={pose.name} loading="lazy" className="size-full object-contain" />
                                                ) : (
                                                    <span className="grid size-full place-items-center opacity-40">
                                                        <PersonStanding className="size-6" />
                                                    </span>
                                                )}
                                                <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-sky-600/85 px-1 py-0.5 text-[9px] font-medium text-white">
                                                    {POSE_FOCUS_TARGET_LABELS[pose.focusTarget]}
                                                </span>
                                            </div>
                                            <div className="space-y-0.5 p-1.5">
                                                <div className="truncate text-[11px] font-medium" style={{ color: theme.node.text }}>
                                                    {pose.name}
                                                </div>
                                                <div className="truncate text-[9px]" style={{ color: theme.node.muted }}>
                                                    {formatPoseDimensionSummary(pose)}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : (
                            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无动作卡，可在「图片」页点人形图标收录" className="pt-14" />
                        )}
                    </div>
                </div>
            ) : hubTab === "color-looks" ? (
                <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex items-center gap-1.5 px-3 pb-2">
                        <Input
                            size="small"
                            allowClear
                            prefix={<Search className="size-3.5 text-stone-400" />}
                            placeholder="搜色调卡名称、光型"
                            value={lookKeyword}
                            onChange={(event) => setLookKeyword(event.target.value)}
                        />
                        <button
                            type="button"
                            disabled={importingCube}
                            onClick={() => cubeFileInputRef.current?.click()}
                            title="导入标准 .cube LUT 文件"
                            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition hover:bg-black/5 disabled:opacity-45 dark:hover:bg-white/10"
                            style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                        >
                            {importingCube ? <LoaderCircle className="size-3 animate-spin" /> : <Upload className="size-3" />}
                            <span>导入</span>
                        </button>
                        <button
                            type="button"
                            title="刷新色调库"
                            onClick={() => void colorLooksQuery.refetch()}
                            className="grid size-6 shrink-0 place-items-center rounded-md opacity-65 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                        >
                            <RefreshCw className="size-3.5" />
                        </button>
                        <input
                            ref={cubeFileInputRef}
                            type="file"
                            accept=".cube,text/plain"
                            className="hidden"
                            onChange={(e) => void handleImportCubeLook(e)}
                        />
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
                        {colorLooksQuery.isLoading && !mergedColorLooks.length ? (
                            <div className="flex justify-center pt-16"><Spin size="small" /></div>
                        ) : mergedColorLooks.length ? (
                            <div className="space-y-2">
                                {mergedColorLooks.map(({ item, source }) => (
                                    <div
                                        key={`${source}:${item.id}`}
                                        draggable
                                        onDragStart={(event) => {
                                            writeAssetHubColorLookDragPayload(event.dataTransfer, item, {
                                                source: source === "local" ? "local" : "lan-asset-hub",
                                            });
                                        }}
                                        onClick={() => onInsertColorLook?.(item, source)}
                                        className="group cursor-pointer overflow-hidden rounded-xl border p-2 transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                                        style={{ borderColor: theme.node.stroke, background: theme.node.panel }}
                                        title={`点击或拖入画布：${item.name}`}
                                    >
                                        <div className="mb-1.5 flex h-5 w-full overflow-hidden rounded-md border" style={{ borderColor: theme.node.stroke }}>
                                            {item.palette?.length ? (
                                                item.palette.map((entry, idx) => (
                                                    <span
                                                        key={`${entry.role}-${idx}`}
                                                        className="h-full"
                                                        style={{ backgroundColor: entry.hex, flexGrow: Math.max(0.12, entry.weight || 0.2) }}
                                                    />
                                                ))
                                            ) : (
                                                <span className="grid size-full place-items-center text-[10px]" style={{ color: theme.node.muted }}>
                                                    .cube LUT
                                                </span>
                                            )}
                                        </div>
                                        <div className="flex items-center justify-between gap-1.5">
                                            <span className="truncate text-xs font-medium" style={{ color: theme.node.text }}>
                                                {item.name}
                                            </span>
                                            <span className="shrink-0 text-[10px]" style={{ color: theme.node.muted }}>
                                                {source === "hub" ? "团队" : "本地"}
                                            </span>
                                        </div>
                                        <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]" style={{ color: theme.node.muted }}>
                                            {item.recommendedLighting ? (
                                                <span className="inline-flex items-center gap-0.5 rounded border px-1 py-0.5" style={{ borderColor: theme.node.stroke }}>
                                                    <Sun className="size-2.5" />
                                                    {item.recommendedLighting}
                                                </span>
                                            ) : null}
                                            <span className="rounded border px-1 py-0.5" style={{ borderColor: theme.node.stroke }}>
                                                {item.lutSource === "custom_cube" ? "精品 .cube" : `${item.lutSize}³ OKLab`}
                                            </span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无色调卡，可在「图片」页提取或上方导入 .cube" className="pt-16" />
                        )}
                    </div>
                </div>
            ) : (
                <>
                    <div className="flex items-center justify-between gap-1 px-3 pb-2">
                <div className="flex items-center gap-1">
                    {([
                        ["all", "全部图库"],
                        ["canvas_auto", "画布自动沉淀"],
                    ] as const).map(([id, label]) => {
                        const active = viewMode === id;
                        return (
                            <button
                                key={id}
                                type="button"
                                onClick={() => setViewMode(id)}
                                className="rounded-md px-2 py-0.5 text-[11px] font-medium transition hover:bg-black/5 dark:hover:bg-white/10"
                                style={active ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText } : { color: theme.node.muted }}
                            >
                                {label}
                            </button>
                        );
                    })}
                </div>
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        title="刷新图库"
                        onClick={() => {
                            void foldersQuery.refetch();
                            void tagsQuery.refetch();
                            void assetsQuery.refetch();
                        }}
                        className="grid size-6 place-items-center rounded-md opacity-65 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                    >
                        <RefreshCw className="size-3.5" />
                    </button>
                    {publicUrl ? (
                        <a
                            href={publicUrl}
                            target="_blank"
                            rel="noreferrer"
                            title="打开完整团队图库"
                            className="grid size-6 place-items-center rounded-md opacity-65 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                            style={{ color: theme.node.text }}
                        >
                            <ExternalLink className="size-3.5" />
                        </a>
                    ) : null}
                </div>
            </div>
            <div className="grid grid-cols-2 gap-2 px-3 pb-2">
                <div className="min-w-0">
                    <div className="mb-1 text-xs opacity-50" style={{ color: theme.node.text }}>文件夹</div>
                    <TreeSelect
                        size="small"
                        className="w-full"
                        treeData={folderTreeData}
                        value={folderId || undefined}
                        onChange={(value) => setFolderId(typeof value === "string" ? value : "")}
                        disabled={viewMode === "canvas_auto"}
                        allowClear
                        showSearch
                        treeNodeFilterProp="title"
                        placeholder="全部目录"
                    />
                </div>
                <div className="min-w-0">
                    <div className="mb-1 text-xs opacity-50" style={{ color: theme.node.text }}>标签</div>
                    <Select
                        size="small"
                        className="w-full"
                        value={selectedTag || undefined}
                        onChange={(value) => setSelectedTag(value || "")}
                        options={tagOptions}
                        allowClear
                        showSearch
                        placeholder="全部标签"
                    />
                </div>
            </div>
            <div className="flex items-center gap-2 px-3 pb-2">
                <Input
                    size="small"
                    allowClear
                    prefix={<Search className="size-3.5 text-stone-400" />}
                    placeholder="搜索图库名称/标签/提示词"
                    value={keyword}
                    onChange={(event) => setKeyword(event.target.value)}
                />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {assetsQuery.isLoading && !items.length ? (
                    <div className="flex justify-center pt-16"><Spin size="small" /></div>
                ) : items.length ? (
                    <>
                        <div className="grid grid-cols-2 gap-2 px-1 pt-1">
                            {items.map((item) => (
                                <div key={item.id} className="group relative">
                                    <div
                                        draggable
                                        title={`${item.name}${item.aiPrompt ? `\n提示词：${item.aiPrompt}` : ""}\n按住拖入画布或点右上角插入`}
                                        onDragStart={(event) => {
                                            writeAssetHubSidebarDragPayload(event.dataTransfer, [item], folderId || undefined);
                                        }}
                                        className="relative aspect-square cursor-grab overflow-hidden rounded-xl border transition duration-200 hover:-translate-y-0.5 hover:shadow-lg active:cursor-grabbing"
                                        style={{ borderColor: theme.node.stroke, background: theme.node.panel }}
                                    >
                                        {item.thumbProxyUrl ? (
                                            <img
                                                src={item.thumbProxyUrl}
                                                alt={item.name}
                                                loading="lazy"
                                                className="size-full object-cover transition duration-300 group-hover:scale-[1.04]"
                                            />
                                        ) : (
                                            <span className="grid size-full place-items-center"><ImageIcon className="size-7 opacity-40" /></span>
                                        )}
                                        {item.sourceType === "canvas_auto" ? (
                                            <span className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-sky-600/85 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                                                沉淀
                                            </span>
                                        ) : null}
                                        {item.aiPrompt ? (
                                            <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                                                含词
                                            </span>
                                        ) : null}
                                    </div>
                                    <div className="absolute right-1.5 top-1.5 flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                                        <button
                                            type="button"
                                            disabled={collectingPoseAssetId === item.id}
                                            onClick={() => void handleCollectPoseFromHubAsset(item)}
                                            title="一键拆解骨骼并收动作库"
                                            className="grid size-6 place-items-center rounded-md bg-black/65 text-white transition hover:bg-black/85 disabled:opacity-50"
                                        >
                                            {collectingPoseAssetId === item.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <PersonStanding className="size-3.5" />}
                                        </button>
                                        <button
                                            type="button"
                                            disabled={extractingAssetId === item.id}
                                            onClick={() => void handleExtractLookFromHubAsset(item)}
                                            title="一键提取色调卡并放入画布"
                                            className="grid size-6 place-items-center rounded-md bg-black/65 text-white transition hover:bg-black/85 disabled:opacity-50"
                                        >
                                            {extractingAssetId === item.id ? <LoaderCircle className="size-3.5 animate-spin" /> : <Palette className="size-3.5" />}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => onInsertHubAsset?.(item)}
                                            title="插入到画布中心"
                                            className="grid size-6 place-items-center rounded-md bg-black/65 text-white transition hover:bg-black/85"
                                        >
                                            <Plus className="size-3.5" />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                        {hasMore ? (
                            <div className="mt-3 flex justify-center">
                                <button
                                    type="button"
                                    disabled={loadingMore}
                                    onClick={() => void handleLoadMore()}
                                    className="rounded-md px-3 py-1 text-xs opacity-75 transition hover:bg-black/5 hover:opacity-100 disabled:opacity-40 dark:hover:bg-white/10"
                                >
                                    {loadingMore ? "加载中..." : "加载更多"}
                                </button>
                            </div>
                        ) : null}
                    </>
                ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={viewMode === "canvas_auto" ? "暂无画布自动沉淀图片" : "暂无图库素材"} className="pt-16" />
                )}
            </div>
                </>
            )}
        </>
    );
}

function SidePoseFilterRow({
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
    theme: CanvasTheme;
}) {
    return (
        <div className="flex flex-wrap items-center gap-0.5">
            <span className="w-6 shrink-0 font-medium" style={{ color: theme.node.muted }}>
                {label}
            </span>
            {options.map((opt) => {
                const active = value === opt.value;
                return (
                    <button
                        key={opt.value}
                        type="button"
                        onClick={() => onChange(active ? "" : opt.value)}
                        className="rounded-full px-1.5 py-0.5 text-[9px] transition-colors hover:bg-black/5 dark:hover:bg-white/10"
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

function TeamAssetsSideTab({
    theme,
    onAssetDragStart,
    onAssetDragEnd,
    onInsertAsset,
}: {
    theme: CanvasTheme;
    onAssetDragStart: (payload: InsertAssetPayload) => void;
    onAssetDragEnd: () => void;
    onInsertAsset: (payload: InsertAssetPayload) => void;
}) {
    const token = useUserStore((state) => state.token);
    const [keyword, setKeyword] = useState("");
    const [bucket, setBucket] = useState("");
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [page, setPage] = useState(1);

    const query = useQuery({
        queryKey: ["canvas-side-team-assets", token, keyword, bucket, selectedTags, page],
        queryFn: () => fetchTeamAssets(token, { keyword, bucket, tag: selectedTags, includeRaw: true, page, pageSize: ASSET_PAGE_SIZE }),
        enabled: Boolean(token),
        retry: false,
    });
    const items = query.data?.items || [];
    const topTags = query.data?.topTags || [];

    useEffect(() => setPage(1), [keyword, bucket, selectedTags]);

    if (!token) {
        return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="请先登录后查看局域网团队图片库" className="pt-16" />;
    }

    return (
        <>
            <div className="grid grid-cols-2 gap-2 px-3 pb-2">
                <div className="min-w-0">
                    <div className="mb-1 text-xs opacity-50" style={{ color: theme.node.text }}>分类桶</div>
                    <Select
                        size="small"
                        className="w-full"
                        value={bucket}
                        onChange={setBucket}
                        options={[{ label: "全部", value: "" }, ...TEAM_ASSET_BUCKET_OPTIONS.map((item) => ({ label: item.label.split(" (")[0], value: item.value }))]}
                    />
                </div>
                <div className="min-w-0">
                    <div className="mb-1 text-xs opacity-50" style={{ color: theme.node.text }}>标签</div>
                    <Select
                        mode="multiple"
                        size="small"
                        className="w-full"
                        value={selectedTags}
                        placeholder="全部"
                        allowClear
                        maxTagCount={1}
                        onChange={(values) => setSelectedTags(values.includes("") ? [] : values)}
                        options={topTags.map((tag) => ({ label: `${tag.name} (${tag.count})`, value: tag.name }))}
                    />
                </div>
            </div>
            <div className="flex items-center gap-2 px-3 pb-2">
                <Input size="small" allowClear prefix={<Search className="size-3.5 text-stone-400" />} placeholder="搜索团队图片/标签/提示词" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {query.isLoading ? (
                    <div className="flex justify-center pt-16"><Spin size="small" /></div>
                ) : items.length ? (
                    <div className="grid grid-cols-2 gap-2 px-1 pt-1">
                        {items.map((item) => {
                            const payload = teamAssetPayload(item);
                            return (
                                <div key={item.id} className="group relative">
                                    <DraggableAssetCard
                                        theme={theme}
                                        title={item.title || "团队图片"}
                                        savedPrompt={item.prompt}
                                        payload={payload}
                                        kind="image"
                                        imageUrl={item.thumbUrl || item.fileUrl}
                                        text=""
                                        onAssetDragStart={onAssetDragStart}
                                        onAssetDragEnd={onAssetDragEnd}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => onInsertAsset(payload)}
                                        title="插入画布"
                                        className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-md bg-black/65 text-white opacity-0 transition hover:bg-black/85 group-hover:opacity-100"
                                    >
                                        <Plus className="size-3.5" />
                                    </button>
                                    {item.featured ? (
                                        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-medium text-white">精选</span>
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无团队图片" className="pt-16" />
                )}
                {query.data?.total && query.data.total > ASSET_PAGE_SIZE ? (
                    <Pagination className="!mt-3 flex justify-center" size="small" current={page} pageSize={ASSET_PAGE_SIZE} total={query.data.total} showSizeChanger={false} onChange={setPage} />
                ) : null}
            </div>
        </>
    );
}

function teamAssetPayload(item: TeamAsset): InsertAssetPayload {
    return {
        kind: "image",
        dataUrl: item.fileUrl,
        title: item.title || "团队图片",
        prompt: item.prompt || undefined,
        assetId: item.id,
        width: item.width || undefined,
        height: item.height || undefined,
        bytes: item.sizeBytes || undefined,
        mimeType: item.mimeType || "image/png",
        source: "library",
    };
}

function AssetSourceTab({ label, active, theme, onClick }: { label: string; active: boolean; theme: CanvasTheme; onClick: () => void }) {
    return (
        <button type="button" onClick={onClick} className="relative pb-1 text-xs font-semibold transition-opacity" style={{ color: theme.node.text, opacity: active ? 1 : 0.45 }}>
            {label}
            {active ? <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full" style={{ background: theme.toolbar.activeText }} /> : null}
        </button>
    );
}

function MyAssetsTab({ theme, onAdd, onAssetDragStart, onAssetDragEnd }: { theme: CanvasTheme; onAdd: () => void; onAssetDragStart: (payload: InsertAssetPayload) => void; onAssetDragEnd: () => void }) {
    const assets = useAssetStore((state) => state.assets);
    const [keyword, setKeyword] = useState("");
    const [type, setType] = useState("");
    const [category, setCategory] = useState("");
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [page, setPage] = useState(1);
    const categories = useMemo(() => Array.from(new Set(assets.flatMap((asset) => asset.category ? [asset.category] : []))), [assets]);
    const tags = useMemo(() => Array.from(new Set(assets.flatMap((asset) => asset.tags || []))), [assets]);
    const filtered = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        return assets.filter((asset) => {
            if (type && asset.kind !== type) return false;
            if (category && asset.category !== category) return false;
            if (selectedTags.length && !selectedTags.some((tag) => asset.tags.includes(tag))) return false;
            if (!query) return true;
            const promptText = typeof asset.metadata?.prompt === "string" ? asset.metadata.prompt : "";
            const notesText = typeof asset.metadata?.notes === "string" ? asset.metadata.notes : "";
            return [asset.title, asset.category || "", promptText, notesText, ...(asset.tags || [])].join(" ").toLowerCase().includes(query);
        });
    }, [assets, keyword, type, category, selectedTags]);
    const items = filtered.slice((page - 1) * ASSET_PAGE_SIZE, page * ASSET_PAGE_SIZE);

    useEffect(() => setPage((value) => Math.min(value, Math.max(1, Math.ceil(filtered.length / ASSET_PAGE_SIZE)))), [filtered.length]);
    useEffect(() => setPage(1), [keyword, type, category, selectedTags]);

    return (
        <>
            <div className="flex items-center gap-4 px-3 pb-2">
                {ASSET_TYPE_OPTIONS.map((option) => <AssetSourceTab key={option.value || "all"} label={option.label} active={type === option.value} theme={theme} onClick={() => setType(option.value)} />)}
            </div>
            <div className="grid grid-cols-2 gap-2 px-3 pb-2">
                <div className="min-w-0">
                    <div className="mb-1 text-xs opacity-50" style={{ color: theme.node.text }}>分类</div>
                    <Select size="small" className="w-full" value={category} onChange={setCategory} options={[{ label: "全部", value: "" }, ...categories.map((item) => ({ label: item, value: item }))]} />
                </div>
                <div className="min-w-0">
                    <div className="mb-1 text-xs opacity-50" style={{ color: theme.node.text }}>标签</div>
                    <Select mode="multiple" size="small" className="w-full" value={selectedTags} placeholder="全部" allowClear maxTagCount={1} onChange={(values) => setSelectedTags(values.includes("") ? [] : values)} options={[{ label: "全部", value: "" }, ...tags.map((tag) => ({ label: tag, value: tag }))]} />
                </div>
            </div>
            <div className="flex items-center gap-2 px-3 pb-2">
                <Input size="small" allowClear prefix={<Search className="size-3.5 text-stone-400" />} placeholder="搜索素材" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
                <button type="button" onClick={onAdd} className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/10" style={{ color: theme.node.text }}>
                    <Plus className="size-3.5" />
                    添加
                </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {filtered.length ? <div className="grid grid-cols-2 gap-2 px-1 pt-1">{items.map((asset) => <AssetDragCard key={asset.id} asset={asset} theme={theme} onAssetDragStart={onAssetDragStart} onAssetDragEnd={onAssetDragEnd} />)}</div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无素材" className="pt-16" />}
                {filtered.length > ASSET_PAGE_SIZE ? <Pagination className="!mt-3 flex justify-center" size="small" current={page} pageSize={ASSET_PAGE_SIZE} total={filtered.length} showSizeChanger={false} onChange={setPage} /> : null}
            </div>
        </>
    );
}

function LibraryAssetsTab({ theme, onAssetDragStart, onAssetDragEnd }: { theme: CanvasTheme; onAssetDragStart: (payload: InsertAssetPayload) => void; onAssetDragEnd: () => void }) {
    const [keyword, setKeyword] = useState("");
    const [type, setType] = useState("");
    const [category, setCategory] = useState("");
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [page, setPage] = useState(1);
    const query = useQuery({
        queryKey: ["canvas-side-library-assets", keyword, type, category, selectedTags, page],
        queryFn: () => fetchAssetLibrary({ keyword, type, category, tag: selectedTags, page, pageSize: ASSET_PAGE_SIZE }),
        retry: false,
    });
    const items = query.data?.items || [];
    const categories = query.data?.categories || [];
    const tags = query.data?.tags || [];

    useEffect(() => setPage(1), [keyword, type, category, selectedTags]);

    return (
        <>
            <div className="grid grid-cols-2 gap-2 px-3 pb-2">
                <div className="min-w-0">
                    <div className="mb-1 text-xs opacity-50" style={{ color: theme.node.text }}>分类</div>
                    <Select size="small" className="w-full" value={category} onChange={setCategory} options={[{ label: "全部", value: "" }, ...categories.map((item) => ({ label: item, value: item }))]} />
                </div>
                <div className="min-w-0">
                    <div className="mb-1 text-xs opacity-50" style={{ color: theme.node.text }}>标签</div>
                    <Select mode="multiple" size="small" className="w-full" value={selectedTags} placeholder="全部" allowClear maxTagCount={1} onChange={(values) => setSelectedTags(values.includes("") ? [] : values)} options={[{ label: "全部", value: "" }, ...tags.map((tag) => ({ label: tag, value: tag }))]} />
                </div>
            </div>
            <div className="flex items-center gap-2 px-3 pb-2">
                <Input size="small" allowClear prefix={<Search className="size-3.5 text-stone-400" />} placeholder="搜索素材" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
                <Select size="small" variant="borderless" className="w-16" value={type} onChange={setType} options={ASSET_TYPE_OPTIONS} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {query.isLoading ? <div className="flex justify-center pt-16"><Spin size="small" /></div> : items.length ? <div className="grid grid-cols-2 gap-2 px-1 pt-1">{items.map((asset) => <LibraryAssetDragCard key={asset.id} asset={asset} theme={theme} onAssetDragStart={onAssetDragStart} onAssetDragEnd={onAssetDragEnd} />)}</div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无素材" className="pt-16" />}
                {query.data?.total && query.data.total > ASSET_PAGE_SIZE ? <Pagination className="!mt-3 flex justify-center" size="small" current={page} pageSize={ASSET_PAGE_SIZE} total={query.data.total} showSizeChanger={false} onChange={setPage} /> : null}
            </div>
        </>
    );
}

function AssetDragCard({ asset, theme, onAssetDragStart, onAssetDragEnd }: { asset: Asset; theme: CanvasTheme; onAssetDragStart: (payload: InsertAssetPayload) => void; onAssetDragEnd: () => void }) {
    const savedPrompt = typeof asset.metadata?.prompt === "string" ? asset.metadata.prompt.trim() : "";
    return <DraggableAssetCard theme={theme} title={asset.title} savedPrompt={savedPrompt} payload={assetPayload(asset)} kind={asset.kind} imageUrl={asset.kind === "text" ? asset.coverUrl : asset.kind === "image" ? asset.coverUrl || asset.data.dataUrl : asset.kind === "video" ? asset.coverUrl || asset.data.url : ""} text={asset.kind === "text" ? asset.data.content : ""} onAssetDragStart={onAssetDragStart} onAssetDragEnd={onAssetDragEnd} />;
}

function LibraryAssetDragCard({ asset, theme, onAssetDragStart, onAssetDragEnd }: { asset: AssetLibraryItem; theme: CanvasTheme; onAssetDragStart: (payload: InsertAssetPayload) => void; onAssetDragEnd: () => void }) {
    return <DraggableAssetCard theme={theme} title={asset.title} payload={libraryPayload(asset)} kind={asset.type} imageUrl={asset.coverUrl || asset.url} text={asset.content || asset.description} onAssetDragStart={onAssetDragStart} onAssetDragEnd={onAssetDragEnd} />;
}

function DraggableAssetCard({ theme, title, savedPrompt, payload, kind, imageUrl, text, onAssetDragStart, onAssetDragEnd }: { theme: CanvasTheme; title: string; savedPrompt?: string; payload: InsertAssetPayload; kind: "text" | "image" | "video" | "audio"; imageUrl: string; text: string; onAssetDragStart: (payload: InsertAssetPayload) => void; onAssetDragEnd: () => void }) {
    const tooltip = savedPrompt ? `${title}\n提示词：${savedPrompt.slice(0, 160)}` : title;
    return (
        <div
            draggable
            title={tooltip}
            onDragStart={(event) => {
                event.dataTransfer.setData(CANVAS_ASSET_DRAG_TYPE, "asset");
                event.dataTransfer.effectAllowed = "copy";
                onAssetDragStart(payload);
            }}
            onDragEnd={onAssetDragEnd}
            className="group relative aspect-square cursor-grab overflow-hidden rounded-xl border transition duration-200 hover:-translate-y-0.5 hover:shadow-lg active:cursor-grabbing"
            style={{ borderColor: theme.node.stroke, background: theme.node.panel }}
        >
            {kind === "text" ? imageUrl ? <div className="flex size-full flex-col"><img src={imageUrl} alt={title} className="h-1/2 w-full object-cover" /><div className="h-1/2 overflow-hidden whitespace-pre-wrap break-words p-2.5 text-[11px] leading-snug opacity-80">{text}</div></div> : <div className="size-full overflow-hidden whitespace-pre-wrap break-words p-2.5 text-[11px] leading-snug opacity-80">{text}</div> : kind === "audio" ? <span className="grid size-full place-items-center"><Music2 className="size-8 opacity-45" /></span> : imageUrl ? kind === "video" ? <video src={imageUrl + "#t=0.1"} muted playsInline preload="metadata" className="size-full object-cover transition duration-300 group-hover:scale-[1.04]" /> : <img src={imageUrl} alt={title} className="size-full object-cover transition duration-300 group-hover:scale-[1.04]" /> : <span className="grid size-full place-items-center"><FileText className="size-8 opacity-45" /></span>}
            {savedPrompt && kind !== "text" ? (
                <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                    含词
                </span>
            ) : null}
        </div>
    );
}

function assetPayload(asset: Asset): InsertAssetPayload {
    const prompt = typeof asset.metadata?.prompt === "string" ? asset.metadata.prompt : undefined;
    if (asset.kind === "text") return { kind: "text", content: asset.data.content, title: asset.title, assetId: asset.id, source: "asset" };
    if (asset.kind === "image") return { kind: "image", dataUrl: asset.data.dataUrl, storageKey: asset.data.storageKey, title: asset.title, prompt, assetId: asset.id, width: asset.data.width, height: asset.data.height, bytes: asset.data.bytes, mimeType: asset.data.mimeType, source: "asset" };
    if (asset.kind === "video") return { kind: "video", url: asset.data.url, storageKey: asset.data.storageKey, title: asset.title, assetId: asset.id, width: asset.data.width, height: asset.data.height, bytes: asset.data.bytes, mimeType: asset.data.mimeType, source: "asset" };
    return { kind: "audio", url: asset.data.url, storageKey: asset.data.storageKey, title: asset.title, assetId: asset.id, bytes: asset.data.bytes, mimeType: asset.data.mimeType, durationMs: asset.data.durationMs, source: "asset" };
}

function libraryPayload(asset: AssetLibraryItem): InsertAssetPayload {
    if (asset.type === "text") return { kind: "text", content: asset.content, title: asset.title, assetId: asset.id, source: "library" };
    if (asset.type === "image") return { kind: "image", dataUrl: asset.url, title: asset.title, assetId: asset.id, source: "library" };
    if (asset.type === "video") return { kind: "video", url: asset.url, title: asset.title, assetId: asset.id, source: "library" };
    return { kind: "audio", url: asset.url, title: asset.title, assetId: asset.id, source: "library" };
}

const CanvasPromptsTab = memo(function CanvasPromptsTab({ theme, onInsert }: { theme: CanvasTheme; onInsert: (payload: InsertAssetPayload) => void }) {
    const copyText = useCopyText();
    const [keyword, setKeyword] = useState("");
    const [expanded, setExpanded] = useState<Record<string, boolean>>({ system: true });
    const [detail, setDetail] = useState<Prompt | null>(null);
    const categoryQuery = useQuery({
        queryKey: ["canvas-side-prompt-categories"],
        queryFn: () => fetchPrompts({ page: 1, pageSize: 1 }),
        retry: false,
    });
    const categories = useMemo(() => ["system", ...(categoryQuery.data?.categories.filter((category) => category !== "system") || [])], [categoryQuery.data?.categories]);

    return (
        <div className="flex h-full flex-col">
            <div className="px-3 pb-2.5 pt-1">
                <Input size="small" allowClear prefix={<Search className="size-3.5 text-stone-400" />} placeholder="搜索提示词" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {categoryQuery.isLoading ? <div className="flex justify-center pt-16"><Spin size="small" /></div> : (
                    <div className="space-y-2">
                        {categories.map((category) => {
                            const opened = Boolean(expanded[category]) || Boolean(keyword.trim());
                            return <PromptGroup key={category} category={category} keyword={keyword} open={opened} theme={theme} onToggle={() => setExpanded((current) => ({ ...current, [category]: !current[category] }))} onView={setDetail} onInsert={onInsert} />;
                        })}
                    </div>
                )}
            </div>
            <PromptDetailDialog prompt={detail} onClose={() => setDetail(null)} onCopy={(prompt) => copyText(prompt, "已复制提示词")} />
        </div>
    );
});

async function fetchPromptCategory(category: string) {
    const first = await fetchPrompts({ category, page: 1, pageSize: 500 });
    if (first.total <= first.items.length) return first.items;

    const pages = await Promise.all(
        Array.from(
            { length: Math.ceil(first.total / 500) - 1 },
            (_, index) => fetchPrompts({ category, page: index + 2, pageSize: 500 }),
        ),
    );

    return [...first.items, ...pages.flatMap((page) => page.items)];
}

function PromptGroup({ category, keyword, open, theme, onToggle, onView, onInsert }: { category: string; keyword: string; open: boolean; theme: CanvasTheme; onToggle: () => void; onView: (prompt: Prompt) => void; onInsert: (payload: InsertAssetPayload) => void }) {
    const label = category === "system" ? "系统提示词" : category;
    const query = useQuery({
        queryKey: ["canvas-side-prompt-category", category],
        queryFn: () => fetchPromptCategory(category),
        enabled: open,
        staleTime: PROMPT_CACHE_TIME,
        gcTime: PROMPT_CACHE_TIME,
        retry: false,
    });
    const items = useMemo(() => {
        const queryText = keyword.trim().toLowerCase();
        const cachedItems = query.data || [];
        return queryText ? cachedItems.filter((item) => [item.title, item.prompt].join(" ").toLowerCase().includes(queryText)) : cachedItems;
    }, [keyword, query.data]);
    return (
        <div>
            <button type="button" onClick={onToggle} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-xs font-semibold opacity-75 transition hover:opacity-100">
                <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
                <BookOpen className="size-3.5" />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {query.isSuccess && (category === "system" || open) ? <span className="opacity-50">{items.length}</span> : null}
            </button>
            {open ? (
                <div className="space-y-1.5 px-1 pb-2 pt-1">
                    {query.isLoading ? <div className="flex justify-center py-6"><Spin size="small" /></div> : query.isError ? (
                        <button type="button" onClick={() => void query.refetch()} className="block w-full py-4 text-center text-xs text-red-500 opacity-80 transition hover:opacity-100">
                            加载失败，点击重试
                        </button>
                    ) : items.length ? (
                        items.map((item) => <PromptRow key={item.id} item={item} theme={theme} onView={() => onView(item)} onInsert={() => onInsert({ kind: "text", content: item.prompt, title: item.title })} />)
                    ) : (
                        <div className="py-4 text-center text-xs opacity-40">{category === "system" ? "暂无提示词" : "该分类暂无提示词"}</div>
                    )}
                </div>
            ) : null}
        </div>
    );
}

function PromptRow({ item, theme, onView, onInsert }: { item: Prompt; theme: CanvasTheme; onView: () => void; onInsert: () => void }) {
    return (
        <div className="group relative flex items-center gap-2.5 rounded-lg px-2 py-2 transition hover:bg-black/5 dark:hover:bg-white/5">
            {item.coverUrl ? <img src={item.coverUrl} alt="" className="size-10 shrink-0 rounded-md object-cover" loading="lazy" /> : <span className="grid size-10 shrink-0 place-items-center rounded-md" style={{ background: theme.node.panel }}><FileText className="size-4 opacity-50" /></span>}
            <button type="button" onClick={onView} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-medium leading-snug">{item.title}</span>
                <span className="mt-0.5 block truncate text-xs leading-snug opacity-50">{item.prompt}</span>
            </button>
            <div className="flex shrink-0 flex-col items-center gap-0.5">
                <button type="button" onClick={onView} className="grid size-6 place-items-center rounded-md opacity-60 transition hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10" aria-label="查看详情"><Eye className="size-3.5" /></button>
                <button type="button" onClick={onInsert} className="grid size-6 place-items-center rounded-md opacity-60 transition hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10" style={{ color: theme.toolbar.activeText }} aria-label="插入画布"><Plus className="size-3.5" /></button>
            </div>
        </div>
    );
}
