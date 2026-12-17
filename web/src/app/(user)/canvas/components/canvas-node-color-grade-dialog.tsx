"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Modal, Slider, Tag, Tooltip } from "antd";
import { Brush, CopyCheck, Eraser, Eye, Layers, RotateCcw, Sliders, Sparkles, Trash2, Upload } from "lucide-react";

import { imageToDataUrl } from "@/services/image-storage";
import type { CanvasNodeColorGrade, CanvasNodeData } from "../types";
import {
    COLOR_GRADE_PRESETS,
    DEFAULT_COLOR_GRADE,
    applyColorGradeToRgba,
    isColorGradeActive,
    normalizeColorGrade,
    parseCubeLut,
    renderColorGradedImageDataUrl,
    type ParsedCubeLut,
} from "../utils/canvas-color-grade";

type CanvasNodeColorGradeDialogProps = {
    open: boolean;
    node: CanvasNodeData | null;
    syncTargetCount: number;
    onClose: () => void;
    onSave: (nodeId: string, grade: CanvasNodeColorGrade | undefined) => void;
    onSyncLook?: (sourceNodeId: string, grade: CanvasNodeColorGrade) => void;
    onBakeNewNode?: (nodeId: string, gradedDataUrl: string, width: number, height: number, grade: CanvasNodeColorGrade) => Promise<void> | void;
};

type SliderKey = "exposure" | "contrast" | "saturation" | "temperature" | "tint" | "highlights" | "shadows" | "grain";

const SLIDER_ROWS: Array<{ key: SliderKey; label: string; min: number; max: number }> = [
    { key: "exposure", label: "曝光", min: -100, max: 100 },
    { key: "contrast", label: "对比度", min: -100, max: 100 },
    { key: "saturation", label: "饱和度", min: -100, max: 100 },
    { key: "temperature", label: "色温（冷↔暖）", min: -100, max: 100 },
    { key: "tint", label: "色调（绿↔品红）", min: -100, max: 100 },
    { key: "highlights", label: "高光", min: -100, max: 100 },
    { key: "shadows", label: "阴影", min: -100, max: 100 },
    { key: "grain", label: "胶片颗粒", min: 0, max: 100 },
];

export function CanvasNodeColorGradeDialog({
    open,
    node,
    syncTargetCount,
    onClose,
    onSave,
    onSyncLook,
    onBakeNewNode,
}: CanvasNodeColorGradeDialogProps) {
    const { message } = App.useApp();
    const [grade, setGrade] = useState<CanvasNodeColorGrade>(DEFAULT_COLOR_GRADE);
    const [comparingOriginal, setComparingOriginal] = useState(false);
    const [maskTool, setMaskTool] = useState<"none" | "brush" | "eraser">("none");
    const [brushSize, setBrushSize] = useState(28);
    const [loadingImage, setLoadingImage] = useState(false);
    const [baking, setBaking] = useState(false);
    const [previewSize, setPreviewSize] = useState({ width: 0, height: 0 });
    const [maskVersion, setMaskVersion] = useState(0);

    const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const baseImageDataRef = useRef<ImageData | null>(null);
    const fullDataUrlRef = useRef<string>("");
    const drawingRef = useRef(false);
    const lastPointRef = useRef<{ x: number; y: number } | null>(null);
    const lutInputRef = useRef<HTMLInputElement | null>(null);

    const parsedLut = useMemo<ParsedCubeLut | null>(() => {
        if (!grade.lutCubeText) return null;
        try {
            return parseCubeLut(grade.lutCubeText);
        } catch {
            return null;
        }
    }, [grade.lutCubeText]);

    // Initialize state & load source image when opening
    useEffect(() => {
        if (!open || !node?.metadata?.content) return;
        const initial = normalizeColorGrade(node.metadata.colorGrade ?? { ...DEFAULT_COLOR_GRADE, enabled: true });
        setGrade({ ...initial, enabled: true });
        setComparingOriginal(false);
        setMaskTool("none");
        let cancelled = false;

        async function loadSource() {
            setLoadingImage(true);
            try {
                const rawSrc = node?.metadata?.content || "";
                const storageKey = node?.metadata?.storageKey;
                let dataUrl = await imageToDataUrl({ dataUrl: rawSrc, url: rawSrc, storageKey });
                if (!dataUrl && rawSrc.startsWith("blob:")) {
                    const blob = await fetch(rawSrc).then((res) => res.blob());
                    dataUrl = await new Promise<string>((resolve, reject) => {
                        const reader = new FileReader();
                        reader.onload = () => resolve(String(reader.result || ""));
                        reader.onerror = () => reject(new Error("读取本地图片失败"));
                        reader.readAsDataURL(blob);
                    });
                }
                if (!dataUrl) throw new Error("无法读取当前图片数据");
                if (cancelled) return;
                fullDataUrlRef.current = dataUrl;

                const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                    const el = new Image();
                    el.onload = () => resolve(el);
                    el.onerror = () => reject(new Error("无法加载图片"));
                    el.src = dataUrl;
                });
                if (cancelled) return;

                const maxDim = 760;
                const nw = Math.max(1, img.naturalWidth || img.width);
                const nh = Math.max(1, img.naturalHeight || img.height);
                const scale = Math.max(nw, nh) > maxDim ? maxDim / Math.max(nw, nh) : 1;
                const w = Math.max(1, Math.round(nw * scale));
                const h = Math.max(1, Math.round(nh * scale));

                const off = document.createElement("canvas");
                off.width = w;
                off.height = h;
                const offCtx = off.getContext("2d", { willReadFrequently: true });
                if (!offCtx) throw new Error("Canvas 上下文不可用");
                offCtx.drawImage(img, 0, 0, w, h);
                baseImageDataRef.current = offCtx.getImageData(0, 0, w, h);
                setPreviewSize({ width: w, height: h });

                // Restore existing protect mask if present
                requestAnimationFrame(() => {
                    const maskCanvas = maskCanvasRef.current;
                    if (!maskCanvas) return;
                    maskCanvas.width = w;
                    maskCanvas.height = h;
                    const mCtx = maskCanvas.getContext("2d", { willReadFrequently: true });
                    if (!mCtx) return;
                    mCtx.clearRect(0, 0, w, h);
                    if (initial.protectMaskDataUrl) {
                        const maskImg = new Image();
                        maskImg.onload = () => {
                            mCtx.clearRect(0, 0, w, h);
                            mCtx.drawImage(maskImg, 0, 0, w, h);
                            setMaskVersion((v) => v + 1);
                        };
                        maskImg.src = initial.protectMaskDataUrl;
                    } else {
                        setMaskVersion((v) => v + 1);
                    }
                });
            } catch (error) {
                if (!cancelled) message.error(error instanceof Error ? error.message : "加载图片失败");
            } finally {
                if (!cancelled) setLoadingImage(false);
            }
        }

        void loadSource();
        return () => {
            cancelled = true;
        };
    }, [open, node, message]);

    // Re-render preview whenever grade, compare toggle, or mask changes
    useEffect(() => {
        const base = baseImageDataRef.current;
        const previewCanvas = previewCanvasRef.current;
        if (!open || !base || !previewCanvas || previewSize.width <= 0) return;

        const timer = window.setTimeout(() => {
            previewCanvas.width = base.width;
            previewCanvas.height = base.height;
            const ctx = previewCanvas.getContext("2d");
            if (!ctx) return;

            const working = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
            if (!comparingOriginal && isColorGradeActive(grade)) {
                let protectMaskRgba: Uint8ClampedArray | null = null;
                const maskCanvas = maskCanvasRef.current;
                if (maskCanvas && maskCanvas.width === base.width && maskCanvas.height === base.height) {
                    const mCtx = maskCanvas.getContext("2d", { willReadFrequently: true });
                    if (mCtx) protectMaskRgba = mCtx.getImageData(0, 0, base.width, base.height).data;
                }
                applyColorGradeToRgba(working.data, grade, { lut: parsedLut, protectMaskRgba });
            }
            ctx.putImageData(working, 0, 0);
        }, 24);

        return () => window.clearTimeout(timer);
    }, [open, grade, parsedLut, comparingOriginal, previewSize, maskVersion]);

    const exportMaskDataUrl = useCallback((): string | undefined => {
        const maskCanvas = maskCanvasRef.current;
        if (!maskCanvas || maskCanvas.width <= 0 || maskCanvas.height <= 0) return undefined;
        const mCtx = maskCanvas.getContext("2d", { willReadFrequently: true });
        if (!mCtx) return undefined;
        const data = mCtx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
        let hasMask = false;
        for (let i = 3; i < data.length; i += 4) {
            if (data[i] > 0) {
                hasMask = true;
                break;
            }
        }
        return hasMask ? maskCanvas.toDataURL("image/png") : undefined;
    }, []);

    const getCanvasPoint = (event: React.PointerEvent<HTMLCanvasElement>) => {
        const canvas = maskCanvasRef.current;
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        return {
            x: ((event.clientX - rect.left) / rect.width) * canvas.width,
            y: ((event.clientY - rect.top) / rect.height) * canvas.height,
        };
    };

    const drawMaskStroke = (from: { x: number; y: number }, to: { x: number; y: number }) => {
        const canvas = maskCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.lineWidth = brushSize;
        if (maskTool === "eraser") {
            ctx.globalCompositeOperation = "destination-out";
            ctx.strokeStyle = "rgba(0,0,0,1)";
        } else {
            ctx.globalCompositeOperation = "source-over";
            ctx.strokeStyle = "rgba(34, 197, 94, 0.9)";
        }
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.restore();
    };

    const handleMaskPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
        if (maskTool === "none") return;
        const pt = getCanvasPoint(event);
        if (!pt) return;
        drawingRef.current = true;
        lastPointRef.current = pt;
        event.currentTarget.setPointerCapture(event.pointerId);
        drawMaskStroke(pt, pt);
    };

    const handleMaskPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
        if (!drawingRef.current || maskTool === "none") return;
        const pt = getCanvasPoint(event);
        if (!pt || !lastPointRef.current) return;
        drawMaskStroke(lastPointRef.current, pt);
        lastPointRef.current = pt;
    };

    const handleMaskPointerUp = () => {
        if (!drawingRef.current) return;
        drawingRef.current = false;
        lastPointRef.current = null;
        setMaskVersion((v) => v + 1);
    };

    const clearProtectMask = () => {
        const canvas = maskCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
        setGrade((prev) => ({ ...prev, protectMaskDataUrl: undefined }));
        setMaskVersion((v) => v + 1);
    };

    const handleLutFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        try {
            const text = await file.text();
            const parsed = parseCubeLut(text);
            setGrade((prev) => ({
                ...prev,
                enabled: true,
                lutName: file.name.replace(/\.cube$/i, "") || parsed.title,
                lutSize: parsed.size,
                lutCubeText: text,
                lutStrength: prev.lutStrength ?? 100,
            }));
            message.success(`已加载 3D LUT：${parsed.title}（${parsed.size}³）`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "解析 .cube LUT 文件失败");
        }
    };

    const buildFinalGrade = (): CanvasNodeColorGrade => {
        const protectMaskDataUrl = exportMaskDataUrl();
        return normalizeColorGrade({
            ...grade,
            enabled: true,
            protectMaskDataUrl,
        });
    };

    const handleSave = () => {
        if (!node) return;
        const finalGrade = buildFinalGrade();
        onSave(node.id, isColorGradeActive(finalGrade) ? finalGrade : undefined);
        onClose();
    };

    const handleSyncLook = () => {
        if (!node || !onSyncLook) return;
        const finalGrade = buildFinalGrade();
        onSave(node.id, isColorGradeActive(finalGrade) ? finalGrade : undefined);
        onSyncLook(node.id, { ...finalGrade, protectMaskDataUrl: undefined, referenceLookNodeId: node.id });
        onClose();
    };

    const handleBake = async () => {
        if (!node || !onBakeNewNode || !fullDataUrlRef.current) return;
        const finalGrade = buildFinalGrade();
        if (!isColorGradeActive(finalGrade)) {
            message.warning("请先调整至少一项调色参数或载入 LUT");
            return;
        }
        setBaking(true);
        try {
            const rendered = await renderColorGradedImageDataUrl(fullDataUrlRef.current, finalGrade, { mimeType: "image/png" });
            await onBakeNewNode(node.id, rendered.dataUrl, rendered.width, rendered.height, finalGrade);
            onClose();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "烘焙调色图失败");
        } finally {
            setBaking(false);
        }
    };

    const handleReset = () => {
        clearProtectMask();
        setGrade({ ...DEFAULT_COLOR_GRADE, enabled: true });
    };

    return (
        <Modal
            open={open}
            title={(
                <div className="flex items-center gap-2">
                    <Sliders className="size-4 text-primary" />
                    <span>非破坏性调色 &amp; Look</span>
                    {node ? <Tag className="!m-0 text-xs">{node.title}</Tag> : null}
                </div>
            )}
            onCancel={onClose}
            width={980}
            destroyOnHidden
            footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Button icon={<RotateCcw className="size-3.5" />} onClick={handleReset}>
                            重置全部
                        </Button>
                        {onSyncLook && syncTargetCount > 0 ? (
                            <Tooltip title="把当前曝光/色温/LUT 同步到同组或当前多选的其他图片节点，不覆盖各自的主体保护蒙版">
                                <Button icon={<CopyCheck className="size-3.5" />} onClick={handleSyncLook}>
                                    同步 Look 到 {syncTargetCount} 张关联图
                                </Button>
                            </Tooltip>
                        ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        {onBakeNewNode ? (
                            <Button loading={baking} disabled={loadingImage} icon={<Layers className="size-3.5" />} onClick={() => void handleBake()}>
                                烘焙为新图节点
                            </Button>
                        ) : null}
                        <Button type="primary" onClick={handleSave}>
                            保存无损调色
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="grid grid-cols-1 gap-4 pt-1 md:grid-cols-[1.35fr_1fr]">
                {/* Left: Preview & Subject Protect Mask */}
                <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/10 px-2.5 py-1.5 dark:border-white/10">
                        <div className="flex items-center gap-1.5">
                            <Tooltip title="关闭画笔，正常预览">
                                <Button size="small" type={maskTool === "none" ? "primary" : "default"} onClick={() => setMaskTool("none")}>
                                    预览
                                </Button>
                            </Tooltip>
                            <Tooltip title="涂抹鞋服产品本体等需锁色的区域，调色时将自动保护原色">
                                <Button size="small" type={maskTool === "brush" ? "primary" : "default"} icon={<Brush className="size-3.5" />} onClick={() => setMaskTool("brush")}>
                                    主体保护画笔
                                </Button>
                            </Tooltip>
                            <Button size="small" type={maskTool === "eraser" ? "primary" : "default"} icon={<Eraser className="size-3.5" />} onClick={() => setMaskTool("eraser")}>
                                橡皮擦
                            </Button>
                            <Button size="small" icon={<Trash2 className="size-3.5" />} onClick={clearProtectMask}>
                                清空蒙版
                            </Button>
                        </div>
                        <Button
                            size="small"
                            icon={<Eye className="size-3.5" />}
                            type={comparingOriginal ? "primary" : "default"}
                            onMouseDown={() => setComparingOriginal(true)}
                            onMouseUp={() => setComparingOriginal(false)}
                            onMouseLeave={() => setComparingOriginal(false)}
                            onClick={() => setComparingOriginal((v) => !v)}
                        >
                            {comparingOriginal ? "正查看原图" : "对比原图"}
                        </Button>
                    </div>

                    {maskTool !== "none" ? (
                        <div className="flex items-center gap-3 rounded-lg bg-emerald-500/10 px-3 py-1.5 text-xs">
                            <span className="shrink-0 font-medium text-emerald-700 dark:text-emerald-300">
                                绿色涂抹区将锁定原色（适合保护鞋面/服装本色）
                            </span>
                            <div className="flex flex-1 items-center gap-2">
                                <span className="shrink-0 opacity-70">笔刷</span>
                                <Slider min={8} max={96} value={brushSize} onChange={setBrushSize} className="m-0 flex-1" />
                            </div>
                        </div>
                    ) : null}

                    <div className="relative flex min-h-[380px] items-center justify-center overflow-hidden rounded-xl border border-black/10 bg-black/5 p-2 dark:border-white/10 dark:bg-black/40">
                        {loadingImage ? (
                            <span className="text-xs opacity-70">正在载入图片预览...</span>
                        ) : (
                            <div className="relative max-h-[460px] max-w-full">
                                <canvas
                                    ref={previewCanvasRef}
                                    className="block max-h-[460px] max-w-full rounded-lg object-contain shadow-sm"
                                />
                                <canvas
                                    ref={maskCanvasRef}
                                    onPointerDown={handleMaskPointerDown}
                                    onPointerMove={handleMaskPointerMove}
                                    onPointerUp={handleMaskPointerUp}
                                    onPointerCancel={handleMaskPointerUp}
                                    className="absolute inset-0 h-full w-full rounded-lg"
                                    style={{
                                        opacity: maskTool === "none" ? 0 : 0.45,
                                        pointerEvents: maskTool === "none" ? "none" : "auto",
                                        cursor: maskTool === "none" ? "default" : "crosshair",
                                    }}
                                />
                            </div>
                        )}
                    </div>
                </div>

                {/* Right: Presets, Sliders, .cube LUT */}
                <div className="flex max-h-[520px] flex-col gap-3 overflow-y-auto pr-1">
                    <div>
                        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium opacity-80">
                            <Sparkles className="size-3.5" />
                            <span>快捷影调预设</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                            {COLOR_GRADE_PRESETS.map((preset) => (
                                <Button
                                    key={preset.id}
                                    size="small"
                                    onClick={() => setGrade((prev) => ({ ...prev, enabled: true, ...preset.patch }))}
                                >
                                    {preset.label}
                                </Button>
                            ))}
                        </div>
                    </div>

                    <div className="rounded-lg border border-black/10 p-2.5 dark:border-white/10">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                            <span className="text-xs font-medium">3D LUT（.cube）</span>
                            <div className="flex items-center gap-1.5">
                                <input ref={lutInputRef} type="file" accept=".cube,.txt" className="hidden" onChange={(e) => void handleLutFileChange(e)} />
                                <Button size="small" icon={<Upload className="size-3.5" />} onClick={() => lutInputRef.current?.click()}>
                                    导入 .cube
                                </Button>
                                {grade.lutCubeText ? (
                                    <Button
                                        size="small"
                                        danger
                                        onClick={() => setGrade((prev) => ({ ...prev, lutName: undefined, lutSize: undefined, lutCubeText: undefined }))}
                                    >
                                        移除
                                    </Button>
                                ) : null}
                            </div>
                        </div>
                        {grade.lutCubeText ? (
                            <div className="space-y-1">
                                <div className="flex items-center justify-between text-xs opacity-80">
                                    <span className="truncate">{grade.lutName || "已载入 LUT"} {grade.lutSize ? `(${grade.lutSize}³)` : ""}</span>
                                    <span>{grade.lutStrength ?? 100}%</span>
                                </div>
                                <Slider
                                    min={0}
                                    max={100}
                                    value={grade.lutStrength ?? 100}
                                    onChange={(value) => setGrade((prev) => ({ ...prev, enabled: true, lutStrength: value }))}
                                    className="my-1"
                                />
                            </div>
                        ) : (
                            <p className="m-0 text-xs opacity-60">支持标准 Adobe / DaVinci `.cube` 3D LUT，调色完全非破坏性。</p>
                        )}
                    </div>

                    <div className="space-y-2 rounded-lg border border-black/10 p-2.5 dark:border-white/10">
                        {SLIDER_ROWS.map((row) => (
                            <div key={row.key} className="space-y-0.5">
                                <div className="flex items-center justify-between text-xs">
                                    <span>{row.label}</span>
                                    <span className="font-mono opacity-75">{grade[row.key] > 0 ? `+${grade[row.key]}` : grade[row.key]}</span>
                                </div>
                                <Slider
                                    min={row.min}
                                    max={row.max}
                                    value={grade[row.key]}
                                    onChange={(value) => setGrade((prev) => ({ ...prev, enabled: true, [row.key]: value }))}
                                    className="my-0.5"
                                />
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </Modal>
    );
}
