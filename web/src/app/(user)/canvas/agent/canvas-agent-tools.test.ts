import assert from "node:assert/strict";
import test from "node:test";

import { CanvasNodeType } from "../types";
import { buildCampaignTemplateNodes } from "../utils/canvas-campaign-template";
import { applyColorGradeToRgba, DEFAULT_COLOR_GRADE, parseCubeLut, sampleCubeLut } from "../utils/canvas-color-grade";
import { parseCanvasQaResult } from "@/services/api/canvas-qa";
import { isVisionCapableModel, parseImageInspectionResult, resolveVisionModelConfig } from "@/services/api/canvas-image-inspect";
import { parseDeconstructedReference } from "@/services/api/canvas-reference-deconstruct";
import { sanitizeDiagnosticText } from "@/lib/bug-diagnostics";
import { buildCanvasAgentContext } from "./canvas-agent-context";
import {
    canvasAgentActionLabel,
    canvasAgentTurnTools,
    normalizeCanvasAgentAction,
    parseCanvasAgentJson,
    shouldAllowMediaInEarlyPhase,
} from "./canvas-agent-tools";

test("phase-gated tools hide media generation in early planning phases unless allowed", () => {
    const gated = canvasAgentTurnTools({
        discovery: true,
        skillFiles: false,
        phase: "concept",
        allowMediaInEarlyPhase: false,
        allowArrange: false,
    }).map((tool) => tool.function.name);

    assert.equal(gated.includes("generate_image"), false);
    assert.equal(gated.includes("edit_image"), false);
    assert.equal(gated.includes("generate_video"), false);
    assert.equal(gated.includes("generate_audio"), false);
    assert.equal(gated.includes("change_image_angle"), false);
    assert.equal(gated.includes("arrange_nodes"), false);
    assert.equal(gated.includes("set_agent_state"), true);
    assert.equal(gated.includes("create_primary_script_node"), true);
    assert.equal(gated.includes("split_image"), true);

    const unlocked = canvasAgentTurnTools({
        discovery: false,
        skillFiles: false,
        phase: "references",
        allowMediaInEarlyPhase: false,
        allowArrange: true,
    }).map((tool) => tool.function.name);

    assert.equal(unlocked.includes("generate_image"), true);
    assert.equal(unlocked.includes("edit_image"), true);
    assert.equal(unlocked.includes("change_image_angle"), true);
    assert.equal(unlocked.includes("arrange_nodes"), true);
});

test("shouldAllowMediaInEarlyPhase permits one-off media or active skills and blocks multi-stage planning", () => {
    assert.equal(shouldAllowMediaInEarlyPhase("帮我策划一个 30 秒运动品牌宣传片", { manualSkills: false, loadedSkillCount: 0 }), false);
    assert.equal(shouldAllowMediaInEarlyPhase("帮我生成一张跑鞋棚拍主视觉", { manualSkills: false, loadedSkillCount: 0 }), true);
    assert.equal(shouldAllowMediaInEarlyPhase("不要讨论，直接生成这套宣传片画面", { manualSkills: false, loadedSkillCount: 0 }), true);
    assert.equal(shouldAllowMediaInEarlyPhase("拍一组街拍", { manualSkills: true, loadedSkillCount: 1 }), true);
});

test("normalizeCanvasAgentAction gently coerces snake_case aliases, numeric strings, single-string arrays, and drops harmless unknown keys", () => {
    const gen = normalizeCanvasAgentAction("generate_image", {
        prompt: "跑鞋棚拍",
        source_node_ids: "node-1",
        count: "3",
        soul_strength: "0.8",
        extra_unused_field: "ignored",
    }, "c1");
    assert.deepEqual(gen.arguments, {
        prompt: "跑鞋棚拍",
        sourceNodeIds: ["node-1"],
        count: 3,
        soulStrength: 0.8,
    });

    const edit = normalizeCanvasAgentAction("edit_image", {
        prompt: "把价格改成 599",
        edit_mode: "text_edit",
        target_hint: "右下角价格文字",
        region: { x: "0.6", y: "0.7", width: "0.3", height: "0.2" },
    }, "c2");
    assert.deepEqual(edit.arguments, {
        prompt: "把价格改成 599",
        editMode: "text_edit",
        targetHint: "右下角价格文字",
        region: { x: 0.6, y: 0.7, width: 0.3, height: 0.2 },
    });

    const swap = normalizeCanvasAgentAction("edit_image", {
        prompt: "换成红色冲锋衣",
        edit_mode: "clothing_swap",
    }, "c3");
    assert.equal(swap.arguments.clothingSwap, true);
});

test("parseCanvasAgentJson also tolerates snake_case misplaced keys and drops harmless extra keys", async () => {
    const parsed = await parseCanvasAgentJson(JSON.stringify({
        actions: [
            {
                tool: "split_image",
                node_id: "img-9",
                rows: "2",
                columns: "2",
                unused_hint: "ok",
            },
        ],
        reply: "开始切图",
    }));
    assert.equal(parsed.parsed, true);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.actions.length, 1);
    assert.deepEqual(parsed.actions[0].arguments, {
        nodeId: "img-9",
        horizontalLines: [0.5],
        verticalLines: [0.5],
    });
});

test("new canvas image tools normalize cleanly and report Chinese action labels", () => {
    const split = normalizeCanvasAgentAction("split_image", { node_id: "img-1", rows: "2", columns: "3", group: "true" }, "s1");
    assert.deepEqual(split.arguments, {
        nodeId: "img-1",
        horizontalLines: [0.5],
        verticalLines: [0.3333, 0.6667],
        group: true,
    });
    assert.equal(canvasAgentActionLabel(split), "正在切分图片");

    const upscale = normalizeCanvasAgentAction("upscale_image", { node_id: "img-1", target_long_edge: "4096" }, "u1");
    assert.deepEqual(upscale.arguments, {
        nodeId: "img-1",
        targetLongEdge: 4096,
        algorithm: "high",
    });

    const crop = normalizeCanvasAgentAction("crop_image", { node_id: "img-1", x: 0.1, y: 0.2, width: 0.5, height: 0.4 }, "cr1");
    assert.deepEqual(crop.arguments, { nodeId: "img-1", x: 0.1, y: 0.2, width: 0.5, height: 0.4 });

    const angle = normalizeCanvasAgentAction("change_image_angle", { node_id: "img-1", horizontal_angle: "-30", wide_angle: "true" }, "a1");
    assert.deepEqual(angle.arguments, {
        nodeId: "img-1",
        horizontalAngle: -30,
        pitchAngle: 9,
        cameraDistance: 4.8,
        wideAngle: true,
    });

    const composite = normalizeCanvasAgentAction("composite_crop_back", { node_id: "patch-1", feather: "0.1" }, "cb1");
    assert.deepEqual(composite.arguments, { nodeId: "patch-1", feather: 0.1 });
    assert.equal(canvasAgentActionLabel(composite), "正在羽化拼回原图");
});

test("buildCanvasAgentContext includes spatial bounds, viewport rect, and cropSource", () => {
    const ctx = buildCanvasAgentContext({
        projectId: "p1",
        projectTitle: "鞋服KV",
        nodes: [
            {
                id: "n1",
                type: CanvasNodeType.Image,
                title: "主图",
                position: { x: 100, y: 80 },
                width: 300,
                height: 400,
                metadata: { content: "https://example.com/1.png", status: "success" },
            },
            {
                id: "n2",
                type: CanvasNodeType.Image,
                title: "鞋面修复",
                position: { x: 1800, y: 80 },
                width: 240,
                height: 240,
                metadata: {
                    content: "https://example.com/2.png",
                    status: "success",
                    cropSource: { nodeId: "n1", rect: { x: 0.2, y: 0.6, width: 0.3, height: 0.3 } },
                },
            },
        ],
        connections: [],
        selectedNodeIds: ["n1"],
        viewport: { x: 0, y: 0, k: 1 },
        viewportSize: { width: 1000, height: 700 },
        config: {
            textModel: "deepseek-chat",
            imageModel: "nano-banana",
            videoModel: "seedance",
            audioModel: "tts",
            model: "deepseek-chat",
            quality: "high",
            size: "1024x1024",
            vquality: "high",
            videoSize: "1280x720",
            count: "1",
            videoSeconds: "5",
            videoGenerateAudio: "false",
            audioVoice: "",
            audioFormat: "",
            audioSpeed: "",
            geminiTtsVoice: "",
            glmTtsVoice: "",
            glmTtsFormat: "",
            glmTtsSpeed: "",
            grokTtsVoice: "",
            grokTtsLanguage: "",
            grokTtsFormat: "",
            grokTtsSpeed: "",
        } as never,
        autoGenerateMedia: true,
        agentState: { phase: "references", approvedNodeIds: [], referenceNodeIds: [], pendingTaskIds: [], completedTaskIds: [] },
    });

    assert.deepEqual(ctx.viewport, { x: 0, y: 0, width: 1000, height: 700, zoom: 1 });
    assert.deepEqual(ctx.nodes[0].bounds, { x: 100, y: 80, w: 300, h: 400 });
    assert.equal(ctx.nodes[0].inViewport, true);
    assert.equal(ctx.nodes[1].inViewport, false);
    assert.deepEqual(ctx.nodes[1].cropSource, { nodeId: "n1", rect: { x: 0.2, y: 0.6, width: 0.3, height: 0.3 } });
});

test("Stage 2 tools (pin_node, apply_campaign_template, qa_inspect_image) normalize cleanly", () => {
    const pin = normalizeCanvasAgentAction("pin_node", { node_id: "g1", pinned: "true" }, "p1");
    assert.deepEqual(pin.arguments, { nodeId: "g1", pinned: true });
    assert.equal(canvasAgentActionLabel(pin), "正在更新节点锁定状态");

    const tpl = normalizeCanvasAgentAction("apply_campaign_template", { title: "2026 跑鞋 KV" }, "t1");
    assert.deepEqual(tpl.arguments, { title: "2026 跑鞋 KV" });
    assert.equal(canvasAgentActionLabel(tpl), "正在插入 Campaign 标准模板");

    const qa = normalizeCanvasAgentAction("qa_inspect_image", { node_id: "img-1", focus: "检查鞋侧 Logo", reference_node_ids: "ref-1" }, "q1");
    assert.deepEqual(qa.arguments, { nodeId: "img-1", focus: "检查鞋侧 Logo", referenceNodeIds: ["ref-1"] });
    assert.equal(canvasAgentActionLabel(qa), "正在执行三层 QA 视觉快检");
});

test("parseCanvasQaResult parses strict JSON and text fallback verdicts", () => {
    const jsonRes = parseCanvasQaResult('```json\n{"verdict":"fix_local","summary":"鞋面网眼偏糊","issues":["左脚鞋头走线缺失"],"nextAction":"裁剪左脚局部修复"}\n```', "gemini-2.5-pro");
    assert.equal(jsonRes.verdict, "fix_local");
    assert.equal(jsonRes.summary, "鞋面网眼偏糊");
    assert.deepEqual(jsonRes.issues, ["左脚鞋头走线缺失"]);
    assert.equal(jsonRes.model, "gemini-2.5-pro");

    const fallbackReject = parseCanvasQaResult("判定结果：[打回重出底图]，头身比例明显失调");
    assert.equal(fallbackReject.verdict, "reject_base");

    const fallbackColor = parseCanvasQaResult("判定结果：[调色修正]，鞋面偏黄");
    assert.equal(fallbackColor.verdict, "fix_color");
});

test("buildCampaignTemplateNodes creates pinned Global/SKU packs and 4 workflow lanes", () => {
    const nodes = buildCampaignTemplateNodes({ x: 0, y: 0 }, "秋季跑鞋战役");
    const groups = nodes.filter((node) => node.type === CanvasNodeType.Group);
    assert.equal(groups.length, 2);
    assert.equal(groups.every((group) => group.metadata?.pinned === true), true);
    const unpinnedLanes = nodes.filter((node) => !node.metadata?.pinned);
    assert.equal(unpinnedLanes.length, 4);
});

test("sanitizeDiagnosticText strips bearer tokens, sk keys, and query secrets", () => {
    const clean = sanitizeDiagnosticText("Error Bearer abcdef1234567890 sk-test1234567890abcdef https://api.example.com?api_key=secret999&x=1");
    assert.equal(clean.includes("abcdef1234567890"), false);
    assert.equal(clean.includes("sk-test1234567890"), false);
    assert.equal(clean.includes("secret999"), false);
    assert.equal(clean.includes("[REDACTED]"), true);
});

test("Stage 3 tools (apply_color_grade, deconstruct_reference, save_user_memory) normalize cleanly", () => {
    const grade = normalizeCanvasAgentAction(
        "apply_color_grade",
        { node_id: "img-9", preset: "sport_crisp", exposure: "12", sync_to_node_ids: "img-10" },
        "g1",
    );
    assert.deepEqual(grade.arguments, { nodeId: "img-9", preset: "sport_crisp", exposure: 12, syncToNodeIds: ["img-10"] });
    assert.equal(canvasAgentActionLabel(grade), "正在应用非破坏性调色");

    const deconstruct = normalizeCanvasAgentAction(
        "deconstruct_reference",
        { node_id: "ref-1", focus: "布光与面料", save_as_skill: "true", skill_name: "冷峻跑鞋棚拍" },
        "d1",
    );
    assert.deepEqual(deconstruct.arguments, {
        nodeId: "ref-1",
        focus: "布光与面料",
        saveAsSkill: true,
        skillName: "冷峻跑鞋棚拍",
    });
    assert.equal(canvasAgentActionLabel(deconstruct), "正在反推参考图视觉风格");

    const memory = normalizeCanvasAgentAction(
        "save_user_memory",
        { category: "avoid", title: "鞋面锁色", content: "禁止暖黄滤镜染偏鞋面本色" },
        "m1",
    );
    assert.deepEqual(memory.arguments, {
        category: "avoid",
        title: "鞋面锁色",
        content: "禁止暖黄滤镜染偏鞋面本色",
    });
    assert.equal(canvasAgentActionLabel(memory), "正在保存跨项目长期记忆");
});

test("parseCubeLut & applyColorGradeToRgba support 3D LUT interpolation and subject protection mask", () => {
    const cubeText = [
        'TITLE "Invert R"',
        "LUT_3D_SIZE 2",
        "0.0 0.0 0.0",
        "1.0 0.0 0.0",
        "0.0 1.0 0.0",
        "1.0 1.0 0.0",
        "0.0 0.0 1.0",
        "1.0 0.0 1.0",
        "0.0 1.0 1.0",
        "1.0 1.0 1.0",
    ].join("\n");
    const lut = parseCubeLut(cubeText);
    assert.equal(lut.title, "Invert R");
    assert.equal(lut.size, 2);
    const mid = sampleCubeLut(lut, 0.5, 0.25, 0.75);
    assert.ok(Math.abs(mid[0] - 0.5) < 1e-4);
    assert.ok(Math.abs(mid[1] - 0.25) < 1e-4);
    assert.ok(Math.abs(mid[2] - 0.75) < 1e-4);

    // 2 pixels: pixel 0 unprotected, pixel 1 fully protected by mask alpha=255
    const rgba = new Uint8ClampedArray([100, 100, 100, 255, 100, 100, 100, 255]);
    const mask = new Uint8ClampedArray([0, 0, 0, 0, 0, 255, 0, 255]);
    applyColorGradeToRgba(
        rgba,
        { ...DEFAULT_COLOR_GRADE, enabled: true, exposure: 50, temperature: 40 },
        { lut, protectMaskRgba: mask },
    );
    assert.ok(rgba[0] > 140, "unprotected pixel should brighten and warm");
    assert.equal(rgba[4], 100);
    assert.equal(rgba[5], 100);
    assert.equal(rgba[6], 100);
});

test("parseDeconstructedReference outputs structured skill markdown", () => {
    const parsed = parseDeconstructedReference(
        '```json\n{"title":"科技跑鞋低机位棚拍","description":"适配16:9主视觉KV","composition":"45度低机位广角","lighting":"冷白轮廓光","palette":"深空灰+冰川蓝","material":"透气网眼与碳板纹理","layoutAndSpace":"顶部25%标题留白","promptTemplate":"[跑鞋SKU], 商业棚拍"}\n```',
        "回退标题",
        "gemini-2.5-pro",
    );
    assert.equal(parsed.title, "科技跑鞋低机位棚拍");
    assert.equal(parsed.model, "gemini-2.5-pro");
    assert.equal(parsed.skillMarkdown.includes("## 1. 构图与机位"), true);
    assert.equal(parsed.skillMarkdown.includes("顶部25%标题留白"), true);
});

test("buildCanvasAgentContext injects userMemories, brandKit, and node hasColorGrade", () => {
    const ctx = buildCanvasAgentContext({
        projectId: "p-mem",
        projectTitle: "跑鞋项目",
        nodes: [
            {
                id: "n1",
                type: CanvasNodeType.Image,
                title: "跑鞋主图",
                position: { x: 0, y: 0 },
                width: 300,
                height: 200,
                metadata: {
                    content: "https://example.com/shoe.png",
                    colorGrade: { ...DEFAULT_COLOR_GRADE, enabled: true, contrast: 15 },
                },
            },
        ],
        connections: [],
        selectedNodeIds: [],
        config: { textModel: "deepseek-chat", imageModel: "nano-banana", videoModel: "", audioModel: "", model: "deepseek-chat" } as never,
        autoGenerateMedia: true,
        agentState: { phase: "review", approvedNodeIds: [], referenceNodeIds: [], pendingTaskIds: [], completedTaskIds: [] },
        userMemories: [{ category: "avoid", title: "锁色", content: "鞋面禁止偏色" }],
        brandKit: { name: "AeroStride", palette: ["#0B1120", "#38BDF8"], forbidden: "禁止Logo畸变" },
    });

    assert.equal(ctx.nodes[0].hasColorGrade, true);
    assert.equal(ctx.userMemories?.length, 1);
    assert.equal(ctx.brandKit?.name, "AeroStride");
});

test("DeepSeek vision models are recognized and auto-discovered for pure-text main models", () => {
    assert.equal(isVisionCapableModel("deepseek-flash"), true);
    assert.equal(isVisionCapableModel("deepseek-v4-flash"), true);
    assert.equal(isVisionCapableModel("deepseek-v4.1-flash"), true);
    assert.equal(isVisionCapableModel("deepseek-chat"), true);
    assert.equal(isVisionCapableModel("deepseek-reasoner"), true);
    assert.equal(isVisionCapableModel("deepseek-vl2"), true);
    assert.equal(isVisionCapableModel("deepseek-ocr"), true);
    assert.equal(isVisionCapableModel("deepseek-v4-pro"), false);
    assert.equal(isVisionCapableModel("deepseek-coder"), false);

    const resolved = resolveVisionModelConfig({
        channelMode: "local",
        model: "deepseek-v4-pro",
        textModel: "deepseek-v4-pro",
        textChannelId: "ds",
        activeChannelId: "ds",
        localChannels: [
            { id: "ds", protocol: "openai", name: "DeepSeek", baseUrl: "https://api.deepseek.com", apiKey: "k", models: ["deepseek-v4-pro", "deepseek-chat", "deepseek-flash"] },
        ],
    } as never);
    assert.equal(resolved?.model, "deepseek-flash");
    assert.equal(resolved?.channelId, "ds");

    const parsed = parseImageInspectionResult('{"assetType":"sku_product","summary":"白银碳板跑鞋外侧平视图","subject":"白银网面","composition":"平视棚拍","lighting":"柔和棚光","palette":"白银黑","details":"鞋底三孔碳板"}', "deepseek-flash");
    assert.equal(parsed.assetType, "sku_product");
    assert.equal(parsed.model, "deepseek-flash");

    const truncated = parseImageInspectionResult('{"assetType":"sku_product","summary":"白银跑鞋正底视图，展示碳板开窗","subject":"银白发泡中底与橡胶大底', "deepseek-chat");
    assert.equal(truncated.assetType, "sku_product");
    assert.equal(truncated.summary, "白银跑鞋正底视图，展示碳板开窗");
});

test("vision, asset library, and dual-role modelRole tools normalize cleanly", () => {
    const inspect = normalizeCanvasAgentAction("inspect_image", { node_id: "img-1", question: "检查碳板", force: "true" }, "in1");
    assert.deepEqual(inspect.arguments, { nodeId: "img-1", question: "检查碳板", force: true });
    assert.equal(canvasAgentActionLabel(inspect), "正在识图分析画布素材");

    const batchInspect = normalizeCanvasAgentAction("inspect_image", { node_ids: ["img-1", "img-2", "img-3"] }, "in2");
    assert.deepEqual(batchInspect.arguments, { nodeIds: ["img-1", "img-2", "img-3"] });

    const search = normalizeCanvasAgentAction("search_assets", { keyword: "跑鞋", kind: "image", limit: "8" }, "sa1");
    assert.deepEqual(search.arguments, { keyword: "跑鞋", kind: "image", limit: 8 });

    const save = normalizeCanvasAgentAction("save_to_assets", { node_id: "img-2", category: "过稿成图", tags: "3:4", notes: "夕阳侧逆光" }, "sv1");
    assert.deepEqual(save.arguments, { nodeId: "img-2", category: "过稿成图", tags: ["3:4"], notes: "夕阳侧逆光" });

    const insert = normalizeCanvasAgentAction("insert_asset_to_canvas", { asset_id: "a1", title: "参考底图" }, "ia1");
    assert.deepEqual(insert.arguments, { assetId: "a1", title: "参考底图" });

    const photo = normalizeCanvasAgentAction("generate_image", { prompt: "10mm road shot", model_role: "photo_base" }, "pb1");
    assert.equal(photo.arguments.modelRole, "photo_base");

    const swap = normalizeCanvasAgentAction("edit_image", { prompt: "换上白银跑鞋", edit_mode: "product_swap", model_role: "product_edit" }, "ps1");
    assert.equal(swap.arguments.editMode, "product_swap");
    assert.equal(swap.arguments.modelRole, "product_edit");
});
