import { nanoid } from "nanoid";

import type { CanvasAgentPhase } from "../types";

export const CANVAS_AGENT_ACTION_NAMES = [
    "get_canvas_summary",
    "get_selected_nodes",
    "query_canvas_nodes",
    "get_node",
    "get_upstream_nodes",
    "get_downstream_nodes",
    "get_connected_nodes",
    "get_generation_config",
    "get_generation_task",
    "load_skill",
    "read_skill_file",
    "set_agent_state",
    "create_primary_script_node",
    "create_text_node",
    "update_text_node",
    "update_node",
    "delete_node",
    "create_connection",
    "delete_connection",
    "create_group",
    "arrange_nodes",
    "pin_node",
    "apply_campaign_template",
    "qa_inspect_image",
    "inspect_image",
    "apply_color_grade",
    "deconstruct_reference",
    "save_user_memory",
    "search_assets",
    "save_to_assets",
    "insert_asset_to_canvas",
    "generate_image",
    "edit_image",
    "split_image",
    "upscale_image",
    "crop_image",
    "change_image_angle",
    "composite_crop_back",
    "generate_video",
    "generate_audio",
    "get_media_task_status",
    "analyze_video",
] as const;

export type CanvasAgentActionName = (typeof CANVAS_AGENT_ACTION_NAMES)[number];

export type CanvasAgentAction = {
    id: string;
    name: CanvasAgentActionName;
    arguments: Record<string, unknown>;
};

export type CanvasAgentToolResult = {
    ok: boolean;
    code?: string;
    message?: string;
    [key: string]: unknown;
};

export type CanvasAgentToolDefinition = {
    type: "function";
    function: {
        name: CanvasAgentActionName;
        description: string;
        parameters: {
            type: "object";
            properties: Record<string, unknown>;
            required?: string[];
            additionalProperties: false;
        };
    };
};

export type ParsedCanvasAgentJson = {
    parsed: boolean;
    actions: CanvasAgentAction[];
    reply: string;
    error?: string;
};

const STRING = { type: "string" };
const STRING_ARRAY = { type: "array", items: { type: "string" }, maxItems: 50 };
const NUMBER_ARRAY = { type: "array", items: { type: "number" }, maxItems: 20 };
const NORMALIZED_RECT = {
    type: "object",
    properties: {
        x: { type: "number", minimum: 0, maximum: 1 },
        y: { type: "number", minimum: 0, maximum: 1 },
        width: { type: "number", exclusiveMinimum: 0, maximum: 1 },
        height: { type: "number", exclusiveMinimum: 0, maximum: 1 },
    },
    required: ["x", "y", "width", "height"],
    additionalProperties: false,
};
const PHASES: CanvasAgentPhase[] = ["intake", "concept", "script", "breakdown", "references", "storyboard", "video", "audio", "review", "complete"];
const EARLY_PLANNING_PHASES = new Set<CanvasAgentPhase>(["intake", "concept", "script", "breakdown"]);
const MEDIA_GENERATION_TOOL_NAMES = new Set<CanvasAgentActionName>([
    "generate_image",
    "edit_image",
    "change_image_angle",
    "generate_video",
    "generate_audio",
]);
const NODE_TYPES = ["image", "panorama", "text", "config", "video", "audio", "director", "group"];
const EDIT_MODES = ["general", "touch_edit", "text_edit", "clothing_swap", "product_swap"] as const;
const IMAGE_MODEL_ROLES = ["default", "photo_base", "product_edit"] as const;
const UPSCALE_ALGORITHMS = ["high", "bilinear", "nearest"] as const;
const ACTION_NAME_SET = new Set<string>(CANVAS_AGENT_ACTION_NAMES);

const ARG_KEY_ALIASES: Record<string, string> = {
    node_id: "nodeId",
    source_node_ids: "sourceNodeIds",
    from_node_id: "fromNodeId",
    to_node_id: "toNodeId",
    connection_id: "connectionId",
    node_ids: "nodeIds",
    skill_id: "skillId",
    project_title: "projectTitle",
    page_size: "pageSize",
    target_duration_seconds: "targetDurationSeconds",
    approved_plan: "approvedPlan",
    approved_node_ids: "approvedNodeIds",
    reference_node_ids: "referenceNodeIds",
    soul_id: "soulId",
    soul_strength: "soulStrength",
    clothing_swap: "clothingSwap",
    edit_mode: "editMode",
    target_hint: "targetHint",
    generate_audio: "generateAudio",
    start_ms: "startMs",
    end_ms: "endMs",
    horizontal_lines: "horizontalLines",
    vertical_lines: "verticalLines",
    target_long_edge: "targetLongEdge",
    horizontal_angle: "horizontalAngle",
    pitch_angle: "pitchAngle",
    camera_distance: "cameraDistance",
    wide_angle: "wideAngle",
    target_node_id: "targetNodeId",
    sync_to_node_ids: "syncToNodeIds",
    save_as_skill: "saveAsSkill",
    skill_name: "skillName",
    model_role: "modelRole",
    asset_id: "assetId",
};

function defineTool(name: CanvasAgentActionName, description: string, properties: Record<string, unknown> = {}, required?: string[]): CanvasAgentToolDefinition {
    return {
        type: "function",
        function: {
            name,
            description,
            parameters: {
                type: "object",
                properties,
                required,
                additionalProperties: false,
            },
        },
    };
}

export const CANVAS_AGENT_LOAD_SKILL_TOOL = defineTool(
    "load_skill",
    "按目录中的 skillId 加载一条系统或用户 Skill 的完整正文。仅在用户没有手动选择 Skill 时使用。加载后本轮按该 Skill 的流程和提示词规则执行。一次只加载最匹配的一条。",
    { skillId: STRING, source: { type: "string", enum: ["system", "user"], description: "目录中的 source，用于区分同名 Skill。" } },
    ["skillId"],
);

export const CANVAS_AGENT_SKILL_FILE_TOOL = defineTool("read_skill_file", "按相对路径读取当前激活系统 Skill 的附属 Markdown 或文本文件。仅当 SKILL.md 明确引用附属文件时使用。手动选择或本轮 load_skill 加载的系统 Skill 都可以读。", { skillId: STRING, path: STRING }, ["skillId", "path"]);

export const CANVAS_AGENT_VIDEO_TOOL = defineTool(
    "analyze_video",
    "分析真实视频节点的画面，传 nodeId 和 question。默认每 1 秒取一帧。用户要求精细拆解，或问题需要看构图、表情、字幕或动作细节时，传 detailed: true，每 0.5 秒取一帧。只把视频作为生成参考时无需调用。",
    { nodeId: STRING, question: STRING, detailed: { type: "boolean" }, startMs: { type: "integer", minimum: 0 }, endMs: { type: "integer", minimum: 1 } },
    ["nodeId", "question"],
);

export const CANVAS_AGENT_TOOLS: CanvasAgentToolDefinition[] = [
    defineTool("get_canvas_summary", "读取当前画布摘要、节点、连线、模型配置和任务状态。"),
    defineTool("get_selected_nodes", "读取用户当前选中的真实画布节点。"),
    defineTool("query_canvas_nodes", "当默认上下文中没有目标节点 ID 时，按 ID、关键词或类型只读查询画布节点；找到 ID 后再用 get_node 读取详情。", {
        nodeId: STRING,
        keyword: STRING,
        type: { type: "string", enum: NODE_TYPES },
        page: { type: "integer", minimum: 1 },
        pageSize: { type: "integer", minimum: 1, maximum: 50 },
    }),
    defineTool("get_node", "按真实节点 ID 读取节点。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_upstream_nodes", "读取指定节点的所有直接上游节点。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_downstream_nodes", "读取指定节点的所有直接下游节点。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_connected_nodes", "读取指定节点直接连接的上下游节点。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_generation_config", "读取全局模型和渠道，以及当前画布 Agent 独立保存的图片质量、图片尺寸、视频清晰度、视频尺寸、时长和声音配置。"),
    defineTool("get_generation_task", "读取指定媒体节点的真实生成任务状态。", { nodeId: STRING }, ["nodeId"]),
    defineTool(
        "set_agent_state",
        "保存当前创作阶段、已确认方案和正式参考，供刷新后继续。",
        {
            phase: { type: "string", enum: PHASES },
            brief: STRING,
            targetDurationSeconds: { type: "number", minimum: 1 },
            approvedPlan: STRING,
            approvedNodeIds: STRING_ARRAY,
            referenceNodeIds: STRING_ARRAY,
        },
        ["phase"],
    ),
    defineTool(
        "create_primary_script_node",
        "仅用于新创作流程首次创建正式主剧本或总制作稿，固定使用主剧本节点尺寸。",
        { title: STRING, content: STRING, sourceNodeIds: STRING_ARRAY, projectTitle: STRING },
        ["title", "content", "projectTitle"],
    ),
    defineTool(
        "create_text_node",
        "创建镜头、角色、产品、场景、声音说明和其他普通文本节点；不得用于首次正式主剧本。",
        { title: STRING, content: STRING, sourceNodeIds: STRING_ARRAY },
        ["title", "content"],
    ),
    defineTool("update_text_node", "更新现有文本节点的标题或正文。", { nodeId: STRING, title: STRING, content: STRING }, ["nodeId"]),
    defineTool("update_node", "只更新现有节点标题；不允许任意字段覆盖。", { nodeId: STRING, title: STRING }, ["nodeId", "title"]),
    defineTool("delete_node", "使用画布现有删除链路删除节点及关联连线。", { nodeId: STRING }, ["nodeId"]),
    defineTool("create_connection", "在两个真实节点之间创建来源连线。", { fromNodeId: STRING, toNodeId: STRING }, ["fromNodeId", "toNodeId"]),
    defineTool("delete_connection", "删除指定真实连线。", { connectionId: STRING }, ["connectionId"]),
    defineTool("create_group", "把两个或更多节点放进本项目 group 节点。", { title: STRING, nodeIds: STRING_ARRAY }, ["nodeIds"]),
    defineTool("arrange_nodes", "整理指定节点；不传 nodeIds 时整理当前画布顶层节点（已 pinned 锁定节点会自动跳过）。", { nodeIds: STRING_ARRAY }),
    defineTool("pin_node", "锁定或解锁画布节点（支持单个或 Group）。锁定后防止误拖、防止自动排版打乱空间记忆、防止误删。", { nodeId: STRING, pinned: { type: "boolean", description: "true 锁定，false 解锁。" } }, ["nodeId", "pinned"]),
    defineTool("apply_campaign_template", "在当前画布插入标准 5 列运动鞋服 Campaign 交付模板（包含默认锁定的 Global Pack 全局资产条、SKU & Talent Pack 资产包及 4 条工作流泳道指引）。", { title: { type: "string", description: "可选 Campaign 标题，默认「运动鞋服 Campaign」。" } }),
    defineTool("qa_inspect_image", "调用视觉质检模型对已有图片节点执行三层商业交付质检（整体透视比例 → 局部鞋服/Logo/面料细节 → 色彩本色与系列一致），并将红/黄/蓝/绿判定标签写入节点角标。", { nodeId: STRING, focus: { type: "string", description: "可选本次重点核查项，如鞋面网眼、Logo 位置或主色偏差。" }, referenceNodeIds: STRING_ARRAY }, ["nodeId"]),
    defineTool(
        "apply_color_grade",
        "对图片节点应用非破坏性调色参数（曝光/对比/饱和/色温/色调/高光/阴影/颗粒或快捷预设），可选同步 Look 到同系列关联图片节点，或重置调色。",
        {
            nodeId: STRING,
            preset: { type: "string", enum: ["neutral", "sport_crisp", "warm_editorial", "rich_film_dehaze", "urban_matte", "neon_pop"], description: "可选快捷影调预设（rich_film_dehaze 专治 Soul 2.0 / Soul ID 原图偏灰）。" },
            exposure: { type: "number", minimum: -100, maximum: 100 },
            contrast: { type: "number", minimum: -100, maximum: 100 },
            saturation: { type: "number", minimum: -100, maximum: 100 },
            temperature: { type: "number", minimum: -100, maximum: 100 },
            tint: { type: "number", minimum: -100, maximum: 100 },
            highlights: { type: "number", minimum: -100, maximum: 100 },
            shadows: { type: "number", minimum: -100, maximum: 100 },
            grain: { type: "number", minimum: 0, maximum: 100 },
            syncToNodeIds: { ...STRING_ARRAY, description: "可选将该调色 Look 同步到其他图片节点 ID 列表。" },
            reset: { type: "boolean", description: "true 时清除该节点的非破坏性调色。" },
        },
        ["nodeId"],
    ),
    defineTool(
        "deconstruct_reference",
        "使用视觉模型将画布参考图反推为结构化商业视觉规则卡（构图/布光/色彩/材质/留白/提示词骨架），在右侧生成文本节点，并可选一键沉淀为「我的 Skill」。",
        {
            nodeId: STRING,
            focus: { type: "string", description: "可选反推侧重点，如布光与鞋面质感或模特 POP 版式。" },
            saveAsSkill: { type: "boolean", description: "true 时自动保存到用户的个人 Skill 库。" },
            skillName: { type: "string", description: "可选自定义保存的 Skill 名称。" },
        },
        ["nodeId"],
    ),
    defineTool(
        "save_user_memory",
        "保存一条跨画布项目生效的用户长期偏好或视觉红线；当用户说「以后记住…」或明确提出长期规范时调用。",
        {
            category: { type: "string", enum: ["preference", "style", "avoid", "workflow"], description: "记忆分类，默认 preference。" },
            title: { type: "string", description: "简短标题（可选）。" },
            content: { type: "string", description: "具体可执行的长期规则或偏好内容。" },
        },
        ["content"],
    ),
    defineTool(
        "inspect_image",
        "使用视觉模型识别画布图片内容、主体/SKU特征、焦段透视与光影，并将结果缓存到节点元数据。多张 SKU 或参考图请优先传 nodeIds 数组一次并行识图（最多 8 张），省步数且更快；单张可传 nodeId。",
        {
            nodeId: STRING,
            nodeIds: { ...STRING_ARRAY, maxItems: 8, description: "批量并行识图的图片节点 ID 数组（最多 8 张），多张参考图/SKU 图强烈优先用此字段一次看完。" },
            question: { type: "string", description: "可选补充提问，例如核对鞋底碳板开窗、检查竞品 Logo 或分析镜头焦段。" },
            force: { type: "boolean", description: "是否忽略已有视觉缓存重新识图，默认 false。" },
        },
    ),
    defineTool(
        "search_assets",
        "检索用户「我的素材」美术资产库（含精选参考图、过稿商业成图及其保存的提示词、模型、标签与笔记），用于复用历史优秀提示词配方或找到要投放画布的美术资产。",
        {
            keyword: { type: "string", description: "按标题、分类、标签、提示词或备注模糊搜索。" },
            category: { type: "string", description: "按资产分类筛选（可选）。" },
            tag: { type: "string", description: "按单个标签筛选（可选）。" },
            kind: { type: "string", enum: ["image", "text", "video", "audio"], description: "按素材类型筛选，默认不限（美术参考/成图推荐传 image）。" },
            limit: { type: "integer", minimum: 1, maximum: 30, description: "返回条数上限，默认 10。" },
        },
    ),
    defineTool(
        "save_to_assets",
        "将画布中精选的参考图或已生成认可的 OK 成图保存到「我的素材」美术资产库，同时自动保留完整提示词、模型、画幅、质检结果与自定义分类/标签/笔记，方便跨项目复用。",
        {
            nodeId: STRING,
            title: { type: "string", description: "资产名称（可选，默认沿用节点标题）。" },
            category: { type: "string", description: "资产分类（可选，例如 跑步POP / 科技跑鞋KV / 风格参考 / SKU真相图）。" },
            tags: { ...STRING_ARRAY, description: "标签数组（可选，例如 [\"3:4\", \"Soul2底图\", \"胶片\"]）。" },
            notes: { type: "string", description: "使用心得、光影宪章或适用场景备注（可选）。" },
            prompt: { type: "string", description: "可选覆盖保存的提示词；省略时自动沿用节点自带提示词。" },
        },
        ["nodeId"],
    ),
    defineTool(
        "insert_asset_to_canvas",
        "将 search_assets 查到的美术资产（图片或文本）直接投放到当前画布作为新节点，并保留其保存的提示词，便于立即引用、编辑或变奏。",
        {
            assetId: STRING,
            title: { type: "string", description: "可选自定义节点标题。" },
        },
        ["assetId"],
    ),
    defineTool(
        "generate_image",
        "创建图片节点和来源连线，并按 Agent 自动生成设置决定是否提交现有图片任务链路。sourceNodeIds 只放真实直接来源，独立生成传空数组；省略时默认沿用本轮引用节点。图片按数组顺序编号为图片1、图片2。支持 modelRole 指定 photo_base（优先 Soul 2.0 拍真实摄影底图）或 product_edit（优先 Nano Banana 等编辑模型）。",
        {
            prompt: STRING,
            title: STRING,
            sourceNodeIds: STRING_ARRAY,
            size: STRING,
            count: { type: "integer", minimum: 1, maximum: 15 },
            modelRole: { type: "string", enum: [...IMAGE_MODEL_ROLES], description: "可选模型角色路由：default 沿用默认；photo_base 优先路由至 Soul 2.0 商业底图模型；product_edit 优先路由至 Nano Banana 等产品精确编辑模型。" },
            soulId: { type: "string", description: "模式 B 的已完成 Soul ID。模式 A 不要传。" },
            soulStrength: { type: "number", exclusiveMinimum: 0, maximum: 1, description: "Soul ID 强度，必须大于 0 且不超过 1。省略时为 1。" },
        },
        ["prompt"],
    ),
    defineTool(
        "edit_image",
        "创建图片编辑节点和来源连线，并按 Agent 自动生成设置决定是否提交现有图片编辑链路；至少需要一个真实图片来源节点（省略 sourceNodeIds 时默认沿用本轮引用）。支持 editMode（general/touch_edit/text_edit/clothing_swap/product_swap）、targetHint、modelRole 与可选归一化 region 蓝框局部编辑。当当前模型为 Soul 2.0 时会自动安全切离并路由到产品编辑模型（如 Nano Banana）。",
        {
            prompt: STRING,
            title: STRING,
            sourceNodeIds: STRING_ARRAY,
            size: STRING,
            count: { type: "integer", minimum: 1, maximum: 15 },
            modelRole: { type: "string", enum: [...IMAGE_MODEL_ROLES], description: "可选模型角色路由；换鞋/产品替换/局部精修建议传 product_edit（系统在 Soul 2.0 环境下也会自动安全切换）。" },
            clothingSwap: { type: "boolean", description: "true 时只替换服装，并改用已配置的图片编辑模型。" },
            editMode: { type: "string", enum: [...EDIT_MODES], description: "编辑模式：general 通用改图，touch_edit 局部点选精修，text_edit 精准改字不毁图，clothing_swap 换装，product_swap 换鞋/换包/产品替换。" },
            targetHint: { type: "string", description: "局部精修或改字的目标位置/元素说明，例如右下角价格文字、模特左脚鞋面。" },
            region: { ...NORMALIZED_RECT, description: "可选归一化局部区域（0~1），提供后在主参考图上绘制蓝色高亮框走局部遮罩编辑。" },
        },
        ["prompt"],
    ),
    defineTool(
        "split_image",
        "将宫格图或多格图片节点按行列或自定义分割线拆分为多个子图片节点，可选自动归组。纯本地图像处理，不消耗生图额度。",
        {
            nodeId: STRING,
            rows: { type: "integer", minimum: 1, maximum: 6, description: "均匀切分的行数（默认 2，与 columns 至少一项 > 1）。" },
            columns: { type: "integer", minimum: 1, maximum: 6, description: "均匀切分的列数（默认 2）。" },
            horizontalLines: { ...NUMBER_ARRAY, description: "可选自定义水平分割线（0~1 归一化坐标），优先于 rows。" },
            verticalLines: { ...NUMBER_ARRAY, description: "可选自定义垂直分割线（0~1 归一化坐标），优先于 columns。" },
            group: { type: "boolean", description: "是否将切分结果自动归组，默认 false。" },
            title: STRING,
        },
        ["nodeId"],
    ),
    defineTool(
        "upscale_image",
        "将已有图片节点按目标长边像素（1024/2048/4096）放大并生成新节点。纯本地高清插值放大，不消耗生图额度。",
        {
            nodeId: STRING,
            targetLongEdge: { type: "integer", minimum: 512, maximum: 4096, description: "目标长边像素，常用 2048 或 4096，默认 2048。" },
            algorithm: { type: "string", enum: [...UPSCALE_ALGORITHMS], description: "放大算法：high（默认高清插值）/ bilinear / nearest。" },
            title: STRING,
        },
        ["nodeId"],
    ),
    defineTool(
        "crop_image",
        "按归一化矩形（0~1）裁剪已有图片节点并生成新子节点，同时记录原图坐标溯源，方便局部精修后羽化拼回原图。",
        {
            nodeId: STRING,
            x: { type: "number", minimum: 0, maximum: 1 },
            y: { type: "number", minimum: 0, maximum: 1 },
            width: { type: "number", exclusiveMinimum: 0, maximum: 1 },
            height: { type: "number", exclusiveMinimum: 0, maximum: 1 },
            title: STRING,
        },
        ["nodeId", "x", "y", "width", "height"],
    ),
    defineTool(
        "change_image_angle",
        "基于已有图片节点调用图片编辑模型重新生成同一主体的多角度视角（左右角度、俯仰角度、镜头距离、广角），保持主体与材质一致。",
        {
            nodeId: STRING,
            horizontalAngle: { type: "number", minimum: -60, maximum: 60, description: "左右旋转角度（-60 到 60 度，负向左、正向右，默认 0）。" },
            pitchAngle: { type: "number", minimum: -45, maximum: 45, description: "俯仰角度（-45 仰视到 45 俯视，默认 9）。" },
            cameraDistance: { type: "number", minimum: 1, maximum: 10, description: "镜头距离（1 近景到 10 远景，默认 4.8）。" },
            wideAngle: { type: "boolean", description: "是否使用广角镜头，默认 false。" },
            title: STRING,
        },
        ["nodeId"],
    ),
    defineTool(
        "composite_crop_back",
        "将经过局部裁切并修复/放大的图片节点，按原裁切区域坐标与羽化边缘精准拼回原主图并生成新节点。适用于全身图局部修鞋、修 Logo、修细节后的无损回贴。",
        {
            nodeId: STRING,
            targetNodeId: { type: "string", description: "可选目标主图节点 ID；省略时自动使用节点元数据中记录的 cropSource.nodeId。" },
            feather: { type: "number", minimum: 0, maximum: 0.25, description: "边缘羽化比例（0~0.25，默认 0.08）。" },
            title: STRING,
        },
        ["nodeId"],
    ),
    defineTool(
        "generate_video",
        "创建视频节点和来源连线，并按 Agent 自动生成设置决定是否提交现有视频任务链路。sourceNodeIds 只放真实直接来源，独立生成传空数组；省略时默认沿用本轮引用节点。图片、视频、音频分别按各自顺序编号。",
        {
            prompt: { type: "string", description: "完整视频提示词，可包含多个内部镜头。有已确认定稿且用户未要求修改时，直接完整填入定稿，不得摘要、删减或另写一版；保留镜头顺序、时间区间、对白/旁白全文和资产引用说明。各镜头时长之和须等于本次视频总时长；不能将各镜统一改成默认 videoSeconds，也不因有分镜就强制拆成多个生成任务。" },
            model: { type: "string", description: "当前视频模型名称，仅用于标注；实际使用前端配置的模型，不覆盖配置。" },
            title: STRING,
            sourceNodeIds: STRING_ARRAY,
            size: STRING,
            seconds: { type: "integer", minimum: -1, maximum: 30, description: "本次视频任务的总时长（秒），不是每个内部镜头的时长。按 videoDuration 的合法范围或离散值填写已确认时长；仅省略时使用当前 videoSeconds 默认值，不得把默认值当成上限。-1 仅用于支持智能时长的模型。" },
            generateAudio: { type: "boolean", description: "仅在用户明确要求本次启用视频音频或将整个视频静音时传入。其余情况省略，沿用全局视频音频设置。无背景音乐和无字幕要求写入 prompt。" },
        },
        ["prompt"],
    ),
    defineTool(
        "generate_audio",
        "创建音频节点和来源连线，并按 Agent 自动生成设置决定是否提交现有音频任务链路。prompt 是实际朗读文本，instructions 是音色/演绎说明；sourceNodeIds 只放真实直接来源，独立生成传空数组。",
        { prompt: STRING, title: STRING, sourceNodeIds: STRING_ARRAY, voice: STRING, instructions: STRING },
        ["prompt"],
    ),
    defineTool("get_media_task_status", "读取图片、视频或音频节点的生成状态。", { nodeId: STRING }, ["nodeId"]),
];

export function normalizeCanvasAgentAction(name: unknown, args: unknown, id = nanoid()): CanvasAgentAction {
    if (typeof name !== "string" || !ACTION_NAME_SET.has(name)) throw new Error("模型返回了不允许的工具");
    if (args !== undefined && !isRecord(args)) throw new Error(name + " 的 arguments 必须是对象");
    const definition = canvasAgentToolDefinition(name);
    const { properties, required = [] } = definition.function.parameters;
    const rawInput = isRecord(args) ? args : {};
    const input: Record<string, unknown> = {};
    for (const [rawKey, value] of Object.entries(rawInput)) {
        if (value === undefined || value === null) continue;
        const mappedKey = Object.prototype.hasOwnProperty.call(properties, rawKey)
            ? rawKey
            : ARG_KEY_ALIASES[rawKey];
        if (!mappedKey || !Object.prototype.hasOwnProperty.call(properties, mappedKey)) continue;
        if (!Object.prototype.hasOwnProperty.call(input, mappedKey)) input[mappedKey] = value;
    }
    const missingKeys = required.filter((key) => input[key] === undefined);
    if (missingKeys.length) throw new Error(name + " 的 arguments 缺少必填参数：" + missingKeys.join("、"));
    const actionName = name as CanvasAgentActionName;
    let normalized: Record<string, unknown> = {};

    switch (actionName) {
        case "get_canvas_summary":
        case "get_selected_nodes":
        case "get_generation_config":
            break;
        case "query_canvas_nodes": {
            const nodeType = optionalString(input.type);
            if (nodeType && !NODE_TYPES.includes(nodeType)) throw new Error("无效的节点类型");
            normalized = {
                ...(optionalString(input.nodeId) ? { nodeId: optionalString(input.nodeId) } : {}),
                ...(optionalString(input.keyword) ? { keyword: optionalString(input.keyword) } : {}),
                ...(nodeType ? { type: nodeType } : {}),
                page: boundedInteger(input.page, 1, Number.MAX_SAFE_INTEGER) || 1,
                pageSize: boundedInteger(input.pageSize, 1, 50) || 20,
            };
            break;
        }
        case "get_node":
        case "get_upstream_nodes":
        case "get_downstream_nodes":
        case "get_connected_nodes":
        case "get_generation_task":
        case "get_media_task_status":
        case "delete_node":
            normalized = { nodeId: requiredString(input.nodeId, "nodeId") };
            break;
        case "load_skill": {
            const source = optionalString(input.source);
            if (source && source !== "system" && source !== "user") throw new Error("source 只能是 system 或 user");
            normalized = { skillId: requiredString(input.skillId, "skillId"), ...(source ? { source } : {}) };
            break;
        }
        case "read_skill_file":
            normalized = { skillId: requiredString(input.skillId, "skillId"), path: requiredString(input.path, "path") };
            break;
        case "analyze_video": {
            const { startMs, endMs, detailed } = input;
            if (detailed !== undefined && typeof detailed !== "boolean") throw new Error("detailed 必须是布尔值");
            if ((startMs !== undefined || endMs !== undefined) && (
                typeof startMs !== "number" || typeof endMs !== "number" ||
                !Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs <= startMs
            )) {
                throw new Error("请提供有效的视频起止时间");
            }
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                question: requiredString(input.question, "question"),
                ...(detailed === true ? { detailed } : {}),
                ...(startMs !== undefined ? { startMs, endMs } : {}),
            };
            break;
        }
        case "delete_connection":
            normalized = { connectionId: requiredString(input.connectionId, "connectionId") };
            break;
        case "create_connection":
            normalized = {
                fromNodeId: requiredString(input.fromNodeId, "fromNodeId"),
                toNodeId: requiredString(input.toNodeId, "toNodeId"),
            };
            break;
        case "create_primary_script_node":
            normalized = {
                title: requiredString(input.title, "title"),
                content: requiredString(input.content, "content"),
                sourceNodeIds: stringArray(input.sourceNodeIds),
                projectTitle: requiredString(input.projectTitle, "projectTitle"),
            };
            break;
        case "create_text_node":
            normalized = {
                title: requiredString(input.title, "title"),
                content: requiredString(input.content, "content"),
                sourceNodeIds: stringArray(input.sourceNodeIds),
            };
            break;
        case "update_text_node":
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.content) ? { content: optionalString(input.content) } : {}),
            };
            if (!normalized.title && !normalized.content) throw new Error("update_text_node 缺少 title 或 content");
            break;
        case "update_node":
            normalized = { nodeId: requiredString(input.nodeId, "nodeId"), title: requiredString(input.title, "title") };
            break;
        case "set_agent_state": {
            const phase = requiredString(input.phase, "phase") as CanvasAgentPhase;
            if (!PHASES.includes(phase)) throw new Error("无效的 Agent 创作阶段");
            const targetDurationSeconds = positiveNumber(input.targetDurationSeconds);
            normalized = {
                phase,
                ...(optionalString(input.brief) ? { brief: optionalString(input.brief) } : {}),
                ...(targetDurationSeconds !== undefined ? { targetDurationSeconds } : {}),
                ...(optionalString(input.approvedPlan) ? { approvedPlan: optionalString(input.approvedPlan) } : {}),
                ...(input.approvedNodeIds !== undefined ? { approvedNodeIds: stringArray(input.approvedNodeIds) } : {}),
                ...(input.referenceNodeIds !== undefined ? { referenceNodeIds: stringArray(input.referenceNodeIds) } : {}),
            };
            break;
        }
        case "create_group": {
            const nodeIds = stringArray(input.nodeIds);
            if (nodeIds.length < 2) throw new Error("create_group 至少需要两个节点");
            normalized = { nodeIds, ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}) };
            break;
        }
        case "arrange_nodes":
            normalized = { nodeIds: stringArray(input.nodeIds) };
            break;
        case "pin_node": {
            const pinned = optionalBoolean(input.pinned, "pinned");
            if (pinned === undefined) throw new Error("pin_node 缺少布尔参数 pinned");
            normalized = { nodeId: requiredString(input.nodeId, "nodeId"), pinned };
            break;
        }
        case "apply_campaign_template":
            normalized = { ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}) };
            break;
        case "qa_inspect_image": {
            const referenceNodeIds = optionalStringArray(input.referenceNodeIds, "referenceNodeIds");
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(optionalString(input.focus) ? { focus: optionalString(input.focus) } : {}),
                ...(referenceNodeIds ? { referenceNodeIds } : {}),
            };
            break;
        }
        case "apply_color_grade": {
            const preset = optionalString(input.preset);
            if (preset && !["neutral", "sport_crisp", "warm_editorial", "rich_film_dehaze", "urban_matte", "neon_pop"].includes(preset)) {
                throw new Error("preset 必须是 neutral、sport_crisp、warm_editorial、rich_film_dehaze、urban_matte 或 neon_pop");
            }
            const clampGradeNum = (value: unknown, min: number, max: number) => {
                if (value === undefined || value === null || value === "") return undefined;
                const n = coerceNumber(value);
                if (typeof n !== "number" || !Number.isFinite(n)) return undefined;
                return Math.max(min, Math.min(max, Math.round(n)));
            };
            const exposure = clampGradeNum(input.exposure, -100, 100);
            const contrast = clampGradeNum(input.contrast, -100, 100);
            const saturation = clampGradeNum(input.saturation, -100, 100);
            const temperature = clampGradeNum(input.temperature, -100, 100);
            const tint = clampGradeNum(input.tint, -100, 100);
            const highlights = clampGradeNum(input.highlights, -100, 100);
            const shadows = clampGradeNum(input.shadows, -100, 100);
            const grain = clampGradeNum(input.grain, 0, 100);
            const syncToNodeIds = optionalStringArray(input.syncToNodeIds, "syncToNodeIds");
            const reset = optionalBoolean(input.reset, "reset");
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(preset ? { preset } : {}),
                ...(exposure !== undefined ? { exposure } : {}),
                ...(contrast !== undefined ? { contrast } : {}),
                ...(saturation !== undefined ? { saturation } : {}),
                ...(temperature !== undefined ? { temperature } : {}),
                ...(tint !== undefined ? { tint } : {}),
                ...(highlights !== undefined ? { highlights } : {}),
                ...(shadows !== undefined ? { shadows } : {}),
                ...(grain !== undefined ? { grain } : {}),
                ...(syncToNodeIds?.length ? { syncToNodeIds } : {}),
                ...(reset !== undefined ? { reset } : {}),
            };
            break;
        }
        case "deconstruct_reference": {
            const saveAsSkill = optionalBoolean(input.saveAsSkill, "saveAsSkill");
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(optionalString(input.focus) ? { focus: optionalString(input.focus) } : {}),
                ...(saveAsSkill !== undefined ? { saveAsSkill } : {}),
                ...(optionalString(input.skillName) ? { skillName: optionalString(input.skillName) } : {}),
            };
            break;
        }
        case "save_user_memory": {
            const rawCat = optionalString(input.category);
            const category = rawCat && ["preference", "style", "avoid", "workflow"].includes(rawCat) ? rawCat : "preference";
            normalized = {
                category,
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                content: requiredString(input.content, "content"),
            };
            break;
        }
        case "inspect_image": {
            const singleId = optionalString(input.nodeId);
            const batchIds = optionalStringArray(input.nodeIds, "nodeIds") || [];
            const merged = [...new Set([...(singleId ? [singleId] : []), ...batchIds])].slice(0, 8);
            if (!merged.length) throw new Error("inspect_image 至少需要提供 nodeId 或 nodeIds");
            const force = optionalBoolean(input.force, "force");
            normalized = {
                ...(merged.length === 1 ? { nodeId: merged[0] } : { nodeIds: merged }),
                ...(optionalString(input.question) ? { question: optionalString(input.question) } : {}),
                ...(force === true ? { force: true } : {}),
            };
            break;
        }
        case "search_assets": {
            const kind = optionalString(input.kind);
            if (kind && !["image", "text", "video", "audio"].includes(kind)) throw new Error("kind 必须是 image、text、video 或 audio");
            normalized = {
                ...(optionalString(input.keyword) ? { keyword: optionalString(input.keyword) } : {}),
                ...(optionalString(input.category) ? { category: optionalString(input.category) } : {}),
                ...(optionalString(input.tag) ? { tag: optionalString(input.tag) } : {}),
                ...(kind ? { kind } : {}),
                limit: boundedInteger(input.limit, 1, 30) || 10,
            };
            break;
        }
        case "save_to_assets": {
            const tags = optionalStringArray(input.tags, "tags");
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.category) ? { category: optionalString(input.category) } : {}),
                ...(tags?.length ? { tags } : {}),
                ...(optionalString(input.notes) ? { notes: optionalString(input.notes) } : {}),
                ...(optionalString(input.prompt) ? { prompt: optionalString(input.prompt) } : {}),
            };
            break;
        }
        case "insert_asset_to_canvas": {
            normalized = {
                assetId: requiredString(input.assetId, "assetId"),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "generate_image":
        case "edit_image": {
            const sourceNodeIds = optionalStringArray(input.sourceNodeIds, "sourceNodeIds");
            const clothingSwap = optionalBoolean(input.clothingSwap, "clothingSwap");
            const rawEditMode = optionalString(input.editMode);
            if (rawEditMode && !EDIT_MODES.includes(rawEditMode as (typeof EDIT_MODES)[number])) throw new Error("editMode 必须是 general、touch_edit、text_edit、clothing_swap 或 product_swap");
            const editMode = rawEditMode as (typeof EDIT_MODES)[number] | "";
            const rawModelRole = optionalString(input.modelRole);
            if (rawModelRole && !IMAGE_MODEL_ROLES.includes(rawModelRole as (typeof IMAGE_MODEL_ROLES)[number])) throw new Error("modelRole 必须是 default、photo_base 或 product_edit");
            const modelRole = rawModelRole as (typeof IMAGE_MODEL_ROLES)[number] | "";
            const effectiveClothingSwap = clothingSwap === true || editMode === "clothing_swap";
            if (actionName === "generate_image" && effectiveClothingSwap) throw new Error("换装请使用 edit_image，并设置 clothingSwap");
            if (actionName === "edit_image" && sourceNodeIds && !sourceNodeIds.length) throw new Error("edit_image 缺少图片来源节点");
            const targetHint = optionalString(input.targetHint);
            const region = input.region !== undefined ? parseNormalizedRect(input.region, "region") : undefined;
            const soulId = optionalString(input.soulId);
            const soulStrength = optionalSoulStrength(input.soulStrength);
            normalized = {
                prompt: requiredString(input.prompt, "prompt"),
                ...(sourceNodeIds ? { sourceNodeIds } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.size) ? { size: optionalString(input.size) } : {}),
                ...(boundedInteger(input.count, 1, 15) ? { count: boundedInteger(input.count, 1, 15) } : {}),
                ...(modelRole ? { modelRole } : {}),
                ...(soulId ? { soulId } : {}),
                ...(soulStrength !== undefined ? { soulStrength } : {}),
                ...(effectiveClothingSwap ? { clothingSwap: true } : {}),
                ...(actionName === "edit_image" && editMode ? { editMode } : {}),
                ...(actionName === "edit_image" && targetHint ? { targetHint } : {}),
                ...(actionName === "edit_image" && region ? { region } : {}),
            };
            break;
        }
        case "split_image": {
            const rows = boundedInteger(input.rows, 1, 6);
            const columns = boundedInteger(input.columns, 1, 6);
            const horizontalLines = parseNormalizedLines(input.horizontalLines, "horizontalLines");
            const verticalLines = parseNormalizedLines(input.verticalLines, "verticalLines");
            const group = optionalBoolean(input.group, "group");
            const finalHorizontal = horizontalLines ?? buildUniformLines(rows ?? (verticalLines ? 1 : 2));
            const finalVertical = verticalLines ?? buildUniformLines(columns ?? (horizontalLines ? 1 : 2));
            if (!finalHorizontal.length && !finalVertical.length) throw new Error("split_image 至少需要切分为 2 份");
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                horizontalLines: finalHorizontal,
                verticalLines: finalVertical,
                ...(group === true ? { group: true } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "upscale_image": {
            const targetLongEdge = boundedInteger(input.targetLongEdge, 512, 4096) ?? 2048;
            const rawAlgorithm = optionalString(input.algorithm) || "high";
            if (!UPSCALE_ALGORITHMS.includes(rawAlgorithm as (typeof UPSCALE_ALGORITHMS)[number])) throw new Error("algorithm 必须是 high、bilinear 或 nearest");
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                targetLongEdge,
                algorithm: rawAlgorithm,
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "crop_image": {
            const rect = parseNormalizedRect(input, "crop_image");
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...rect,
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "change_image_angle": {
            const horizontalAngle = boundedNumber(input.horizontalAngle, -60, 60) ?? 0;
            const pitchAngle = boundedNumber(input.pitchAngle, -45, 45) ?? 9;
            const cameraDistance = boundedNumber(input.cameraDistance, 1, 10) ?? 4.8;
            const wideAngle = optionalBoolean(input.wideAngle, "wideAngle") ?? false;
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                horizontalAngle,
                pitchAngle,
                cameraDistance,
                wideAngle,
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "composite_crop_back": {
            const feather = boundedNumber(input.feather, 0, 0.25) ?? 0.08;
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(optionalString(input.targetNodeId) ? { targetNodeId: optionalString(input.targetNodeId) } : {}),
                feather,
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "generate_video": {
            const sourceNodeIds = optionalStringArray(input.sourceNodeIds, "sourceNodeIds");
            const seconds = boundedInteger(input.seconds, -1, 30);
            if (input.model !== undefined) optionalString(input.model);
            const generateAudio = optionalBoolean(input.generateAudio, "generateAudio");
            normalized = {
                prompt: requiredString(input.prompt, "prompt"),
                ...(sourceNodeIds ? { sourceNodeIds } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.size) ? { size: optionalString(input.size) } : {}),
                ...(seconds !== undefined ? { seconds } : {}),
                ...(typeof generateAudio === "boolean" ? { generateAudio } : {}),
            };
            break;
        }
        case "generate_audio": {
            const sourceNodeIds = optionalStringArray(input.sourceNodeIds, "sourceNodeIds");
            normalized = {
                prompt: requiredString(input.prompt, "prompt"),
                ...(sourceNodeIds ? { sourceNodeIds } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.voice) ? { voice: optionalString(input.voice) } : {}),
                ...(optionalString(input.instructions) ? { instructions: optionalString(input.instructions) } : {}),
            };
            break;
        }
    }

    return { id, name: actionName, arguments: normalized };
}

export async function parseCanvasAgentJson(content: string, { allowRepair = false }: { allowRepair?: boolean } = {}): Promise<ParsedCanvasAgentJson> {
    const json = extractJsonObject(content);
    let actionPayload = /[{,]\s*["']?actions["']?\s*:/.test(content);
    if (!json && !actionPayload) return { parsed: false, actions: [], reply: content.trim() };
    try {
        let payload: unknown;
        try {
            payload = JSON.parse(json);
        } catch {
            if (!allowRepair) throw new Error("工具 JSON 不是合法 JSON");
            const repairSource = json || stripJsonFence(content);
            const sourceStructure = inspectJsonStructure(repairSource);
            if (!sourceStructure.complete) throw new Error("JSON 输出被截断，本批操作未执行");
            const { jsonrepair } = await import("jsonrepair");
            const repaired = jsonrepair(repairSource);
            if (inspectJsonStructure(repaired).tokens !== sourceStructure.tokens) throw new Error("JSON 修复改变了操作结构，本批操作未执行");
            payload = JSON.parse(repaired);
        }
        if (!isRecord(payload) || !Object.prototype.hasOwnProperty.call(payload, "actions")) return { parsed: false, actions: [], reply: content.trim() };
        actionPayload = true;
        if (!Array.isArray(payload.actions)) throw new Error("actions 必须是数组");
        if (payload.actions.length > 12) throw new Error("单次最多执行 12 个画布操作，请拆分调用");
        const outerKeys = Object.keys(payload).filter((key) => key !== "actions" && key !== "reply");
        if (outerKeys.length) throw new Error("JSON 外层不支持字段：" + outerKeys.join("、") + "；工具参数必须放在对应 action 的 arguments 中");
        const actions = payload.actions.map((item) => {
            if (!isRecord(item)) throw new Error("actions 中的每项必须是工具调用对象");
            const name = item.tool || item.name;
            const misplacedKeys = Object.keys(item).filter((key) => !["id", "tool", "name", "arguments"].includes(key));
            let args = item.arguments;
            if (misplacedKeys.length) {
                if (typeof name !== "string" || !ACTION_NAME_SET.has(name)) throw new Error("模型返回了不允许的工具");
                if (args !== undefined && !isRecord(args)) throw new Error(name + " 的 arguments 必须是对象");
                const supported = canvasAgentToolDefinition(name).function.parameters.properties;
                const normalizedArgs = { ...(isRecord(args) ? args : {}) };
                for (const key of misplacedKeys) {
                    const mappedKey = Object.prototype.hasOwnProperty.call(supported, key) ? key : ARG_KEY_ALIASES[key];
                    if (!mappedKey || !Object.prototype.hasOwnProperty.call(supported, mappedKey)) continue;
                    if (Object.prototype.hasOwnProperty.call(normalizedArgs, mappedKey) || Object.prototype.hasOwnProperty.call(normalizedArgs, key)) {
                        throw new Error(mappedKey + " 同时出现在 arguments 内外层");
                    }
                    normalizedArgs[mappedKey] = item[key];
                }
                args = normalizedArgs;
            }
            return normalizeCanvasAgentAction(name, args, typeof item.id === "string" && item.id ? item.id : nanoid());
        });
        return { parsed: true, actions, reply: typeof payload.reply === "string" ? payload.reply.trim() : "" };
    } catch (error) {
        if (actionPayload) return { parsed: false, actions: [], reply: "", error: error instanceof Error ? error.message : "工具 JSON 格式错误" };
        return { parsed: false, actions: [], reply: content.trim() };
    }
}

function canvasAgentToolDefinition(name: string) {
    if (name === "analyze_video") return CANVAS_AGENT_VIDEO_TOOL;
    if (name === "load_skill") return CANVAS_AGENT_LOAD_SKILL_TOOL;
    return name === "read_skill_file" ? CANVAS_AGENT_SKILL_FILE_TOOL : CANVAS_AGENT_TOOLS.find((tool) => tool.function.name === name)!;
}

export function canvasAgentTurnTools(options: {
    discovery: boolean;
    skillFiles: boolean;
    video?: boolean;
    phase?: CanvasAgentPhase;
    allowMediaInEarlyPhase?: boolean;
    allowArrange?: boolean;
}) {
    const hideMediaTools = Boolean(options.phase && EARLY_PLANNING_PHASES.has(options.phase) && options.allowMediaInEarlyPhase !== true);
    const baseTools = CANVAS_AGENT_TOOLS.filter((tool) => {
        if (hideMediaTools && MEDIA_GENERATION_TOOL_NAMES.has(tool.function.name)) return false;
        if (options.allowArrange === false && tool.function.name === "arrange_nodes") return false;
        return true;
    });
    return [
        ...baseTools,
        ...(options.discovery ? [CANVAS_AGENT_LOAD_SKILL_TOOL] : []),
        ...(options.skillFiles ? [CANVAS_AGENT_SKILL_FILE_TOOL] : []),
        ...(options.video ? [CANVAS_AGENT_VIDEO_TOOL] : []),
    ];
}

export function shouldAllowMediaInEarlyPhase(
    userText: string,
    options: { manualSkills: boolean; loadedSkillCount: number; hasMediaReferences?: boolean },
) {
    if (options.manualSkills || options.loadedSkillCount > 0) return true;
    const text = userText.trim();
    if (!text) return false;
    if (/不要讨论|不用讨论|直接生成|直接出图|直接开始生成|直接做完|先出图|直接换装|直接改图/.test(text)) return true;
    const multiStageIntent = /故事|剧情|剧本|脚本|宣传片|广告片|短片|多镜头|完整制作|从头开始|分镜头|campaign|战役|方案提案/i.test(text);
    const directMediaIntent = /生成一张|生成图片|生图|画一张|改图|局部修改|局部编辑|换装|改字|修图|多角度|换角度|换视角|生成视频|文生视频|图生视频|动起来|生成音频|配音|旁白|朗读/.test(text);
    if (directMediaIntent && !multiStageIntent) return true;
    if (options.hasMediaReferences && !multiStageIntent && /改|修|换|编辑|生成|放大|裁剪|切图|拼回|角度/.test(text)) return true;
    return false;
}

export function canvasAgentActionLabel(action: CanvasAgentAction, catalog?: Array<{ id: string; source?: string; name: string }>) {
    const labels: Record<CanvasAgentActionName, string> = {
        get_canvas_summary: "正在读取画布",
        get_selected_nodes: "正在读取选中节点",
        query_canvas_nodes: "正在查找画布节点",
        get_node: "正在读取节点",
        get_upstream_nodes: "正在读取上游节点",
        get_downstream_nodes: "正在读取下游节点",
        get_connected_nodes: "正在读取关联节点",
        get_generation_config: "正在读取生成配置",
        get_generation_task: "正在读取任务状态",
        load_skill: "正在加载 Skill",
        read_skill_file: "正在读取 Skill 文件",
        set_agent_state: "正在保存创作进度",
        create_primary_script_node: "正在创建主剧本节点",
        create_text_node: "正在创建文本节点",
        update_text_node: "正在更新文本节点",
        update_node: "正在更新节点",
        delete_node: "正在删除节点",
        create_connection: "正在创建连线",
        delete_connection: "正在删除连线",
        create_group: "正在创建分组",
        arrange_nodes: "正在整理画布",
        pin_node: "正在更新节点锁定状态",
        apply_campaign_template: "正在插入 Campaign 标准模板",
        qa_inspect_image: "正在执行三层 QA 视觉快检",
        inspect_image: "正在识图分析画布素材",
        apply_color_grade: "正在应用非破坏性调色",
        deconstruct_reference: "正在反推参考图视觉风格",
        save_user_memory: "正在保存跨项目长期记忆",
        search_assets: "正在检索美术资产库",
        save_to_assets: "正在保存到美术资产库",
        insert_asset_to_canvas: "正在投放美术资产到画布",
        generate_image: "正在创建图片节点",
        edit_image: "正在创建图片编辑节点",
        split_image: "正在切分图片",
        upscale_image: "正在放大图片",
        crop_image: "正在裁剪图片",
        change_image_angle: "正在生成多角度图",
        composite_crop_back: "正在羽化拼回原图",
        generate_video: "正在创建视频节点",
        generate_audio: "正在创建音频节点",
        get_media_task_status: "正在读取媒体任务",
        analyze_video: "正在分析视频画面",
    };
    if (action.name !== "load_skill") return labels[action.name];
    const skillId = typeof action.arguments.skillId === "string" ? action.arguments.skillId : "";
    const source = action.arguments.source === "system" || action.arguments.source === "user" ? action.arguments.source : "";
    const name = catalog?.find((skill) => skill.id === skillId && (!source || !skill.source || skill.source === source))?.name.trim();
    return name ? `正在加载 Skill「${name}」` : labels.load_skill;
}

export function isCanvasAgentMediaAction(action: CanvasAgentAction) {
    return action.name === "generate_image" || action.name === "edit_image" || action.name === "change_image_angle" || action.name === "generate_video" || action.name === "generate_audio";
}

export function userLikelyRequestedCanvasAction(text: string) {
    return /(?:创建|新增|插入|修改|更新|删除|连接|连线|分组|整理|生成|生图|改图|切图|拆图|裁剪|放大|拼回|多角度|换角度|换装|换鞋|调色|反推|记住|锁定|模板|质检|快检|看图|识图|素材库|资产库|入库|存到素材|执行|拆成|拆分|放到画布|开始做|(?:做|制作|添加|补充|移除|去掉).{0,8}(?:视频|音频|配音|旁白))/i.test(text);
}

function extractJsonObject(content: string) {
    const trimmed = stripJsonFence(content);
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    return start >= 0 && end > start ? trimmed.slice(start, end + 1) : "";
}

function stripJsonFence(content: string) {
    return content.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
}

function inspectJsonStructure(value: string) {
    const start = value.indexOf("{");
    if (start < 0) return { complete: false, tokens: "" };
    const stack: string[] = [];
    let quote = "";
    let escaped = false;
    let tokens = "";
    let rootEnd = -1;

    for (let index = start; index < value.length; index++) {
        const char = value[index];
        if (rootEnd >= 0) continue;
        if (quote) {
            if (escaped) escaped = false;
            else if (char === "\\") escaped = true;
            else if (char === quote) quote = "";
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (char === "{" || char === "[") {
            stack.push(char);
            tokens += char;
            continue;
        }
        if (char !== "}" && char !== "]") continue;
        tokens += char;
        const open = stack.pop();
        if ((char === "}" && open !== "{") || (char === "]" && open !== "[")) return { complete: false, tokens };
        if (!stack.length) rootEnd = index;
    }
    return { complete: rootEnd >= 0 && !value.slice(rootEnd + 1).trim(), tokens };
}

function requiredString(value: unknown, key: string) {
    if (typeof value !== "string") throw new Error(key + " 必须是字符串");
    const text = value.trim();
    if (!text) throw new Error(key + " 不能为空");
    return text;
}

function optionalSoulStrength(value: unknown) {
    if (value === undefined) return undefined;
    const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
    if (!Number.isFinite(number) || number <= 0 || number > 1) throw new Error("Soul ID 强度必须大于 0 且不超过 1");
    return number;
}

function optionalString(value: unknown) {
    if (value === undefined) return "";
    if (typeof value !== "string") throw new Error("可选文本参数必须是字符串");
    return value.trim();
}

function stringArray(value: unknown, key = "节点 ID") {
    if (value === undefined) return [];
    if (typeof value === "string") {
        const trimmed = value.trim();
        return trimmed ? [trimmed] : [];
    }
    if (!Array.isArray(value)) throw new Error(key + " 必须是字符串数组");
    if (value.length > 50) throw new Error("节点 ID 数组最多允许 50 项，请拆分调用");
    return [...new Set(value.map((item) => {
        if (typeof item !== "string" || !item.trim()) throw new Error(key + " 必须是字符串数组");
        return item.trim();
    }))];
}

function optionalStringArray(value: unknown, key: string) {
    if (value === undefined) return undefined;
    return stringArray(value, key);
}

function coerceNumber(value: unknown) {
    if (typeof value === "number") return value;
    if (typeof value === "string" && value.trim()) return Number(value.trim());
    return Number.NaN;
}

function optionalBoolean(value: unknown, key: string) {
    if (value === undefined) return undefined;
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
        const lower = value.trim().toLowerCase();
        if (lower === "true") return true;
        if (lower === "false") return false;
    }
    throw new Error(key + " 必须是布尔值");
}

function positiveNumber(value: unknown) {
    if (value === undefined) return undefined;
    const number = coerceNumber(value);
    if (!Number.isFinite(number) || number < 1) throw new Error("数值必须是大于等于 1 的数字");
    return number;
}

function boundedInteger(value: unknown, min: number, max: number) {
    const number = boundedNumber(value, min, max);
    if (number !== undefined && !Number.isInteger(number)) throw new Error("数值必须是整数");
    return number;
}

function boundedNumber(value: unknown, min: number, max: number) {
    if (value === undefined) return undefined;
    const number = coerceNumber(value);
    if (!Number.isFinite(number) || number < min || number > max) throw new Error("数值必须在 " + min + " 到 " + max + " 之间");
    return number;
}

function parseNormalizedRect(value: unknown, label: string) {
    if (!isRecord(value)) throw new Error(label + " 必须是包含 x、y、width、height 的对象");
    const x = boundedNumber(value.x, 0, 1);
    const y = boundedNumber(value.y, 0, 1);
    const width = boundedNumber(value.width, 0.01, 1);
    const height = boundedNumber(value.height, 0.01, 1);
    if (x === undefined || y === undefined || width === undefined || height === undefined) {
        throw new Error(label + " 必须提供 0~1 的 x、y、width、height");
    }
    return {
        x,
        y,
        width: Math.min(width, Math.max(0.01, 1 - x)),
        height: Math.min(height, Math.max(0.01, 1 - y)),
    };
}

function parseNormalizedLines(value: unknown, key: string) {
    if (value === undefined) return undefined;
    if (!Array.isArray(value)) throw new Error(key + " 必须是 0~1 的数字数组");
    const lines = value.map((item) => {
        const n = coerceNumber(item);
        if (!Number.isFinite(n) || n <= 0 || n >= 1) throw new Error(key + " 的分割线必须在 0 到 1 之间");
        return Number(n.toFixed(4));
    });
    return [...new Set(lines)].sort((a, b) => a - b);
}

function buildUniformLines(count: number) {
    if (count <= 1) return [];
    return Array.from({ length: count - 1 }, (_, index) => Number(((index + 1) / count).toFixed(4)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
