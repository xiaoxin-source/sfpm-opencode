# SFPM OpenCode Studio 架构全景与核心原理手册（小白友好版）

> 更新日期：2026-12-25  
> 说明：本文档将整套 **SFPM OpenCode Studio** 的前后端架构、3 个运行进程、10 个后端 `.ts` 源码、7 个 Agent、3 套 Skill、27 个 MCP 工具、数据隔离安全机制以及完整运行链路，用大白话配合图解一次性讲透。

---

## 1. 先懂 10 个核心“专有名词”（大白话对照表）

| 专有名词 | 大白话解释 | 在本项目里相当于什么 |
| :--- | :--- | :--- |
| **Token（词元）** | 大模型读写文字的“计费字数单位”（约 1 个汉字 ≈ 0.7 Token；发送的内容越多越费钱、越慢） | 模型看材料和写报告消耗的脑力与成本 |
| **OpenCode（`opencode.exe`）** | 开源官方编译好的现成可执行程序（常驻 `:4096` 端口），相当于 AI 智能体操作系统内核 | 工作室的**前台总调度引擎**（管对话循环、切角色、拉起工具、翻手册） |
| **Agent（智能体）** | 底层其实是**同一个大模型**（如 `deepseek-v4-flash`），给它换不同的“岗位说明书”（**System Prompt**），它就扮演不同专家 | 7 个戴不同工牌的专家（1 个总控 + 6 个专业子 Agent） |
| **Skill（技能手册）** | 放在书架上的行业规范 Markdown 文档，平时只占 3 行书名目录，干对应活时才按需翻开看（**按需懒加载**） | 书架上的 **3 本专业 SOP 手册**（COSMIC / 需求文档 / 画图） |
| **MCP（模型工具协议）** | 让只会吐文字的大模型能“动手操作电脑”的标准插口（通过 Stdio 标准输入输出管道通信） | 办公室里的 **27 台标准化确定性机器**（读写 Excel/Word、校验、并发、截图） |
| **黑板文件（`state/` 目录）** | 每个对话窗口专属的本地文件夹，用来存大份中间数据（原始行、蓝图、结果、进度），各角色靠读写这里的 JSON 交接 | 项目组共用的**公共文件柜 / 大白板** |
| **SSE 长连接** | Server-Sent Events（服务器单向实时推送流），浏览器与后端保持一根不断开的“直播水管” | 实时把吐字、轨迹、Turbo 进度条、Token 跳字和下载卡片推到网页上 |
| **本地模型代理** | `:3300` 后端内置的 `/llm-proxy/conv/<会话ID>/v1` 转发网关 | 统一中转站（网页一键热切模型、隐藏真实 API Key、实时统计 4 处 Token） |
| **Prefix Cache（前缀缓存）** | 多次发给大模型的请求如果开头一模一样，大模型服务端直接复用算好的记忆 | Turbo 6 路并发时第 2 批及以后大幅省钱、提速 |
| **SHA-256 指纹缓存** | 给每行需求原文和蓝图算一个独一无二的“数字身份证” | 改表重传或断点续跑时，未改动行 **0 毫秒、0 Token** 秒命中复用 |

---

## 2. 后端总体架构全景（3 个进程 + 1 个无库目录 + 4 条数据流）

```mermaid
flowchart TB
    Browser["浏览器前端 (Vue 3，由 :3300 静态托管)"]

    subgraph P1["进程 1：Studio 网站后端 (Node.js :3300)"]
        Main["main.ts (启动点火开关)"]
        HTTP["server.ts (网页托管 / 上传预览 / SSE直播 / 本地模型代理)"]
        Store["store.ts (大管家：存JSON数据、建隔离工作区、生成 opencode.json)"]
        Bridge["opencode-bridge.ts (翻译桥梁：连 :4096 & 转发上游大模型计费)"]
        Main --> HTTP
        HTTP --> Store
        HTTP --> Bridge
    end

    subgraph P2["进程 2：OpenCode 调度引擎 (官方 opencode.exe serve :4096)"]
        Orch["主控 Agent: sfpm-orchestrator (default_agent)"]
        Subs["6 个专业子 Agent (上下文隔离，由 task 委派)"]
        Skills["3 套领域 Skill (按需懒加载规范书)"]
        Orch -- "task 派工单" --> Subs
        Orch -. "按需翻书" .-> Skills
        Subs -. "按需翻书" .-> Skills
    end

    subgraph P3["进程 3：MCP 工具箱子进程 (每会话 1 个，Stdio 管道)"]
        MCP["mcp-cosmic-server.ts (接待员：注册 27 个 MCP 工具)"]
        CE["cosmic-engine.ts (COSMIC基础车间：13个工具 + 路径围栏)"]
        CT["cosmic-turbo.ts (COSMIC涡轮车间：1个工具 cosmic_turbo_generate)"]
        RP["reqdoc-picture-engine.ts (文档与画图车间：13个工具)"]
        DE["diagram-engine.ts (制图校验与无头浏览器截图帮手)"]
        MCP --> CE
        MCP --> CT
        MCP --> RP
        CT --> CE
        RP --> DE
    end

    Disk["硬盘目录 server/data/ (零数据库)"]
    LLM["公司/公网真实大模型 API (如 deepseek-v4-flash)"]

    Browser <-->|"HTTP + SSE 实时流"| HTTP
    Bridge <-->|"HTTP + SSE"| P2
    P2 <-->|"Stdio JSON-RPC"| MCP
    Orch -. "所有 LLM 请求统一走本地代理" .-> HTTP
    Subs -. "所有 LLM 请求统一走本地代理" .-> HTTP
    CT -. "6路并发请求统一走本地代理" .-> HTTP
    Bridge <-->|"OpenAI 兼容接口"| LLM
    Store <--> Disk
    P3 <-->|"环境变量 + 路径围栏锁死当前会话目录"| Disk
```

### 3 个进程与 10 个后端 `.ts` 文件的精确对应关系

* **进程 1：Studio 网站后端（`:3300`，你双击脚本启动）**——跑着 **4 个 `.ts`**：
  1. `main.ts`：点火开关，启动 `server.ts` 监听 `127.0.0.1:3300`。
  2. `server.ts`：总前台，负责托管网页、接收上传、在线预览/下载、推 SSE 实时流（含每 1.2 秒读一次 Turbo 进度条）、挂载 `/llm-proxy` 本地模型代理。
  3. `store.ts`：本地大管家，读写 `conversations.json` / `models.json` / `settings.json`，在每次发消息前建好隔离工作区、同步 `AGENTS.md` 和 3 套 Skill、生成或刷新 `opencode.json`。
  4. `opencode-bridge.ts`：通信桥梁，一头连 `:4096` OpenCode 发消息收事件流，另一头把代理请求转发给真实大模型并实时统计 Token。
* **进程 2：OpenCode 调度引擎（`:4096`，由 `start-opencode-serve.ps1` 启动）**：
  * 运行官方编译好的 **`opencode.exe`**（不在 `server/src/` 里，便携版放根目录 `bin\opencode.exe`），负责驱动「思考 → 调工具 → 看结果 → 再思考」循环、切 Agent、按需翻 Skill、拉起和管理 MCP 进程。
* **进程 3：MCP 工具箱子进程（每会话独立 1 个，无端口，Stdio 管道）**——跑着 **5 个 `.ts`**：
  5. `mcp-cosmic-server.ts`：MCP 接待员，把下面 4 个引擎里的函数打包注册成 **27 个标准 MCP 工具**。
  6. `cosmic-engine.ts`：COSMIC 基础车间（实现 **13 个工具** + 路径围栏 + 0-Token 规则强校验）。
  7. `cosmic-turbo.ts`：COSMIC 高并发涡轮车间（实现 **1 个超级工具** `cosmic_turbo_generate`）。
  8. `reqdoc-picture-engine.ts`：需求文档 Word 与画图规划车间（实现 **13 个工具**，含气泡可视化点选表单）。
  9. `diagram-engine.ts`：幕后制图帮手（HTML 1280×720 与 PlantUML 强校验、离线 SVG、无头 Edge/Chrome 高清截图）。
* **公共类型图纸（1 个 `.ts`）**：
  10. `types.ts`：定义会话、模型、Token、COSMIC 行、需求章节、图表、气泡表单的数据结构，编译时供进程 1 和进程 3 共用。

---

## 3. 项目完整目录结构

```text
sfpm-opencode-studio/
├── opencode-assets/                      # 【AI 业务灵魂】提示词与规范（改完无需编译，下条消息自动生效）
│   ├── AGENTS.md                         # 全员通用底线规范（无具体角色身份）
│   ├── agents/                           # 7 个专家岗位说明书源码母版（会被 store.ts 读进 opencode.json）
│   │   ├── sfpm-orchestrator.md          # 主控总调度（mode: primary, default_agent）
│   │   ├── cosmic-architect.md           # COSMIC 全局标准数据组蓝图师
│   │   ├── cosmic-builder.md             # COSMIC 小表/单批精拆工程师
│   │   ├── cosmic-reviewer.md            # COSMIC 跨模块去重质检官
│   │   ├── req-architect.md              # 需求文档全书角色与术语架构师
│   │   ├── req-writer.md                 # 需求文档分章撰写工程师
│   │   └── diagram-designer.md           # 架构图/UML 制图设计师
│   └── skills/                           # 3 套按需懒加载的专业 SOP 手册
│       ├── cosmic-methodology/SKILL.md   # COSMIC 14 列模板与 E/R/W/X 规范
│       ├── requirement-doc/SKILL.md      # 需求规格说明书 Doc1/Doc2 纯业务撰写规范
│       └── picture-general/SKILL.md      # 1280x720 HTML 与 PlantUML 制图规范
│
├── server/                               # 【Node.js + TypeScript 后端与 MCP 工具箱】
│   ├── src/                              # 上述 10 个核心 .ts 源码
│   ├── test/studio-e2e.test.ts           # 5 组全自动回归与真实 OpenCode E2E 测试
│   ├── dist/                             # (Git忽略) tsc 编译产物 .js
│   └── data/                             # (Git忽略) 零数据库本地持久化目录
│       ├── settings.json / models.json / conversations.json
│       ├── cache/cosmic_turbo_cache_v1.json  # 跨会话行级 SHA-256 增量缓存
│       └── workspaces/conv_<会话ID>/     # 每会话独立隔离沙箱
│           ├── opencode.json             # 本会话专属总控配置文件（store.ts 生成）
│           ├── AGENTS.md                 # 同步拷贝的全局底线
│           ├── .opencode/skills/         # 同步拷贝的 3 套 Skill 手册
│           ├── uploads/                  # 用户上传的原始 Excel 与 Word 模板（只读）
│           ├── state/                    # 公共黑板文件（input_rows / outline / blueprint / cosmic_rows / turbo_progress 等）
│           └── outputs/                  # 导出的各版本 Excel / Word / 架构图集
│
├── web/                                  # 【Vue 3 + Vite 对话前端】
│   ├── src/
│   │   ├── main.ts                       # 前端启动入口
│   │   ├── App.vue                       # 主界面（会话、气泡对话、轨迹、需求/画图内联点选表单、在线审图）
│   │   ├── api.ts                        # HTTP/SSE 客户端与前端类型定义
│   │   ├── diagram-svg.ts                # 浏览器离线 PlantUML / 架构 JSON 转 SVG 渲染器
│   │   └── style.css                     # 全局样式与气泡内联表单样式
│   └── dist/                             # (Git忽略) vite build 静态产物，由 :3300 托管
│
├── 双击启动_公司部署版.bat                # 公司电脑双击启动入口（调 start-prod.ps1）
├── start-prod.ps1                        # 自动重新编译前后端 + 关闭旧 :3300 + 拉起 :4096 与 :3300
├── pack-for-company.ps1                  # 离线绿色版 zip 打包脚本（自动剔除个人历史与 API Key）
└── ARCHITECTURE_GUIDE.md                 # 本文档
```

---

## 4. `opencode.json`、7 个 Agent、3 套 Skill 与权限隔离

### 4.1 `opencode.json` 是谁创建的？什么时候创建？管什么？
* **谁创建**：`:3300` 后端的 `store.ts`（`prepareWorkspace` 函数）。
* **何时创建与刷新**：每会话**发第 1 条消息时**首次生成在 `workspaces/<会话ID>/opencode.json`；**以后每次发消息前自动比对**，若你在网页增删了模型或改了 `opencode-assets/` 下的 `.md`，会自动覆写刷新并通知 OpenCode 重载。
* **管 4 大块配置**：
  1. `default_agent`：设为 `"sfpm-orchestrator"`（默认由主控接单）。
  2. `provider` + `model`：把模型通道 `baseURL` 指向本地代理 `http://127.0.0.1:3300/llm-proxy/conv/<会话ID>/v1`。
  3. `mcp`：注册本地进程 `sfpm-suite`，通过环境变量注入 `SFPM_WORKSPACE_DIR`、`SFPM_LLM_PROXY_BASE_URL`、`SFPM_DATA_DIR`，超时设为 30 分钟（`1800000ms`）。
  4. `agent`：写入 7 个专家的 4 个属性：
     * `mode`：职级（主控为 `"primary"`，6 个子专家为 `"subagent"`）；
     * `description`：一句话职称（OpenCode 自动将其拼进 `task` 工具说明给主控看）；
     * `prompt`：从 `opencode-assets/agents/*.md` 读进来的完整岗位说明书；
     * `tools`：门禁权限卡（**全员明文 `write: false, edit: false, bash: false`**，6 个子 Agent 额外 **`task: false`** 禁止套娃）。

### 4.2 主控被叫醒时，脑子里装着哪 5 样东西？
1. **全局底线**：`AGENTS.md`；
2. **自己的岗位说明书**：`sfpm-orchestrator.md`；
3. **3 套 Skill 的极简书名目录**：仅 3 行名称+简介（约 60 Token，不含正文）；
4. **工具与派工清单（`tools` 参数）**：内置只读工具 `read` / `skill` / `task`（含 6 个子 Agent 名字与简介）+ **27 个 `sfpm-suite` MCP 工具完整菜单**；
5. **对话历史与你的最新指令**（含刚上传文件的相对路径）。

### 4.3 为什么把 Skill 从 Agent 提示词里拆出来？
* **Agent 管“流程与分工”**（短，每个岗位不同）；**Skill 管“共享业务标准”**（长，多岗位共用）。
* 比如 `cosmic-methodology` 被 4 个 COSMIC 相关角色共用：拆成 Skill 后**只改 1 处全员生效**，且今天画架构图时完全不加载 COSMIC 和 Word 规范书，省下几千 Token。
* 改完 `opencode-assets/skills/*/SKILL.md` 后，**下次发消息自动覆写同步到对应会话**（无需重新编译重启）。

### 4.4 7 个 Agent 不是每次全出动，而是按需上场
* **COSMIC 小表（`<= 15` 行）**：主控直拆或派 1 次 `cosmic-builder`；
* **COSMIC 中大表（`> 15` 行）**：主控 → 派 1 次 `cosmic-architect` 建全局蓝图 → 主控直调 1 次 `cosmic_turbo_generate` 涡轮并发池完成（`cosmic-reviewer` 按需用于深度查重）；
* **需求文档（`> 5` 节）**：主控 → 派 1 次 `req-architect` → 分批派 `req-writer`；
* **架构图 / UML 图**：主控 → 派 `diagram-designer`（多图可并行）。

---

## 5. 27 个 MCP 工具总览（`13 + 1 + 13 = 27`）与防串数据双锁

### 5.1 27 个工具与 4 个引擎的对应关系
* **全局资产与交互表单（2 个，位于 `reqdoc-picture-engine.ts`）**：`workspace_list_assets`、`ui_present_options`（支持自动注入真实表头渲染「需求文档 / 架构图气泡内联点选表单」）。
* **COSMIC 基础引擎（13 个，位于 `cosmic-engine.ts`）**：`excel_inspect`、`excel_extract_rows`、`cosmic_create_from_text`、`cosmic_import_existing`、`cosmic_save_blueprint`、`cosmic_split_batches`、`cosmic_save_rows`、`cosmic_merge_batches`、`cosmic_validate`、`cosmic_find_duplicates`、`cosmic_query_rows`、`cosmic_patch_rows`、`excel_export_cosmic`。
* **COSMIC 涡轮并发引擎（1 个，位于 `cosmic-turbo.ts`）**：`cosmic_turbo_generate`。
* **需求文档 Word 引擎（7 个，位于 `reqdoc-picture-engine.ts`）**：`req_inspect_and_recommend`、`req_plan_sections`（支持按级独立开关与分级字数/依据列）、`req_save_blueprint`、`req_save_sections`、`req_validate`、`req_query_sections`、`req_export_docx`（单列自动去重编号列表 / 多列防跨页劈行重复表头表格 / 自动高清嵌图）。
* **架构与 UML 画图引擎（4 个，位于 `reqdoc-picture-engine.ts` + 幕后 `diagram-engine.ts`）**：`pic_plan_tasks`、`pic_save_diagram`、`pic_query_diagrams`、`pic_publish_bundle`。

### 5.2 防串数据双锁（为什么绝不会读到别的窗口文件？）
1. **环境变量硬绑定**：OpenCode 为每个会话拉起独立的 1 个 MCP 子进程，传入 `SFPM_WORKSPACE_DIR`。其余 **19 个不接受路径参数的工具** 全部把文件名硬编码拼在 `workspaceDir` 下，模型连输入路径的入口都没有。
2. **路径围栏校验**：所有 **8 个接受 `excelPath` / `templatePath` 参数的工具** 都会经过 `resolveSafeWorkspacePath` / `resolveSafePath`——把模型传入路径解析成真实绝对路径后，若不以当前会话 `root` 开头（例如传入 `../conv_other/uploads/a.xlsx` 或 `C:\xxx`），直接抛错拒绝！

---

## 6. 实战慢镜头回放：新建窗口 → 上传 44 行 Excel → 生成 COSMIC

1. **上传落盘（0 Token）**：网页上传 `东软行业网关.xlsx` 到 `workspaces/<会话ID>/uploads/`。
2. **组装工作区与建立 SSE**：点击发送 → `server.ts` 建立 SSE 长连接 → `store.prepareWorkspace` 生成 `opencode.json` 与同步资产 → 拉起 `:4096` OpenCode 与本会话专属 MCP 进程。
3. **主控探查锁列**：`sfpm-orchestrator` 调 `excel_inspect` 确认 44 行（中表 `> 15` 行）→ 调 `excel_extract_rows` 展开合并单元格并锁死第 2-7 列，写入 `state/input_rows.json` 与目录骨架 `state/outline.json`。
4. **派蓝图师建全表词典**：主控调 `task(subagent_type="cosmic-architect")` → OpenCode 开干净隔离的子 Session → 蓝图师读 `outline.json`、定好全表统一标准数据组词表与禁用同义词、调 `cosmic_save_blueprint` 写入 `state/blueprint.json` → 回一句短汇报后子 Session 销毁。
5. **主控直调 1 次 `cosmic_turbo_generate` 涡轮并发生产**：
   * 自动读取 `state/blueprint.json` 拼入静态前缀并参与缓存指纹；
   * 查跨会话 `SHA-256` 行级增量缓存（改表重传或行号平移，未改行 0 Token 秒命中）；
   * 按 `8` 行小批（受纯需求 `1000` 字上限自动缩批保护）切成 6 批，开启 **6 路 SSE 流式并发**直连本地代理 `/llm-proxy/conv/<会话ID>/v1`（**不带 27 个工具菜单**、**静态前缀命中 Prefix Cache**、**紧凑管道符 DSL 省 70% 输出**）；
   * 45 秒静默断流熔断 + **超时自动对半拆批** + **100% 纯代码 0-Token 铁面质检** + 仅对出错行微批自愈重试 + 蓝图同义词 0-Token 自动归一化；
   * 强制用客户原始 2-7 列覆盖锁死落盘 `state/cosmic_rows.json`，并跑全表 `validateCosmic` 确认 `PASS`；
   * 期间 `server.ts` 每 1.2 秒读 `state/turbo_progress.json` 通过 SSE 向网页推实时进度条，同时代理实时推 4 处 Token 跳字。
6. **导出与弹出下载卡片**：主控调 `excel_export_cosmic` 保留原多 Sheet 样式导出 `outputs/COSMIC_xxx_v1.xlsx` → OpenCode 通过事件流通知 `:3300` 该工具已完成 → `server.ts` 立刻通过 SSE 推送绿色下载卡片到网页（可继续一键点选气泡表单接力生成 Word 需求文档和架构图）。

---

## 7. 高频核心问答速查（FAQ）

* **Q1：是每个会话一个 MCP，还是每个 Agent 一个 MCP？**
  答：**每个会话共享 1 个 MCP 进程**，会话内所有 7 个 Agent 共用这 1 个进程；删除会话时先关闭该进程再删目录。
* **Q2：为什么不专门再加一个子 Agent 来启动 `cosmic_turbo_generate`？**
  答：启动 Turbo 只是“按一下开关”，多套一层子 Agent 传话会白烧几千 Token 工具菜单税和多跑 2 轮对话，没有额外智能收益；只有需要独立思考和隔离上下文的岗位才设子 Agent。
* **Q3：0-Token 铁面质检（`validateCosmic`）是调大模型检查的吗？**
  答：**不是，100% 纯 TypeScript 代码检查**（几毫秒、0 费用），逐行核对零漏行、原文未篡改、7 列非空、`E/R/W/X` 合法、每过程含 `E` 且 `>= 2` 条子过程、无完全重复行。
* **Q4：6 个子 Agent 对主控来说是什么？**
  答：对主控大模型而言，调子 Agent 就是调内置的 `task` 工具——区别在于普通 MCP 工具背后跑的是死代码，而 `task` 背后跑的是另一个拥有干净上下文的 AI 大模型。
* **Q5：本地改完代码后，公司电脑怎么同步？**
  答：本机 `git push` → 公司电脑 `git pull` → 双击 `双击启动_公司部署版.bat`（自动重新编译前后端、停掉旧 `:3300` 进程并启动最新版）。
