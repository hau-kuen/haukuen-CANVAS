import assert from "node:assert/strict";
import test from "node:test";

import { CanvasNodeType } from "../types";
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
