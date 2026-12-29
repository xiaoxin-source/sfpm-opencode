# SFPM OpenCode Studio 会话交接总结（Session Handoff）

> 更新时间：2026-12-29  
> 最新提交：`20126b9`（分支 `main`，已同步推送至 `origin/main`）  
> 用途：开启新会话时快速同步完整项目上下文、已交付能力、关键约束、文件结构与后续待办。

---

## 1. 项目定位与硬性约束

* **工作目录（独立项目）**：`G:\sfpm-opencode-studio`
* **Git 远程仓库**：`https://github.com/xiaoxin-source/sfpm-opencode.git`（分支 `main`，Windows 凭据已保存）
* **默认提交约定**：**每次代码改动编译并验证通过后，默认直接 `git commit` 并 `git push origin main`**，无需再次询问是否提交。
* **只读边界（严禁修改）**：
  * `G:\sfpm8\sfpm8`（只读参考）
  * `G:\sfpm-master-sfpm\sfpm-master-sfpm\sfpm`（只读参考）
* **沟通与对外展示规范**：
  * 回复正文中**避免同一行出现两个半角波浪号**（用 `-` 或 `到`，如 `2-7 列`），防止 Markdown 误渲染为删除线；
  * 工具命名、文档、前端文案及 PPT 中**禁止使用生造晦涩词**，使用平实专业表述；
  * **严禁向用户暴露内部路径或存储细节**：前端用户气泡、表单、产物卡片及大模型回复正文中，不得暴露 `uploads/`、`outputs/`、`state/`、磁盘绝对路径、上传随机后缀（如 `_my82pucw`）或内部参数 JSON。

---

## 2. 系统架构与核心文件清单

```text
G:\sfpm-opencode-studio\
├── opencode-assets\                     # OpenCode 原生编排资产（改完下条消息自动生效，无需重编）
│   ├── AGENTS.md                        # 全局协作与底线规范（含禁止暴露内部路径红线）
│   ├── agents\                          # 7 个自定义 Agent（1 主控 + 6 隔离上下文子 Agent）
│   │   ├── sfpm-orchestrator.md         # 主总控 Agent（default_agent, mode: primary）
│   │   ├── cosmic-architect.md          # COSMIC 全局标准数据组蓝图师
│   │   ├── cosmic-builder.md            # COSMIC 小表/单批精细拆解师
│   │   ├── cosmic-reviewer.md           # COSMIC 跨模块质检去重官
│   │   ├── req-architect.md             # 需求文档全书角色与术语架构师
│   │   ├── req-writer.md                # 需求文档分章撰写工程师（纯业务文风）
│   │   └── diagram-designer.md          # 架构图/UML 制图设计师
│   └── skills\                          # 3 套按需懒加载领域 Skill
│       ├── cosmic-methodology\SKILL.md
│       ├── requirement-doc\SKILL.md
│       └── picture-general\SKILL.md
├── server\                              # Node.js + TypeScript 后端 & MCP 工具箱
│   └── src\
│       ├── main.ts                      # 进程1：启动入口（监听 :3300 + 进程级异常兜底保护）
│       ├── server.ts                    # 进程1：HTTP/SSE 总路由、静态托管、模型代理、上传内容预检、abort.flag 写入、hiddenContext 透传
│       ├── store.ts                     # 进程1：原子落盘存储、会话置顶/改名、opencode.json 生成、.opencode 公共依赖种子与目录联接预置
│       ├── opencode-bridge.ts           # 进程1：OpenCode :4096 通信桥梁、按模型分桶并发限流队列、流式中断安全收口、Token 统计与探活
│       ├── zip-builder.ts               # 工具模块：UTF-8 标准 ZIP 构造器（测试用；前端一键打包 ZIP 功能已按用户要求移除）
│       ├── types.ts                     # 公共：统一 TypeScript 数据结构
│       ├── mcp-cosmic-server.ts         # 进程3：Stdio MCP Server（sfpm-suite，共注册 29 个确定性工具）
│       ├── cosmic-engine.ts             # 进程3：COSMIC 基础引擎（上传 Excel 预检、唯一 E/R/W/X 校验、requiresUserConfirmation 确认标识、日期命名导出）
│       ├── cosmic-batch.ts              # 进程3：COSMIC 并发批量引擎（180s/60s 推理适配、reasoning_content 计入进度、abort.flag 350ms 即时中止）
│       ├── reqdoc-picture-engine.ts     # 进程3：需求文档 Word（黑色/auto 模板样式完整继承、默认纯文档、图在标题下正文上、日期命名）& 画图规划发布
│       ├── reqdoc-batch.ts              # 进程3：需求文档并发批量撰写引擎（180s/60s 推理适配、reasoning_content 进度、abort.flag 即时中止）
│       ├── diagram-engine.ts            # 进程3：HTML & PlantUML 校验、离线 SVG 渲染、4 路异步缓存 PNG 批量截图
│       └── diagram-batch.ts             # 进程3：架构图/UML 并发批量生成引擎（180s 默认 / HTML 架构图 300s、reasoning_content 进度、abort.flag 即时中止）
│   └── test\studio-e2e.test.ts          # 5 组全量自动化回归与真实 OpenCode 1.19.6 E2E 测试
├── web\                                 # Vue 3 + Vite 对话前端（生产由 :3300 托管）
│   └── src\                             # App.vue, api.ts, diagram-svg.ts, style.css
├── start-prod.ps1                       # 自动重编前后端 + 停旧 :3300 + 拉起 :4096 与 :3300
├── 双击启动_公司部署版.bat                # 公司电脑双击启动入口（调用 start-prod.ps1）
├── pack-for-company.ps1                 # 公司电脑离线绿色版打包脚本（自动携带 opencode-deps-seed）
├── ARCHITECTURE_GUIDE.md                # 完整架构全景与原理手册
├── AGENT_ORCHESTRATION_GUIDE.md         # OpenCode 与多 Agent 编排底层原理复习手册
├── SFPM_OpenCode_Studio_技术架构与功能介绍.pptx  # 19 页 16:9 技术架构与功能汇报 PPT
└── SESSION_HANDOFF_SUMMARY.md           # 本文档
```

---

## 3. 核心基线能力（2026-12-28 之前已交付）

* 三大核心链路（COSMIC Excel / 需求规格说明书 Word / 架构图与 UML）支持同会话接力与单点独立执行，内置 6 路 SSE 并发批量引擎、双层流式进度条（深蓝已完成 + 浅蓝流式生成中）和规则强校验重试。
* 按 `upstreamUrl|modelId` 独立分桶限流（默认同模型 12 路，不同模型互不阻塞）、多会话读-合并-原子写缓存、单标签页切换后台实时同步。
* `.opencode` 公共依赖目录联接共享（`<1ms`、0 联网、0 重复 53MB 磁盘占用）与 `90s` 冷启动超时，根治公司内网新会话建连超时。
* 前端会话改名、置顶、关键词搜索、阶段完成徽标、侧边栏折叠、一键重试/重新生成/复制、上下文快捷指令栏与回到底部悬浮按钮。

---

## 4. 本轮会话（2026-12-28 至 2026-12-29）核心交付汇总（`fc436a5` 至 `20126b9`）

### 4.1 稳定性与推理模型深度适配（`fc436a5` / `b664618` / `34628f7` / `aafdffb`）
* **根治 `:3300` 进程 `ERR_HTTP_HEADERS_SENT` 崩溃**（`fc436a5`）：[server.ts](file:///G:/sfpm-opencode-studio/server/src/server.ts) 与 [opencode-bridge.ts](file:///G:/sfpm-opencode-studio/server/src/opencode-bridge.ts) 补齐 `res.headersSent || res.writableEnded` 防护、SSE 前置初始化纳入内部 `try/catch`、流式断流安全收口；[main.ts](file:///G:/sfpm-opencode-studio/server/src/main.ts) 新增 `unhandledRejection`、`uncaughtException` 与 `httpServer.on('error')` 进程级兜底日志保护。
* **三大并发引擎全面适配深度思考模型（如 `deepseek-v4`）**（`b664618` / `34628f7` / `aafdffb`）：
  * `cosmic-batch.ts`、`reqdoc-batch.ts`、`diagram-batch.ts` 默认单批/单图超时放宽至 `180s`、静默超时 `60s`，**HTML 功能架构图单独放宽至 5 分钟（`300s`）**；
  * 三大引擎均将 `delta.reasoning_content` 计入实时流式字数进度，思考阶段进度条持续推进。
* **点「停止生成」即时中止后台 MCP 批量池**（`aafdffb`）：`/abort` 与删除会话时写入工作区 `state/abort.flag`，三大引擎每 `350ms` 检测并立即中止在途模型请求、停止派发后续批次与重试，并保留已完成缓存/章节/图表。
* **按用户要求移除「一键打包 (.zip)」功能**（`aafdffb`）：清理后端 `/export-bundle` 路由与前端顶部及资产弹窗打包按钮。

### 4.2 架构图与 UML 细粒度配置升级 & 资产弹窗规模化（`c9771f4` / `b7764d5`）
* **新版画图配置表单**（`c9771f4`）：三大图种展开独立子面板，全面对齐并超越原 Java 版配置项：
  * 系统功能架构图：独立多选参与绘制的字段（按勾选顺序组织层级）+ 自定义制图要求；
  * 业务用例图：独立切图模块列 + 角色列 + 独立多选参考字段 + 自定义制图要求；
  * 业务时序图：独立切图模块列 + 独立多选参考字段 + 自定义制图要求；
  * Word 嵌入位置：新增「指定目标章节后插入」，自动读取当前需求文档章节目录供下拉点选。
* **「会话资产」弹窗第 4 块优化**（`b7764d5`）：支持数百至上千张图，按图种汇总统计、超过 12 张默认收起，展开后支持按图种筛选、关键词检索、自然排序与每页 12 张分页。

### 4.3 Word 模板样式继承、图表排版与默认纯文档（`c24713c` / `c2bf2be` / `37cb16d`）
* **彻底修复黑色 `A/B/C/D/E` Word 模板样式继承**（`c24713c`）：[reqdoc-picture-engine.ts](file:///G:/sfpm-opencode-studio/server/src/reqdoc-picture-engine.ts) 升级 `extractDocxTemplateStyleProfile`，完整解析 `theme1.xml`、`styles.xml`（优先 `outlineLvl` 与样式名、沿 `basedOn` 继承）与 `document.xml` 实际段落直接格式；将 `auto`/`text1`/`dk1` 正确识别为黑色 `000000`，上传自定义模板后不再回退为写死蓝色，支持 1-5 级标题及中英双字体。
* **图表插在标题下方、正文上方 & SVG 渲染修复**（`c2bf2be`）：
  * 章节内渲染顺序改为 **章节标题 → 本章图表（按架构图 → 用例图 → 时序图固定排序） → `【功能描述】` 正文 → `【功能过程】` 列表/明细表**；
  * 图题增加 `keepNext: true` 防止图题与图片跨页分离；
  * 修复离线时序图 SVG 第 1 条消息与参与者名称重叠、字面 `\n` 残留及用例图标题多余双引号。
* **默认导出纯需求文档 + 可选嵌图开关**（`37cb16d`）：`req_export_docx` 的 `includeDiagrams` 默认改为 `false`；当本会话已有图表时，需求文档表单底部显示「同时嵌入本会话已有 X 张架构图/UML（默认关）」开关。

### 4.4 上传预检、交互防抢跑、文件日期命名与隐私隔离（`e8db14c` / `ac696fc` / `9e40740` / `c107510` / `eb51b30` / `b7335ec` / `20126b9`）
* **上传瞬间内容预检 & 特殊表强制确认**（`e8db14c`）：
  * `/upload` 落盘前实时校验 `.docx`（拦截伪后缀 `.doc`、密码加密、损坏包或缺失 `word/document.xml`）与 `.xlsx/.xls`（拦截加密、损坏、空表或 0 行仅有表头）；
  * `excel_inspect` 新增 `requiresUserConfirmation: true` 与强提示，确保第 6-7 列全空、半成品/已有 8-14 列、非标准表头、超过 100 行大表时先停下弹出选项卡片确认。
* **修复上传模板/重生成时的交互抢跑与 6 项边界问题**（`ac696fc` / `9e40740` / `c107510` / `eb51b30`）：
  * 在已打开的需求文档配置表单中上传 `.docx` 模板直接原地绑定并显示原文件名，不再发消息误触发模型提前生成；
  * [sfpm-orchestrator.md](file:///G:/sfpm-opencode-studio/opencode-assets/agents/sfpm-orchestrator.md) 明确规定“重新生成需求文档 / 重新生成架构图”一律重新弹出配置表单确认；
  * 表单提交/选项点击直连 `sendPromptTurn` 不夹带输入框草稿和无关附件；上传中锁定发送；切换会话防竞态串台；历史旧表单顶部显示过期提示；提交前校验标题列不重复、至少选 1 种图种与未配模型提醒；紧急修复 `diagramForm` 误插重复代码导致的白屏回归（`eb51b30`）。
* **生成文件按「原文件名 + 年月日日期」命名**（`b7335ec`）：
  * 自动剥离上传随机后缀，导出命名为 `<原文件名>_YYYYMMDD.xlsx`、`<原文件名>_YYYYMMDD.docx`（含图版为 `<原文件名>_含图版_YYYYMMDD.docx`）、`<原文件名>_YYYYMMDD.html`；同日多版本自动补 `_v2`、`_v3` 防覆盖。
* **隐藏内部路径与原始参数 JSON**（`20126b9`）：
  * `/chat` 新增 `hiddenContext` 通道，表单 JSON 与内部路径仅传给后台智能体（重试本轮自动保留），用户气泡只展示干净的原文件名与参数摘要；
  * 界面表单、产物卡片、资产台账与大模型回复全面清洗/禁止暴露 `uploads/`、`outputs/`、`state/`、磁盘路径与随机后缀 `_my82pucw`。

---

## 5. 环境事实与最新验证结果

* **本机环境**：Windows、Node `v24.12.0`、`opencode` `1.19.6`。
* **最新验证（`20126b9` 全部通过）**：
  * `G:\sfpm-opencode-studio\web`：`npm run build` → **exit 0**（2.28s）
  * `G:\sfpm-opencode-studio\server`：`npm test` → **exit 0（5/5 PASS）**，覆盖 COSMIC 引擎、需求文档/黑色模板样式继承/图表校验与嵌图、真实 OpenCode 1.19.6 全链路 E2E、边界用例与 `requiresUserConfirmation`、三大并发引擎、上传伪 `.docx`/损坏 `.xlsx` 预检、`/abort` 写入 `abort.flag`、会话改名/置顶/阶段徽标。

---

## 6. 后续可选扩展方向

1. **COSMIC 移动类型口径可配置（可选）**：当前按 COSMIC 国际标准由模型根据业务语义决定 2-4 个移动类型（查询类常为 `E+R+X` 3 条，办理类为 `E+R+W+X` 4 条）；如后续需要与原 Java 口径一致（强制每条功能过程拆齐 E/R/W/X 4 条），可改为默认硬约束或加开关。
2. **审图台支持直接编辑单张图表源码并保存**：免去细微错别字或删一条连线时重调大模型。
3. **运行态弹窗扩展**：展示按模型实时并发/排队数，以及一键将旧会话重复的 53MB `.opencode/node_modules` 替换为共享目录联接。
4. **多版本指标对比（v1 → v2）**：在「会话资产」弹窗中直观展示相邻版本的 CFP、功能过程数、章节数增减。

---

## 7. 新会话开场提示（可直接复制发给新窗口）

> 请先阅读 `G:\sfpm-opencode-studio\SESSION_HANDOFF_SUMMARY.md` 了解项目完整上下文。注意严格不要修改 `G:\sfpm8\sfpm8` 和 `G:\sfpm-master-sfpm` 目录，所有开发均在 `G:\sfpm-opencode-studio` 内进行，改动验证通过后默认直接提交并推送到 `origin/main`。读完后我们继续：[在这里写你的新需求]
