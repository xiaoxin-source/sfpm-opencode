# SFPM OpenCode Studio 会话交接总结（Session Handoff）

> 生成时间：2026-12-23  
> 用途：用于开启新会话时快速同步完整项目上下文、已交付能力、关键约束与后续待办。

---

## 1. 项目定位与硬性约束

* **项目转型结论**：完全脱离原 Java 工程，不依赖数据库与向量库，构建独立的对话式 **OpenCode 多 Agent 编排工作台**。
* **工作目录（新建独立项目）**：`G:\sfpm-opencode-studio`
* **只读边界（严禁修改）**：
  * `G:\sfpm8\sfpm8`（只读参考）
  * `G:\sfpm-master-sfpm\sfpm-master-sfpm\sfpm`（只读参考）
* **沟通格式提醒**：在回复正文中，**避免同一行出现两个半角波浪号**（应使用 `-` 或 `到`，如 `2-7 列`），防止前端 Markdown 渲染误判为删除线。

---

## 2. 系统架构与核心文件清单

```text
G:\sfpm-opencode-studio\
├── opencode-assets\                     # OpenCode 原生编排资产
│   ├── AGENTS.md                        # 全局协作与红线规范
│   ├── agents\                          # 7 个自定义 Agent
│   │   ├── sfpm-orchestrator.md         # 主总控 Agent（default_agent）
│   │   ├── cosmic-architect.md          # COSMIC 蓝图规划子 Agent
│   │   ├── cosmic-builder.md            # COSMIC 分批拆解子 Agent
│   │   ├── cosmic-reviewer.md           # COSMIC 审查修复子 Agent
│   │   ├── req-architect.md             # 需求文档蓝图规划子 Agent
│   │   ├── req-writer.md                # 需求文档分章撰写子 Agent
│   │   └── diagram-designer.md          # 架构图/UML 图设计子 Agent
│   └── skills\                          # 3 个按需加载领域 Skill
│       ├── cosmic-methodology\SKILL.md
│       ├── requirement-doc\SKILL.md
│       └── picture-general\SKILL.md
├── server\                              # Node.js + TypeScript 桥接服务 & MCP Server
│   └── src\
│       ├── types.ts                     # 统一类型定义（模型/Token/多产物/交互卡片）
│       ├── cosmic-engine.ts             # COSMIC 确定性引擎（检表/抽行/锁列/分批/校验/去重/修补/导出）
│       ├── cosmic-turbo.ts              # 千行大表高并发涡轮引擎（12-32路并发Worker池/紧凑管道符DSL/静态前缀缓存对齐/行级SHA-256增量缓存/单行自愈重试）
│       ├── diagram-engine.ts            # HTML 1280x720 校验、PlantUML/架构 JSON 离线 SVG 渲染、Edge/Chrome 高 DPI 截图
│       ├── reqdoc-picture-engine.ts     # 需求文档(.docx)解析/校验/插图导出、交互选项卡片、上下游血缘过期提醒
│       ├── mcp-cosmic-server.ts         # Stdio MCP Server（sfpm-suite，暴露 25 个确定性工具，含 cosmic_turbo_generate）
│       ├── store.ts                     # 无库 JSON 持久化 & 每会话独立工作区同步
│       ├── opencode-bridge.ts           # OpenCode 1.19.6 HTTP/SSE 桥接、多模型本地代理、Token 统计与模型连通性/工具调用探活
│       ├── server.ts & main.ts          # :3300 HTTP/SSE 服务 & 静态前端托管
├── web\                                 # Vue 3 + Vite 对话前端（开发 :5176，生产由 :3300 托管）
│   └── src\                             # App.vue, api.ts, diagram-svg.ts, style.css
├── pack-for-company.ps1                 # 公司电脑离线绿色版一键打包脚本
├── start-all.ps1 / start-prod.ps1       # 开发/生产启动脚本
├── 双击启动_公司部署版.bat                # 公司电脑双击启动入口
├── README.md                            # 使用说明
└── AGENT_ORCHESTRATION_GUIDE.md         # OpenCode 与多 Agent 编排底层原理复习手册
```

---

## 3. 已完成的核心功能

### 3.1 统一会话三大业务能力（支持单会话接力联动）
1. **COSMIC 功能点生成与多轮修订**：
   * 默认锁定官方 14 列模板中的第 `2-7` 列作为源列（`子系统 / 一级模块 / 二级模块 / 三级模块 / 功能用户 / 功能用户需求`），自动扩展生成第 `8-14` 列。
   * 大表由 OpenCode 主 Agent 自主决定拆分批次并调度子 Agent 隔离执行，通过黑板文件合并校验导出标准多 Sheet Excel。
   * 支持多轮自然语言反馈精准修补（Patch）与重新导出。
2. **需求规格文档生成（`.docx`，支持 Doc1 / Doc2）**：
   * 支持直接上传 Excel + Word 模板启动，也支持在已生成 COSMIC 的同一会话中直接接力（自动弹窗/选项卡片询问是否复用本会话 COSMIC 产物，缺失模板时主动提醒上传）。
3. **架构图 / 用例图 / 时序图生成与回插 Word**：
   * 支持内联预览、全屏审阅、无头 Edge/Chrome 高 DPI 截图并自动回插到需求文档 `.docx` 指定章节位置；具备上游改动导致下游过期提示（`staleDownstreamWarnings`）。

### 3.2 平台与体验能力
* **多模型配置与实时切换**：支持在页面配置多个 OpenAI 兼容模型，连通性测试包含「基础对话 + Function Calling（tools）双阶段探活」。
* **全链路实时 Token 统计（4 处展示）**：左侧会话列表徽章、全局总计、顶部明细分项弹窗、每条助手气泡底部明细栏，通过 SSE `event: usage` 实时推送（含 CJK 字符兜底估算）。
* **交互式选项卡片（Human-in-the-Loop）**：通过 `present_user_options` 工具在对话中渲染可点击选项卡片，用户点击后无缝唤醒主 Session 继续执行。

### 3.3 已完成的 10 项“非标用户输入”容错加固
1. **源列部分为空（如仅 2-5 列有值，6-7 列为空）**：非空列 100% 锁死防篡改，空列允许 AI 基于模块名补全。
2. **上传已含部分/全部 COSMIC 结果的 Excel**：自动识别并支持续跑/导入已有行。
3. **脏数据汇总行过滤**：自动过滤“合计/总计/示例”等非业务行并记录 `skippedDirtyRows`。
4. **0 行空表拦截 & 大于 50 行大表试跑确认**：防空跑、大表支持先试跑确认。
5. **无 Excel 纯文字建表**：支持用户直接打字描述需求，`createInputFromText` 落盘启动。
6. **非 `.xlsx/.docx` 上传引导**：上传 `.doc / .pdf / .csv` 时给出友好格式转换提示。
7. **同会话多 Excel 歧义澄清**：多个表格并存时主动发选项卡片让用户确认目标文件。
8. **模糊修改候选确认**：用户说“把那个查询改一下”匹配多行时先列候选确认再改。
9. **显式放行修改源列**：默认禁止篡改源列，仅当用户明确要求时通过 `allowEditSourceColumns` 放行。
10. **模型工具调用能力探活**：提前拦截不支持 Function Calling 的模型配置。

### 3.4 公司电脑离线部署打包
* 执行以下命令可生成免安装离线包 `G:\sfpm-opencode-studio-portable.zip`（自动剔除本机历史会话与 API Key）：
  ```powershell
  cd G:\sfpm-opencode-studio
  powershell -ExecutionPolicy Bypass -File .\pack-for-company.ps1 -IncludeOpenCodeExe -IncludeNodeExe
  ```

---

## 4. 环境事实与已验证结果

* **本机运行环境**：Windows、Node `v24.12.0`、Python `3.13.6`、`opencode` `1.19.6`（`G:\yonyouinode\node_cache\node_modules\opencode-ai\bin\opencode.exe`）。
* **OpenCode 1.19.6 关键 Schema 事实**：
  * `opencode.json` 使用顶层 `mcp.<serverName>`（不是 `mcp.servers`），工具暴露为 `<serverName>_<toolName>`。
  * Windows 删除会话目录前需先调 `POST /instance/dispose` 释放 MCP 子进程句柄，防止 `EPERM`。
* **最新测试结果（全部通过）**：
  * `G:\sfpm-opencode-studio\web`：`npm run build` → **exit 0**
  * `G:\sfpm-opencode-studio\server`：`npm test` → **exit 0（4/4 PASS）**，包含 COSMIC 引擎单测、需求文档与画图插图测试、真实 `opencode serve` 4 轮完整接力 E2E 测试、非标边界场景测试。

---

## 5. 待跟进事项 / 开放讨论点

1. **COSMIC 每行扩展条目数口径决策（尚未修改代码，待用户确认）**：
   * 用户对比了 OpenCode 生成表（377 行，按真实 COSMIC 语义生成 2/3/4/6 行，纯查询不强行加 `W`）与原 Java 程序生成表（412 行 = 103 x 4，机械固定每行 `E+R+W+X`）。
   * 如后续业务送审硬性要求“每条需求固定至少 4 行（强制凑 `E+R+W+X`）”，可在 `cosmic-methodology/SKILL.md` 与 `cosmic-engine.ts` 中新增可选开关控制，目前保持真实 COSMIC 语义未改动。
2. **后续升级方向（前期沟通预留）**：
   * 源列从默认 `2-7` 列升级为「用户未指定时由模型智能推断源列范围」。
3. **Agent 编排技术学习**：
   * 已沉淀完整复习文档 [AGENT_ORCHESTRATION_GUIDE.md](file:///G:/sfpm-opencode-studio/AGENT_ORCHESTRATION_GUIDE.md)；后续如用户需要，可继续带其手写 100 行纯代码 Mini-Agent 引擎或扩展新业务场景（如招标 PDF 风险审查）。

---

## 6. 新会话开场提示（可直接复制发给新会话）

> 请先阅读 `G:\sfpm-opencode-studio\SESSION_HANDOFF_SUMMARY.md` 了解项目完整上下文。注意严格不要修改 `G:\sfpm8\sfpm8` 和 `G:\sfpm-master-sfpm` 目录，所有开发均在 `G:\sfpm-opencode-studio` 内进行。读完后我们继续：[在这里写你的新需求]
