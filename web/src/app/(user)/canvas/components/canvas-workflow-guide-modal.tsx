"use client";

import { App, Button, Modal, Tabs, Tag } from "antd";
import { BookOpen, Brain, Bug, CheckCircle2, Copy, LayoutTemplate, Palette, Scissors, ShieldCheck, Sparkles, Wand2 } from "lucide-react";

type CanvasWorkflowGuideModalProps = {
    open: boolean;
    onClose: () => void;
    onApplyCampaignTemplate?: () => void;
    onOpenMemoryBrand?: () => void;
    onOpenBugReport?: () => void;
    onFillAgentPrompt?: (prompt: string) => void;
};

type CaseStep = {
    step: string;
    title: string;
    actionHint: string;
    canvasWay: string;
    agentPrompt: string;
    tip?: string;
};

const RUNNING_SHOE_KV_STEPS: CaseStep[] = [
    {
        step: "01",
        title: "搭建 Campaign 5 栏骨架 + 锁定 SKU 五视图",
        actionHint: "先立资产结构，鞋款外侧/内侧/前3/4/鞋底图全锁住",
        canvasWay: "点底部工具栏「Campaign 模板」→ 上传跑鞋多视角真值图（外侧/内侧/前 3/4/鞋底）到左侧 SKU Pack 并点「锁定」；同时上传 2–4 张你认可的一线商业大片参考。",
        agentPrompt: "帮我套用 Campaign 模板搭建跑鞋商业广告 KV 工作区，并把左侧上传的跑鞋真值图全部锁定。",
        tip: "顶部 Global Pack 和左侧 SKU Pack 默认锁定，防误拖、防排版打乱、防误删。",
    },
    {
        step: "02",
        title: "先定「借形 5 维变奏」或「反乖巧原创」方向",
        actionHint: "拒绝土味白底 Lookbook，也拒绝 1:1 机械换鞋",
        canvasWay: "挂载内置 Skill `sport-concept-diverge`，让 Agent 先拆解参考大片的镜头张力，再选两条商业路线之一：① 借形 5 维变奏（水平反置 + 换场景 + 换动作 + 换无标穿搭 + 锁 SKU）；② 纯 SKU 反乖巧原创（10-14mm 贴地仰拍 + 大胆裁切人头 + 极端近大远小）。",
        agentPrompt: "使用 sport-concept-diverge，基于我的跑鞋五视图和参考大片，先不要直接生图：给出 3 个 3:4 商业广告 POP 方向（含参考图 5 维变奏方案：水平反置构图 + 换城市地貌场景 + 改动作 + 重组无标穿搭，以及纯 SKU 10-14mm 高张力原创方案）。",
    },
    {
        step: "03",
        title: "拍板方向，精准绑定真值图出高张力底图",
        actionHint: "人工检查点 1：构图有压迫感、接触阴影真实、留白清晰",
        canvasWay: "拍板 1–2 个方案后生成 3:4 门店 POP 或 16:9 主 KV。若做纯原创，sourceNodeIds 只绑 SKU 真值图；若做 5 维变奏，在提示词显式要求水平镜像、换景、换动作与清空参考图品牌元素。",
        agentPrompt: "选方向 1（水平反置贴地超广角 + 混凝土美术馆广场 + 前景系鞋带互动 + 极简无标竞速穿搭）和方向 2（10mm 贴地仰拍腾空跨跃纯原创，只绑跑鞋真值图），并行生成 2 张 3:4 商业广告 POP 主视觉底图。",
    },
    {
        step: "04",
        title: "三层 QA 快检（构图张力 → 鞋款细节 → 色彩）",
        actionHint: "人工检查点 2：机械换鞋/太乖像打卡照直接打回，仅局瑕才修",
        canvasWay: "悬停成图点「QA 快检」（助手设置里配好视觉模型）：红=构图平淡/机械换鞋/透视崩，直接重出；黄=鞋侧 Logo/中底/手指微瑕，进步骤 5；蓝=仅偏色，跳步骤 6；绿=通过。",
        agentPrompt: "对刚生成的两张跑鞋 POP 执行 qa_inspect_image，严格检查：是否沦为机械换鞋、有无竞品 Logo 残留、构图张力是否够强、以及鞋侧河流标/中底凹槽/内侧细节还原度。",
    },
    {
        step: "05",
        title: "裁剪局部放大修复 + 羽化拼回原图",
        actionHint: "遇到神级大片里只有鞋侧 Logo、鞋舌字或手指微瑕时精准救片",
        canvasWay: "点悬停条「裁剪」框出缺陷区域 → 绑定鞋款真值图做局部高清重绘 → 点修复图上的「拼回原图」，自动羽化无缝贴回底图。",
        agentPrompt: "把主图中前景跑鞋中底和 Logo 区域裁剪出来，结合左侧跑鞋真值图做局部高清修复，修完后拼回原图。",
    },
    {
        step: "06",
        title: "主体保护非破坏性调色 + 同组 Look 同步",
        actionHint: "人工检查点 3：统一电影胶片影调，同时锁死鞋面与中底本色",
        canvasWay: "点「调色」→ 选「暖阳胶片 / 科技冷峻」或导入 `.cube` 3D LUT → 用「主体保护画笔」涂抹跑鞋本体锁原色 → 保存无损调色，并点「同步 Look 到关联图」统一整套系列 POP。",
        agentPrompt: "对定稿跑鞋 POP 应用非破坏性电影胶片调色，再把 Look 同步到同组其余延展图，最后提醒我涂抹鞋面保护蒙版并烘焙导出。",
    },
];

const APPAREL_POP_STEPS: CaseStep[] = [
    {
        step: "01",
        title: "上传标杆商业参考图，一键「反推 Skill」",
        actionHint: "把老板/艺术指导认可的样片沉淀成团队长期可复用风格",
        canvasWay: "把喜欢的运动休闲门店 POP / Lookbook 参考图拖进画布 → 悬停参考图点「反推 Skill」→ 在生成的结构化风格卡弹窗中点「保存为我的 Skill」。",
        agentPrompt: "帮我对画布里这张运动休闲参考图执行 deconstruct_reference，提取构图、布光、色彩、面料质感和留白规范，并保存为我的专属 Skill。",
    },
    {
        step: "02",
        title: "锁定模特 + 服装真值图，记录长期记忆",
        actionHint: "避免换场景时模特颜值飘移或卫衣/工装裤版型走样",
        canvasWay: "上传服装平铺图与模特设定图并点「锁定」→ 打开「记忆与品牌」新增记忆（如“运动休闲 POP 保持真实自然肤质与纯棉垂坠感，禁止过度磨皮和塑料反光”）。",
        agentPrompt: "请记住一条长期规则：我做运动休闲模特 POP 时，服装保持真实棉质垂坠和清晰车线，模特肤质自然不过度磨皮，画面右侧留白方便排门店价签和活动文案。",
    },
    {
        step: "03",
        title: "挂载自建风格 Skill，出 3 组场景与动作构思",
        actionHint: "先对齐门店立牌（3:4 竖构图）的构图节奏与情绪",
        canvasWay: "在助手对话同时勾选刚才保存的「我的 Skill」与 `sport-concept-diverge` → 让 Agent 给 3 个生活化运动休闲场景（城市阶梯、阳光天台、咖啡街角）。",
        agentPrompt: "结合我的参考风格 Skill 和左侧锁定的卫衣+运动裤真值图，先给 3 套 3:4 门店 POP 模特拍摄方案（只出文字策划，含动作、景别、光影和右侧文案留白区）。",
    },
    {
        step: "04",
        title: "生成主推 POP，再走「转视角」做多机位延展",
        actionHint: "一套服装快速产出全身立牌 + 半身中景 + 面料特写三连物料",
        canvasWay: "先生成 1 张全身主推 POP → 选定最稳的一张，点悬停条「转视角」或让 Agent 延展半身互动与面料/印花特写，保持同一模特和光照方向。",
        agentPrompt: "选方案 1 生成 3:4 竖版全身运动休闲模特 POP 主图；确认合格后再基于主图用 change_image_angle 延展 1 张半身微侧视角用于灯箱海报。",
    },
    {
        step: "05",
        title: "QA 快检分流：透视崩重抽，细节错局修，色偏只调色",
        actionHint: "快速筛掉四肢透视错误与胸口印花畸变",
        canvasWay: "批量选中产出图逐一点「QA 快检」：看到红色「打回重出底图」直接重出；看到黄色「局部修复」用裁剪修印花/手部再拼回；蓝色「调色修正」直接进下一步。",
        agentPrompt: "对这组运动休闲 POP 成图做 QA 快检，重点检查手部自然度、卫衣胸前印花清晰度、裤脚长度以及肤色是否发灰。",
    },
    {
        step: "06",
        title: "主图调好「暖阳胶片 Look」，一键同步整套 POP",
        actionHint: "确保门店 3 张连屏海报色调完全统一、服装颜色不跑偏",
        canvasWay: "把 3 张 POP 框进同一个分组或一起多选 → 打开主图「调色」选「暖阳胶片」（可用保护画笔护住衣服本色）→ 点「同步 Look 到关联图」一键统一全部影调。",
        agentPrompt: "把主 POP 图调成轻暖阳胶片感（曝光 +4、色温 +14、高光 -12、阴影 +12、颗粒 14），再统一同步到同组其余两张 POP 节点。",
    },
];

export function CanvasWorkflowGuideModal({
    open,
    onClose,
    onApplyCampaignTemplate,
    onOpenMemoryBrand,
    onOpenBugReport,
    onFillAgentPrompt,
}: CanvasWorkflowGuideModalProps) {
    const { message } = App.useApp();

    const handleCopyPrompt = async (prompt: string) => {
        try {
            await navigator.clipboard.writeText(prompt);
            message.success("示例指令已复制，可直接粘贴到 AI 助手对话");
        } catch {
            message.warning("复制失败，请手动选中复制");
        }
    };

    const renderCaseSteps = (steps: CaseStep[], intro: string) => (
        <div className="space-y-3">
            <div className="rounded-xl border border-black/10 bg-black/[0.02] p-3 text-xs leading-relaxed dark:border-white/10 dark:bg-white/[0.03]">
                {intro}
            </div>
            <div className="max-h-[430px] space-y-2.5 overflow-y-auto pr-1">
                {steps.map((item) => (
                    <div key={item.step} className="rounded-xl border border-black/10 p-3 dark:border-white/10">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <Tag color="blue" className="!m-0 font-mono">STEP {item.step}</Tag>
                                <span className="text-sm font-semibold">{item.title}</span>
                            </div>
                            <span className="text-[11px] opacity-65">{item.actionHint}</span>
                        </div>
                        <div className="mt-2 space-y-1.5 text-xs leading-relaxed">
                            <div>
                                <span className="font-medium opacity-80">画布点选：</span>
                                <span className="opacity-85">{item.canvasWay}</span>
                            </div>
                            <div className="rounded-lg border border-black/10 bg-black/[0.025] p-2 dark:border-white/10 dark:bg-white/[0.04]">
                                <div className="mb-1 flex items-center justify-between gap-2">
                                    <span className="text-[11px] font-medium opacity-75">Agent 快捷指令示例</span>
                                    <div className="flex items-center gap-1">
                                        <Button size="small" type="text" icon={<Copy className="size-3" />} onClick={() => void handleCopyPrompt(item.agentPrompt)}>
                                            复制
                                        </Button>
                                        {onFillAgentPrompt ? (
                                            <Button
                                                size="small"
                                                type="link"
                                                onClick={() => {
                                                    onFillAgentPrompt(item.agentPrompt);
                                                    onClose();
                                                }}
                                            >
                                                填入对话
                                            </Button>
                                        ) : null}
                                    </div>
                                </div>
                                <div className="font-mono text-[11px] opacity-90">{item.agentPrompt}</div>
                            </div>
                            {item.tip ? <div className="text-[11px] text-emerald-600 dark:text-emerald-400">提示：{item.tip}</div> : null}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );

    return (
        <Modal
            open={open}
            title={(
                <div className="flex items-center gap-2">
                    <BookOpen className="size-4 text-primary" />
                    <span>画布实战使用说明 · 鞋服 KV &amp; 模特 POP</span>
                </div>
            )}
            onCancel={onClose}
            footer={null}
            width={880}
            destroyOnHidden
        >
            <Tabs
                defaultActiveKey="overview"
                items={[
                    {
                        key: "overview",
                        label: "3 分钟上手总览",
                        children: (
                            <div className="space-y-4">
                                <div className="rounded-xl border border-black/10 bg-black/[0.02] p-3.5 text-xs leading-relaxed dark:border-white/10 dark:bg-white/[0.03]">
                                    <div className="mb-1 text-sm font-semibold">核心工作哲学：先定盘、再出图、分层修、无损调色</div>
                                    <p className="m-0 opacity-85">
                                        所有核心能力都坚持<strong>双入口一致</strong>——你既可以直接在画布节点上点按钮手工精修，也可以在右侧 AI 助手里发一句话让 Agent 调用同一套底层工具执行。
                                    </p>
                                </div>

                                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                                    <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
                                        <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
                                            <LayoutTemplate className="size-4 text-blue-500" />
                                            <span>1. 定骨架 &amp; 锁真值</span>
                                        </div>
                                        <p className="m-0 text-xs leading-relaxed opacity-80">
                                            用「Campaign 模板」生成 5 栏工作区，上传鞋服/模特真值图后点「锁定」，并在「记忆与品牌」写入品牌色板与红线。
                                        </p>
                                    </div>
                                    <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
                                        <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
                                            <ShieldCheck className="size-4 text-amber-500" />
                                            <span>2. 三层质检 &amp; 局部修</span>
                                        </div>
                                        <p className="m-0 text-xs leading-relaxed opacity-80">
                                            出图后先点「QA 快检」分流：透视崩重抽；Logo/版型局部瑕疵用「裁剪 → 修复 → 拼回原图」，绝不推倒重来。
                                        </p>
                                    </div>
                                    <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
                                        <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
                                            <Palette className="size-4 text-emerald-500" />
                                            <span>3. 无损调色 &amp; 沉淀 Skill</span>
                                        </div>
                                        <p className="m-0 text-xs leading-relaxed opacity-80">
                                            用「调色 + 主体保护画笔 + .cube LUT」统一整套 KV/POP 影调而不染偏鞋服本色；满意的参考图点「反推 Skill」永久复用。
                                        </p>
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-black/15 p-3 dark:border-white/15">
                                    <span className="mr-1 text-xs font-medium opacity-80">马上试一试：</span>
                                    {onApplyCampaignTemplate ? (
                                        <Button
                                            size="small"
                                            type="primary"
                                            icon={<LayoutTemplate className="size-3.5" />}
                                            onClick={() => {
                                                onApplyCampaignTemplate();
                                                onClose();
                                            }}
                                        >
                                            一键生成 Campaign 模板
                                        </Button>
                                    ) : null}
                                    {onOpenMemoryBrand ? (
                                        <Button
                                            size="small"
                                            icon={<Brain className="size-3.5" />}
                                            onClick={() => {
                                                onClose();
                                                onOpenMemoryBrand();
                                            }}
                                        >
                                            打开记忆与品牌包
                                        </Button>
                                    ) : null}
                                    {onOpenBugReport ? (
                                        <Button
                                            size="small"
                                            icon={<Bug className="size-3.5" />}
                                            onClick={() => {
                                                onClose();
                                                onOpenBugReport();
                                            }}
                                        >
                                            遇到问题？一键自检报错
                                        </Button>
                                    ) : null}
                                </div>
                            </div>
                        ),
                    },
                    {
                        key: "shoe-kv",
                        label: (
                            <span className="inline-flex items-center gap-1">
                                <Sparkles className="size-3.5" />
                                案例一：科技跑鞋 KV
                            </span>
                        ),
                        children: renderCaseSteps(
                            RUNNING_SHOE_KV_STEPS,
                            "目标交付：16:9 科技竞速跑鞋电商/户外主视觉 KV（鞋面本色 100% 还原、中底碳板与网眼结构清晰、顶部预留 25% 干净标题区）。完整走通「Campaign 模板 → 发散拍板 → QA 快检 → 裁剪拼回 → 主体保护调色」。",
                        ),
                    },
                    {
                        key: "apparel-pop",
                        label: (
                            <span className="inline-flex items-center gap-1">
                                <Wand2 className="size-3.5" />
                                案例二：运动休闲模特 POP
                            </span>
                        ),
                        children: renderCaseSteps(
                            APPAREL_POP_STEPS,
                            "目标交付：3:4 门店立牌 / 灯箱运动休闲模特三连 POP（全身主推 + 半身互动 + 细节特写，统一暖阳胶片影调且服装版型/印花不畸变）。完整走通「参考图反推 Skill → 长期记忆 → 多视角延展 → 同组 Look 一键同步」。",
                        ),
                    },
                    {
                        key: "cheatsheet",
                        label: "双入口速查 & QA 决策",
                        children: (
                            <div className="space-y-3 text-xs">
                                <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
                                    <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                                        <CheckCircle2 className="size-4 text-emerald-500" />
                                        <span>QA 四色徽章对应动作（看到颜色就知道下一步干嘛）</span>
                                    </div>
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-2">
                                            <div className="font-semibold text-red-600 dark:text-red-300">红色 · 打回重出底图</div>
                                            <div className="mt-0.5 opacity-85">透视、头身比例、四肢动态崩坏 → 直接调整提示词重抽底图，不要浪费时间局修。</div>
                                        </div>
                                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2">
                                            <div className="font-semibold text-amber-700 dark:text-amber-300">黄色 · 局部修复</div>
                                            <div className="mt-0.5 opacity-85">整体构图过关，仅 Logo/鞋带/印花/手指微瑕 → 「裁剪」放大修完后点「拼回原图」。</div>
                                        </div>
                                        <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-2">
                                            <div className="font-semibold text-blue-600 dark:text-blue-300">蓝色 · 调色修正</div>
                                            <div className="mt-0.5 opacity-85">结构和细节都对，仅发灰或色偏 → 点「调色」并用主体保护画笔护住产品原色。</div>
                                        </div>
                                        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2">
                                            <div className="font-semibold text-emerald-700 dark:text-emerald-300">绿色 · QA 通过</div>
                                            <div className="mt-0.5 opacity-85">达到商业交付标准 → 可放大高清导出、烘焙调色，或同步 Look 到同系列延展图。</div>
                                        </div>
                                    </div>
                                </div>

                                <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
                                    <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                                        <Scissors className="size-4 text-primary" />
                                        <span>常用功能双入口速查</span>
                                    </div>
                                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                        <div>• <strong>Campaign 5 栏骨架</strong>：底栏「Campaign 模板」 / <code>apply_campaign_template</code></div>
                                        <div>• <strong>锁定真值/规范卡</strong>：悬停条「锁定」 / <code>pin_node</code></div>
                                        <div>• <strong>三层 QA 快检</strong>：悬停条「QA 快检」 / <code>qa_inspect_image</code></div>
                                        <div>• <strong>局部裁剪拼回</strong>：悬停条「裁剪」→「拼回原图」 / <code>crop_image</code> + <code>composite_crop_back</code></div>
                                        <div>• <strong>非破坏性调色 &amp; LUT</strong>：悬停条「调色」 / <code>apply_color_grade</code></div>
                                        <div>• <strong>参考图反推 Skill</strong>：悬停条「反推 Skill」 / <code>deconstruct_reference</code></div>
                                        <div>• <strong>跨项目记忆 &amp; 品牌</strong>：助手顶栏「记忆与品牌」 / <code>save_user_memory</code></div>
                                        <div>• <strong>异常一键报错</strong>：底栏或助手顶栏「一键报错」（自动采集自检与日志）</div>
                                    </div>
                                </div>
                            </div>
                        ),
                    },
                ]}
            />
        </Modal>
    );
}
