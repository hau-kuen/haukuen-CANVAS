"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { App, Button, Modal } from "antd";
import { Download, Eye, Image as ImageIcon, LoaderCircle, Palette, Sparkles, Sun, Upload, Wand2 } from "lucide-react";
import { nanoid } from "nanoid";
import { canvasThemes } from "@/lib/canvas-theme";
import {
    bakeLutOnImageBlob,
    buildLocalColorLookItem,
    decodeScaledImageData,
    extractColorLookFromImageBlob,
    fetchMergedColorLooks,
    readCanvasImageBlob,
    renderLutPreviewToCanvas,
    triggerBlobDownload,
    type ColorLookCatalogEntry,
} from "@/lib/color-look/canvas-color-look";
import { parseCubeLut, type ParsedCubeLut } from "@/lib/color-look/cube-lut";
import { uploadImage } from "@/services/image-storage";
import { loadCubeLutForLook, useColorLookStore } from "@/stores/use-color-look-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "../types";

export type CanvasColorGradeDialogProps = {
    open: boolean;
    node: CanvasNodeData | null;
    onClose: () => void;
    onBakeSuccess: (payload: {
        sourceNode: CanvasNodeData;
        newNode: CanvasNodeData;
        newConnection: CanvasConnection;
    }) => void;
};

export function CanvasColorGradeDialog({ open, node, onClose, onBakeSuccess }: CanvasColorGradeDialogProps) {
    const { message } = App.useApp();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const token = useUserStore((state) => state.token);
    useColorLookStore((s) => s.localLooks);

    const [catalog, setCatalog] = useState<ColorLookCatalogEntry[]>([]);
    const [selectedKey, setSelectedKey] = useState("");
    const [tempLut, setTempLut] = useState<{ name: string; lut: ParsedCubeLut } | null>(null);
    const [activeLut, setActiveLut] = useState<ParsedCubeLut | null>(null);
    const [baseImageData, setBaseImageData] = useState<ImageData | null>(null);
    const [intensity, setIntensity] = useState(85);
    const [skinProtection, setSkinProtection] = useState(70);
    const [subjectProtection, setSubjectProtection] = useState(65);
    const [splitRatio, setSplitRatio] = useState(0.5);
    const [holdOriginal, setHoldOriginal] = useState(false);
    const [loadingCatalog, setLoadingCatalog] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [extracting, setExtracting] = useState(false);

    const stageRef = useRef<HTMLDivElement>(null);
    const draggingRef = useRef(false);
    const gradedCanvasRef = useRef<HTMLCanvasElement>(null);
    const originalCanvasRef = useRef<HTMLCanvasElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const storageKey = node?.metadata?.storageKey;
    const url = node?.metadata?.content;

    useEffect(() => {
        if (!open || !node) return;
        setTempLut(null);
        setSplitRatio(0.5);
        setHoldOriginal(false);
        setSubmitting(false);
        const controller = new AbortController();
        setLoadingCatalog(true);
        void fetchMergedColorLooks(controller.signal, token)
            .then((items) => {
                if (controller.signal.aborted) return;
                setCatalog(items);
                if (items.length) {
                    const first = items[0];
                    setSelectedKey(`${first.source}:${first.item.id}`);
                    setIntensity(Math.round((first.item.defaultIntensity ?? 0.85) * 100));
                    setSkinProtection(Math.round((first.item.defaultSkinProtection ?? 0.7) * 100));
                    setSubjectProtection(Math.round((first.item.defaultSubjectProtection ?? 0.65) * 100));
                } else {
                    setSelectedKey("");
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoadingCatalog(false);
            });
        return () => controller.abort();
    }, [open, node, token]);

    useEffect(() => {
        if (!open || (!storageKey && !url)) {
            setBaseImageData(null);
            return;
        }
        const controller = new AbortController();
        void readCanvasImageBlob(storageKey, url, { signal: controller.signal })
            .then((blob) => decodeScaledImageData(blob, 760))
            .then((imgData) => {
                if (!controller.signal.aborted) setBaseImageData(imgData);
            })
            .catch(() => {
                if (!controller.signal.aborted) setBaseImageData(null);
            });
        return () => controller.abort();
    }, [open, storageKey, url]);

    useEffect(() => {
        if (tempLut) {
            setActiveLut(tempLut.lut);
            return;
        }
        if (!selectedKey) {
            setActiveLut(null);
            return;
        }
        const [source, ...rest] = selectedKey.split(":");
        const id = rest.join(":");
        const controller = new AbortController();
        void loadCubeLutForLook(id, source === "local" ? "local" : "hub", undefined, controller.signal, token)
            .then((loaded) => {
                if (!controller.signal.aborted) setActiveLut(loaded.parsed);
            })
            .catch(() => {
                if (!controller.signal.aborted) setActiveLut(null);
            });
        return () => controller.abort();
    }, [selectedKey, tempLut, token]);

    useEffect(() => {
        if (!baseImageData) return;
        const raf = window.requestAnimationFrame(() => {
            if (gradedCanvasRef.current) {
                renderLutPreviewToCanvas(gradedCanvasRef.current, baseImageData, holdOriginal ? null : activeLut, {
                    intensity: holdOriginal ? 0 : intensity / 100,
                    skinProtection: skinProtection / 100,
                    subjectProtection: subjectProtection / 100,
                });
            }
            if (originalCanvasRef.current) {
                renderLutPreviewToCanvas(originalCanvasRef.current, baseImageData, null, {
                    intensity: 0,
                    skinProtection: 0,
                    subjectProtection: 0,
                });
            }
        });
        return () => window.cancelAnimationFrame(raf);
    }, [baseImageData, activeLut, intensity, skinProtection, subjectProtection, holdOriginal]);

    const selectedEntry = useMemo(() => {
        if (!selectedKey) return null;
        return catalog.find((entry) => `${entry.source}:${entry.item.id}` === selectedKey) ?? null;
    }, [catalog, selectedKey]);

    const activeLookName = tempLut?.name || selectedEntry?.item.name || "LUT 调色";

    const handleSelectLook = (entry: ColorLookCatalogEntry) => {
        setTempLut(null);
        setSelectedKey(`${entry.source}:${entry.item.id}`);
        setIntensity(Math.round((entry.item.defaultIntensity ?? 0.85) * 100));
        setSkinProtection(Math.round((entry.item.defaultSkinProtection ?? 0.7) * 100));
        setSubjectProtection(Math.round((entry.item.defaultSubjectProtection ?? 0.65) * 100));
    };

    const handleImportTempCube = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        try {
            const text = await file.text();
            const parsed = parseCubeLut(text);
            setTempLut({ name: parsed.title || file.name.replace(/\.cube$/i, ""), lut: parsed });
            message.success(`已载入临时 .cube LUT（${parsed.size}³）`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "解析 .cube 文件失败");
        }
    };

    const handleExtractNewLook = async () => {
        if (extracting || (!storageKey && !url)) return;
        setExtracting(true);
        try {
            const blob = await readCanvasImageBlob(storageKey, url);
            const name = node?.title?.trim() ? `${node.title.trim()} · 色调` : "提取色调卡";
            const extracted = await extractColorLookFromImageBlob(blob, { name });
            const created = useColorLookStore
                .getState()
                .addLocalLook(buildLocalColorLookItem(extracted, { name, sourceAssetName: node?.title || "" }), extracted.cubeText);
            const entry: ColorLookCatalogEntry = { item: created, source: "local" };
            setCatalog((prev) => [entry, ...prev]);
            handleSelectLook(entry);
            message.success("已从当前图片提取并保存为新色调卡");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "提取色调卡失败");
        } finally {
            setExtracting(false);
        }
    };

    const handleBakeToNode = async () => {
        if (!node || !activeLut || submitting) return;
        setSubmitting(true);
        try {
            const blob = await readCanvasImageBlob(storageKey, url);
            const baked = await bakeLutOnImageBlob(blob, activeLut, {
                intensity: intensity / 100,
                skinProtection: skinProtection / 100,
                subjectProtection: subjectProtection / 100,
                fileName: `${node.title || "image"}-${activeLookName}`,
            });
            const uploaded = await uploadImage(baked.file);
            const outputNodeId = `lut-graded-${nanoid(8)}`;
            const newNode: CanvasNodeData = {
                id: outputNodeId,
                type: CanvasNodeType.Image,
                title: `${node.title || "图片"} · ${activeLookName}`,
                position: {
                    x: Math.round(node.position.x + node.width + 120),
                    y: Math.round(node.position.y),
                },
                width: node.width,
                height: node.height,
                metadata: {
                    content: uploaded.url,
                    storageKey: uploaded.storageKey,
                    status: "success",
                    naturalWidth: uploaded.width,
                    naturalHeight: uploaded.height,
                    bytes: uploaded.bytes,
                    mimeType: uploaded.mimeType,
                },
            };
            const newConnection: CanvasConnection = {
                id: `edge-${nanoid(8)}`,
                fromNodeId: node.id,
                toNodeId: outputNodeId,
            };
            onBakeSuccess({ sourceNode: node, newNode, newConnection });
            onClose();
            message.success("已烘焙为新图片节点（保留原图无损）");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "烘焙调色节点失败");
        } finally {
            setSubmitting(false);
        }
    };

    const handleDownloadBaked = async () => {
        if (!node || !activeLut || submitting) return;
        setSubmitting(true);
        try {
            const blob = await readCanvasImageBlob(storageKey, url);
            const baked = await bakeLutOnImageBlob(blob, activeLut, {
                intensity: intensity / 100,
                skinProtection: skinProtection / 100,
                subjectProtection: subjectProtection / 100,
                fileName: `${node.title || "image"}-${activeLookName}`,
            });
            triggerBlobDownload(baked.file, baked.file.name);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导出调色图失败");
        } finally {
            setSubmitting(false);
        }
    };

    const updateSplitFromClientX = (clientX: number) => {
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        setSplitRatio(Math.max(0.05, Math.min(0.95, (clientX - rect.left) / Math.max(1, rect.width))));
    };

    const splitPct = Math.round(splitRatio * 100);

    return (
        <Modal
            open={open}
            title={(
                <div className="flex flex-col gap-0.5">
                    <span>LUT 商业调色工作台</span>
                    <span className="text-xs font-normal opacity-60">
                        基于 3D .cube LUT 与肤色/主体保护的非破坏性实时调色；拖动分割线对比原图与调色成品
                    </span>
                </div>
            )}
            onCancel={onClose}
            width={880}
            centered
            destroyOnHidden
            footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button onClick={() => void handleDownloadBaked()} disabled={submitting || !activeLut || !node} icon={<Download className="size-3.5" />}>
                        下载调色图
                    </Button>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        <Button
                            type="primary"
                            loading={submitting}
                            disabled={!activeLut || !node}
                            onClick={() => void handleBakeToNode()}
                            icon={<Wand2 className="size-3.5" />}
                        >
                            烘焙为新图片节点
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="mt-2 grid grid-cols-1 gap-3.5 text-sm md:grid-cols-[1.15fr_1fr]" style={{ color: theme.node.text }}>
                <div className="flex flex-col gap-2">
                    <div
                        ref={stageRef}
                        onPointerDown={(e) => {
                            draggingRef.current = true;
                            e.currentTarget.setPointerCapture(e.pointerId);
                            updateSplitFromClientX(e.clientX);
                        }}
                        onPointerMove={(e) => {
                            if (draggingRef.current) updateSplitFromClientX(e.clientX);
                        }}
                        onPointerUp={(e) => {
                            draggingRef.current = false;
                            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                                e.currentTarget.releasePointerCapture(e.pointerId);
                            }
                        }}
                        className="relative flex h-[340px] w-full cursor-ew-resize select-none items-center justify-center overflow-hidden rounded-xl border"
                        style={{ borderColor: theme.node.stroke, background: theme.node.panel }}
                    >
                        {baseImageData ? (
                            <>
                                <canvas ref={gradedCanvasRef} className="max-h-full max-w-full object-contain" />
                                {!holdOriginal ? (
                                    <>
                                        <div
                                            className="pointer-events-none absolute inset-0 flex items-center justify-center"
                                            style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                                        >
                                            <canvas ref={originalCanvasRef} className="max-h-full max-w-full object-contain" />
                                        </div>
                                        <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/90 shadow" style={{ left: `${splitPct}%` }} />
                                        <span className="pointer-events-none absolute left-2.5 top-2.5 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white">
                                            原图
                                        </span>
                                        <span className="pointer-events-none absolute right-2.5 top-2.5 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white">
                                            {activeLookName}
                                        </span>
                                    </>
                                ) : (
                                    <span className="pointer-events-none absolute left-2.5 top-2.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white">
                                        按住对比：原图
                                    </span>
                                )}
                            </>
                        ) : (
                            <ImageIcon className="size-8 opacity-35" />
                        )}
                        <button
                            type="button"
                            onPointerDown={(e) => {
                                e.stopPropagation();
                                setHoldOriginal(true);
                            }}
                            onPointerUp={(e) => {
                                e.stopPropagation();
                                setHoldOriginal(false);
                            }}
                            onPointerLeave={() => setHoldOriginal(false)}
                            className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-lg bg-black/60 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm"
                        >
                            <Eye className="size-3.5" />
                            <span>按住对比原图</span>
                        </button>
                    </div>

                    <div className="space-y-2 rounded-xl border p-2.5 text-xs" style={{ borderColor: theme.node.stroke }}>
                        <DialogSliderRow label="调色强度" value={intensity} accent={theme.node.activeStroke} onChange={setIntensity} />
                        <DialogSliderRow label="肤色保护" value={skinProtection} accent={theme.node.activeStroke} onChange={setSkinProtection} />
                        <DialogSliderRow label="主体锁色" value={subjectProtection} accent={theme.node.activeStroke} onChange={setSubjectProtection} />
                    </div>
                </div>

                <div className="flex min-h-0 flex-col gap-2.5">
                    <div className="flex items-center gap-1.5">
                        <Button size="small" className="flex-1 text-xs" onClick={() => fileInputRef.current?.click()} icon={<Upload className="size-3.5" />}>
                            导入临时 .cube
                        </Button>
                        <Button size="small" className="flex-1 text-xs" loading={extracting} onClick={() => void handleExtractNewLook()} icon={<Sparkles className="size-3.5" />}>
                            从当前图提取色调卡
                        </Button>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept=".cube,text/plain"
                            className="hidden"
                            onChange={(e) => void handleImportTempCube(e)}
                        />
                    </div>

                    {tempLut ? (
                        <div
                            className="flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs"
                            style={{ borderColor: theme.node.activeStroke, background: theme.toolbar.activeBg, color: theme.toolbar.activeText }}
                        >
                            <span className="truncate font-medium">临时 LUT：{tempLut.name}</span>
                            <span className="shrink-0 opacity-80">{tempLut.lut.size}³ .cube</span>
                        </div>
                    ) : null}

                    <div className="text-xs font-medium" style={{ color: theme.node.muted }}>
                        团队图库与本地色调卡（{catalog.length}）
                    </div>
                    <div className="thin-scrollbar max-h-[340px] flex-1 space-y-1.5 overflow-y-auto pr-1">
                        {loadingCatalog && !catalog.length ? (
                            <div className="flex items-center justify-center py-10 text-xs" style={{ color: theme.node.muted }}>
                                <LoaderCircle className="mr-1.5 size-4 animate-spin" />
                                正在加载色调卡…
                            </div>
                        ) : !catalog.length ? (
                            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border py-10 text-center text-xs" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>
                                <Palette className="size-6 opacity-40" />
                                <span>暂无色调卡，可点击上方从当前图提取或导入 .cube</span>
                            </div>
                        ) : (
                            catalog.map((entry) => {
                                const key = `${entry.source}:${entry.item.id}`;
                                const active = !tempLut && selectedKey === key;
                                return (
                                    <button
                                        key={key}
                                        type="button"
                                        onClick={() => handleSelectLook(entry)}
                                        className="flex w-full flex-col gap-1.5 rounded-xl border p-2 text-left transition-colors"
                                        style={{
                                            borderColor: active ? theme.node.activeStroke : theme.node.stroke,
                                            background: active ? theme.toolbar.activeBg : "transparent",
                                            color: active ? theme.toolbar.activeText : theme.node.text,
                                        }}
                                    >
                                        <div className="flex h-3 w-full overflow-hidden rounded">
                                            {entry.item.palette.map((p, idx) => (
                                                <span key={`${p.role}-${idx}`} className="h-full flex-1" style={{ backgroundColor: p.hex }} />
                                            ))}
                                        </div>
                                        <div className="flex items-center justify-between gap-1.5">
                                            <span className="truncate text-xs font-medium">{entry.item.name}</span>
                                            <div className="flex shrink-0 items-center gap-1 text-[10px] opacity-80">
                                                {entry.item.recommendedLighting ? (
                                                    <span className="inline-flex items-center gap-0.5 rounded border px-1 py-0.5" style={{ borderColor: theme.node.stroke }}>
                                                        <Sun className="size-2.5" />
                                                        {entry.item.recommendedLighting}
                                                    </span>
                                                ) : null}
                                                <span>{entry.item.lutSource === "custom_cube" ? "精品 .cube" : `${entry.item.lutSize}³ OKLab`}</span>
                                            </div>
                                        </div>
                                    </button>
                                );
                            })
                        )}
                    </div>
                </div>
            </div>
        </Modal>
    );
}

function DialogSliderRow({
    label,
    value,
    accent,
    onChange,
}: {
    label: string;
    value: number;
    accent: string;
    onChange: (val: number) => void;
}) {
    return (
        <label className="flex items-center gap-2.5">
            <span className="w-16 shrink-0 text-[11px]">{label}</span>
            <input
                type="range"
                min={0}
                max={100}
                value={value}
                onChange={(e) => onChange(Number(e.target.value))}
                className="h-1.5 flex-1 cursor-pointer"
                style={{ accentColor: accent }}
            />
            <span className="w-9 shrink-0 text-right text-[11px] tabular-nums">{value}%</span>
        </label>
    );
}
