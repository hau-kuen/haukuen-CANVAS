import { nanoid } from "nanoid";

import { CanvasNodeType, type CanvasNodeData } from "../types";

export function buildCampaignTemplateNodes(origin: { x: number; y: number }, campaignTitle = "运动鞋服 Campaign"): CanvasNodeData[] {
    const baseX = Math.round(origin.x);
    const baseY = Math.round(origin.y);

    // 1. Top Horizontal Bar: Campaign Global Pack (pinned)
    const globalGroupId = nanoid();
    const bibleId = nanoid();
    const lookId = nanoid();
    const brandId = nanoid();
    const cardW = 320;
    const cardH = 210;
    const cardGap = 24;
    const pad = 28;

    const globalChildren: CanvasNodeData[] = [
        {
            id: bibleId,
            type: CanvasNodeType.Text,
            title: "Campaign Bible · 核心本质",
            position: { x: baseX + pad, y: baseY + pad },
            width: cardW,
            height: cardH,
            metadata: {
                groupId: globalGroupId,
                pinned: true,
                status: "success",
                content: `【${campaignTitle}】\n1. Big Idea：\n2. 核心本质感受（人工拍板）：\n3. 可替换表层 vs 必须保留内核：\n4. 视觉禁忌词：禁止塑料质感、禁止普通摆拍`,
            },
        },
        {
            id: lookId,
            type: CanvasNodeType.Text,
            title: "Color & Look · 色调锚点",
            position: { x: baseX + pad + (cardW + cardGap), y: baseY + pad },
            width: cardW,
            height: cardH,
            metadata: {
                groupId: globalGroupId,
                pinned: true,
                status: "success",
                content: "1. 主基调（冷/暖/明暗反差）：\n2. 黑位与高光倾向（暗部留细节/高光不溢出）：\n3. 色彩禁区：禁止强色偏滤镜覆盖鞋服主色与 Logo 本色\n4. Master Look / LUT 参考：",
            },
        },
        {
            id: brandId,
            type: CanvasNodeType.Text,
            title: "Brand & Layout · 版式留白与母题",
            position: { x: baseX + pad + (cardW + cardGap) * 2, y: baseY + pad },
            width: cardW,
            height: cardH,
            metadata: {
                groupId: globalGroupId,
                pinned: true,
                status: "success",
                content: "1. 视觉母题材质（如混凝土/拉丝金属/湿滑地面）：\n2. 主光线方向规范：\n3. 尺寸与留白安全区：\n- 主 KV（16:9 / 3:2）：预留标题呼吸区\n- 门店 POP（3:4 / 2:3）：底部留活动/价格区\n- 社媒竖版（9:16）",
            },
        },
    ];

    const globalGroup: CanvasNodeData = {
        id: globalGroupId,
        type: CanvasNodeType.Group,
        title: `Global Pack · ${campaignTitle}（全局锁定）`,
        position: { x: baseX, y: baseY },
        width: pad * 2 + cardW * 3 + cardGap * 2,
        height: pad * 2 + cardH,
        metadata: { pinned: true },
    };

    // 2. Left Vertical Column: SKU & Talent Pack (pinned)
    const skuTopY = baseY + globalGroup.height + 56;
    const skuGroupId = nanoid();
    const skuCardW = 320;
    const skuCardH = 200;

    const skuChildren: CanvasNodeData[] = [
        {
            id: nanoid(),
            type: CanvasNodeType.Text,
            title: "产品真值与必保细节",
            position: { x: baseX + pad, y: skuTopY + pad },
            width: skuCardW,
            height: skuCardH,
            metadata: {
                groupId: skuGroupId,
                pinned: true,
                status: "success",
                content: "请拖入白底/中性光高清多角度产品图及提前裁切的 Logo/网眼/鞋底微距图。\n必保细节清单：\n- 鞋型轮廓与比例：\n- Logo / 印花位置：\n- 面料垂坠与厚度：",
            },
        },
        {
            id: nanoid(),
            type: CanvasNodeType.Text,
            title: "模特与光影参考槽位",
            position: { x: baseX + pad, y: skuTopY + pad + skuCardH + cardGap },
            width: skuCardW,
            height: skuCardH,
            metadata: {
                groupId: skuGroupId,
                pinned: true,
                status: "success",
                content: "请拖入：\n1. 模特正/侧脸清晰参考（无重滤镜）\n2. 动态/体态张力参考（只借姿态，不抄穿搭）\n3. 构图/布光参考（明确标注仅借光线机位）",
            },
        },
    ];

    const skuGroup: CanvasNodeData = {
        id: skuGroupId,
        type: CanvasNodeType.Group,
        title: "① SKU & Talent Pack（锁定资产包）",
        position: { x: baseX, y: skuTopY },
        width: pad * 2 + skuCardW,
        height: pad * 2 + skuCardH * 2 + cardGap,
        metadata: { pinned: true },
    };

    // 3. Columns 2–5 Workflow Lane Guides (unpinned)
    const lanes = [
        { title: "② Draft & Try-On · 底图与换装并行区", content: "并行跑 2–4 张底图 → 人工筛选透视/头身比例最稳的 1 张 → 连线产品真值图执行换装/上鞋。" },
        { title: "③ Crop & Inpaint · 局部裁切修复区", content: "对鞋面/Logo/走线等低像素区域点「裁剪」→ 放大/局部修复 → 点「拼回原图」羽化回贴主图。" },
        { title: "④ Color Grade & Look · 调色锁定区", content: "对照 Global Pack 色调锚点统一影调，保护鞋服本色不染偏，同组系列图保持黑位与颗粒一致。" },
        { title: "⑤ QA & Export · 质检与多画幅交付", content: "点节点「QA 快检」执行三层质检：红=打回重出底图 / 黄=局部修复 / 蓝=调色修正 / 绿=放行导出。" },
    ];
    const laneW = 280;
    const laneH = 148;
    const laneStartX = baseX + skuGroup.width + 64;
    const laneNodes: CanvasNodeData[] = lanes.map((lane, index) => ({
        id: nanoid(),
        type: CanvasNodeType.Text,
        title: lane.title,
        position: { x: laneStartX + index * (laneW + 56), y: skuTopY },
        width: laneW,
        height: laneH,
        metadata: {
            status: "success",
            content: lane.content,
        },
    }));

    return [globalGroup, ...globalChildren, skuGroup, ...skuChildren, ...laneNodes];
}
