import { requestCanvasAgentTurn } from "@/services/api/canvas-agent";
import { imageToDataUrl } from "@/services/image-storage";
import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeQaReview, CanvasNodeQaVerdict } from "@/app/(user)/canvas/types";

const QA_SYSTEM_PROMPT = `你是运动鞋服商业广告交付品控专家（sport-qa-gate）。你的唯一任务是按三层顺序严格挑刺并输出结构化 JSON，不重写文案、不发散创意。

检查顺序：
1. 整体层与广告质感（先过，一票否决）：构图张力是否达一线商业广告水准（警惕 35mm 规矩打卡照、白底贴图感、假 3D 塑料反光、廉价特效，或 1:1 机械换鞋/残留竞品 Logo）；透视关系、地面接触阴影、头身比例与四肢结构、情绪状态与运动动态、面部/毛发与现场光影融合。只要第一层崩了，verdict 必须是 "reject_base"。
2. 局部层（放大查）：鞋型/服装版型与长度、印花/Logo 完整性、面料软硬垂坠与厚度（警惕塑料感）、网眼/走线/鞋底纹路。仅局部瑕疵时 verdict 为 "fix_local"，并在 nextAction 明确指出应裁切哪个区域修复。
3. 色彩层（色调查）：产品本色是否被环境滤镜染偏、换脸或修补块色温是否统一、黑位/反差/颗粒感是否一致。透视与细节都对仅偏色时 verdict 为 "fix_color"。
4. 三层均达商业交付标准时 verdict 为 "pass"。

只输出一个严格 JSON 对象，不要附加 Markdown 或解释：
{
  "verdict": "reject_base" | "fix_local" | "fix_color" | "pass",
  "summary": "一句中文总评（不超过 40 字）",
  "issues": ["具体问题1（标明位置与缺陷）", "具体问题2"],
  "nextAction": "一句明确的下一步动作建议"
}`;

export const QA_VERDICT_META: Record<CanvasNodeQaVerdict, { label: string; color: string; bg: string; border: string }> = {
    reject_base: { label: "打回重出底图", color: "#fecaca", bg: "rgba(185, 28, 28, 0.88)", border: "#ef4444" },
    fix_local: { label: "局部修复", color: "#fef08a", bg: "rgba(161, 98, 7, 0.88)", border: "#eab308" },
    fix_color: { label: "调色修正", color: "#bfdbfe", bg: "rgba(29, 78, 216, 0.88)", border: "#3b82f6" },
    pass: { label: "QA 通过", color: "#bbf7d0", bg: "rgba(21, 128, 61, 0.88)", border: "#22c55e" },
};

export function parseCanvasQaResult(rawText: string, model?: string): CanvasNodeQaReview {
    const trimmed = rawText.trim();
    const cleaned = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    let parsed: Record<string, unknown> | null = null;
    if (start >= 0 && end > start) {
        try {
            const value = JSON.parse(cleaned.slice(start, end + 1));
            if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
        } catch {
            parsed = null;
        }
    }

    const rawVerdict = typeof parsed?.verdict === "string" ? parsed.verdict.trim().toLowerCase() : "";
    let verdict: CanvasNodeQaVerdict = "fix_local";
    if (rawVerdict === "reject_base" || rawVerdict === "fix_local" || rawVerdict === "fix_color" || rawVerdict === "pass") {
        verdict = rawVerdict;
    } else if (/打回|重出底图|透视崩|比例失调|reject_base/i.test(trimmed)) {
        verdict = "reject_base";
    } else if (/调色修正|偏色|色温|fix_color/i.test(trimmed)) {
        verdict = "fix_color";
    } else if (/\[通过\]|QA\s*通过|全部合格|无需修改|"pass"/i.test(trimmed)) {
        verdict = "pass";
    }

    const issues = Array.isArray(parsed?.issues)
        ? parsed.issues.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim()).slice(0, 8)
        : [];
    const summary = typeof parsed?.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim()
        : QA_VERDICT_META[verdict].label;
    const nextAction = typeof parsed?.nextAction === "string" && parsed.nextAction.trim()
        ? parsed.nextAction.trim()
        : verdict === "reject_base"
            ? "整体透视或比例不合格，请直接重新生成底图，不要在当前图上局部修补。"
            : verdict === "fix_local"
                ? "使用「裁剪」框出缺陷局部，绑定产品真值图放大修复后「拼回原图」。"
                : verdict === "fix_color"
                    ? "透视与细节已合格，请通过调色修正色偏，不要重抽底图。"
                    : "已通过三层质检，可放大高清导出或用于多画幅延展。";

    return {
        verdict,
        summary,
        issues,
        nextAction,
        checkedAt: new Date().toISOString(),
        model,
    };
}

async function resolveImageDataUrl(url: string, storageKey?: string): Promise<string> {
    const converted = await imageToDataUrl({ dataUrl: url, url, storageKey });
    if (converted) return converted;
    if (url.startsWith("blob:")) {
        const blob = await fetch(url).then((res) => res.blob());
        return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("读取本地图片失败"));
            reader.readAsDataURL(blob);
        });
    }
    return url;
}

export async function inspectCanvasImageQa(input: {
    config: AiConfig;
    imageUrl: string;
    storageKey?: string;
    referenceImages?: Array<{ url: string; storageKey?: string }>;
    referenceUrls?: string[];
    brief?: string;
    focus?: string;
    signal?: AbortSignal;
}): Promise<CanvasNodeQaReview> {
    const model = (input.config.textModel || input.config.model || "").trim();
    if (!model) throw new Error("请先在 Agent 设置或全局设置中配置支持视觉输入的质检模型");

    const targetDataUrl = await resolveImageDataUrl(input.imageUrl, input.storageKey);
    const refEntries: Array<{ url: string; storageKey?: string }> = input.referenceImages?.length
        ? input.referenceImages
        : (input.referenceUrls || []).map((url) => ({ url }));
    const refDataUrls = (
        await Promise.all(
            refEntries.slice(0, 3).map(async (ref) => {
                try {
                    return await resolveImageDataUrl(ref.url, ref.storageKey);
                } catch {
                    return "";
                }
            }),
        )
    ).filter(Boolean);

    const promptParts = [
        "第 1 张图片是待质检的成图。",
        ...(refDataUrls.length ? [`后续 ${refDataUrls.length} 张是上游参考图/产品真值图，请对照检查鞋服版型、Logo、面料和本色一致性。`] : []),
        ...(input.brief ? [`项目 Brief / 约束：${input.brief.slice(0, 600)}`] : []),
        ...(input.focus ? [`本次重点核查：${input.focus}`] : []),
        "请按整体层 → 局部层 → 色彩层输出严格 JSON 质检结果。",
    ];

    const turn = await requestCanvasAgentTurn({
        config: { ...input.config, model, textModel: model, textStreaming: false },
        systemPrompt: QA_SYSTEM_PROMPT,
        messages: [
            {
                role: "user",
                content: [
                    { type: "text", text: promptParts.join("\n") },
                    { type: "image_url", image_url: { url: targetDataUrl } },
                    ...refDataUrls.map((url) => ({ type: "image_url" as const, image_url: { url } })),
                ],
            },
        ],
        tools: [],
        toolMode: "prompt-json",
        signal: input.signal,
    });

    if (!turn.content.trim()) throw new Error("视觉质检模型未返回结果");
    return parseCanvasQaResult(turn.content, model);
}
