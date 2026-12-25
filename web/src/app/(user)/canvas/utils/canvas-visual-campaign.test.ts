import assert from "node:assert/strict";
import test from "node:test";

import { extractColorLookFromPixels } from "@/lib/color-look/cube-lut";
import { CanvasNodeType } from "../types";
import {
    buildCampaignExtensionNodes,
    buildEditorialWorkflowPresetNodes,
    buildFallbackVisualBlueprint,
} from "./canvas-visual-campaign";

test("buildCampaignExtensionNodes creates 3-column non-overlapping group without linking source image directly to shots", () => {
    const rgba = new Uint8ClampedArray(16 * 16 * 4).fill(180);
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
    const extracted = extractColorLookFromPixels(rgba, 16, 16, { title: "Hard Flash" });
    const lookItem = {
        id: "look-test-1",
        name: "硬闪冷调",
        category: "Campaign 基因",
        description: "",
        sourceAssetId: null,
        sourceAssetName: "",
        palette: extracted.palette,
        promptFragment: extracted.promptFragment,
        recommendedLighting: extracted.recommendedLighting,
        lightingKeywords: extracted.lightingKeywords,
        lutSize: 33,
        lutSource: "auto_oklab" as const,
        lutSha256: "",
        defaultIntensity: 0.85,
        defaultSkinProtection: 0.7,
        defaultSubjectProtection: 0.65,
        tags: [],
        ownerName: "tester",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
    };

    const result = buildCampaignExtensionNodes({
        sourceNode: {
            id: "src-img-1",
            title: "源参考图",
            position: { x: 100, y: 100 },
            width: 320,
            height: 420,
        },
        blueprint: buildFallbackVisualBlueprint(extracted, "硬闪冷调方向"),
        extractedLook: {
            item: lookItem,
            source: "local",
            cubeText: extracted.cubeText,
        },
        selectedShots: ["closeup-product", "motion-blur-mid", "wide-hero-kv"],
        subjectOverride: "银灰网面跑鞋",
        model: "nano-banana-3",
        quality: "high",
    });

    assert.equal(result.shotNodeIds.length, 3);
    const groupNodes = result.nodes.filter((n) => n.type === CanvasNodeType.Group);
    assert.equal(groupNodes.length, 1);

    const lookNode = result.nodes.find((n) => n.id === result.lookNodeId);
    const gradingNode = result.nodes.find((n) => n.id === result.gradingNodeId);
    assert.equal(lookNode?.type, CanvasNodeType.ColorLook);
    assert.equal(gradingNode?.type, CanvasNodeType.ColorGrading);

    // 严禁把原图直接连入延展镜位（防止构图污染）
    assert.equal(result.connections.some((c) => c.fromNodeId === "src-img-1"), false);
    // ColorLook 连入 3 个镜位 + 1 个 ColorGrading
    assert.equal(result.connections.filter((c) => c.fromNodeId === result.lookNodeId).length, 4);
    // 3 个镜位连入 ColorGrading
    assert.equal(result.connections.filter((c) => c.toNodeId === result.gradingNodeId).length, 4);

    // 验证 3 列 x 坐标严格递增且无重叠
    const noteNode = result.nodes.find((n) => n.type === CanvasNodeType.Text)!;
    const firstShot = result.nodes.find((n) => n.id === result.shotNodeIds[0])!;
    assert.ok(noteNode.position.x + noteNode.width < firstShot.position.x);
    assert.ok(firstShot.position.x + firstShot.width < gradingNode!.position.x);
});

test("buildEditorialWorkflowPresetNodes creates both editorial presets cleanly", () => {
    const suite = buildEditorialWorkflowPresetNodes("editorial-campaign-suite", { x: 0, y: 0 }, { model: "soul-v2" });
    assert.ok(suite.nodes.some((n) => n.type === CanvasNodeType.ColorLook));
    assert.ok(suite.nodes.some((n) => n.type === CanvasNodeType.ColorGrading));
    assert.ok(suite.nodes.some((n) => n.type === CanvasNodeType.Group));
    assert.equal(suite.connections.length, 8);

    const dual = buildEditorialWorkflowPresetNodes("color-look-dual-pipeline", { x: 0, y: 0 }, { model: "nano-banana-3" });
    assert.ok(dual.nodes.some((n) => n.type === CanvasNodeType.ColorLook));
    assert.ok(dual.nodes.some((n) => n.type === CanvasNodeType.ColorGrading));
    assert.equal(dual.connections.length, 4);
});
