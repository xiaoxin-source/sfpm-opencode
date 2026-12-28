# SFPM OpenCode Studio 会话交接总结（Session Handoff）

> 更新时间：2026-12-28  
> 最新提交：`94689fe`（分支 `main`，已同步推送至 `origin/main`）  
> 用途：开启新会话时快速同步完整项目上下文、已交付能力、关键约束、文件结构与后续待办。

---

## 1. 项目定位与硬性约束

* **工作目录（独立项目）**：`G:\sfpm-opencode-studio`
* **Git 远程仓库**：`https://github.com/xiaoxin-source/sfpm-opencode.git`（分支 `main`，Windows 凭据已保存，可直接免密 `git push origin main`）
* **只读边界（严禁修改）**：
  * `G:\sfpm8\sfpm8`（只读参考）
  * `G:\sfpm-master-sfpm\sfpm-master-sfpm\sfpm`（只读参考）
* **沟通与写作规范**：
  * 回复正文中**避免同一行出现两个半角波浪号**（用 `-` 或 `到`，如 `2-7 列`），防止 Markdown 误渲染为删除线；
  * 工具命名、文档、前端文案及 PPT 中**禁止使用生造晦涩词**（已全局清理“涡轮”“Turbo”“防呆”“工具税”“自动挡”“零数据库”“血缘”“自愈”“熔断”“零幻觉”“野生”等词），使用平实专业表述。

---

## 2. 系统架构与核心文件清单（13 个后端 `.ts` + Vue 3 前端 + 29 个 MCP 工具）

```text
G:\sfpm-opencode-studio\
├── opencode-assets\                     # OpenCode 原生编排资产（改完下条消息自动生效，无需重编）
│   ├── AGENTS.md                        # 全局协作与底线规范
│   ├── agents\                          # 7 个自定义 Agent（1 主控 + 6 隔离上下文子 Agent）
│   │   ├── sfpm-orchestrator.md         # 主总控 Agent（default_agent, mode: primary）
│   │   ├── cosmic-architect.md          # COSMIC 全局标准数据组蓝图师
│   │   ├── cosmic-builder.md            # COSMIC 小表/单批精细拆解师
│   │   ├── cosmic-reviewer.md           # COSMIC 跨模块质检去重官
│   │   ├── req-architect.md             # 需求文档全书角色与术语架构师
│   │   ├── req-writer.md                # 需求文档分章撰写工程师（纯业务文风，去 E/R/X 味）
│   │   └── diagram-designer.md          # 架构图/UML 制图设计师
│   └── skills\                          # 3 套按需懒加载领域 Skill
│       ├── cosmic-methodology\SKILL.md
│       ├── requirement-doc\SKILL.md
│       └── picture-general\SKILL.md
├── server\                              # Node.js + TypeScript 后端 & MCP 工具箱（13 个核心 .ts）
│   └── src\
│       ├── main.ts                      # 进程1：启动入口（监听 :3300）
│       ├── server.ts                    # 进程1：HTTP/SSE 总路由、静态托管、本地模型代理、1.2s 推并发进度、ZIP 交付包导出
│       ├── store.ts                     # 进程1：原子落盘存储、会话置顶/改名、每会话 opencode.json 生成、.opencode 公共依赖种子与目录联接预置
│       ├── opencode-bridge.ts           # 进程1：OpenCode :4096 通信桥梁、按模型分桶并发限流队列、Token 统计与双阶段探活
│       ├── zip-builder.ts               # 进程1：零外部依赖 UTF-8 标准 ZIP 打包器（供一键导出交付包）
│       ├── types.ts                     # 公共：统一 TypeScript 数据结构
│       ├── mcp-cosmic-server.ts         # 进程3：Stdio MCP Server（sfpm-suite，共注册 29 个确定性工具）
│       ├── cosmic-engine.ts             # 进程3：COSMIC 基础引擎（13 工具 + 路径围栏 + 唯一 E/R/W/X 强校验）
│       ├── cosmic-batch.ts              # 进程3：COSMIC 并发批量引擎（cosmic_batch_generate，6 路 SSE + 读合并原子缓存）
│       ├── reqdoc-picture-engine.ts     # 进程3：需求文档 Word（含模板样式继承 & 占位清洗）/ 气泡点选表单 / 画图规划（13 工具）
│       ├── reqdoc-batch.ts              # 进程3：需求文档并发批量撰写引擎（req_batch_generate，6 路 SSE）
│       ├── diagram-engine.ts            # 进程3：HTML & PlantUML 校验、离线 SVG、4 路异步缓存 PNG 批量截图
│       └── diagram-batch.ts             # 进程3：架构图/UML 并发批量生成引擎（pic_batch_generate，无张数上限）
│   └── test\studio-e2e.test.ts          # 5 组全量自动化回归与真实 OpenCode 1.19.6 E2E 测试
├── web\                                 # Vue 3 + Vite 对话前端（生产由 :3300 托管）
│   └── src\                             # App.vue, api.ts, diagram-svg.ts, style.css
├── .gitignore                           # 忽略 server/data/、node_modules/、dist/、bin/、*.zip、~$*、.env
├── start-prod.ps1                       # 自动重编前后端 + 停旧 :3300 + 拉起 :4096 与 :3300
├── 双击启动_公司部署版.bat                # 公司电脑双击启动入口（调用 start-prod.ps1）
├── pack-for-company.ps1                 # 公司电脑离线绿色版打包脚本（自动携带 opencode-deps-seed）
├── ARCHITECTURE_GUIDE.md                # 完整架构全景与原理手册
├── AGENT_ORCHESTRATION_GUIDE.md         # OpenCode 与多 Agent 编排底层原理复习手册
├── SFPM_OpenCode_Studio_技术架构与功能介绍.pptx  # 19 页 16:9 技术架构与功能汇报 PPT（含 3 张实机高清截图）
└── SESSION_HANDOFF_SUMMARY.md           # 本文档
```

---

## 3. 本轮会话（2026-12-25 至 2026-12-28）核心交付汇总

### 3.1 术语清理与命名规范化（`2b3ec3b` / `d0cf5aa`）
* 将 `cosmic-turbo.ts` / `cosmic_turbo_generate` / `turbo_progress.json` / `cosmic_turbo_cache_v1.json` 全面重命名为 `cosmic-batch.ts` / `cosmic_batch_generate` / `batch_progress.json` / `cosmic_batch_cache_v1.json`。
* 全局清理生造晦涩词汇，`.gitignore` 增加 `~$*` 防止 Office 临时锁文件阻塞 Git 提交。

### 3.2 实时双层流式进度条与前端排版修复（`86d4e53` / `161fea3`）
* 三套并发引擎均实时回写 `state/batch_progress.json`（含已完成行数/节数/张数、流式实时字节数、已耗时秒数、并发路数、重试轮次），`server.ts` 每 1.2 秒推送 SSE 并在前端助手气泡正文下方渲染**双层实时进度条**（深蓝已完成 + 浅蓝流式生成中）。
* 修复聊天气泡内长 JSON/代码块横向溢出屏幕的 CSS 问题（`min-width: 0` + `overflow-wrap: anywhere` + `pre` 自动换行）。

### 3.3 业务质量 Bug 修复（`eab970d`）
* **同一功能过程 E/R/W/X 唯一约束**：在 `cosmic-batch.ts`、`cosmic-engine.ts`、`cosmic-methodology/SKILL.md`、`cosmic-builder.md` 全链路强制约束同一功能过程内每种数据移动类型（`E` / `R` / `W` / `X`）最多出现 1 次。
* **Word 模板示例正文清洗**：`reqdoc-picture-engine.ts` 自动剥离上传模板中的占位示例标题（如 `A/B/C/D/E`），仅继承封面/样式。
* **前端 Word 预览明细去重**：同步在 `reqPlanSections` 与 `/preview` 接口对 `displayRows` 去重，消除预览重复显示问题。

### 3.4 三大并发批量引擎 & 无上限架构图/UML 制图（`190e0b6` / `6e67384`）
* **架构图/UML 升级**：取消 25 张上限（默认 `0 = 不限张数`，手动上限 `1-500`）；前端表单移除「重点模块筛选关键词」；新增 `diagram-batch.ts`（`pic_batch_generate`）支持 6 路并发制图；前端审图台增加分页（每页 6 张）、按图种筛选、搜索与按需全量加载。
* **需求文档并发引擎**：新增 `reqdoc-batch.ts`（`req_batch_generate`），支持大文档 6 路 SSE 并发分批撰写章节，MCP 工具总数扩充至 **29 个**。
* **9 项高可靠与规模化修复**：
  1. `picPlanTasks` 重新规划时清空旧 `state/diagrams.json` 并与 `state/req_context.json` 的 `titleHeaders` 对齐；
  2. `diagram-engine.ts` 新增 4 路异步并发 + 内容指纹缓存的 PNG 批量截图（`state/diagram_png_cache/`）；
  3. `reqPlanSections` 切片前先对 `sourceRecords` 去重（最多保留 35 条唯一记录）；
  4. 加固 PlantUML 校验与离线 SVG 渲染器（支持括号用例、反向连线、`<<include>>`/`<<extend>>`）；
  5. 新增真实 `.docx` ZIP 中央目录解析与 `extractDocxTemplateStyleProfile`，将上传 Word 模板的字体、字号、配色、页边距、页眉页脚继承到导出 Word；
  6. `store.ts` 采用 `.tmp` + `renameSync` 原子写盘，并将内联 `diagramStats.items` 上限控在 24 条保持 `conversations.json` 轻量化。

### 3.5 多会话并发加固与公司内网 `.opencode` 启动超时根治（`efa0b64` / `01a25c3`）
* **按模型独立分桶限流（`opencode-bridge.ts`）**：`KeyedConcurrencyLimiter` 按 `upstreamUrl|modelId` 分桶限流（默认同模型上限 12 路并发，可通过 `SFPM_MAX_CONCURRENT_PER_MODEL` 调整），**同模型排队保护内网服务，不同模型互不阻塞**。
* **多会话缓存安全（`cosmic-batch.ts`）**：`CosmicRowHashCache.flush()` 升级为读-合并-原子写，多会话同时跑 COSMIC 不互相覆盖丢缓存。
* **单标签页多会话实时切换（`App.vue`）**：升级为按会话 ID 追踪 `streamingConvIds`，切走再切回仍在执行的会话时自动 1.4s 同步实时进度。
* **根治公司内网新会话 20 秒超时 & 全会话共享 53MB 依赖（`store.ts` / `server.ts` / `opencode-bridge.ts` / `pack-for-company.ps1`）**：
  * 自动从存量健康工作区或首次成功建连的工作区沉淀一次 `.opencode` 依赖到 `server/data/opencode-deps-seed/`；
  * 后续所有新会话在 `prepareWorkspace` 时通过 Windows 目录联接（`junction`）直接共享同一份 53MB `node_modules`（`<1ms`、0 额外磁盘、0 联网），删除会话时先安全解除联接再删目录；
  * `POST /session` 冷启动超时由 `20s` 放宽至 `90s`；`pack-for-company.ps1` 同步打包种子目录。

### 3.6 前端 8 项交付效率功能上线（`94689fe`）
1. **会话改名**：左侧列表 `✎`/双击 + 顶部标题 `✎`/双击行内改名，后端 `PATCH /api/conversations/:id` 持久化（已改名会话首条消息不再覆盖标题）；
2. **会话置顶 + 关键词搜索**：左侧搜索框按标题/阶段筛选，`📌` 置顶会话永久排最前；
3. **交付阶段进度徽标**：左侧会话项直观显示 `COSMIC` / `需求文档` / `架构图` 完成标签；
4. **左侧边栏一键折叠**：顶部 `◧/☰` 按钮并持久化到 `localStorage`；
5. **一键重试 / 重新生成 & 复制**：用户/助手消息支持复制（含局域网 HTTP 降级复制）及一键重试/换模型重新生成；
6. **上下文感知快捷指令栏**：输入框上方按当前会话产物动态展示高频指令；
7. **回到底部悬浮按钮**：长对话上滑自动浮现 `↓ 回到底部`；
8. **项目交付物一键打包下载（ZIP）**：后端 [zip-builder.ts](file:///G:/sfpm-opencode-studio/server/src/zip-builder.ts) + `GET /api/conversations/:id/export-bundle`，一键打包最新 COSMIC Excel + 最新含图 Word + 离线图集 HTML + 全量高清 PNG 与源码 + `交付清单_README.txt`。

### 3.7 19 页汇报级 PPT 定稿（`456c7ba`）
* [SFPM_OpenCode_Studio_技术架构与功能介绍.pptx](file:///G:/sfpm-opencode-studio/SFPM_OpenCode_Studio_技术架构与功能介绍.pptx) 已扩充并精炼通读至 **19 页无冗余逻辑闭环**，重点涵盖：OpenCode 选型对比、`opencode serve :4096` REST/SSE 集成、`opencode.json` 生命周期、工具/子 Agent/Skill 发现机制、8 段式 vs 3 段式大模型载荷对比与并发引擎设计原因、ReAct 与子会话隔离、12+ 核心模块、7 Agent 提示词、3 套 Skill、29 个 MCP 工具、三大核心功能（含 3 张实机高清截图）与平台工程能力。

---

## 4. 环境事实与最新验证结果

* **本机环境**：Windows、Node `v24.12.0`、Python `3.13.6`（`python-pptx 1.0.2` / `Pillow 11.3.0`）、`opencode` `1.19.6`。
* **最新验证（`94689fe` 全部通过）**：
  * `G:\sfpm-opencode-studio\web`：`npm run build` → **exit 0**（739ms）
  * `G:\sfpm-opencode-studio\server`：`npm test` → **exit 0（5/5 PASS）**，覆盖 COSMIC 引擎、需求文档/图表/样式继承、真实 OpenCode 1.19.6 4 轮全链路 E2E、边界用例、三大并发引擎、按模型并发限流、多会话原子缓存、`.opencode` 依赖联接与安全删除、会话改名/置顶/阶段徽标及一键 ZIP 打包交付。

---

## 5. 后续可选扩展方向

1. **多版本指标对比（v1 → v2）**：在会话资产弹窗中直观展示相邻版本的 CFP、功能过程数、章节数增减。
2. **运行态弹窗扩展**：展示按模型实时并发/排队数量，以及一键清理存量旧会话重复 53MB `.opencode/node_modules`（替换为共用联接）。
3. **数据库接入预留**：当前状态层由 `store.ts` 统一管理，后续按需可平滑替换为 MySQL / PostgreSQL / SQLite。
4. **PPT 同步小补（可选）**：如后续对外汇报需要展示最新新增的前端会话管理/一键 ZIP 打包及 `.opencode` 共享依赖优化，可按需微调 PPT 第 18 页。

---

## 6. 新会话开场提示（可直接复制发给新窗口）

> 请先阅读 `G:\sfpm-opencode-studio\SESSION_HANDOFF_SUMMARY.md` 了解项目完整上下文。注意严格不要修改 `G:\sfpm8\sfpm8` 和 `G:\sfpm-master-sfpm` 目录，所有开发均在 `G:\sfpm-opencode-studio` 内进行。读完后我们继续：[在这里写你的新需求]
