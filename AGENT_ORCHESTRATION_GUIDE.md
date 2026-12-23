# OpenCode 与多 Agent 编排底层原理解析（复习手册）

> 本文以 `sfpm-opencode-studio` 为活教材，系统梳理现代 Coding Agent（OpenCode / Claude Code 等）与 Multi-Agent 编排的通用底层工程原理。框架会迭代，但以下原理长期通用。

---

## 一、单 Agent 是怎么“活起来”的？（ReAct / Tool-Use 循环）

### 核心认知
* **大模型（LLM）本身是无状态的纯函数**：它远在云端或 API 服务器里，只有“大脑和嘴”，没有手脚，看不到本机文件，也不能自己执行代码。
* **引擎 / 宿主程序（如 `opencode.exe`）才是“带手脚的执行官”**：所谓 Agent，本质是在大模型外面套了一层 **`while` 循环引擎**。

### 运行流程
```text
用户发消息：“帮我把这个 Excel 做 COSMIC 拆分”
   │
   ▼
while (true) {
  1. 引擎打包请求发给 LLM (/v1/chat/completions)：
     - System Prompt（人设、规则、SOP）
     - Tools 清单（所有可调用工具的名称、描述、参数 JSON Schema）
     - Messages[]（到目前为止的全部对话与工具返回记录）

  2. 看 LLM 返回的 finish_reason：
     ├─ "tool_calls"（大脑吐出一段 JSON：请帮我调 X 工具，参数是 Y）
     │    👉 引擎在本地真正执行该工具，拿到 JSON 结果
     │    👉 将结果包装成 role: "tool"（带对应 tool_call_id）追加进 Messages[]
     │    👉 进入下一轮 while 循环！
     │
     └─ "stop"（大脑给出最终自然语言回复）
          👉 跳出 while 循环，把回复展示给用户，会话进入 idle 休眠态
}
```

> **划重点**：大模型从来没有真正执行过工具，它只负责“吐出固定格式的 JSON 指令”；真正干活、管循环、记历史的是宿主引擎（OpenCode）。

---

## 二、MCP 是什么？OpenCode 和 MCP 是什么关系？

### 1. MCP（Model Context Protocol）的本质
可以把 MCP 理解成 **AI 世界的 USB-C 接口标准**，底层是 **JSON-RPC 2.0** 协议，用来把“编排大脑（Agent 框架）”与“业务手脚（工具代码）”彻底解耦。

* **启动握手（工具发现）**：OpenCode 拉起 MCP Server，发 `{"method": "tools/list"}`，拿到 24 个工具的说明书（名称 + 描述 + 参数 Schema），加上前缀（如 `sfpm-suite_excel_inspect`）塞进大模型的 `Tools 清单`。
* **运行调用（工具执行）**：大模型要求调 `sfpm-suite_excel_inspect` 时，OpenCode 只当“调度员/传话筒”，发 `{"method": "tools/call", "params": {...}}` 给 MCP Server；**真正解析 Excel、校验数据、生成 Word/图表的代码全部由 MCP Server 执行**，干完把结果 JSON 吐回给 OpenCode。

*(注：大模型看到的工具清单 = OpenCode 内置通用工具 `read / task / skill` + MCP Server 提供的业务工具。)*

### 2. TypeScript（TS）与跨语言特性
* **TypeScript = 带强类型检查的 JavaScript**（类似精简版 Java，有 `interface`、类型标注、编译期检查），编译后运行在 Node.js（类似 JVM 运行时）上。
* **MCP 协议完全跨语言**：只要遵守 JSON-RPC 规范，用 Java、Python、Go 写的 MCP Server，OpenCode 一样能无缝接入。

### 3. 进程全家福与两种部署模式
OpenCode 和 MCP Server 是操作系统里**两个完全独立的进程**：

```text
[浏览器 Vue 前端]
       │ HTTP / SSE
       ▼
[进程 1：Studio 桥接后端 (Node.js)]       <── 托管页面、文件上传、多模型代理、Token 统计
       │ HTTP / SSE (端口 4096)
       ▼
[进程 2：OpenCode 引擎 (opencode.exe)]    <── 跑 Agent while 循环、管 Session、调大模型
       │ 本地标准输入输出管道 (stdin / stdout，不占端口)
       ▼
[进程 3：MCP Server (Node.js 子进程)]     <── 执行 24 个确定性业务工具
```

| 对比维度 | 模式 A：每会话独立进程（Local Stdio，本项目采用） | 模式 B：全局共用常驻服务（Remote HTTP/SSE，多用户版） |
| :--- | :--- | :--- |
| **进程数量** | 1 个 OpenCode 主进程 + 每个活跃会话 1 个专属 MCP 子进程 | 全公司所有会话共用 1 个（或集群）MCP Server 进程 |
| **隔离机制** | 物理工作区目录隔离（`conv_A/` 与 `conv_B/` 互不可见） | 通过参数/Header 传 `workspaceId / userId` 做多租户隔离 |
| **内存与清理** | 每个 Node 子进程约 40-60MB；删会话时 `dispose` 释放进程 | 适合几百人高并发的统一线上平台 |
| **上层编排改动** | 无需修改（Agent / Prompt / Skill 逻辑完全一致） | 无需修改 |

---

## 三、多 Agent 之间到底是怎么“互相干活”的？

### 1. 为什么要拆成多个 Agent？
单 Agent 干复杂长任务会撞上 3 堵墙：
1. **上下文腐烂（Context Rot）**：上百行数据和日志把窗口塞爆，Attention 被稀释，模型开始忘规则、胡说八道。
2. **角色冲突**：既当运动员（发散生成）又当裁判（严格挑错），容易护短。
3. **权限失控**：执行专员不应拥有随意派活套娃或执行危险命令的权限。

### 2. 父子 Agent 的真实运转机制（像“主函数调用子函数”）
在 OpenCode 里，**“召唤子 Agent”本身就是一个内置工具 `task`**。

```text
【父 Session】主 Agent (sfpm-orchestrator)
  发起普通 tool_call：task(subagent_type="cosmic-builder", prompt="处理 batch_01.json")
  │
  ▼ ═══════════ OpenCode 引擎拦截 task 工具 ═══════════
  1. 新建隔离的子 Session（全新的空白 Messages[]，父会话几万字历史完全隔离）
  2. 切换大脑与权限：
     - System Prompt 换成 cosmic-builder.md
     - 第一道锁（可见性裁剪）：发给子 Agent 的 tools[] 直接剔除 bash / task 等禁用工具
     - 第二道锁（运行时拦截）：执行前校验 permission 权限表，deny 直接驳回
  3. 为子 Session 跑一套独立的 while 循环（中间调用多次工具全在子 Session 内消化）
  4. 结果压缩回传：子 Session 结束后，仅把最后一句精简总结作为 role: "tool" 返回给父 Session
  ▼
【父 Session】主 Agent 上下文只多了一句简短总结，继续下一轮 while 循环！
```

### 3. 并发调用 vs 串行接力
* **并行派发（Parallel Tool Calls）**：主 Agent 一轮里同时吐出 5 个 `task` 调用（`call_1` 到 `call_5`） → 引擎并发拉起 5 个子 Session → **主 Agent 暂停等待（Barrier）**，直到 5 个全部跑完 → 引擎将 5 份总结贴上对应 `tool_call_id` 一次性喂回主 Agent，唤醒下一轮循环。
* **串行接力（子 1 → 子 2 → 子 3）**：
  * **子 Agent 1 的结果不会自动带给子 Agent 2**（上下文天然隔离）。
  * 需要主 Agent 主动交接：短结论直接写进派给子 2 的 `prompt`；**大块数据写进黑板文件，主 Agent 只把文件路径传给子 2**。

### 4. Session 的生命周期（运行态 vs 存储态）
把 Agent 理解成一份“档案袋（`System Prompt + Messages[]`）”：
* **子 Agent Session**：
  * **运行态**：跑完 `while` 循环、返回总结后立刻结束（进入 `idle`），不再占算力/Token。
  * **存储态**：完整记录与 `parentID` 持久留存本地，方便审计排错。
  * **默认新开 vs 唤醒续跑**：默认每次派新活都开**全新空白子 Session**（失忆新分身，不串味）；若传入旧子 Agent 的 `session_id`，引擎会把该子 Agent 原来的历史加载出来接着返工。
* **主 Agent Session**：
  * 生命周期 = 前端一条会话的生命周期。每次回复完进入 `idle`（0 消耗），下次发消息时读取历史继续跑（多轮记忆）；只有在前端删除会话并释放实例时才彻底销毁。

---

## 四、黑板模式与全局总纲（解决大数据与跨块失忆）

### 1. 黑板模式（Blackboard Pattern）
* **铁律**：父子 Agent 之间**只传文件路径/指针，不传大块 JSON 原文**。
* 所有中间产物和最终结果落在工作区磁盘（如 `state/batches_in/`、`state/cosmic_rows.json`），由确定性 MCP 工具读写和校验。
* 收益：**零搬运幻觉（原始列代码锁死）+ 天然并发安全 + 断点续传 + 上下游无缝接力**。

### 2. 全局总纲模式（Blueprint / Shared Context Anchor）
分治并行（把 200 页 PDF 或 500 行 Excel 切成 10 份）会带来一个隐藏大坑：**“跨块失忆 / 前后口径打架”**（比如第 6 块看不到第 1 块写着总预算 300 万，或者不同批次把同一个角色叫成不同名字）。

* **解法**：在派发子 Agent 前，先提炼一份几百字的**全局总纲**写入黑板（如 `state/blueprint.json` 或 `state/tender_overview.json`，包含总预算、工期、统一术语表、标准角色名）。
* 每个子 Agent 领任务时都读：**`全局总纲（极省 Token） + 自己负责的那一小块`**。
* 这就是处理超长文档/大表格最经典的 **Map-Reduce + 共享蓝图模式**。

---

## 五、Skill 机制（渐进式披露 Progressive Disclosure）

* 如果把所有领域的几万字规范全塞进主 System Prompt，每次打招呼都要烧巨量 Token，且规则互相干扰。
* **Skill 原理**：启动时只把每个 Skill 的「名称 + 一句话触发说明」放进目录；只有当 Agent 判断进入某个专业领域（如 COSMIC / 需求文档 / 画图）时，才按需调用 `skill` 工具加载对应的 `SKILL.md` 全文。
* **本质**：“脑子里只记目录，干活时再翻那一页手册”；同时实现**业务规则与代码解耦**（改规范只需改 Markdown，不动代码）。

---

## 六、生产级实战 5 大进阶心法（Harness Engineering）

### 1. Token 滚雪球、缓存与压缩
* 每轮循环都要重发历史 `Messages[]`，因此越聊越贵。
* **Prompt Caching（前缀缓存）**：不要在会话中途频繁变动 System Prompt 或工具清单，以命中厂商前缀缓存（输入费用可大幅降低）。
* **Compaction（自动摘要压缩）**：上下文接近上限时，引擎自动将早期冗长对话与大 JSON 压缩成简短前情提要继续运行。

### 2. SSE 事件流实时“直播”
Agent 单次任务可能耗时数分钟，不能用普通同步 HTTP 等待。OpenCode 通过 `GET /event`（SSE 单向推送流）实时广播 `message.part.delta`（吐字）、`tool`（工具进度）、`subtask`（子 Agent 状态）、`usage`（Token）和 `session.idle`，后端桥接层转推给前端实现实时可视化。

### 3. Human-in-the-Loop（人机协同中断与续跑）
不是让代码 `while` 循环卡在半空死等用户点击，而是：**主动调工具发选项卡片 → 正常结束本轮循环进入 `idle` → 用户任意时间点按钮后，作为一条新的 `user` 消息唤醒主 Session 接着干**。

### 4. 校验器自愈闭环（Self-Correction）
大模型是概率预测机，Prompt 写得再严厉也会有 2%-5% 的遗漏概率（Lost in the Middle）。
* **正确姿势**：**Prompt 指方向，确定性 MCP 工具守底线**。
* 当子 Agent 提交的数据不合规时，MCP 工具直接拒绝保存并返回**精准到行号和字段的报错信息**，喂回给子 Agent 的下一轮 `while` 循环，模型 99% 会自动修正并重提。

### 5. 业界 4 种编排范式与选型边界
| 编排范式 | 核心特点 | 典型代表 |
| :--- | :--- | :--- |
| **Workflow / DAG 状态机** | 节点连线写死，极稳但不够灵活 | Dify、n8n、LangGraph 静态图 |
| **Orchestrator-Workers（总控-专员）** | **本项目模式**：主 Agent 动态派单，子 Agent 隔离执行 | OpenCode、Claude Code |
| **Evaluator-Optimizer（生成-评审）** | 生成者写 → 评审者挑错打回 → 重写 | `cosmic-builder` + `cosmic-reviewer` |
| **Swarm / Handoff（平级交接）** | 无中心总控，Agent 之间直接移交控制权 | OpenAI Swarm |

* **选型铁律**：
  * **机械确定活（拆文件、查库、算统计、格式校验）** → 写确定性代码 / MCP 工具，绝不浪费子 Agent。
  * **开放不确定活（非标输入、动态分支、语义理解、多轮协商修改）** → 用 Multi-Agent 编排。

---

## 七、实战案例复盘：招标文件 PDF 风险审查架构设计

```text
用户上传 tender.pdf
   │
   ▼
[主 Agent：总控]
   ├─ 1. 调 MCP: pdf_inspect（检测页数、目录、是否加密/纯图扫描件）
   ├─ 2. 调 MCP: pdf_split_chunks（确定性切片，落盘为带真实页码的 state/chunks/chunk_01..N.json）
   ├─ 3. 提取目录与前附表 -> 调 MCP 写黑板 state/tender_overview.json（总预算/工期/资质/★号红线）
   ├─ 4. 并行派发 N 个 [子 Agent：风险审查专员]（按需加载 skills/tender-risk-audit/SKILL.md）
   │      └─ 读取 (全局总纲 + 自己的 chunk_i.json) -> 调 MCP: risk_save_chunk 校验落盘（强制绑定真实页码）
   ├─ 5. 调 MCP: risk_merge_and_export（确定性去重、分级排序、导出《应答清单 Excel/Word》）
   └─ 6. 返回汇总结论与下载卡片给用户
```

---

## 八、本项目源码精读路线 & 打包速查

### 推荐精读顺序（4 个核心文件）
1. **总控大脑规则**：`opencode-assets/agents/sfpm-orchestrator.md`
2. **专员隔离与约束**：`opencode-assets/agents/cosmic-builder.md`
3. **24 个确定性 MCP 工具注册与实现**：`server/src/mcp-cosmic-server.ts`
4. **HTTP + SSE 事件监听、多模型转发与 Token 统计**：`server/src/opencode-bridge.ts`

### 离线绿色版一键打包命令
```powershell
cd G:\sfpm-opencode-studio

# 推荐：内置 opencode.exe + node.exe，公司电脑解压双击即可运行
powershell -ExecutionPolicy Bypass -File .\pack-for-company.ps1 -IncludeOpenCodeExe -IncludeNodeExe
```
