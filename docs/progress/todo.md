---
title: TODO
description: 当前项目后续值得处理的事项
---

# TODO

本文档用来记录当前项目后续比较值得处理的事项。

## 画布 Agent 三阶段升级路线（全部开发完成，待人工联调验收）

- **阶段 1（已完成并验收通过，见 `pending-test.md`）**：按阶段物理屏蔽工具 + 温和参数补齐 + 精简核心规则；空间坐标/视口布局感知；Agent 与画布双入口接入 `split_image` / `upscale_image` / `crop_image` / `change_image_angle` / `composite_crop_back` 及局部裁切羽化拼回主图。
- **阶段 2 + BUG 一键报错（已完成，见 `pending-test.md`）**：落地 `sport-concept-diverge` 与 `sport-qa-gate` 两枚核心 Skill；节点悬浮栏与 Agent 双入口「QA 快检」（含红/黄/蓝/绿状态角标 + 独立视觉质检模型配置）；Campaign 5 列标准模板与节点 `pinned` 锁定 + 并行输入快照加固；全栈 BUG 一键报错（前端脱敏异常采集 + 程序自检定位 + `bug_reports` 落库 + SMTP 邮件/飞书/钉钉/企业微信 Webhook 回传 + 前端复制/下载/`mailto:` 兜底）。
- **阶段 3 + 实战使用说明（已完成，见 `pending-test.md`）**：非破坏性调色（曝光/对比/饱和/色温/色调/高光/阴影/颗粒 + `.cube` 3D LUT + 主体保护画笔 + 同组/多选 `Reference Look` 同步 + 烘焙新节点 + Agent `apply_color_grade`）；跨项目长期记忆 `user_memories` 与品牌资产包 `brand_kits`（Go 全栈 CRUD + 未登录 `localforage` 兜底 + 自动注入 Agent 上下文 + `save_user_memory`）；参考图反推 `deconstruct_reference` 一键沉淀为「我的 Skill」；画布内置交互式使用指南与 `docs/canvas/sport-kv-workflow-guide.md`（科技跑鞋 KV & 运动休闲模特 POP 完整实操案例）。

街拍穿搭这一轮里，授权上传时序、未完成 Soul ID、升级误恢复已删 Skill、强度被改成 1，都已改完。还需要人工点选确认的步骤记在待测试，这里不另开开发待办。

## v0.9.0 局域网多人协作版（进行中）

- 需求文档：`docs/business/lan-multiuser-dam.md`（14 章，含角色矩阵/接口清单/改动清单）
- 前置测试报告：`docs/business/lan-nas-preflight.md`（NAS 已打通）
- NAS 状态：DS220j / DSM 6.2.3，IP `192.168.2.200`，共享 `canvas` 挂载 `Z:`（账号 canvas），千兆 111 MB/s
- 挂载脚本：`scripts/setup-nas.ps1`（已实测通过）

### P0 待办（按依赖顺序）

1. **关默认 admin 后门**：`middleware/admin.go:26-31` 未登录自动顶替 admin，改为返回 401（权限系统地基，最先做）。
2. 首次初始化 `/setup` 创建管理员 + 登录墙（FR-1.1~1.4）。
3. ~~文件接口鉴权~~ **已完成（默认关闭）**：`/api/files/:id/content` 支持 `?exp=&sig=` 短时签名；新增 `GET /api/files/:id/signed?ttl=`；开关 `SIGNED_URL_REQUIRED=true` 后无签名一律 401。默认 false，存量画布直链不受影响。前端「只存 id、渲染时换签名」待登录墙（第 1、2 项）落地后一起改。
4. 工程快照落 NAS：`canvas_projects` 增加 title/visibility/version/snapshot 字段；保存时写 `latest.json` + 定时快照。
5. 团队作品页 `/team` + 只读画布模式 +「复制到我的」（FR-4.1~4.4）。
6. 资产库基础版 `/assets`：列表/筛选/预览/下载/引用（FR-3.2~3.6）。
7. 用户管理增强：角色/状态/配额/重置密码（FR-5.1）。

### 存储接入要点（改后端时注意）

- 后端 local provider 指向 `Z:\`（RootPath），目录骨架已建：`projects/ uploads/ generated/ trash/ _meta/`。
- SQLite 留本地盘，**不放 NAS**（SMB 文件锁会损坏库）。
- 前端 `image-storage.ts` 改为 server 权威、localforage 仅缓存，去掉跨机失效的本地 blob 依赖。
- 只读访问永远不能写回：前端禁用 + 后端二次校验（`POST /api/v1/canvas/projects` 校验 owner）。

### P1（后续）

缩略图性能、乐观锁、审计日志、容量配额、回收站清理、一致性检查。

## 本地定制：API 配置简化（勿被上游覆盖）

- 新增 `web/src/lib/channel-quick-config.ts`：黏贴文本 → 自动识别服务商/协议/baseUrl/key（支持 URL|KEY、export 行、JSON、裸域名、本地地址）。
- 新增 `web/src/components/layout/channel-quick-setup.tsx`：服务商卡片选择器 + 黏贴即配置弹窗。
- 改 `app-config-modal.tsx`：渠道行默认折叠成一行摘要（协议/名称/模型数/Key 状态/测试/选择/展开/删除），新增「黏贴配置」「新增渠道」「备份/恢复」入口，添加后自动拉模型。
- 新增 `web/src/lib/config-backup.ts` + `web/src/components/layout/config-backup-panel.tsx`：API 配置备份与恢复。导出 JSON 文件（ASCII 文件名 `canvas-api-backup-YYYYMMDD-HHmm.json`）、复制 JSON、粘贴/选文件导入、本机自动快照（localStorage `infinite-canvas:api-config-snapshots`，最多 8 份，内容相同只刷新时间）。恢复前自动给当前配置留快照，可退回；导入兼容本功能导出格式、裸渠道数组、旧版 `{state:{config:{localChannels}}}`。
- 改 `client-root-init.tsx`：订阅 configStore，渠道/Key/选型变化 1.5s 防抖后写快照，清缓存或换版本后可退回。
- 拉上游后冲突点就在 `app-config-modal.tsx` 的渠道列表区块，参考本地版本重新合并。

## 上游整合记录

- 2026-11-23 合并 PR #2 `cursor/canvas-agent-skill-discovery-084d`（grokbot 做的画布 Agent 按需加载 Skill）：10 文件 +567/-30，零冲突。新增 `canvas-agent-skill-catalog.ts` + 测试（bun test 8 pass），改 `canvas-agent-runtime.ts`、`canvas-agent-skills.ts`、`canvas-agent-tools.ts`、`skills/core.ts`、`use-codex-agent.ts`、`canvas-assistant-panel.tsx`。与本地 API 配置改动无文件重叠。
- 升级前备份放 `data/backups/20261123-2351-api-pre-upgrade/`（DB 快照 + .env + Chrome localStorage 原始 .ldb + 导出 JSON），说明见该目录 README.md。
- 新增 `scripts/extract-chrome-localstorage.py`：解析 Chrome/Edge 的 Local Storage LevelDB（自带 snappy 解压），把 localStorage 导出成 JSON，用于升级前后核对 API 渠道是否还在。渠道真实存放位置是 `infinite-canvas:ai_config_store` → `state.config.localChannels`，不在后端库。

## 桌面启动器（launcher/）

把 `canvas-agent`（本地 3210 服务）封装成双击即装的桌面应用。

- 技术选型：Electron 37 外壳，只做 GUI + 子进程托管，不重写 Agent 逻辑。
- 服务端整包塞进 `resources/server/`（`extraResources` 直接指向 `../canvas-agent`），**不进 asar** —— `ELECTRON_RUN_AS_NODE` 模式下 Node 读不了 asar 路径，`spawn` 会失败。
- 子进程用 `process.execPath` + `ELECTRON_RUN_AS_NODE=1` 启动 `server/index.mjs`，等价于用 Electron 自带的 Node 22 跑，不依赖用户装 Node。
- UI：470×812 深色单页，托盘常驻，关窗不杀服务；显示状态/PID/运行时长、Endpoint、Token（点击展开）、可点开的连接链接。
- `buildLink()` 生成 `http://127.0.0.1:3000/canvas/<id>#agentUrl=...&agentToken=...`，画布前端 `use-codex-agent.ts` 与 `canvas-client-page.tsx` 会读 hash 自动绑定。
- 打包：`npm run dist:win` 出 NSIS exe（213MB，压缩后）；mac dmg 必须走 macOS，已配 `.github/workflows/build-desktop.yml`（macos-14 arm64 + macos-13 x64 + windows-latest）。
- 安装目录默认 `D:\AI\Canvas Agent`（`build/installer.nsh` 改 `InstallLocation`），避开 C 盘；Chromium 缓存 `sessionData` 挪到 `D:\AI\CanvasAgent-data`。

### 升级不丢配置（设计约束，改动前先读）

| 内容 | 位置 | 升级行为 |
| --- | --- | --- |
| 服务端代码 | `<安装目录>/resources/server/` | 整块替换 |
| Token / 端口 / origins | `~/.infinite-canvas/codex-agent.json` | 不动，不用重新配对 |
| 画布地址、自启、关窗行为 | `%APPDATA%\canvas-agent-launcher\launcher.json` | 不动（`nsis.deleteAppDataOnUninstall: false`） |
| 配置快照 | `%APPDATA%\canvas-agent-launcher\backups\<旧版本>_to_<新版本>_<时间戳>/` | 版本变化时自动新增，只增不删 |

`ensureUpgradeBackup()` 在 `app.whenReady()` 里比对 `lastVersion`，不一致就把 `launcher.json` + `codex-agent.json` 复制到 backups。实测把 `lastVersion` 改成 0.1.4 再启动，生成 `0.1.4_to_0.1.5_2026-11-24T07-41-44/`，token 检查仍在。

### Windows 打包坑

- `nsis.compression` 不存在，`compression` 是 build 顶层字段。
- `winCodeSign` 的 7z 里有 macOS 符号链接，普通用户权限解压会失败（`Cannot create symbolic link`）。绕法：用 `7za x ... -x'!darwin'` 手动解压到 `<cache>/winCodeSign/winCodeSign-2.6.0/`（Windows 构建不需要 darwin 目录）。
- 从 git-bash 后台启动 exe 时窗口可能被最小化（iconic），这是非交互 shell 派生的现象，用户双击快捷方式正常，不是 bug。
