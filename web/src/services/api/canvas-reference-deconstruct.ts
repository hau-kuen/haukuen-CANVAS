import { requestCanvasAgentTurn } from "@/services/api/canvas-agent";
import { imageToDataUrl } from "@/services/image-storage";
import type { AiConfig } from "@/stores/use-config-store";

export type DeconstructedReferenceResult = {
    title: string;
    description: string;
    composition: string;
    lighting: string;
    palette: string;
    material: string;
    layoutAndSpace: string;
    promptTemplate: string;
    skillMarkdown: string;
    model?: string;
};

const DECONSTRUCT_SYSTEM_PROMPT = `你是顶级运动鞋服与商业广告视觉总监。请把用户提供的参考图反推为一套可跨项目复用的「商业视觉拍摄与生成 Skill 规范」，方便后续直接复用同一套构图、布光、色彩与材质纪律。

只输出一个严格 JSON 对象，不要附加 Markdown 代码块或多余说明：
{
  "title": "简短易记的风格名称（不超过 18 字，例如：冷峻科技跑鞋低机位棚拍）",
  "description": "一句适用场景说明（不超过 45 字）",
  "composition": "镜头焦段、机位高度、主体占比、视角与动势结构",
  "lighting": "主光/轮廓光/辅光方向、软硬光比、阴影与高光控制",
  "palette": "主色调、辅色、黑位与反差倾向、产品本色保护要点",
  "material": "鞋服面料/中底/皮肤/金属/地面反射质感与细节保真要求",
  "layoutAndSpace": "标题/Slogan/Logo 留白区域与视觉重心安排",
  "promptTemplate": "一段可直接套用到后续生图的通用提示词骨架（使用 [主体/SKU]、[场景元素] 占位符）"
}`;

export function buildDeconstructedSkillMarkdown(item: Omit<DeconstructedReferenceResult, "skillMarkdown" | "model">): string {
    return [
        `# ${item.title}`,
        "",
        item.description ? `> ${item.description}` : "",
        "",
        "## 1. 构图与机位",
        item.composition || "保持商业主视觉稳定透视，主体突出且不畸变。",
        "",
        "## 2. 布光结构",
        item.lighting || "明确主光方向与轮廓分离光，避免过曝与脏暗部。",
        "",
        "## 3. 色彩与影调",
        item.palette || "保持环境氛围统一，同时严格保护核心产品本色不被环境光染偏。",
        "",
        "## 4. 材质与质感",
        item.material || "清晰呈现织物纹理、鞋底结构与真实材质反光，杜绝塑料感。",
        "",
        "## 5. 版式与留白",
        item.layoutAndSpace || "为 KV 标题与品牌 Logo 预留干净负空间。",
        "",
        "## 6. 可复用提示词骨架",
        "```text",
        item.promptTemplate || "[主体/SKU]，商业广告棚拍，真实材质细节，干净构图留白",
        "```",
        "",
        "## 7. 执行纪律",
        "- 先出 2-3 个简短方案方向并等用户拍板，再执行正式出图。",
        "- 出图后优先走三层质检（整体层 → 局部层 → 色彩层）；局部瑕疵用裁剪修补拼回，色偏用非破坏性调色修正。",
    ].filter((line, idx, arr) => !(line === "" && arr[idx - 1] === "")).join("\n").trim();
}

export function parseDeconstructedReference(rawText: string, fallbackTitle?: string, model?: string): DeconstructedReferenceResult {
    const trimmed = rawText.trim();
    const cleaned = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    let parsed: Record<string, unknown> | null = null;
    if (start >= 0 && end > start) {
        try {
            const value = JSON.parse(cleaned.slice(start, end + 1));
            if (value && typeof value === "object" && !Array.isArray(value)) {
                parsed = value as Record<string, unknown>;
            }
        } catch {
            parsed = null;
        }
    }

    const pick = (key: string, fallback = "") => {
        const val = parsed?.[key];
        return typeof val === "string" && val.trim() ? val.trim() : fallback;
    };

    const base = {
        title: pick("title", fallbackTitle?.trim() || "参考图商业视觉风格"),
        description: pick("description", "由参考图反推沉淀的可复用商业视觉 Skill"),
        composition: pick("composition", trimmed.slice(0, 300)),
        lighting: pick("lighting", ""),
        palette: pick("palette", ""),
        material: pick("material", ""),
        layoutAndSpace: pick("layoutAndSpace", ""),
        promptTemplate: pick("promptTemplate", ""),
    };

    return {
        ...base,
        skillMarkdown: buildDeconstructedSkillMarkdown(base),
        model,
    };
}

export async function deconstructCanvasReferenceImage(input: {
    config: AiConfig;
    imageUrl: string;
    storageKey?: string;
    focus?: string;
    fallbackTitle?: string;
    signal?: AbortSignal;
}): Promise<DeconstructedReferenceResult> {
    const model = (input.config.textModel || input.config.model || "").trim();
    if (!model) throw new Error("请先在 Agent 设置或全局设置中配置支持视觉输入的模型");

    let targetDataUrl = await imageToDataUrl({ dataUrl: input.imageUrl, url: input.imageUrl, storageKey: input.storageKey });
    if (!targetDataUrl && input.imageUrl.startsWith("blob:")) {
        const blob = await fetch(input.imageUrl).then((res) => res.blob());
        targetDataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("读取本地图片失败"));
            reader.readAsDataURL(blob);
        });
    }
    if (!targetDataUrl) throw new Error("无法读取参考图数据");
    const promptParts = [
        "请深度拆解这张商业视觉参考图的构图、布光、色彩影调、材质质感、版式留白与可复用提示词骨架。",
        ...(input.focus ? [`用户特别关注：${input.focus}`] : []),
        "请严格按照 JSON 结构输出。",
    ];

    const turn = await requestCanvasAgentTurn({
        config: { ...input.config, model, textModel: model, textStreaming: false },
        systemPrompt: DECONSTRUCT_SYSTEM_PROMPT,
        messages: [
            {
                role: "user",
                content: [
                    { type: "text", text: promptParts.join("\n") },
                    { type: "image_url", image_url: { url: targetDataUrl } },
                ],
            },
        ],
        tools: [],
        toolMode: "prompt-json",
        signal: input.signal,
    });

    if (!turn.content.trim()) throw new Error("视觉模型未返回参考图反推结果");
    return parseDeconstructedReference(turn.content, input.fallbackTitle, model);
}
