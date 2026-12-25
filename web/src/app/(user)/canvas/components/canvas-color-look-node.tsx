"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { App } from "antd";
import { CloudUpload, Download, LoaderCircle, Palette, Sparkles, Sun, Upload } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import {
    PALETTE_ROLE_LABELS,
    blobToDataUrl,
    readCanvasImageBlob,
    refineColorLookPromptWithVlm,
    triggerBlobDownload,
} from "@/lib/color-look/canvas-color-look";
import { parseCubeLut, serializeCubeLut } from "@/lib/color-look/cube-lut";
import {
    createAssetHubColorLook,
    replaceAssetHubColorLookLut,
    updateAssetHubColorLook,
} from "@/services/api/asset-hub";
import { clearColorLookLutCache, loadCubeLutForLook, useColorLookStore } from "@/stores/use-color-look-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type CanvasNodeMetadata } from "../types";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";

export type CanvasColorLookNodeProps = {
    node: CanvasNodeData;
    allNodes: CanvasNodeData[];
    connections: CanvasConnection[];
    onUpdateMetadata: (nodeId: string, patch: Partial<CanvasNodeMetadata>) => void;
};

export function CanvasColorLookNode({ node, allNodes, connections, onUpdateMetadata }: CanvasColorLookNodeProps) {
    const { message } = App.useApp();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const token = useUserStore((state) => state.token);
    const meta = node.metadata ?? {};
    const palette = Array.isArray(meta.palette) ? meta.palette : [];
    const lookId = meta.lookId || node.id;
    const lookSource = meta.source === "local" ? "local" : "hub";
    const lutSize = meta.lutSize || 33;
    const lutOrigin = meta.lutSource === "custom_cube" ? "custom_cube" : "auto_oklab";
    const attachSwatch = Boolean(meta.attachSwatchReference);

    const [promptDraft, setPromptDraft] = useState(meta.promptFragment || "");
    const [refining, setRefining] = useState(false);
    const [syncing, setSyncing] = useState(false);
    const [importing, setImporting] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const upstreamImage = useMemo(() => {
        const incomingIds = new Set(connections.filter((c) => c.toNodeId === node.id).map((c) => c.fromNodeId));
        return allNodes.find(
            (item) => incomingIds.has(item.id) && isCanvasImageNodeType(item.type) && Boolean(item.metadata?.content || item.metadata?.storageKey),
        );
    }, [allNodes, connections, node.id]);

    useEffect(() => {
        setPromptDraft(meta.promptFragment || "");
    }, [meta.promptFragment]);

    const commitPrompt = () => {
        const next = promptDraft.trim();
        if (next === (meta.promptFragment || "").trim()) return;
        onUpdateMetadata(node.id, { promptFragment: next });
        if (lookSource === "local" && lookId) {
            useColorLookStore.getState().updateLocalLook(lookId, { promptFragment: next });
        }
    };

    const resolveCubeText = async (): Promise<string> => {
        if (meta.cubeText?.trim()) return meta.cubeText;
        const loaded = await loadCubeLutForLook(lookId, lookSource, meta.cubeText, undefined, token);
        return loaded.cubeText;
    };

    const handleRefineVlm = async () => {
        if (refining) return;
        setRefining(true);
        try {
            const storageKey = meta.sourceStorageKey || upstreamImage?.metadata?.storageKey;
            const url = upstreamImage?.metadata?.content;
            if (!storageKey && !url) {
                message.warning("请先连入一张参考图，或从图片节点提取色调卡后再使用 AI 精炼");
                return;
            }
            const blob = await readCanvasImageBlob(storageKey, url);
            const dataUrl = await blobToDataUrl(blob);
            const refined = await refineColorLookPromptWithVlm(dataUrl, {
                recommendedLighting: meta.recommendedLighting,
                palette,
            });
            setPromptDraft(refined.promptFragment);
            onUpdateMetadata(node.id, {
                recommendedLighting: refined.recommendedLighting,
                lightingKeywords: refined.lightingKeywords,
                promptFragment: refined.promptFragment,
            });
            if (lookSource === "local" && lookId) {
                useColorLookStore.getState().updateLocalLook(lookId, refined);
            }
            message.success("已提纯去主体光影与色调描述词");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "AI 精炼光影词失败");
        } finally {
            setRefining(false);
        }
    };

    const handleToggleSwatch = () => {
        const next = !attachSwatch;
        onUpdateMetadata(node.id, { attachSwatchReference: next });
        message.success(next ? "已开启：生图时附带无主体色盘渐变图" : "已关闭：生图时仅注入光影色调文本");
    };

    const handleImportCube = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file || importing) return;
        setImporting(true);
        try {
            const rawText = await file.text();
            const parsed = parseCubeLut(rawText);
            const normalizedCube = serializeCubeLut(parsed);
            if (lookSource === "hub" && meta.lookId) {
                await replaceAssetHubColorLookLut(
                    meta.lookId,
                    { cubeText: normalizedCube, lutSource: "custom_cube", lutSize: parsed.size },
                    undefined,
                    token,
                );
                clearColorLookLutCache(meta.lookId);
            } else if (lookId) {
                useColorLookStore.getState().updateLocalLook(
                    lookId,
                    { lutSource: "custom_cube", lutSize: parsed.size },
                    normalizedCube,
                );
            }
            onUpdateMetadata(node.id, {
                cubeText: normalizedCube,
                lutSource: "custom_cube",
                lutSize: parsed.size,
            });
            message.success(`已导入 ${parsed.size}³ 精品 .cube LUT`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导入 .cube 文件失败");
        } finally {
            setImporting(false);
        }
    };

    const handleExportCube = async () => {
        try {
            const cubeText = await resolveCubeText();
            const filename = `${(meta.name || node.title || "color-look").replace(/[\\/:*?"<>|]/g, "_")}.cube`;
            triggerBlobDownload(new Blob([cubeText], { type: "text/plain;charset=utf-8" }), filename);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导出 .cube 失败");
        }
    };

    const handleSyncToHub = async () => {
        if (syncing) return;
        if (!token) {
            message.warning("请先登录后再同步到团队图库");
            return;
        }
        setSyncing(true);
        try {
            const name = (meta.name || node.title || "色调卡").trim();
            const prompt = promptDraft.trim();
            if (lookSource === "hub" && meta.lookId) {
                const updated = await updateAssetHubColorLook(
                    meta.lookId,
                    {
                        name,
                        promptFragment: prompt,
                        recommendedLighting: meta.recommendedLighting,
                        lightingKeywords: meta.lightingKeywords,
                        palette,
                    },
                    undefined,
                    token,
                );
                onUpdateMetadata(node.id, { name: updated.name, promptFragment: updated.promptFragment });
                message.success("已同步更新到团队色调库");
            } else {
                const cubeText = await resolveCubeText();
                const created = await createAssetHubColorLook(
                    {
                        name,
                        category: meta.category || "画布沉淀",
                        description: meta.description || "",
                        palette,
                        promptFragment: prompt,
                        recommendedLighting: meta.recommendedLighting,
                        lightingKeywords: meta.lightingKeywords,
                        lutSize,
                        lutSource: lutOrigin,
                        cubeText,
                        defaultIntensity: meta.defaultIntensity ?? 0.85,
                        defaultSkinProtection: meta.defaultSkinProtection ?? 0.7,
                        defaultSubjectProtection: meta.defaultSubjectProtection ?? 0.65,
                        tags: meta.tags,
                    },
                    undefined,
                    token,
                );
                onUpdateMetadata(node.id, {
                    lookId: created.id,
                    source: "hub",
                    lutSha256: created.lutSha256,
                });
                message.success("已保存到团队图库色调卡");
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "同步团队图库失败");
        } finally {
            setSyncing(false);
        }
    };

    if (node.type !== CanvasNodeType.ColorLook) return null;

    return (
        <div
            className="flex h-full w-full flex-col gap-2 overflow-hidden rounded-[inherit] p-3"
            style={{ background: theme.node.panel, color: theme.node.text }}
        >
            <div
                className="flex h-7 w-full shrink-0 overflow-hidden rounded-xl border"
                style={{ borderColor: theme.node.stroke }}
            >
                {palette.length ? (
                    palette.map((entry, idx) => (
                        <div
                            key={`${entry.role}-${idx}`}
                            className="h-full transition-[flex-grow]"
                            style={{
                                backgroundColor: entry.hex,
                                flexGrow: Math.max(0.12, entry.weight || 0.2),
                            }}
                            title={`${PALETTE_ROLE_LABELS[entry.role] || entry.role} · ${entry.hex.toUpperCase()}`}
                        />
                    ))
                ) : (
                    <div className="grid size-full place-items-center text-[10px]" style={{ color: theme.node.muted }}>
                        无色盘数据
                    </div>
                )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="min-w-0 flex-1 truncate text-xs font-semibold" title={meta.name || node.title}>
                    {meta.name || node.title || "色调卡"}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                    {meta.recommendedLighting ? (
                        <span
                            className="inline-flex max-w-[120px] items-center gap-1 truncate rounded-md border px-1.5 py-0.5 text-[10px]"
                            style={{ borderColor: theme.node.stroke, color: theme.node.muted }}
                            title={`推荐光型：${meta.recommendedLighting}`}
                        >
                            <Sun className="size-2.5 shrink-0" />
                            <span className="truncate">{meta.recommendedLighting}</span>
                        </span>
                    ) : null}
                    <span
                        className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                        style={{ borderColor: theme.node.stroke, color: theme.node.muted }}
                    >
                        {lutOrigin === "custom_cube" ? "精品 .cube" : `${lutSize}³ OKLab`}
                    </span>
                </div>
            </div>

            <textarea
                value={promptDraft}
                onChange={(e) => setPromptDraft(e.target.value)}
                onBlur={commitPrompt}
                onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.currentTarget.blur();
                    }
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
                data-canvas-shortcuts-ignore
                data-canvas-no-zoom
                placeholder="去主体光影与色调语义（向上游生图模型注入，严禁包含人物或商品主体）..."
                className="thin-scrollbar min-h-0 w-full flex-1 resize-none rounded-xl border bg-transparent px-2.5 py-2 text-[11px] leading-4 outline-none select-text"
                style={{ borderColor: theme.node.stroke, color: theme.node.text }}
            />

            <div
                className="flex shrink-0 items-center justify-between gap-0.5 pt-0.5"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <button
                    type="button"
                    disabled={refining}
                    onClick={() => void handleRefineVlm()}
                    title="使用 AI 提纯去主体光影、色温与颗粒语义"
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors hover:bg-black/5 disabled:opacity-45 dark:hover:bg-white/10"
                    style={{ color: theme.node.text }}
                >
                    {refining ? <LoaderCircle className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
                    <span>AI精炼</span>
                </button>
                <button
                    type="button"
                    aria-pressed={attachSwatch}
                    onClick={handleToggleSwatch}
                    title="开启后向上游生图模型附加无主体色盘渐变图，绝不传入原图主体"
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    style={{
                        background: attachSwatch ? theme.toolbar.activeBg : "transparent",
                        color: attachSwatch ? theme.toolbar.activeText : theme.node.muted,
                    }}
                >
                    <Palette className="size-3" />
                    <span>色盘图</span>
                </button>
                <button
                    type="button"
                    disabled={importing}
                    onClick={() => fileInputRef.current?.click()}
                    title="导入 Capture One / DaVinci 导出的标准 .cube LUT"
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors hover:bg-black/5 disabled:opacity-45 dark:hover:bg-white/10"
                    style={{ color: theme.node.muted }}
                >
                    <Upload className="size-3" />
                    <span>导入</span>
                </button>
                <button
                    type="button"
                    onClick={() => void handleExportCube()}
                    title="导出标准 .cube 文件"
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    style={{ color: theme.node.muted }}
                >
                    <Download className="size-3" />
                    <span>导出</span>
                </button>
                <button
                    type="button"
                    disabled={syncing}
                    onClick={() => void handleSyncToHub()}
                    title={lookSource === "hub" ? "同步修改到团队图库" : "上传保存到团队图库"}
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors hover:bg-black/5 disabled:opacity-45 dark:hover:bg-white/10"
                    style={{ color: theme.node.text }}
                >
                    {syncing ? <LoaderCircle className="size-3 animate-spin" /> : <CloudUpload className="size-3" />}
                    <span>{lookSource === "hub" ? "同步" : "存库"}</span>
                </button>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept=".cube,text/plain"
                    className="hidden"
                    onChange={(e) => void handleImportCube(e)}
                />
            </div>
        </div>
    );
}
