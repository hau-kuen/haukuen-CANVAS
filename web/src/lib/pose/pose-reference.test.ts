import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildNodeGenerationContext } from "@/app/(user)/canvas/components/canvas-node-generation";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/app/(user)/canvas/types";
import {
    ASSET_HUB_POSE_DRAG_MIME,
    extractAssetHubPoseDragPayload,
    hasAssetHubPoseDragPayload,
    writeAssetHubPoseDragPayload,
} from "@/app/(user)/canvas/utils/asset-hub-drag";
import type { ColorLookItem } from "@/lib/color-look/cube-lut";
import {
    POSE_CAMERA_ANGLE_OPTIONS,
    POSE_CARD_DEFAULT_SIZE,
    POSE_CARD_NODE_TYPE,
    POSE_CATEGORY_OPTIONS,
    POSE_FOCUS_TARGET_OPTIONS,
    POSE_FRAMING_OPTIONS,
    buildPoseCardNodeFromItem,
    buildPoseSwapGraph,
    formatPoseDimensionSummary,
    formatPoseUpstreamPrompt,
    normalizePoseCameraAngle,
    normalizePoseCategory,
    normalizePoseFocusTarget,
    normalizePoseFraming,
    type PoseItem,
} from "@/lib/pose/pose-reference";

function createSamplePoseItem(id = "pose-1", name = "低机位蹲姿突出鞋款"): PoseItem {
    const now = "2026-01-01T00:00:00.000Z";
    return {
        id,
        assetId: `asset-${id}`,
        assetSha256: `sha-${id}`,
        name,
        framing: "full_body",
        poseCategory: "squatting",
        cameraAngle: "low_angle",
        focusTarget: "footwear",
        posePrompt:
            "deep athletic squat, torso angled 30 degrees right, left knee forward, right heel planted, forearms resting near knees, head turned toward camera",
        notes: "重心下沉压前脚掌，低机位放大鞋底轮廓",
        tags: ["sneaker", "lookbook"],
        width: 1080,
        height: 1440,
        ownerName: "designer",
        createdAt: now,
        updatedAt: now,
    };
}

function createSampleLookItem(): ColorLookItem {
    const now = "2026-01-01T00:00:00.000Z";
    return {
        id: "look-pose-test",
        name: "硬闪冷银色调",
        category: "Campaign 基因",
        description: "",
        sourceAssetId: null,
        sourceAssetName: "",
        palette: [
            { role: "shadow", hex: "#16181d", weight: 0.3 },
            { role: "midtone", hex: "#7d828a", weight: 0.4 },
            { role: "highlight", hex: "#eff1f4", weight: 0.3 },
        ],
        promptFragment: "crisp directional flash, cool silver highlights, fine 35mm grain",
        recommendedLighting: "正面硬直闪",
        lightingKeywords: "direct on-camera hard flash",
        lutSize: 33,
        lutSource: "auto_oklab",
        lutSha256: "",
        defaultIntensity: 0.85,
        defaultSkinProtection: 0.7,
        defaultSubjectProtection: 0.65,
        tags: [],
        ownerName: "tester",
        createdAt: now,
        updatedAt: now,
    };
}

function assertNoNodeOverlap(nodes: readonly CanvasNodeData[], minGap = 48) {
    const nonGroup = nodes.filter((node) => node.type !== CanvasNodeType.Group);
    for (let i = 0; i < nonGroup.length; i += 1) {
        for (let j = i + 1; j < nonGroup.length; j += 1) {
            const a = nonGroup[i];
            const b = nonGroup[j];
            const overlapX = a.position.x < b.position.x + b.width + minGap && a.position.x + a.width + minGap > b.position.x;
            const overlapY = a.position.y < b.position.y + b.height + minGap && a.position.y + a.height + minGap > b.position.y;
            assert.equal(
                overlapX && overlapY,
                false,
                `Nodes ${a.id} (${a.title}) and ${b.id} (${b.title}) overlap or violate minGap=${minGap}`,
            );
        }
    }
}

describe("pose-reference core & swap workflow", () => {
    test("4-dimension constants, normalizers, and buildPoseCardNodeFromItem conform to contract", () => {
        assert.equal(POSE_FRAMING_OPTIONS.length, 5);
        assert.equal(POSE_CATEGORY_OPTIONS.length, 8);
        assert.equal(POSE_CAMERA_ANGLE_OPTIONS.length, 5);
        assert.equal(POSE_FOCUS_TARGET_OPTIONS.length, 5);

        assert.equal(normalizePoseFraming("invalid"), "full_body");
        assert.equal(normalizePoseCategory("walking"), "walking");
        assert.equal(normalizePoseCameraAngle("unknown"), "eye_level");
        assert.equal(normalizePoseFocusTarget("footwear"), "footwear");

        const item = createSamplePoseItem();
        const node = buildPoseCardNodeFromItem(item, { x: 500, y: 400 }, {
            storageKey: "img-key-pose-1",
            previewUrl: "blob:pose-1",
        });

        assert.equal(node.type, POSE_CARD_NODE_TYPE);
        assert.equal(node.type, CanvasNodeType.PoseCard);
        assert.equal(node.width, POSE_CARD_DEFAULT_SIZE.width);
        assert.equal(node.height, POSE_CARD_DEFAULT_SIZE.height);
        assert.equal(node.width, 280);
        assert.equal(node.height, 330);
        assert.equal(node.position.x, 500 - 140);
        assert.equal(node.position.y, 400 - 165);
        assert.equal(node.metadata?.poseId, item.id);
        assert.equal(node.metadata?.poseTransferMode, "visual_and_text");
        assert.equal(
            formatPoseDimensionSummary(node.metadata ?? {}),
            "全身 · 蹲姿 · 低机位仰拍",
        );
    });

    test("formatPoseUpstreamPrompt enforces anti-contamination double-lock vs text-only mode", () => {
        const item = createSamplePoseItem();

        const dualPrompt = formatPoseUpstreamPrompt(item, {
            includeVisualReference: true,
            referenceLabel: "图片2",
        });
        assert.match(dualPrompt, /【动作与机位精准复刻（严禁串图）】/);
        assert.match(dualPrompt, /图片2/);
        assert.match(dualPrompt, /1:1 精确复刻/);
        assert.match(dualPrompt, /景别=全身｜动作=蹲姿｜机位=低机位仰拍｜焦点=突出鞋款/);
        assert.match(dualPrompt, /deep athletic squat/);
        assert.match(dualPrompt, /绝对禁止复制该动作参考图的人物五官、发型、肤色、服装、鞋款、配饰、背景与色调/);

        const textOnlyPrompt = formatPoseUpstreamPrompt(item, {
            includeVisualReference: false,
            referenceLabel: "图片2",
        });
        assert.match(textOnlyPrompt, /【纯姿态与机位控制（无原图参考）】/);
        assert.match(textOnlyPrompt, /Pure anatomical pose & camera control/);
        assert.match(textOnlyPrompt, /deep athletic squat/);
        assert.equal(textOnlyPrompt.includes("图片2"), false);
        assert.equal(textOnlyPrompt.includes("严禁串图"), false);
    });

    test("buildPoseSwapGraph builds non-overlapping grouped multi-pose Lookbook DAG with optional Color Look + ColorGrading", () => {
        const sourceNode: CanvasNodeData = {
            id: "src-model-1",
            type: CanvasNodeType.Image,
            title: "定稿模特街拍",
            position: { x: 100, y: 200 },
            width: 300,
            height: 400,
            metadata: { storageKey: "model-key", status: "success" },
        };

        const existingPoseNode = buildPoseCardNodeFromItem(
            {
                ...createSamplePoseItem("pose-canvas", "街头大步走"),
                poseCategory: "walking",
                cameraAngle: "eye_level",
                focusTarget: "full_look",
            },
            { x: 100, y: 850 },
            { storageKey: "pose-canvas-key" },
        );

        const result = buildPoseSwapGraph({
            sourceNode,
            poses: [
                {
                    kind: "hub",
                    item: createSamplePoseItem("pose-hub-1", "低机位蹲姿"),
                    storageKey: "pose-hub-1-key",
                },
                {
                    kind: "hub",
                    item: {
                        ...createSamplePoseItem("pose-hub-2", "回眸转身"),
                        poseCategory: "turning",
                        cameraAngle: "three_quarter_side",
                        focusTarget: "apparel",
                    },
                    storageKey: "pose-hub-2-key",
                },
                {
                    kind: "node",
                    nodeId: existingPoseNode.id,
                    title: existingPoseNode.title,
                    meta: existingPoseNode.metadata ?? {},
                },
            ],
            model: "nano-banana-2",
            quality: "high",
            size: "3:4",
            colorLook: {
                kind: "item",
                item: createSampleLookItem(),
                source: "hub",
            },
            attachColorGrading: true,
        });

        assertNoNodeOverlap([sourceNode, existingPoseNode, ...result.nodes], 48);

        assert.ok(result.groupId);
        const group = result.nodes.find((n) => n.id === result.groupId);
        assert.ok(group);
        assert.equal(group.type, CanvasNodeType.Group);
        assert.match(group.title, /换动作 Lookbook/);

        assert.equal(result.shotNodeIds.length, 3);
        assert.ok(result.lookNodeId);
        assert.ok(result.gradingNodeId);

        const lookNode = result.nodes.find((n) => n.id === result.lookNodeId);
        const gradingNode = result.nodes.find((n) => n.id === result.gradingNodeId);
        assert.equal(lookNode?.type, CanvasNodeType.ColorLook);
        assert.equal(gradingNode?.type, CanvasNodeType.ColorGrading);

        // 验证每张换姿图同时连入源图（第一顺位 图片1）+ 对应动作卡 + Color Look，并汇入 ColorGrading
        result.shotNodeIds.forEach((shotId, idx) => {
            const shot = result.nodes.find((n) => n.id === shotId);
            assert.ok(shot);
            assert.equal(shot.metadata?.groupId, result.groupId);
            assert.match(String(shot.metadata?.prompt || ""), /图片1/);

            const incoming = result.connections.filter((c) => c.toNodeId === shotId);
            assert.equal(incoming[0]?.fromNodeId, sourceNode.id, "sourceNode must be first connection (图片1)");
            assert.equal(incoming[1]?.fromNodeId, result.poseCardNodeIds[idx], "poseCard must be second connection");
            assert.equal(incoming[2]?.fromNodeId, result.lookNodeId, "ColorLook must connect when bound");

            assert.ok(
                result.connections.some((c) => c.fromNodeId === shotId && c.toNodeId === result.gradingNodeId),
                `Expected ${shotId} -> ColorGrading`,
            );
        });

        assert.ok(
            result.connections.some((c) => c.fromNodeId === result.lookNodeId && c.toNodeId === result.gradingNodeId),
        );

        // 单张换动作不强行创建分组
        const single = buildPoseSwapGraph({
            sourceNode,
            poses: [{ kind: "hub", item: createSamplePoseItem("pose-single") }],
            model: "nano-banana-2",
        });
        assert.equal(single.groupId, undefined);
        assert.equal(single.shotNodeIds.length, 1);
    });

    test("pose cross-window drag payload round-trip supports items/pose/item", () => {
        const store = new Map<string, string>();
        const mockDt = {
            effectAllowed: "none",
            get types() {
                return [...store.keys()];
            },
            setData(type: string, value: string) {
                store.set(type, value);
            },
            getData(type: string) {
                return store.get(type) ?? "";
            },
        } as unknown as DataTransfer;

        const pose = createSamplePoseItem("pose-drag-1");
        assert.equal(hasAssetHubPoseDragPayload(mockDt), false);

        writeAssetHubPoseDragPayload(mockDt, pose, { hubUrl: "http://127.0.0.1:9000/" });
        assert.equal(hasAssetHubPoseDragPayload(mockDt), true);
        assert.ok(mockDt.types.includes(ASSET_HUB_POSE_DRAG_MIME));

        const extracted = extractAssetHubPoseDragPayload(mockDt);
        assert.ok(extracted);
        assert.equal(extracted.items.length, 1);
        assert.equal(extracted.items[0].id, "pose-drag-1");
        assert.equal(extracted.hubUrl, "http://127.0.0.1:9000");

        // 兼容 { pose } 单对象载荷
        store.set(ASSET_HUB_POSE_DRAG_MIME, JSON.stringify({ pose }));
        const fromSingle = extractAssetHubPoseDragPayload(mockDt);
        assert.equal(fromSingle?.items[0].id, "pose-drag-1");
    });

    test("buildNodeGenerationContext enforces dual-lock slot labeling for edit models and auto text_only fallback for Soul", () => {
        const subjectNode: CanvasNodeData = {
            id: "img-subject",
            type: CanvasNodeType.Image,
            title: "源模特穿搭",
            position: { x: 0, y: 0 },
            width: 300,
            height: 400,
            metadata: { content: "data:image/png;base64,AAA", status: "success" },
        };
        const poseNode = buildPoseCardNodeFromItem(
            createSamplePoseItem("pose-upstream"),
            { x: 0, y: 500 },
            { previewUrl: "data:image/png;base64,BBB" },
        );
        const targetShot: CanvasNodeData = {
            id: "img-target",
            type: CanvasNodeType.Image,
            title: "换动作结果",
            position: { x: 500, y: 200 },
            width: 300,
            height: 400,
            metadata: { status: "idle" },
        };
        const connections: CanvasConnection[] = [
            { id: "e1", fromNodeId: subjectNode.id, toNodeId: targetShot.id },
            { id: "e2", fromNodeId: poseNode.id, toNodeId: targetShot.id },
        ];
        const nodes = [subjectNode, poseNode, targetShot];

        const editCtx = buildNodeGenerationContext(targetShot.id, nodes, connections, "Pose swap", {
            model: "nano-banana-2",
        });
        assert.equal(editCtx.referenceImages.length, 2);
        assert.equal(editCtx.referenceImages[0].id, subjectNode.id);
        assert.equal(editCtx.referenceImages[1].id, `${poseNode.id}:pose`);
        assert.match(editCtx.prompt, /动作骨架参考图：图片2/);
        assert.match(editCtx.prompt, /【硬性隔离禁令】/);

        const soulCtx = buildNodeGenerationContext(targetShot.id, nodes, connections, "Pose swap", {
            model: "higgsfield-ai/soul/v2/standard",
        });
        assert.equal(soulCtx.referenceImages.length, 1);
        assert.equal(soulCtx.referenceImages[0].id, subjectNode.id);
        assert.match(soulCtx.prompt, /【纯姿态与机位控制（无原图参考）】/);
        assert.equal(soulCtx.prompt.includes("图片2"), false);
    });
});
