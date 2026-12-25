"use client";

import { useEffect, useState } from "react";
import { App } from "antd";
import { CloudUpload, FileText, Image as ImageIcon, LoaderCircle, Lock, Sparkles } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { blobToDataUrl, readCanvasImageBlob } from "@/lib/color-look/canvas-color-look";
import { analyzePoseWithVlm } from "@/lib/pose/canvas-pose-actions";
import {
    POSE_CAMERA_ANGLE_OPTIONS,
    POSE_CATEGORY_OPTIONS,
    POSE_FOCUS_TARGET_LABELS,
    POSE_FOCUS_TARGET_OPTIONS,
    POSE_FRAMING_OPTIONS,
    formatPoseDimensionSummary,
    normalizePoseCameraAngle,
    normalizePoseCategory,
    normalizePoseFocusTarget,
    normalizePoseFraming,
    readPoseMetadataFields,
} from "@/lib/pose/pose-reference";
import {
    assetHubPoseThumbUrl,
    saveAssetToHub,
    updateAssetHubPose,
    upsertAssetHubPose,
} from "@/services/api/asset-hub";
import { resolveImageUrl } from "@/services/image-storage";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "../types";

export type CanvasPoseCardNodeProps = {
    node: CanvasNodeData;
    onUpdateMetadata: (nodeId: string, patch: Partial<CanvasNodeMetadata>) => void;
};

export function CanvasPoseCardNode({ node, onUpdateMetadata }: CanvasPoseCardNodeProps) {
    const { message } = App.useApp();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const token = useUserStore((state) => state.token);
    const meta = node.metadata ?? {};
    const resolved = readPoseMetadataFields(meta);

    const isVisualAndText = resolved.transferMode === "visual_and_text";
    const isHub = Boolean(resolved.poseId);

    const [promptDraft, setPromptDraft] = useState(resolved.posePrompt);
    const [notesDraft, setNotesDraft] = useState(resolved.notes);
    const [resolvedThumb, setResolvedThumb] = useState("");
    const [analyzing, setAnalyzing] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        setPromptDraft(resolved.posePrompt);
    }, [resolved.posePrompt]);

    useEffect(() => {
        setNotesDraft(resolved.notes);
    }, [resolved.notes]);

    useEffect(() => {
        let cancelled = false;
        if (!meta.storageKey) {
            setResolvedThumb("");
            return;
        }
        void resolveImageUrl(meta.storageKey, meta.content || "")
            .then((url) => {
                if (!cancelled && url) setResolvedThumb(url);
            })
            .catch(() => {
                if (!cancelled) setResolvedThumb("");
            });
        return () => {
            cancelled = true;
        };
    }, [meta.storageKey, meta.content]);

    const fallbackThumb = resolved.poseAssetId
        ? assetHubPoseThumbUrl({ assetId: resolved.poseAssetId })
        : "";
    const thumbUrl = resolvedThumb || meta.content || fallbackThumb;

    const commitPrompt = () => {
        const next = promptDraft.trim();
        if (next === resolved.posePrompt) return;
        onUpdateMetadata(node.id, { posePrompt: next });
    };

    const commitNotes = () => {
        const next = notesDraft.trim();
        if (next === resolved.notes) return;
        onUpdateMetadata(node.id, { poseNotes: next });
    };

    const handleToggleMode = () => {
        const next = isVisualAndText ? "text_only" : "visual_and_text";
        onUpdateMetadata(node.id, { poseTransferMode: next });
        message.success(
            next === "visual_and_text"
                ? "已切换：视觉 + 文字双锁（生图时传入骨架图与隔离禁令）"
                : "已切换：仅姿态文字（仅注入纯解剖描述，不传入参考图）",
        );
    };

    const handleAnalyzeVlm = async () => {
        if (analyzing) return;
        if (!meta.storageKey && !thumbUrl) {
            message.warning("动作卡缺少参考图，无法执行 AI 解剖拆解");
            return;
        }
        setAnalyzing(true);
        try {
            const blob = await readCanvasImageBlob(meta.storageKey, thumbUrl);
            const dataUrl = await blobToDataUrl(blob);
            const analyzed = await analyzePoseWithVlm(dataUrl);
            setPromptDraft(analyzed.posePrompt);
            setNotesDraft(analyzed.notes);
            onUpdateMetadata(node.id, {
                poseFraming: analyzed.framing,
                poseCategory: analyzed.poseCategory,
                poseCameraAngle: analyzed.cameraAngle,
                poseFocusTarget: analyzed.focusTarget,
                posePrompt: analyzed.posePrompt,
                poseNotes: analyzed.notes,
                status: "success",
            });
            if (resolved.poseId && token) {
                await updateAssetHubPose(resolved.poseId, analyzed, undefined, token).catch(() => {});
            }
            message.success("已完成纯解剖学姿态与机位拆解");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "AI 解剖拆解失败");
        } finally {
            setAnalyzing(false);
        }
    };

    const handleSaveToHub = async () => {
        if (saving) return;
        if (!token) {
            message.warning("请先登录后再同步到团队动作库");
            return;
        }
        setSaving(true);
        try {
            const name = (resolved.name || node.title || "动作参考卡").trim();
            const posePrompt = promptDraft.trim();
            const notes = notesDraft.trim();

            if (resolved.poseId) {
                const updated = await updateAssetHubPose(
                    resolved.poseId,
                    {
                        name,
                        framing: resolved.framing,
                        poseCategory: resolved.poseCategory,
                        cameraAngle: resolved.cameraAngle,
                        focusTarget: resolved.focusTarget,
                        posePrompt,
                        notes,
                    },
                    undefined,
                    token,
                );
                onUpdateMetadata(node.id, {
                    name: updated.name,
                    posePrompt: updated.posePrompt,
                    poseNotes: updated.notes,
                });
                message.success("已同步更新到团队动作库");
                return;
            }

            let assetId = resolved.poseAssetId || "";
            let assetSha256 = resolved.poseAssetSha256 || "";
            if (!assetId && (meta.storageKey || thumbUrl)) {
                const blob = await readCanvasImageBlob(meta.storageKey, thumbUrl);
                const dataUrl = await blobToDataUrl(blob);
                const savedAsset = await saveAssetToHub(token, {
                    storageKey: meta.storageKey,
                    dataUrl,
                    name,
                    tags: ["pose-reference"],
                    nodeId: node.id,
                });
                assetId = savedAsset.asset.id;
                assetSha256 = savedAsset.asset.sha256;
            }

            const created = await upsertAssetHubPose(
                {
                    ...(assetId ? { assetId } : {}),
                    ...(assetSha256 ? { assetSha256 } : {}),
                    name,
                    framing: resolved.framing,
                    poseCategory: resolved.poseCategory,
                    cameraAngle: resolved.cameraAngle,
                    focusTarget: resolved.focusTarget,
                    posePrompt,
                    notes,
                    tags: meta.tags ?? [],
                    width: meta.naturalWidth ?? null,
                    height: meta.naturalHeight ?? null,
                },
                undefined,
                token,
            );
            onUpdateMetadata(node.id, {
                poseId: created.id,
                poseAssetId: created.assetId || assetId,
                hubAssetId: created.assetId || assetId,
                poseAssetSha256: created.assetSha256 || assetSha256,
                hubSha256: created.assetSha256 || assetSha256,
                source: "hub",
                name: created.name,
                posePrompt: created.posePrompt,
                poseNotes: created.notes,
            });
            message.success("已收录到团队动作库");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存到动作库失败");
        } finally {
            setSaving(false);
        }
    };

    if (node.type !== CanvasNodeType.PoseCard) return null;

    return (
        <div
            className="flex h-full w-full flex-col gap-1.5 overflow-hidden rounded-[inherit] p-2.5"
            style={{ background: theme.node.panel, color: theme.node.text }}
        >
            <div
                className="relative h-24 w-full shrink-0 overflow-hidden rounded-xl border"
                style={{ borderColor: theme.node.stroke, background: "rgba(0,0,0,0.06)" }}
            >
                {thumbUrl ? (
                    <img
                        src={thumbUrl}
                        alt={resolved.name || node.title || "动作参考"}
                        draggable={false}
                        className="size-full object-contain"
                    />
                ) : (
                    <div className="grid size-full place-items-center text-[11px]" style={{ color: theme.node.muted }}>
                        <ImageIcon className="size-5 opacity-45" />
                    </div>
                )}
                <div className="pointer-events-none absolute right-1.5 top-1.5 flex max-w-[92%] flex-col items-end gap-1">
                    <span className="truncate rounded-md bg-black/65 px-1.5 py-0.5 text-[9px] font-medium text-white backdrop-blur-sm">
                        {formatPoseDimensionSummary(meta)}
                    </span>
                    <span className="rounded-md bg-sky-600/85 px-1.5 py-0.5 text-[9px] font-medium text-white backdrop-blur-sm">
                        {POSE_FOCUS_TARGET_LABELS[resolved.focusTarget]}
                    </span>
                </div>
                {meta.status === "loading" ? (
                    <div className="absolute inset-0 flex items-center justify-center gap-1 bg-black/45 text-[11px] text-white">
                        <LoaderCircle className="size-3.5 animate-spin" />
                        <span>AI 拆解骨骼中…</span>
                    </div>
                ) : null}
            </div>

            <div className="flex items-center justify-between gap-1.5 px-0.5">
                <span className="min-w-0 flex-1 truncate text-xs font-semibold" title={resolved.name || node.title}>
                    {resolved.name || node.title || "动作参考卡"}
                </span>
                <span
                    className="shrink-0 rounded-md border px-1.5 py-0.5 text-[9px] font-medium"
                    style={{ borderColor: theme.node.stroke, color: theme.node.muted }}
                >
                    {isHub ? "团队动作" : "本地动作"}
                </span>
            </div>

            <div
                className="grid shrink-0 grid-cols-4 gap-1"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <select
                    aria-label="景别"
                    value={resolved.framing}
                    onChange={(e) => onUpdateMetadata(node.id, { poseFraming: normalizePoseFraming(e.target.value) })}
                    className="h-5 w-full rounded border bg-transparent px-1 text-[9px] outline-none"
                    style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                >
                    {POSE_FRAMING_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                            {opt.label}
                        </option>
                    ))}
                </select>
                <select
                    aria-label="动作类型"
                    value={resolved.poseCategory}
                    onChange={(e) => onUpdateMetadata(node.id, { poseCategory: normalizePoseCategory(e.target.value) })}
                    className="h-5 w-full rounded border bg-transparent px-1 text-[9px] outline-none"
                    style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                >
                    {POSE_CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                            {opt.label}
                        </option>
                    ))}
                </select>
                <select
                    aria-label="机位视角"
                    value={resolved.cameraAngle}
                    onChange={(e) => onUpdateMetadata(node.id, { poseCameraAngle: normalizePoseCameraAngle(e.target.value) })}
                    className="h-5 w-full rounded border bg-transparent px-1 text-[9px] outline-none"
                    style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                >
                    {POSE_CAMERA_ANGLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                            {opt.label}
                        </option>
                    ))}
                </select>
                <select
                    aria-label="视觉焦点"
                    value={resolved.focusTarget}
                    onChange={(e) => onUpdateMetadata(node.id, { poseFocusTarget: normalizePoseFocusTarget(e.target.value) })}
                    className="h-5 w-full rounded border bg-transparent px-1 text-[9px] outline-none"
                    style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                >
                    {POSE_FOCUS_TARGET_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                            {opt.label}
                        </option>
                    ))}
                </select>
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
                placeholder="纯解剖学姿态英文描述（只写重心/关节/手势/机位，严禁写服装颜色与背景）..."
                className="thin-scrollbar min-h-0 w-full flex-1 resize-none rounded-xl border bg-transparent px-2 py-1.5 text-[10px] leading-3.5 outline-none select-text"
                style={{ borderColor: theme.node.stroke, color: theme.node.text }}
            />

            <input
                type="text"
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                onBlur={commitNotes}
                onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                data-canvas-shortcuts-ignore
                placeholder="中文美术备注（如：重心压前脚掌，突出鞋底纹路）"
                className="h-6 w-full shrink-0 rounded-lg border bg-transparent px-2 text-[10px] outline-none select-text"
                style={{ borderColor: theme.node.stroke, color: theme.node.muted }}
            />

            <div
                className="flex shrink-0 items-center justify-between gap-0.5 pt-0.5"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <button
                    type="button"
                    aria-pressed={isVisualAndText}
                    onClick={handleToggleMode}
                    title={
                        isVisualAndText
                            ? "当前：双锁（图+词），生图时附带骨架图与防串图隔离禁令；连入 Soul 模型时自动降级纯文字"
                            : "当前：仅姿态词，仅注入纯解剖文字不传参考图"
                    }
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    style={{
                        background: isVisualAndText ? theme.toolbar.activeBg : "transparent",
                        color: isVisualAndText ? theme.toolbar.activeText : theme.node.muted,
                    }}
                >
                    {isVisualAndText ? <Lock className="size-3" /> : <FileText className="size-3" />}
                    <span>{isVisualAndText ? "双锁(图+词)" : "仅姿态词"}</span>
                </button>
                <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => void handleAnalyzeVlm()}
                    title="使用 AI 提纯纯解剖学姿态与四维标签（自动回写团队图库）"
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors hover:bg-black/5 disabled:opacity-45 dark:hover:bg-white/10"
                    style={{ color: theme.node.text }}
                >
                    {analyzing ? <LoaderCircle className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
                    <span>AI 拆解</span>
                </button>
                <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveToHub()}
                    title={isHub ? "同步动作修改到团队图库" : "收录保存到团队动作库"}
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors hover:bg-black/5 disabled:opacity-45 dark:hover:bg-white/10"
                    style={{ color: theme.node.text }}
                >
                    {saving ? <LoaderCircle className="size-3 animate-spin" /> : <CloudUpload className="size-3" />}
                    <span>{isHub ? "同步" : "存动作库"}</span>
                </button>
            </div>
        </div>
    );
}
