"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { App } from "antd";
import { Check, Eye, Image as ImageIcon, LoaderCircle, ShieldCheck, Sun, Wand2 } from "lucide-react";
import { nanoid } from "nanoid";
import { canvasThemes } from "@/lib/canvas-theme";
import {
    bakeLutOnImageBlob,
    decodeAlignedMaskData,
    decodeScaledImageData,
    fetchMergedColorLooks,
    readCanvasImageBlob,
    renderLutPreviewToCanvas,
    type ColorLookCatalogEntry,
} from "@/lib/color-look/canvas-color-look";
import type { ColorLookPaletteEntry, ParsedCubeLut } from "@/lib/color-look/cube-lut";
import { uploadImage } from "@/services/image-storage";
import { loadCubeLutForLook, useColorLookStore } from "@/stores/use-color-look-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type CanvasNodeMetadata } from "../types";
import { fitNodeSize } from "../utils/canvas-node-size";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";

type TargetImageEntry = {
    nodeId: string;
    title: string;
    storageKey?: string;
    url?: string;
};

type DecodedPreviewEntry = {
    nodeId: string;
    title: string;
    baseImageData: ImageData;
    alignedMask: Uint8ClampedArray | null;
};

export type CanvasColorGradingNodeProps = {
    node: CanvasNodeData;
    allNodes: CanvasNodeData[];
    connections: CanvasConnection[];
    onUpdateMetadata: (nodeId: string, patch: Partial<CanvasNodeMetadata>) => void;
    onBakeNodes: (payload: {
        gradingNodeId: string;
        newNodes: CanvasNodeData[];
        newConnections: CanvasConnection[];
        gradingPatch: Partial<CanvasNodeMetadata>;
    }) => void;
};

function isMaskCandidate(node: CanvasNodeData): boolean {
    const meta = node.metadata;
    if (meta?.isSubjectMask === true || meta?.background === "transparent") return true;
    return /抠图|遮罩|mask/i.test(node.title || "");
}

function collectUpstreamInputs(
    nodeId: string,
    allNodes: CanvasNodeData[],
    connections: CanvasConnection[],
): {
    upstreamLookNode: CanvasNodeData | null;
    targetImages: TargetImageEntry[];
    maskNode: TargetImageEntry | null;
} {
    const nodeById = new Map(allNodes.map((item) => [item.id, item]));
    const upstream = connections
        .filter((conn) => conn.toNodeId === nodeId)
        .map((conn) => nodeById.get(conn.fromNodeId))
        .filter((item): item is CanvasNodeData => Boolean(item));

    const upstreamLookNode = upstream.find((item) => item.type === CanvasNodeType.ColorLook) ?? null;

    const collected: CanvasNodeData[] = [];
    const seen = new Set<string>();
    const pushIfImage = (candidate: CanvasNodeData) => {
        if (seen.has(candidate.id) || candidate.type === CanvasNodeType.ColorLook || candidate.type === CanvasNodeType.ColorGrading) return;
        if (isCanvasImageNodeType(candidate.type) && (candidate.metadata?.content || candidate.metadata?.storageKey)) {
            seen.add(candidate.id);
            collected.push(candidate);
        }
    };

    for (const item of upstream) {
        if (item.type === CanvasNodeType.Group) {
            allNodes.filter((child) => child.metadata?.groupId === item.id).forEach(pushIfImage);
        } else {
            pushIfImage(item);
        }
    }

    const maskCandidates = collected.filter((entry) => isMaskCandidate(entry));
    const regularImages = collected.filter((entry) => !isMaskCandidate(entry));

    let maskNode: TargetImageEntry | null = null;
    let targets = regularImages;
    if (maskCandidates.length > 0 && regularImages.length > 0) {
        const firstMask = maskCandidates[0];
        maskNode = {
            nodeId: firstMask.id,
            title: firstMask.title,
            storageKey: firstMask.metadata?.storageKey,
            url: firstMask.metadata?.content,
        };
    } else if (regularImages.length === 0 && maskCandidates.length > 0) {
        targets = maskCandidates;
    }

    return {
        upstreamLookNode,
        targetImages: targets.map((entry) => ({
            nodeId: entry.id,
            title: entry.title,
            storageKey: entry.metadata?.storageKey,
            url: entry.metadata?.content,
        })),
        maskNode,
    };
}

export function CanvasColorGradingNode({
    node,
    allNodes,
    connections,
    onUpdateMetadata,
    onBakeNodes,
}: CanvasColorGradingNodeProps) {
    const { message } = App.useApp();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const token = useUserStore((state) => state.token);
    useColorLookStore((s) => s.localLooks);
    const meta = node.metadata ?? {};

    const [intensity, setIntensity] = useState(meta.intensity ?? 85);
    const [skinProtection, setSkinProtection] = useState(meta.skinProtection ?? 70);
    const [subjectProtection, setSubjectProtection] = useState(meta.subjectProtection ?? 65);
    const [splitRatio, setSplitRatio] = useState(0.5);
    const [holdOriginal, setHoldOriginal] = useState(false);
    const [catalog, setCatalog] = useState<ColorLookCatalogEntry[]>([]);
    const [activeLut, setActiveLut] = useState<ParsedCubeLut | null>(null);
    const [lutLoading, setLutLoading] = useState(false);
    const [decodedPreviews, setDecodedPreviews] = useState<DecodedPreviewEntry[]>([]);
    const [baking, setBaking] = useState(false);

    useEffect(() => {
        if (typeof meta.intensity === "number") setIntensity(meta.intensity);
        if (typeof meta.skinProtection === "number") setSkinProtection(meta.skinProtection);
        if (typeof meta.subjectProtection === "number") setSubjectProtection(meta.subjectProtection);
    }, [meta.intensity, meta.skinProtection, meta.subjectProtection]);

    const { upstreamLookNode, targetImages, maskNode } = useMemo(
        () => collectUpstreamInputs(node.id, allNodes, connections),
        [node.id, allNodes, connections],
    );
    const previewTargets = useMemo(() => targetImages.slice(0, 6), [targetImages]);

    useEffect(() => {
        if (upstreamLookNode) return;
        const controller = new AbortController();
        void fetchMergedColorLooks(controller.signal, token)
            .then((items) => {
                if (!controller.signal.aborted) setCatalog(items);
            })
            .catch(() => {});
        return () => controller.abort();
    }, [upstreamLookNode, token]);

    const resolvedLook = useMemo<{
        id: string;
        source: "hub" | "local";
        name: string;
        palette: ColorLookPaletteEntry[];
        recommendedLighting?: string;
        inlineCubeText?: string;
        lutSha256?: string;
    } | null>(() => {
        if (upstreamLookNode) {
            const lookMeta = upstreamLookNode.metadata ?? {};
            return {
                id: lookMeta.lookId || upstreamLookNode.id,
                source: lookMeta.source === "local" ? "local" : "hub",
                name: lookMeta.name || upstreamLookNode.title || "色调卡",
                palette: Array.isArray(lookMeta.palette) ? lookMeta.palette : [],
                recommendedLighting: lookMeta.recommendedLighting,
                inlineCubeText: lookMeta.cubeText,
                lutSha256: lookMeta.lutSha256,
            };
        }
        const selected = catalog.find(
            (entry) => entry.item.id === meta.selectedLookId && (!meta.selectedLookSource || entry.source === meta.selectedLookSource),
        ) ?? catalog[0];
        if (!selected) return null;
        return {
            id: selected.item.id,
            source: selected.source,
            name: selected.item.name,
            palette: selected.item.palette,
            recommendedLighting: selected.item.recommendedLighting,
            lutSha256: selected.item.lutSha256,
        };
    }, [upstreamLookNode, catalog, meta.selectedLookId, meta.selectedLookSource]);

    useEffect(() => {
        if (!resolvedLook?.id) {
            setActiveLut(null);
            return;
        }
        const controller = new AbortController();
        setLutLoading(true);
        void loadCubeLutForLook(
            resolvedLook.id,
            resolvedLook.source,
            resolvedLook.inlineCubeText,
            controller.signal,
            token,
        )
            .then((loaded) => {
                if (!controller.signal.aborted) setActiveLut(loaded.parsed);
            })
            .catch(() => {
                if (!controller.signal.aborted) setActiveLut(null);
            })
            .finally(() => {
                if (!controller.signal.aborted) setLutLoading(false);
            });
        return () => controller.abort();
    }, [resolvedLook?.id, resolvedLook?.source, resolvedLook?.inlineCubeText, resolvedLook?.lutSha256, token]);

    const targetsKey = previewTargets.map((item) => `${item.nodeId}:${item.storageKey || item.url || ""}`).join("|");
    const maskKey = maskNode ? `${maskNode.nodeId}:${maskNode.storageKey || maskNode.url || ""}` : "";

    useEffect(() => {
        if (!previewTargets.length) {
            setDecodedPreviews([]);
            return;
        }
        const controller = new AbortController();
        const maxEdge = previewTargets.length > 1 ? 220 : 420;

        void (async () => {
            try {
                const maskBlob = maskNode
                    ? await readCanvasImageBlob(maskNode.storageKey, maskNode.url, { signal: controller.signal }).catch(() => null)
                    : null;
                const entries = await Promise.all(
                    previewTargets.map(async (target) => {
                        const blob = await readCanvasImageBlob(target.storageKey, target.url, { signal: controller.signal });
                        const baseImageData = await decodeScaledImageData(blob, maxEdge);
                        const alignedMask = maskBlob
                            ? await decodeAlignedMaskData(maskBlob, baseImageData.width, baseImageData.height)
                            : null;
                        return {
                            nodeId: target.nodeId,
                            title: target.title,
                            baseImageData,
                            alignedMask,
                        };
                    }),
                );
                if (!controller.signal.aborted) setDecodedPreviews(entries);
            } catch {
                if (!controller.signal.aborted) setDecodedPreviews([]);
            }
        })();

        return () => controller.abort();
    }, [targetsKey, maskKey]);

    const handleSelectCatalogLook = (value: string) => {
        const [source, ...rest] = value.split(":");
        const id = rest.join(":");
        const found = catalog.find((entry) => entry.source === source && entry.item.id === id);
        if (!found) return;
        const nextIntensity = Math.round((found.item.defaultIntensity ?? 0.85) * 100);
        const nextSkin = Math.round((found.item.defaultSkinProtection ?? 0.7) * 100);
        const nextSubject = Math.round((found.item.defaultSubjectProtection ?? 0.65) * 100);
        setIntensity(nextIntensity);
        setSkinProtection(nextSkin);
        setSubjectProtection(nextSubject);
        onUpdateMetadata(node.id, {
            selectedLookId: found.item.id,
            selectedLookSource: found.source,
            intensity: nextIntensity,
            skinProtection: nextSkin,
            subjectProtection: nextSubject,
        });
    };

    const commitSliders = () => {
        onUpdateMetadata(node.id, { intensity, skinProtection, subjectProtection });
    };

    const handleBake = async () => {
        if (baking) return;
        if (!targetImages.length) {
            message.warning("请先在上游连入至少一张图片或图片组");
            return;
        }
        if (!activeLut) {
            message.warning("请先选择或连入有效的 Color Look 色调卡");
            return;
        }
        setBaking(true);
        const hideLoading = message.loading(`正在全分辨率烘焙 ${targetImages.length} 张调色图…`, 0);
        try {
            const maskBlob = maskNode
                ? await readCanvasImageBlob(maskNode.storageKey, maskNode.url)
                : null;
            const bakedResults = await Promise.all(
                targetImages.map(async (target) => {
                    const sourceBlob = await readCanvasImageBlob(target.storageKey, target.url);
                    const baked = await bakeLutOnImageBlob(sourceBlob, activeLut, {
                        intensity: intensity / 100,
                        skinProtection: skinProtection / 100,
                        subjectProtection: subjectProtection / 100,
                        subjectMaskBlob: maskBlob,
                        fileName: `${target.title || "image"}-${resolvedLook?.name || "lut"}`,
                    });
                    const uploaded = await uploadImage(baked.file);
                    return { target, uploaded };
                }),
            );

            const lookLabel = resolvedLook?.name || "LUT";
            const cols = Math.min(3, bakedResults.length);
            const gap = 28;
            const sizes = bakedResults.map(({ uploaded }) => fitNodeSize(uploaded.width, uploaded.height, 360, 360));
            const cellW = Math.max(...sizes.map((s) => s.width)) + gap;
            const cellH = Math.max(...sizes.map((s) => s.height)) + gap;
            const originX = Math.round(node.position.x + node.width + 120);
            const rows = Math.ceil(bakedResults.length / cols);
            const originY = Math.round(node.position.y + node.height / 2 - (rows * cellH - gap) / 2);

            const groupId = bakedResults.length > 1 ? `group-${nanoid(8)}` : undefined;
            const createdImageNodes: CanvasNodeData[] = bakedResults.map(({ target, uploaded }, idx) => {
                const col = idx % cols;
                const row = Math.floor(idx / cols);
                const size = sizes[idx];
                return {
                    id: `graded-${nanoid(8)}`,
                    type: CanvasNodeType.Image,
                    title: `${target.title || "图片"} · ${lookLabel}`,
                    position: {
                        x: Math.round(originX + col * cellW),
                        y: Math.round(originY + row * cellH),
                    },
                    width: size.width,
                    height: size.height,
                    metadata: {
                        content: uploaded.url,
                        storageKey: uploaded.storageKey,
                        status: "success",
                        naturalWidth: uploaded.width,
                        naturalHeight: uploaded.height,
                        bytes: uploaded.bytes,
                        mimeType: uploaded.mimeType,
                        ...(groupId ? { groupId } : {}),
                    },
                };
            });

            const newNodes: CanvasNodeData[] = [...createdImageNodes];
            if (groupId && createdImageNodes.length > 1) {
                const pad = 24;
                const minX = Math.min(...createdImageNodes.map((n) => n.position.x));
                const minY = Math.min(...createdImageNodes.map((n) => n.position.y));
                const maxX = Math.max(...createdImageNodes.map((n) => n.position.x + n.width));
                const maxY = Math.max(...createdImageNodes.map((n) => n.position.y + n.height));
                newNodes.unshift({
                    id: groupId,
                    type: CanvasNodeType.Group,
                    title: `${lookLabel} · 调色组`,
                    position: { x: minX - pad, y: minY - pad },
                    width: maxX - minX + pad * 2,
                    height: maxY - minY + pad * 2,
                    metadata: { status: "idle" },
                });
            }

            const newConnections: CanvasConnection[] = createdImageNodes.map((newNode) => ({
                id: `edge-${nanoid(8)}`,
                fromNodeId: node.id,
                toNodeId: newNode.id,
            }));

            const firstUploaded = bakedResults[0].uploaded;
            onBakeNodes({
                gradingNodeId: node.id,
                newNodes,
                newConnections,
                gradingPatch: {
                    storageKey: firstUploaded.storageKey,
                    content: firstUploaded.url,
                    naturalWidth: firstUploaded.width,
                    naturalHeight: firstUploaded.height,
                    bytes: firstUploaded.bytes,
                    mimeType: firstUploaded.mimeType,
                    status: "success",
                },
            });
            message.success(`已无损烘焙 ${createdImageNodes.length} 张调色成品`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "烘焙调色成品失败");
        } finally {
            hideLoading();
            setBaking(false);
        }
    };

    if (node.type !== CanvasNodeType.ColorGrading) return null;

    return (
        <div
            className="flex h-full w-full flex-col gap-2 overflow-hidden rounded-[inherit] p-3"
            style={{ background: theme.node.panel, color: theme.node.text }}
        >
            <div className="flex shrink-0 items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {resolvedLook?.palette.length ? (
                        <div className="flex h-3.5 w-10 shrink-0 overflow-hidden rounded border" style={{ borderColor: theme.node.stroke }}>
                            {resolvedLook.palette.map((p, idx) => (
                                <span key={`${p.role}-${idx}`} className="h-full flex-1" style={{ backgroundColor: p.hex }} />
                            ))}
                        </div>
                    ) : null}
                    {upstreamLookNode ? (
                        <span className="truncate text-xs font-semibold" title={resolvedLook?.name}>
                            {resolvedLook?.name || "上游色调卡"}
                        </span>
                    ) : (
                        <select
                            aria-label="选择色调卡"
                            value={resolvedLook ? `${resolvedLook.source}:${resolvedLook.id}` : ""}
                            onChange={(e) => handleSelectCatalogLook(e.target.value)}
                            onPointerDown={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                            data-canvas-shortcuts-ignore
                            data-canvas-no-zoom
                            className="h-6 min-w-0 flex-1 rounded-md border bg-transparent px-1.5 text-xs outline-none"
                            style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                        >
                            {!catalog.length ? <option value="">暂无可用色调卡</option> : null}
                            {catalog.map((entry) => (
                                <option
                                    key={`${entry.source}:${entry.item.id}`}
                                    value={`${entry.source}:${entry.item.id}`}
                                    style={{ background: theme.toolbar.panel, color: theme.node.text }}
                                >
                                    {entry.item.name} ({entry.source === "hub" ? "团队" : "本地"})
                                </option>
                            ))}
                        </select>
                    )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                    {maskNode ? (
                        <span
                            className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px]"
                            style={{ borderColor: theme.node.activeStroke, color: theme.node.activeStroke }}
                            title={`主体锁色遮罩：${maskNode.title}`}
                        >
                            <ShieldCheck className="size-2.5" />
                            已接入主体遮罩
                        </span>
                    ) : null}
                    {resolvedLook?.recommendedLighting ? (
                        <span
                            className="inline-flex max-w-[110px] items-center gap-1 truncate rounded-md border px-1.5 py-0.5 text-[10px]"
                            style={{ borderColor: theme.node.stroke, color: theme.node.muted }}
                            title={`光型前提提示：${resolvedLook.recommendedLighting}（建议先对齐光型前提，避免逆光强压调色导致发灰）`}
                        >
                            <Sun className="size-2.5 shrink-0" />
                            <span className="truncate">{resolvedLook.recommendedLighting}</span>
                        </span>
                    ) : null}
                </div>
            </div>

            <div
                className="relative min-h-0 flex-1 overflow-hidden rounded-xl border"
                style={{ borderColor: theme.node.stroke, background: theme.node.fill }}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
            >
                {!previewTargets.length ? (
                    <div className="flex size-full flex-col items-center justify-center gap-1.5 px-4 text-center" style={{ color: theme.node.muted }}>
                        <ImageIcon className="size-6 opacity-40" />
                        <span className="text-[11px]">连入上游图片节点或图片组，即可实时 LUT 预览</span>
                    </div>
                ) : decodedPreviews.length === 1 ? (
                    <SingleSplitPreviewCanvas
                        entry={decodedPreviews[0]}
                        lut={activeLut}
                        intensity={intensity / 100}
                        skinProtection={skinProtection / 100}
                        subjectProtection={subjectProtection / 100}
                        splitRatio={splitRatio}
                        holdOriginal={holdOriginal}
                        onSplitChange={setSplitRatio}
                        onHoldOriginalChange={setHoldOriginal}
                    />
                ) : decodedPreviews.length > 1 ? (
                    <div className="thin-scrollbar grid size-full grid-cols-2 gap-1.5 overflow-y-auto p-1.5">
                        {decodedPreviews.map((entry) => (
                            <div key={entry.nodeId} className="relative flex aspect-square items-center justify-center overflow-hidden rounded-lg">
                                <LiveLutCanvas
                                    baseImageData={entry.baseImageData}
                                    alignedMask={entry.alignedMask}
                                    lut={holdOriginal ? null : activeLut}
                                    intensity={holdOriginal ? 0 : intensity / 100}
                                    skinProtection={skinProtection / 100}
                                    subjectProtection={subjectProtection / 100}
                                    className="size-full object-contain"
                                />
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="flex size-full items-center justify-center text-xs" style={{ color: theme.node.muted }}>
                        <LoaderCircle className="mr-1.5 size-4 animate-spin" />
                        解码预览中…
                    </div>
                )}

                {lutLoading ? (
                    <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white">
                        加载 LUT…
                    </span>
                ) : null}
                {targetImages.length > 6 ? (
                    <span className="pointer-events-none absolute bottom-1.5 right-2 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white">
                        预览前 6 张，烘焙共 {targetImages.length} 张
                    </span>
                ) : null}
            </div>

            <div
                className="shrink-0 space-y-1.5 text-[11px]"
                data-canvas-no-zoom
                data-canvas-shortcuts-ignore
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <GradingSliderRow
                    label="强度"
                    value={intensity}
                    accent={theme.node.activeStroke}
                    muted={theme.node.muted}
                    onChange={setIntensity}
                    onCommit={commitSliders}
                />
                <GradingSliderRow
                    label="肤色保护"
                    value={skinProtection}
                    accent={theme.node.activeStroke}
                    muted={theme.node.muted}
                    onChange={setSkinProtection}
                    onCommit={commitSliders}
                />
                <GradingSliderRow
                    label="主体锁色"
                    value={subjectProtection}
                    accent={theme.node.activeStroke}
                    muted={theme.node.muted}
                    onChange={setSubjectProtection}
                    onCommit={commitSliders}
                />
            </div>

            <div
                className="flex shrink-0 items-center justify-between gap-2"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
            >
                {decodedPreviews.length > 1 ? (
                    <button
                        type="button"
                        onPointerDown={() => setHoldOriginal(true)}
                        onPointerUp={() => setHoldOriginal(false)}
                        onPointerLeave={() => setHoldOriginal(false)}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                        style={{ color: theme.node.muted }}
                    >
                        <Eye className="size-3.5" />
                        <span>按住对比原图</span>
                    </button>
                ) : (
                    <span className="truncate text-[10px]" style={{ color: theme.node.muted }}>
                        {targetImages.length ? `已接入 ${targetImages.length} 张待调色图` : "保留原图无损调色"}
                    </span>
                )}
                <button
                    type="button"
                    disabled={baking || !targetImages.length || !activeLut}
                    onClick={() => void handleBake()}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
                    style={{ color: theme.node.text }}
                >
                    {baking ? <LoaderCircle className="size-3.5 animate-spin" /> : meta.storageKey ? <Check className="size-3.5" /> : <Wand2 className="size-3.5" />}
                    <span>{baking ? "烘焙中…" : "烘焙出图"}</span>
                </button>
            </div>
        </div>
    );
}

function GradingSliderRow({
    label,
    value,
    accent,
    muted,
    onChange,
    onCommit,
}: {
    label: string;
    value: number;
    accent: string;
    muted: string;
    onChange: (next: number) => void;
    onCommit: () => void;
}) {
    return (
        <label className="flex items-center gap-2">
            <span className="w-14 shrink-0" style={{ color: muted }}>{label}</span>
            <input
                type="range"
                min={0}
                max={100}
                value={value}
                onChange={(e) => onChange(Number(e.target.value))}
                onPointerUp={onCommit}
                onKeyUp={onCommit}
                className="h-1.5 min-w-0 flex-1 cursor-pointer"
                style={{ accentColor: accent }}
            />
            <span className="w-8 shrink-0 text-right tabular-nums">{value}%</span>
        </label>
    );
}

function LiveLutCanvas({
    baseImageData,
    alignedMask,
    lut,
    intensity,
    skinProtection,
    subjectProtection,
    className,
}: {
    baseImageData: ImageData;
    alignedMask: Uint8ClampedArray | null;
    lut: ParsedCubeLut | null;
    intensity: number;
    skinProtection: number;
    subjectProtection: number;
    className?: string;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const el = canvasRef.current;
        if (!el) return;
        const raf = window.requestAnimationFrame(() => {
            renderLutPreviewToCanvas(el, baseImageData, lut, {
                intensity,
                skinProtection,
                subjectProtection,
                subjectMask: alignedMask,
            });
        });
        return () => window.cancelAnimationFrame(raf);
    }, [baseImageData, alignedMask, lut, intensity, skinProtection, subjectProtection]);

    return <canvas ref={canvasRef} className={className} />;
}

function SingleSplitPreviewCanvas({
    entry,
    lut,
    intensity,
    skinProtection,
    subjectProtection,
    splitRatio,
    holdOriginal,
    onSplitChange,
    onHoldOriginalChange,
}: {
    entry: DecodedPreviewEntry;
    lut: ParsedCubeLut | null;
    intensity: number;
    skinProtection: number;
    subjectProtection: number;
    splitRatio: number;
    holdOriginal: boolean;
    onSplitChange: (ratio: number) => void;
    onHoldOriginalChange: (hold: boolean) => void;
}) {
    const containerRef = useRef<HTMLDivElement>(null);
    const draggingRef = useRef(false);

    const updateSplit = (clientX: number) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        const next = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / Math.max(1, rect.width)));
        onSplitChange(next);
    };

    const pct = Math.round(splitRatio * 100);

    return (
        <div
            ref={containerRef}
            className="relative flex size-full select-none items-center justify-center overflow-hidden"
            onPointerDown={(e) => {
                e.stopPropagation();
                draggingRef.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                updateSplit(e.clientX);
            }}
            onPointerMove={(e) => {
                if (!draggingRef.current) return;
                updateSplit(e.clientX);
            }}
            onPointerUp={(e) => {
                draggingRef.current = false;
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                }
            }}
        >
            <LiveLutCanvas
                baseImageData={entry.baseImageData}
                alignedMask={entry.alignedMask}
                lut={holdOriginal ? null : lut}
                intensity={holdOriginal ? 0 : intensity}
                skinProtection={skinProtection}
                subjectProtection={subjectProtection}
                className="max-h-full max-w-full object-contain"
            />
            {!holdOriginal ? (
                <>
                    <div
                        className="pointer-events-none absolute inset-0 flex items-center justify-center"
                        style={{ clipPath: `inset(0 ${100 - pct}% 0 0)` }}
                    >
                        <LiveLutCanvas
                            baseImageData={entry.baseImageData}
                            alignedMask={null}
                            lut={null}
                            intensity={0}
                            skinProtection={0}
                            subjectProtection={0}
                            className="max-h-full max-w-full object-contain"
                        />
                    </div>
                    <div
                        className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/85 shadow"
                        style={{ left: `${pct}%` }}
                    />
                </>
            ) : null}
            <button
                type="button"
                onPointerDown={(e) => {
                    e.stopPropagation();
                    onHoldOriginalChange(true);
                }}
                onPointerUp={(e) => {
                    e.stopPropagation();
                    onHoldOriginalChange(false);
                }}
                onPointerLeave={() => onHoldOriginalChange(false)}
                className="absolute bottom-1.5 right-1.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm"
            >
                {holdOriginal ? "原图" : "对比"}
            </button>
        </div>
    );
}
