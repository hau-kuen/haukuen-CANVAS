import { isWorkflowProtocol } from "@/lib/model-channel";
import { requestCanvasAgentTurn } from "@/services/api/canvas-agent";
import { imageToDataUrl } from "@/services/image-storage";
import { normalizeLocalChannels, type AiConfig } from "@/stores/use-config-store";

export type CanvasImageInspectionResult = {
    summary: string;
    assetType: "sku_product" | "style_reference" | "base_photo" | "layout_poster" | "other";
    subject: string;
    composition: string;
    lighting: string;
    palette: string;
    details: string;
    model: string;
};

const INSPECT_SYSTEM_PROMPT = `你是商业视觉与鞋服广告看图助手。请极度精炼、精准地分析图片内容，方便策划 Agent 快速理解画布素材。

硬性长度约束：每个字段不超过 40 个中文字符，整个 JSON 严格控制在 280 字以内，严禁废话、禁止换行截断。
只输出一个严格 JSON 对象，不要附加 Markdown 或解释：
{
  "assetType": "sku_product" | "style_reference" | "base_photo" | "layout_poster" | "other",
  "summary": "一句核心总结（<=45字，含主体、视角与用途）",
  "subject": "主体外观、材质、配色与Logo位置（<=40字）",
  "composition": "等效焦段/透视、机位倾角与动态（<=40字）",
  "lighting": "主光方向、软硬光比与胶片颗粒感（<=40字）",
  "palette": "主辅色与需锁定的产品本色（<=35字）",
  "details": "必保细节或需清理的杂字/竞品标（<=40字）"
}`;

export function isVisionCapableModel(modelName: string) {
    const model = modelName.trim().toLowerCase();
    if (!model) return false;
    return (
        model === "mimo-v2.5"
        || /deepseek[-_/](?:chat|reasoner|(?:v4(?:\.\d+)?[-_/])?flash)/.test(model)
        || /deepseek.*(?:vl|vision|ocr)/.test(model)
        || /gpt-(?:4o|4\.1|5)/.test(model)
        || /(?:^|[\\/_-])o[134](?:[\\/_-]|$)/.test(model)
        || /gemini|claude/.test(model)
        || /qwen.*(?:vl|vision)/.test(model)
        || /glm-4(?:\.\d+)?v/.test(model)
        || /doubao.*vision|kimi.*vision|pixtral|llava|internvl|vision/.test(model)
    );
}

function visionModelRank(model: string) {
    const name = model.trim().toLowerCase();
    if (/deepseek[-_/](?:v4(?:\.\d+)?[-_/])?flash/.test(name)) return 0;
    if (/deepseek[-_/](?:chat|reasoner)/.test(name)) return 1;
    if (/gemini/.test(name)) return 2;
    if (/gpt-(?:4\.1|4o|5)/.test(name)) return 3;
    if (/qwen.*(?:vl|vision)/.test(name)) return 4;
    if (/claude/.test(name)) return 5;
    if (/deepseek.*(?:vl|vision)/.test(name)) return 6;
    return 7;
}

export function findConfiguredVisionTarget(config: AiConfig): { model: string; channelId: string } | null {
    const channels = config.channelMode === "remote" ? config.publicChannels : normalizeLocalChannels(config);
    const candidates = channels
        .filter((channel) => !isWorkflowProtocol(channel.protocol || ""))
        .flatMap((channel) =>
            (channel.models || [])
                .filter((model) => isVisionCapableModel(model) && !/video|audio|tts|image-generation/i.test(model))
                .map((model) => ({ model, channelId: channel.id || "" })),
        );
    candidates.sort((a, b) => visionModelRank(a.model) - visionModelRank(b.model));
    return candidates[0] || null;
}

export function resolveVisionModelConfig(
    config: AiConfig,
    explicitVisionModel?: string,
    explicitVisionChannelId?: string,
): { model: string; channelId: string; config: AiConfig } | null {
    const explicit = (explicitVisionModel || "").trim();
    if (explicit) {
        const channelId = explicitVisionChannelId || config.textChannelId || config.activeChannelId || "";
        return {
            model: explicit,
            channelId,
            config: { ...config, model: explicit, textModel: explicit, textChannelId: channelId, activeChannelId: channelId },
        };
    }
    const currentText = (config.textModel || config.model || "").trim();
    if (isVisionCapableModel(currentText)) {
        const channelId = config.textChannelId || config.activeChannelId || "";
        return {
            model: currentText,
            channelId,
            config: { ...config, model: currentText, textModel: currentText, textChannelId: channelId, activeChannelId: channelId },
        };
    }
    const discovered = findConfiguredVisionTarget(config);
    if (!discovered) return null;
    return {
        model: discovered.model,
        channelId: discovered.channelId,
        config: {
            ...config,
            model: discovered.model,
            textModel: discovered.model,
            textChannelId: discovered.channelId,
            activeChannelId: discovered.channelId,
        },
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

export function parseImageInspectionResult(rawText: string, model: string): CanvasImageInspectionResult {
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
    const extractTruncatedField = (key: string) => {
        const match = cleaned.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`));
        if (!match) return "";
        try {
            return JSON.parse(`"${match[1]}"`).trim();
        } catch {
            return match[1].trim();
        }
    };
    const str = (key: string) => {
        if (typeof parsed?.[key] === "string") return (parsed[key] as string).trim();
        return extractTruncatedField(key);
    };
    const rawType = str("assetType");
    const assetType: CanvasImageInspectionResult["assetType"] =
        rawType === "sku_product" || rawType === "style_reference" || rawType === "base_photo" || rawType === "layout_poster"
            ? rawType
            : "other";
    const summary = str("summary") || (!cleaned.startsWith("{") ? trimmed.slice(0, 140) : "已完成图片视觉识别");
    return {
        summary,
        assetType,
        subject: str("subject"),
        composition: str("composition"),
        lighting: str("lighting"),
        palette: str("palette"),
        details: str("details"),
        model,
    };
}

export async function inspectCanvasImage(input: {
    config: AiConfig;
    explicitVisionModel?: string;
    explicitVisionChannelId?: string;
    imageUrl: string;
    storageKey?: string;
    question?: string;
    signal?: AbortSignal;
}): Promise<CanvasImageInspectionResult> {
    const resolved = resolveVisionModelConfig(input.config, input.explicitVisionModel, input.explicitVisionChannelId);
    if (!resolved) {
        throw new Error("当前未配置支持识图的模型。请在 DeepSeek 渠道添加 deepseek-flash，或在 Agent 设置的「视觉模型」中指定 Gemini / GPT-4o / Qwen-VL / deepseek-flash。");
    }

    const dataUrl = await resolveImageDataUrl(input.imageUrl, input.storageKey);
    const userPrompt = [
        "请分析这张画布图片并输出严格 JSON。",
        ...(input.question ? [`重点关注问题：${input.question}`] : []),
    ].join("\n");

    const turn = await requestCanvasAgentTurn({
        config: { ...resolved.config, textStreaming: false },
        systemPrompt: INSPECT_SYSTEM_PROMPT,
        messages: [
            {
                role: "user",
                content: [
                    { type: "text", text: userPrompt },
                    { type: "image_url", image_url: { url: dataUrl } },
                ],
            },
        ],
        tools: [],
        toolMode: "prompt-json",
        signal: input.signal,
    });

    if (!turn.content.trim()) throw new Error("视觉模型未返回识别结果");
    return parseImageInspectionResult(turn.content, resolved.model);
}
