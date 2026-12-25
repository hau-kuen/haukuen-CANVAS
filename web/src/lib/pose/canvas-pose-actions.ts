import { resolveEffectiveAiConfigForVision } from "@/lib/color-look/canvas-color-look";
import { requestImageQuestion } from "@/services/api/image";
import {
    normalizePoseCameraAngle,
    normalizePoseCategory,
    normalizePoseFocusTarget,
    normalizePoseFraming,
    type PoseCameraAngle,
    type PoseCategory,
    type PoseFocusTarget,
    type PoseFraming,
} from "@/lib/pose/pose-reference";

export type AnalyzedPoseResult = {
    framing: PoseFraming;
    poseCategory: PoseCategory;
    cameraAngle: PoseCameraAngle;
    focusTarget: PoseFocusTarget;
    posePrompt: string;
    notes: string;
};

function parsePoseJsonFromText(raw: string): Record<string, unknown> {
    const trimmed = raw.trim();
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start < 0 || end <= start) {
        throw new Error("模型未返回有效 JSON 格式的动作分析结果");
    }
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("模型返回的动作分析结构无效");
    }
    return parsed as Record<string, unknown>;
}

/**
 * 调用多模态模型对动作参考图做纯解剖学姿势与机位拆解：
 * 严禁输出任何颜色、服装、鞋包、发型或背景词，只保留骨骼重心、关节角度、手势与镜头视角。
 */
export async function analyzePoseWithVlm(
    imageDataUrl: string,
    signal?: AbortSignal,
): Promise<AnalyzedPoseResult> {
    if (!imageDataUrl.trim()) {
        throw new Error("缺少动作参考图数据，无法执行 AI 解剖拆解");
    }
    const visionConfig = resolveEffectiveAiConfigForVision();

    const instruction = [
        "你是一位资深商业时尚动作指导与人体解剖学摄影顾问。请对这张动作参考图执行纯粹的骨架姿态与机位透视拆解。",
        "【硬性隔离要求】posePrompt 中只允许写骨骼重心、脊柱/躯干朝向与倾角、左右手臂肘腕位置、手部指节动作、双腿屈伸与脚位、头颈转角与视线方向、镜头机位与透视！",
        "严禁在 posePrompt 中出现任何颜色词、服装款式、鞋款、包袋配饰、发型发色、肤色五官或背景环境名词！",
        "请严格输出包含以下 6 个字段的纯 JSON 对象：",
        '1. framing: 必须严格取自 "full_body" | "three_quarter" | "half_body" | "close_up" | "detail"',
        '2. poseCategory: 必须严格取自 "standing" | "walking" | "sitting" | "squatting" | "jumping" | "turning" | "leaning" | "hand_detail"',
        '3. cameraAngle: 必须严格取自 "low_angle" | "eye_level" | "high_angle" | "three_quarter_side" | "back_view"',
        '4. focusTarget: 必须严格取自 "footwear" | "apparel" | "accessories" | "full_look" | "duo"',
        "5. posePrompt: 30–75 词纯英文解剖学姿态与机位透视描述（不含任何颜色/衣服/鞋/发型/背景词）",
        "6. notes: 简短中文美术动作备注（10–30 字，指出重心分布与机位要点）",
        "严格只输出一个纯 JSON 对象，不要附加任何解释。",
    ].join("\n");

    let latest = "";
    const answer = await requestImageQuestion(
        visionConfig,
        [
            {
                role: "user",
                content: [
                    { type: "text", text: instruction },
                    { type: "image_url", image_url: { url: imageDataUrl } },
                ],
            },
        ],
        (delta) => {
            latest = delta;
        },
        signal,
    );

    const parsed = parsePoseJsonFromText(answer || latest);
    const posePrompt = String(parsed.posePrompt || "").trim();
    if (!posePrompt) {
        throw new Error("模型未生成有效的纯解剖姿态描述，请重试");
    }

    return {
        framing: normalizePoseFraming(parsed.framing),
        poseCategory: normalizePoseCategory(parsed.poseCategory),
        cameraAngle: normalizePoseCameraAngle(parsed.cameraAngle),
        focusTarget: normalizePoseFocusTarget(parsed.focusTarget),
        posePrompt,
        notes: String(parsed.notes || "").trim(),
    };
}
