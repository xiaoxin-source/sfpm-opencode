# SFPM × OpenCode · 全链路智能度量与需求工程对话工作台 (Suite v2)

基于 **OpenCode 原生多智能体编排** 的软件度量与需求工程对话应用，采用轻量本地持久化（后续可扩展接入数据库）。在同一对话会话中完整支持 **三大核心任务独立执行与跨阶段衔接**。

## 核心特性
1. **三大核心能力 + 两种灵活会话流**：
   - **单点直达**：直接发指令做 COSMIC 功能点拆分、生成需求规格说明书（Word `.docx`）或绘制系统功能架构图/用例图/时序图。若缺少 Excel 或 Word 模板，智能体会主动拦截提醒，并在探查表头后弹出**免打字可点击的「智能推荐配置卡片」**与用户确认生成字段、文档模式（`Doc1` / `Doc2`）或画图范围。
   - **同会话全链路接力**：先完成 **COSMIC 生成（及多轮意见修改）** ➔ 一键接力基于会话内最新 COSMIC 表生成 **需求规格说明书 Word** ➔ 继续绘制 **架构图 / PlantUML 用例图 / 时序图**（气泡内直接可视化在线审图与自然语言改图）➔ 一键将确认图表**高清嵌入对应章节**导出《含图终版需求规格说明书.docx》。
   - **上下游变更联动**：若中途回头修改了上游 COSMIC 表产生新版本，自动检测下游需求文档与图表版本过期并提醒一键同步刷新。
2. **OpenCode 原生 7 智能体 + 3 技能 + 27 个 MCP 工具编排**：
   - **项目交付主控 Agent**：`sfpm-orchestrator`（资产盘点、缺件提醒、槽位参数确认、跨分队任务调度）
   - **COSMIC 度量分队**：`cosmic-architect` + `cosmic-builder` + `cosmic-reviewer`（`cosmic-methodology` Skill，默认 100% 锁定第 2-7 列客户原文）
   - **需求文档撰写分队**：`req-architect` + `req-writer`（`requirement-doc` Skill，支持 `Doc1` 综述+明细表 / `Doc2` 规约要素强校验及单章节局部改稿）
   - **架构与 UML 制图分队**：`diagram-designer`（`picture-general` Skill，支持 1280×720 HTML 防溢出架构图、4 层 JSON 架构图、PlantUML 离线 SVG 用例图与时序图）
   - **本地 MCP Server（`sfpm-suite`）**：提供 27 个确定性工具。
3. **多模型切换与实时 Token 四维统计**：
   - 支持配置/切换多个 OpenAI 兼容模型；实时统计每个对话、每轮回复及全局累计的输入/输出/缓存命中 Token 与调用次数。

## 启动与打包到公司电脑
- **本机开发启动**：`.\start-all.ps1`（访问 `http://127.0.0.1:5176`）
- **公司精简双击启动**：双击 `双击启动_公司部署版.bat`（访问 `http://127.0.0.1:3300`）
- **一键打离线便携包带去公司**：
  ```powershell
  .\pack-for-company.ps1 -IncludeOpenCodeExe -IncludeNodeExe
  ```
