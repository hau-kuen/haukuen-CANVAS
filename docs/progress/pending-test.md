---
title: 待测试
description: 当前版本已实现但仍需人工验证的变更项
---

# 待测试

## 反馈工单 AI Agent 与工单暴露问题修复

- **管理后台工单智能排查与生成回复（免 AI API 可用）**：
  - 进入 `/admin/bug-reports` 点击任意工单「处理」，在弹窗内点击「一键智能排查并生成回复」：即使未配置任何外部 AI API Key，也会自动启用内置规则引擎结合后端真实 AI 日志、画布生图任务、脱敏渠道配置与 Unreleased 变更记录给出根因结论、关键证据、开发建议与回复草稿，并支持「复制脱敏取证包（发外部 AI）」；若已配置文本模型渠道则自动升级为大模型深度分析，外部模型异常时无缝降级不报错。
- **消除 `/music` 404 噪音与上游余额不足报错清晰化**：
  - 顶部导航与移动端抽屉不再预取无效的 `/music`，工单自检不再出现 `HTTP 404 GET /music`。
  - 当 grsai 等上游以 HTTP 200 返回业务错误（如 `insufficient credits`）时，后端 `ai_call_logs` 与工单 `recentServerErrors` 能准确记录错误并触发退费，节点展示中文余额不足说明并保留原始报错；APIMart / KIE 等非 OpenAI 渠道使用 `nano-banana` / `nanobanana3` 二次图生图不再误切 `/chat/completions`。

## 反馈工单修复（刷新丢画布/会话 + nano-banana 3 尺寸与 2K/4K 失效）

- **刷新页面不再丢失画布、图片与会话**：
  - 登录后在画布内新增/编辑图片节点并在右侧 AI 助手发送对话，立即刷新页面（F5）或关闭重开同一画布地址：画布节点、图片预览与原图、以及右侧完整聊天会话记录均应原样恢复，不再被踢回空白画布列表。
  - 在刚修改画布或发送消息后立刻刷新（<400ms 内）：页面隐藏/卸载前会自动触发本地 `localforage` 与服务端 `keepalive` 立即落盘，刷新后不丢最后一步操作。
  - 前端非删除路径（如加载异常）不会把原本非空的本地画布覆写成空数组；仅用户显式删除全部项目时才清空本地存储。
- **服务端画布自动快照备份**：
  - 画布保存到服务端后，在数据库同级 `canvas-backups/<用户>/<项目ID>/`（或 `CANVAS_BACKUP_DIR` 环境变量指定目录）自动原子更新 `latest.json`，并按 5 分钟最小间隔在 `snapshots/` 下保留最近 20 份历史 JSON 快照，超出自动清理最旧文件；单画布误删或改坏时可直接通过历史 JSON 导入找回。
- **grsai `nano-banana-3` 生图尺寸与 2K/4K 清晰度生效**：
  - 使用 `grsai` 渠道的 `nano-banana-3` 模型，分别测试文生图与带参考图生图：选择 `3:4` / `16:9` / `9:16` 并设置质量为 `中 · 2K` / `高 · 4K`，或直接选择 `16:9(2k)` / `9:16(2k)` / `16:9(4k)` 预设，实际出图比例与分辨率应对应生效，不再固定维持 1K；选择 `auto` 尺寸与 `自动` 质量带参考图编辑时仍保持原图画幅。

## 画布 Agent 阶段三升级（非破坏性调色与 LUT + 跨项目记忆与品牌包 + 参考图反推 Skill + 鞋服 KV/POP 使用说明）

- **非破坏性调色 & `.cube` 3D LUT & 主体保护画笔（双入口）**：
  - 图片节点悬浮工具栏新增「调色」按钮（同时支持 Agent 调用 `apply_color_grade`），QA 报告判定为「调色修正」时亦提供一键直达入口。
  - 调色弹窗支持 5 套快捷影调预设、8 项精细参数（曝光/对比度/饱和度/色温/色调/高光/阴影/胶片颗粒）、标准 `.cube` 3D LUT 文件导入与强度调节、按住「对比原图」，以及「主体保护画笔」（绿色涂抹鞋服本体锁原色，背景氛围调色不染偏产品本色）。
  - 支持「保存无损调色」（画布节点实时预览并显示左下角「调色/LUT」角标，随时可改可还原）、「同步 Look 到同组/多选关联图」（不覆盖目标各自保护蒙版）以及「烘焙为新图节点」。
- **跨项目长期记忆（`user_memories`）与品牌资产包（`brand_kits`）**：
  - Go 后端新增 `user_memories` 与 `brand_kits` 两张表及 `/api/v1/user-memories`、`/api/v1/brand-kits` 接口；未登录用户自动降级保存到浏览器 `localforage`。
  - 右侧 AI 助手顶栏新增「记忆与品牌」弹窗，支持手动管理记忆开关、编辑品牌资产包（含一键填入科技跑鞋 KV 示例）、一键投放到画布锁定为规范卡；启用的记忆与默认品牌包自动注入 `CanvasAgentContext`，对话中说「以后记住…」也可由 Agent 调用 `save_user_memory` 自动落盘。
- **参考图反推并一键沉淀为「我的 Skill」（双入口）**：
  - 图片节点悬浮栏新增「反推 Skill」按钮（同时支持 Agent 调用 `deconstruct_reference`），复用视觉模型提取构图/布光/色彩/材质/留白/提示词骨架，在右侧自动生成结构化风格规范卡，并可一键保存到用户的「我的 Skill」库长期复用。
- **实战使用说明（科技跑鞋 KV & 运动休闲模特 POP 完整案例）**：
  - 画布底部工具栏与 AI 助手顶栏均提供「使用说明」按钮，弹窗内置「3 分钟上手总览」「案例一：科技跑鞋 KV」「案例二：运动休闲模特 POP」「双入口速查 & QA 决策」，每一步同时提供画布点选操作与可一键复制/填入对话的 Agent 指令；配套团队手册已归档至 `docs/canvas/sport-kv-workflow-guide.md`。

## 画布 Agent 阶段二升级（核心 Skill + 双入口 QA 快检 + Campaign 模板与锁定 + BUG 一键报错）

- **两枚系统 Skill 自动同步**：重启后端后，系统 Skill 列表自动补齐「运动鞋服创意拆解与发散 (sport-concept-diverge)」与「运动鞋服交付级三层质检 (sport-qa-gate)」，不覆盖已有 Skill 也不恢复已删旧 Skill。
- **双入口 QA 快检与视觉模型配置**：
  - 在「Agent 设置」可单独指定「视觉质检模型」（如 Gemini / GPT-4o / Qwen-VL），即使主力对话用纯文本 DeepSeek 也能跑图片三层质检。
  - 在图片节点悬浮栏点击「QA 快检」或由 Agent 调用 `qa_inspect_image`，自动附带上游参考图与 Brief 执行三层质检，节点右上角显示红（打回重出底图）/ 黄（局部修复）/ 蓝（调色修正）/ 绿（QA 通过）角标；点击角标查看问题清单并可一键跳「去裁剪局部修复」或「重新快检」。
- **节点 `pinned` 锁定与 Campaign 5 列模板**：
  - 底部工具栏点击「Campaign 5列模板」或由 Agent 调用 `apply_campaign_template`，一键插入默认锁定的 Global Pack 全局资产条、SKU & Talent Pack 资产包（含核心本质、3 条色调锚点、必保细节卡）及 4 条工作流泳道。
  - 节点悬浮栏或 Agent `pin_node` 支持一键锁定/解锁；锁定节点带锁图标、不可误拖/缩放、跳过 `arrange_nodes` 自动整理、批量删除时自动跳过并提示先解锁。
  - 媒体生成与局部裁剪/编辑提交瞬间自动固化 `inputSnapshot` 快照。
- **BUG 一键报错、程序自检与回传开发**：
  - 画布底部工具栏与右侧 Agent 面板顶部均提供「一键报错」按钮。
  - 打开弹窗自动执行程序自检：检查后端/数据库状态、汇总当前画布报错节点与超 3 分钟 loading 节点、核查模型配置缺项、拉取脱敏的前端运行时异常与后端近期失败模型日志，自动输出初步定位摘要（严格剔除 API Key、Token 与原图 Base64）。
  - 提交后写入 `bug_reports` 表；如后端 `.env` 配有 `BUG_REPORT_WEBHOOK_URL`（自动适配飞书/钉钉/企业微信/通用）或 `BUG_REPORT_SMTP_*` + `BUG_REPORT_TO_EMAIL` 则自动推送给开发；前端同时提供一键「复制报告」「下载 JSON」「发邮件（`mailto:`）」零配置兜底。

## 画布 Agent 阶段一升级（稳态控制层 + 双入口图像工具 + 空间感知）

- **按阶段物理屏蔽工具**：在空画布发起多阶段项目（如“帮我策划一个 30 秒运动品牌宣传片”）时，`intake`/`concept`/`script`/`breakdown` 阶段不会暴露生图/视频/音频工具，模型不能偷跑生图；而直接要求一次性生图、换装、改图或手动选中 Skill 时，生图工具自动放行。用户未要求整理画布时，不再暴露 `arrange_nodes`。
- **温和参数容错与补齐**：DeepSeek 等模型误传 `snake_case` 参数（如 `node_id`、`source_node_ids`、`edit_mode`）、数字/布尔字符串或单字符串数组时自动规范化，不再整批打回重试。
- **画布工具双入口接入 Agent**：Agent 可直接调用 `split_image`（宫格切图并可选自动归组）、`upscale_image`（2K/4K 插值放大）、`crop_image`（按归一化区域裁剪并记录 `cropSource`）、`change_image_angle`（AI 多角度生成）、`composite_crop_back`（局部修复图羽化拼回原图），以及 `edit_image` 的 `editMode`（`touch_edit` / `text_edit` / `clothing_swap`）+ `targetHint` + 可选归一化 `region` 蓝框局部编辑。
- **局部裁切 → 修复 → 羽化拼回原图**：手动或 Agent 裁剪图片后会记录 `cropSource`（并在后续编辑、局部遮罩修改、放大时自动继承），在图片节点悬浮工具栏可直接点「拼回原图」，按原裁切区域加羽化边缘拼回原主图并建立来源连线。
- **空间布局感知**：`CanvasAgentContext` 附带每个节点的真实 `bounds (x/y/w/h)`、`inViewport` 与当前 `viewport` 视野（纯文本 DeepSeek 可直接理解节点排版与相对位置）；选用支持视觉输入的文本模型时，还会自动附带一张轻量画布视口布局示意图。

## 画布 Agent 按需加载 Skill

- 输入框没有手动选择 Skill 时，助手应能自己发现系统 Skill 和用户自定义 Skill。状态行显示「正在加载 Skill「名称」」，然后再按该 Skill 写提示词和执行。目录只含名称和简短说明，不把全部正文预先塞进提示词。
- 手动在 Skill 弹层选中一条或多条时，仍只使用所选 Skill，不会再自动加载别的。
- 默认图片模型是 Higgsfield Soul / Soul 2.0，或当前选中的图片节点是这类模型时，出图前应优先加载匹配的 Soul Skill（街拍穿搭、人物、时尚、电影感、产品静物、美食）。明确要做视频、音频，或点名其他 Skill 时，可以改加载对应 Skill。
- 换装仍必须走图片编辑，并保持人物、头发、姿态、机位、场景和光线。模式 B 只用已完成的 Soul ID。自动生成开关关闭时只建节点，不提交生成。
- 带附属文件的系统 Skill 被自动加载后，附属文件仍能按相对路径读取。未加载、未选中的系统 Skill 不能读文件。
- Codex 需要重新连接后才会带上新的加载工具。不需要调用真实 Higgsfield。

## Soul 2.0 街拍穿搭与 Soul ID

- 画布 Agent 技能列表应出现「Soul 2.0 街拍穿搭」。已有数据库不用重建：重启后端后会补上这条新 Skill，已改过的 Skill 正文不会被覆盖。升级前就已经不在库里的旧默认 Skill 不会被加回来。在管理后台删除默认 Skill 后，下次启动不会再自动加回。
- 技能说明四步流水线和模式 A / B。模式 A 用文字出多个人物基底，选定后再换装。模式 B 必须先有状态为可用的 Soul ID，主图换装成功后，用换好的主图统一其余套图的衣服。
- 图片设置在模型为 Soul 时显示 Soul ID：可列出已有角色、用已授权照片或公网 URL 训练。未勾选授权不能提交，也不会把照片传到 Higgsfield。训练请求的 `model_version` 为 `v2`。排队、训练中或失败的 Soul ID 不能选中，也不能拿去出图；训练完成后选项才会可用。
- 只有状态为已完成的 Soul ID 会进入 Soul 2.0 文生图请求的 `custom_reference_id`。强度省略时为 1；填写 0、大于 1 或无法解析的值会直接报错，不会被改成 1。请求里不会自行添加 `style_id`。
- 换装节点使用 `edit_image` 且 `clothingSwap` 为 true。提交时改走已配置的 GPT Image 或其他图片编辑模型，并带上只换服装、保持人物头发姿态机位场景光线不变的说明。没有编辑模型时会报错，不会进入 `/higgsfield-ai/soul/v2/image-to-image`。
- 场景参考图仍走 Soul image-to-image。画幅吸附、1080p、`soul/v2` 的 `batch_size` 保持原样。
- 换装后需要人工看剪裁、颜色、五金、印花和配饰。鞋、大印花、Logo 和细小配饰失败时用 Photoshop 修。

不需要在 CI 里消耗 Higgsfield 额度。请求形状、路由和 Soul ID 载荷有单元测试。

## Soul 2.0 出图质量修正

- 提交 Higgsfield 时固定带上 `resolution`：默认 `1080p`，只有请求里 quality 为 `low/720p/1.5k/fast/draft` 才降到 `720p`。此前不传该字段，上游按最低档出图，同样的提示词画面尺寸只有 1152×1536，笔画发糊。
- 画幅吸附：`size` 换算出的比例会吸附到 Higgsfield 支持的 7 档（1:1、4:3、3:4、3:2、2:3、16:9、9:16）。此前 1280×800、1440×900 之类的尺寸会换算出 8:5 等非法比例，上游直接 400。
- 张数映射：`n` / `count` 在 `soul/v2` 提交 `batch_size`（4 张），在 `soul/standard` 提交 `num_images`；`model`、`size`、`quality`、`response_format`、`n`、`count` 提交前剔除。
- 五个 Soul Skill（产品/电影感/时尚/人物/美食）新增「Soul 2.0 硬规则」：英文 60–120 词、只写正向描述、不写品牌名与真实 Logo、不堆 8K 类标签、画幅仅 7 档、多张变体必须换光位机位。
- 电影感 Skill 的 21:9 改为 16:9 出图后裁切（Soul 无 21:9 画幅，且不存在 `soul_cinematic` 模型）。
- 画布 Agent 图片 Skill 增加 Soul 2.0 专用提示词规则，生成前即约束词数与写法。

验证要点：画布图片节点默认尺寸出图应为 1536×2048（3:4）而不是 1152×1536；非标准尺寸不再报 400；同一提示词连出 4 张应是 4 个不同角度/光位。

## Soul 2.0 参考图（image-to-image）

- 画布参考图现在会走 Higgsfield image-to-image 端点（`/higgsfield-ai/soul/v2/image-to-image`），而不是被 standard 端点静默忽略。
- 后端 `handler/higgsfield.go`：参考图（multipart `image` 文件 / JSON `image`·`image_url`·`image_urls` 的 base64 dataUrl 或 http URL）会自动上传到 Higgsfield CDN（`POST /files/generate-upload-url` → 带 `upload_headers` 的 `PUT`），转成公网 `image_url`。
- 已实测闭环：本地 PNG（4.2MB）→ 上传（200）→ image-to-image（200）→ 轮询 completed → 出图成功。上传接口已确认无 2MB 限制。
- 单张参考图（Soul V2 上限 1 张）；带参考图时不设 batch_size。

验证要点：画布里给图片节点接一张摄影参考图，生成结果应体现参考图的色调/材质/光位（此前参考图完全不生效，只按文字 prompt 出图）。
