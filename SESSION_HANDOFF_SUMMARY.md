# SFPM OpenCode Studio 会话交接总结（Session Handoff）

> 更新时间：2026-12-25  
> 用途：开启新会话时快速同步完整项目上下文、已交付能力、关键约束、Git 仓库状态与后续待办。

---

## 1. 项目定位与硬性约束

* **工作目录（独立项目）**：`G:\sfpm-opencode-studio`
* **Git 远程仓库**：`https://github.com/xiaoxin-source/sfpm-opencode.git`（分支 `main`，本机 Windows Git 凭据已保存，可直接免密 `git push origin main`）
* **只读边界（严禁修改）**：
  * `G:\sfpm8\sfpm8`（只读参考）
  * `G:\sfpm-master-sfpm\sfpm-master-sfpm\sfpm`（只读参考）
* **沟通与写作提醒**：
  * 在回复正文中，**避免同一行出现两个半角波浪号**（应使用 `-` 或 `到`，如 `2-7 列`），防止前端 Markdown 渲染误判为删除线；
  * 对外汇报或写文档/PPT 时，**避免生造晦涩词汇**（不要写“涡轮并发”“防呆容错”“零数据库”等；后续项目可能接入数据库；汇报聚焦 OpenCode 调度、多 Agent 编排、MCP 工具调用与三大核心功能）。

---

## 2. 系统架构与核心文件清单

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
├── server\                              # Node.js + TypeScript 后端 & MCP 工具箱（10 个核心 .ts）
│   └── src\
│       ├── main.ts                      # 进程1：启动入口（监听 :3300）
│       ├── server.ts                    # 进程1：HTTP/SSE 总路由、静态托管、本地模型代理、1.2s 推并发进度
│       ├── store.ts                     # 进程1：本地 JSON 存储、每会话隔离目录与 opencode.json 生成
│       ├── opencode-bridge.ts           # 进程1：OpenCode :4096 通信桥梁、上游转发、Token 统计与双阶段探活
│       ├── types.ts                     # 公共：统一 TypeScript 数据结构（含气泡内联表单类型）
│       ├── mcp-cosmic-server.ts         # 进程3：Stdio MCP Server（sfpm-suite，共注册 27 个确定性工具）
│       ├── cosmic-engine.ts             # 进程3：COSMIC 基础引擎（13 工具 + 路径围栏 + 0-Token 校验）
│       ├── cosmic-turbo.ts              # 进程3：COSMIC 高并发批量生成引擎（1 工具 cosmic_turbo_generate）
│       ├── reqdoc-picture-engine.ts     # 进程3：需求文档 Word / 气泡点选表单 / 画图规划（13 工具）
│       └── diagram-engine.ts            # 进程3：1280x720 HTML 与 PlantUML 强校验、离线 SVG、无头浏览器截图
│   └── test\studio-e2e.test.ts          # 5 组全量自动化回归与真实 OpenCode E2E 测试
├── web\                                 # Vue 3 + Vite 对话前端（生产由 :3300 托管）
│   └── src\                             # App.vue（含需求文档与架构图双内联表单）, api.ts, diagram-svg.ts, style.css
├── .gitignore                           # 忽略 server/data/、node_modules/、dist/、bin/、*.zip、.env
├── start-prod.ps1                       # 自动重编前后端 + 停旧 :3300 + 拉起 :4096 与 :3300
├── 双击启动_公司部署版.bat                # 公司电脑双击启动入口（调用 start-prod.ps1）
├── pack-for-company.ps1                 # 公司电脑离线绿色版一键打包脚本
├── README.md                            # 使用说明
├── ARCHITECTURE_GUIDE.md                # 完整架构全景与小白友好原理手册（本会话新建）
├── AGENT_ORCHESTRATION_GUIDE.md         # OpenCode 与多 Agent 编排底层原理复习手册
├── SFPM_OpenCode_Studio_技术架构与功能介绍.pptx  # 10 页 16:9 汇报级 PPT（配 3 张实机高清前端截图）
└── SESSION_HANDOFF_SUMMARY.md           # 本文档
```

---

## 3. 本会话新增与升级的核心能力（2026-12-23 至 2026-12-25）

### 3.1 Git 双端同步与一键重编译启动
* 完成本地仓库初始化与 `.gitignore` 安全过滤，推送至 `https://github.com/xiaoxin-source/sfpm-opencode.git`。
* 升级 `start-prod.ps1`：每次 `git pull` 后双击 `双击启动_公司部署版.bat`，自动重编 `web/dist` 与 `server/dist`、自动结束旧 `:3300` 进程并启动最新版（同时兼容系统 `npm` 与仅带 `bin\node.exe` 的环境）。

### 3.2 COSMIC 大表高并发流式引擎（解决公司内网慢与超时问题）
* **触发策略**：`<= 15` 行走小表直出；`> 15` 行先派 `cosmic-architect` 建立全表统一标准数据组词典（`state/blueprint.json`），随后主控直调 1 次 `cosmic_turbo_generate`；超大表试跑确认阈值放宽至 `> 100` 行。
* **高并发流式与防超时设计（`server/src/cosmic-turbo.ts`）**：
  * 默认 **6 路 SSE 流式并发 × 8 行小批**（受纯需求字数上限 `maxBatchReqChars = 1000` 自动缩批保护），直连本地模型代理 `/llm-proxy/conv/<ID>/v1`（不携带 27 个 MCP 工具菜单，同时 100% 继承多模型热切换与 4 处实时 Token 统计）；
  * **45 秒静默断流熔断 + 超时自动对半拆批**（如 8 行自动拆成 `4 + 4` 并行重跑），彻底避免大包反复撞 180s 超时；
  * **两级紧凑管道符 DSL**：节省约 70% 输出 Token；**100% 静态 `system` 前缀**对齐 Prefix Cache；
  * **跨会话行级 SHA-256 内容指纹增量缓存**（`server/data/cache/cosmic_turbo_cache_v1.json`）：不绑定行号，表头插行导致行号平移时未改动行仍 0 Token 命中；用户说日常人话（如“重来/全部重新生成”）自动传 `bypassCache: true` 穿透缓存；
  * **0-Token 纯代码校验 + 异常行 1-3 行微批自愈 + 蓝图同义词自动归一化**；
  * `server.ts` 每 1.2 秒监听 `state/turbo_progress.json`，通过 SSE 实时原位刷新前端气泡轨迹进度条；`store.ts` 将 MCP 单次调用超时放宽至 30 分钟（`1800000ms`）。

### 3.3 需求规格说明书（Word `.docx`）精细化升级
* **按级独立生成开关**：`req_plan_sections` 支持 `generateLevels`（如 `[3]`、`[2, 3]`、`[1, 2, 3]`）、`levelGenerateHeaders` 与 `levelWordCounts`。
* **气泡内联可视化点选表单（`reqDocForm`）**：`ui_present_options` 支持 `includeReqDocConfigForm: true`，前端对话气泡内直接渲染 1/2/3+ 级标题下拉映射、各级独立开关与绿底摘要依据芯片、目标字数、末级展示列、模板上传与一键提交。
* **Word 排版与文风全面对齐高质量交付**：
  * 默认推荐依据列为 `功能用户需求`、展示列为 `功能过程`；
  * 单列展示自动去重排版为清爽的 `【功能过程】：1) 2) 3)` 编号列表（告别 16 页臃肿重复表格）；
  * 多列 Word 表格自动去重、开启 `cantSplit: true`（防跨页劈断单元格）、`tableHeader: true`（换页自动重复深蓝表头）与标题 `keepNext: true` 防孤行；
  * `req-writer.md` / `requirement-doc/SKILL.md` 规定 Doc1 默认以 `【功能描述】：` 开头，纯业务语言描述，禁止正文裸露 `(E)/(R)/(W)/(X)` 等 COSMIC 内部度量符号。

### 3.4 架构图 / UML 制图气泡内联点选表单（`diagramForm`）
* `ui_present_options` 新增 `includeDiagramConfigForm: true`，前端气泡渲染图种复选（系统功能架构图 / PlantUML 用例图 / 时序图）、架构图样式、切图模块列、角色列、最大张数、重点模块筛选词、以及自动嵌入 Word 开关（功能架构图默认 `TOP` 总体架构章置顶，可选 `CHAPTER` 按章内嵌；用例图/时序图自动按 `titlePath` 对齐章节）。

### 3.5 架构文档与 10 页汇报 PPT
* 新建小白友好完整架构手册 [ARCHITECTURE_GUIDE.md](file:///G:/sfpm-opencode-studio/ARCHITECTURE_GUIDE.md)。
* 生成并完成术语清洗的 10 页 16:9 汇报级 PPT [SFPM_OpenCode_Studio_技术架构与功能介绍.pptx](file:///G:/sfpm-opencode-studio/SFPM_OpenCode_Studio_技术架构与功能介绍.pptx)（内嵌 3 张 2x Retina 实机前端截图，聚焦 OpenCode 调度、多 Agent 编排与 MCP 工具调用）。

---

## 4. 环境事实与最新验证结果

* **本机环境**：Windows、Node `v24.12.0`、Python `3.13.6`（已装 `python-pptx 1.0.2` 与 `Pillow 11.3.0`）、`opencode` `1.19.6`。
* **最新测试结果（全部通过）**：
  * `G:\sfpm-opencode-studio\web`：`npm run build` → **exit 0**
  * `G:\sfpm-opencode-studio\server`：`npm test` → **exit 0（5/5 PASS）**，包含：
    1. COSMIC 引擎确定性工作流单测；
    2. 需求文档（含按级开关与气泡表单元数据）、图表校验、Word 嵌图与血缘过期测试；
    3. 真实 `opencode serve` 1.19.6 4 轮全链路接力 E2E 测试；
    4. 10 项复杂/不规范 Excel 边界场景测试；
    5. 高并发流式引擎（管道符 DSL、静态前缀一致性、故障自愈重试、行号平移增量缓存与本地代理 Token 记账）压测。

---

## 5. 后续待跟进 / 可选扩展方向

1. **数据库接入预留**：当前状态层通过 `store.ts` 统一封装在 `server/data/` 本地文件，后续如业务需要可平滑接入关系型数据库（MySQL / PostgreSQL / SQLite）。
2. **按子 Agent 岗位裁剪 MCP 工具白名单**：可在 `opencode.json` 中为 6 个子 Agent 按业务域裁剪工具列表，进一步降低子 Agent Token 消耗。
3. **COSMIC 固定至少 4 行口径开关**（前期预留，待业务送审需求确认）与 **源列智能推断**。
4. **公司电脑实测反馈优化**：拉取最新代码后在公司内网实测 6 路流式 × 8 行小批与气泡表单的实际耗时与效果，按需微调并发数或前端样式。

---

## 6. 新会话开场提示（可直接复制发给新会话）

> 请先阅读 `G:\sfpm-opencode-studio\SESSION_HANDOFF_SUMMARY.md` 了解项目完整上下文。注意严格不要修改 `G:\sfpm8\sfpm8` 和 `G:\sfpm-master-sfpm` 目录，所有开发均在 `G:\sfpm-opencode-studio` 内进行。读完后我们继续：[在这里写你的新需求]
