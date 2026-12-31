# SFPM OpenCode Studio 会话交接总结（Session Handoff）

> 更新时间：2026-12-31（09:45）  
> 最新基线提交：`01bae43`（本次交接文档更新后同步推送至 `origin/main`）  
> 用途：开启新会话时快速同步完整项目上下文、已交付能力、选型决策结论、关键约束、文件结构与后续演进路线。

---

## 1. 项目定位与硬性约束

* **工作目录（独立项目）**：`G:\sfpm-opencode-studio`
* **Git 远程仓库**：`https://github.com/xiaoxin-source/sfpm-opencode.git`（分支 `main`，Windows 凭据已保存）
* **默认提交约定**：**每次代码/文档改动编译并验证通过后，默认直接 `git commit` 并 `git push origin main`**，无需再次询问是否提交。
* **只读边界（严禁修改）**：
  * `G:\sfpm8\sfpm8`（只读参考）
  * `G:\sfpm-master-sfpm\sfpm-master-sfpm\sfpm`（只读参考）
  * `G:\对比`（只读对比样本）
* **产品核心定位**：保留 OpenCode 多智能体编排与自然语言修订的自由度，同时默认输出质量对齐并超越原 Java 程序基线。
* **沟通与对外展示规范**：
  * 回复正文中**避免同一行出现两个半角波浪号**（用 `-` 或 `到`，如 `2-7 列`），防止 Markdown 误渲染为删除线；
  * 工具命名、文档、前端文案及 PPT 中**禁止使用生造晦涩词**，使用平实专业表述；
  * **严禁向用户暴露内部路径或存储细节**：前端用户消息、表单、产物卡片及大模型回复正文中，不得暴露 `uploads/`、`outputs/`、`state/`、磁盘绝对路径、上传随机后缀（如 `_my82pucw`）或内部参数 JSON。

---

## 2. 系统架构与核心文件清单

```text
G:\sfpm-opencode-studio\
├── opencode-assets\                     # OpenCode 原生编排资产（改完下条消息自动生效，无需重编）
│   ├── AGENTS.md                        # 全局协作与底线规范（含禁止暴露内部路径红线）
│   ├── agents\                          # 7 个自定义 Agent（1 主控 + 6 隔离上下文子 Agent）
│   │   ├── sfpm-orchestrator.md         # 主总控 Agent（default_agent, mode: primary）
│   │   ├── cosmic-architect.md          # COSMIC 全局标准数据组蓝图师（子业务域隔离 + 6-10 属性）
│   │   ├── cosmic-builder.md            # COSMIC 小表/单批精细拆解师
│   │   ├── cosmic-reviewer.md           # COSMIC 跨模块质检去重官
│   │   ├── req-architect.md             # 需求文档全书角色与术语架构师
│   │   ├── req-writer.md                # 需求文档分章撰写工程师（纯业务文风）
│   │   └── diagram-designer.md          # 架构图/UML 制图设计师（UML 2.5 纯业务短语）
│   └── skills\                          # 3 套按需懒加载领域 Skill
│       ├── cosmic-methodology\SKILL.md
│       ├── requirement-doc\SKILL.md
│       └── picture-general\SKILL.md
├── server\                              # Node.js + TypeScript 后端 & MCP 工具箱
│   └── src\
│       ├── main.ts                      # 进程1：启动入口（监听 :3300 + 进程级异常兜底保护）
│       ├── server.ts                    # 进程1：HTTP/SSE 总路由、Skill CRUD/上传安全扫描/AI 草案/导出 API、显式选技能对话透传、静态托管、模型代理、上传内容预检、abort.flag 写入
│       ├── store.ts                     # 进程1：原子落盘存储、会话置顶/改名、opencode.json 生成、SkillManager 集成与工作区热同步、.opencode 公共依赖种子与目录联接预置
│       ├── skill-manager.ts             # 进程1：WorkBuddy 风格技能注册中心（内置保护、8 套推荐技能库、自定义/导入 CRUD、安全扫描、ZIP 导入导出、.opencode/skills 热同步）
│       ├── opencode-bridge.ts           # 进程1：OpenCode :4096 通信桥梁、按模型分桶并发限流队列、SSE 用户角色分片隔离与提示词脱敏（防系统提示回显）、流式中断安全收口、Token 统计与探活
│       ├── docx-template-cloner.ts      # 工具模块：零依赖原生 .docx 模板原包克隆（100% 保留 styles.xml/outlineLvl/theme/页眉页脚）
│       ├── zip-builder.ts               # 工具模块：UTF-8 标准 ZIP 构造器（测试与技能包导出用）
│       ├── types.ts                     # 公共：统一 TypeScript 数据结构（含 Skill 元数据与消息级 selectedSkills）
│       ├── mcp-cosmic-server.ts         # 进程3：Stdio MCP Server（sfpm-suite，共注册 29 个确定性工具）
│       ├── cosmic-engine.ts             # 进程3：COSMIC 基础引擎（预检、校验、清理幽灵尾行、居中合并、日期命名导出）
│       ├── cosmic-batch.ts              # 进程3：COSMIC 并发批量引擎（默认 full-erwx 四步口径/可切 semantic、同模块防撞名、v2 缓存）
│       ├── reqdoc-picture-engine.ts     # 进程3：需求文档 Word（原包克隆 + 可选起始标题级 1/2/3/自动编号/大标题 + 紧凑章节顺序）& 画图规划发布
│       ├── reqdoc-batch.ts              # 进程3：需求文档并发批量撰写引擎（180s/60s 推理适配、reasoning_content 进度、350ms 急停）
│       ├── diagram-engine.ts            # 进程3：1280×720 HTML 清洗与校验、标准 UML 2.5 时序图与用例图离线 SVG 渲染、4 路缓存截图
│       └── diagram-batch.ts             # 进程3：架构图/UML 并发批量生成引擎（180s 默认 / 架构图 300s、UML 2.5 规范、350ms 急停）
│   └── test\studio-e2e.test.ts          # 6 组全量自动化回归与真实 OpenCode 1.19.6 E2E 测试（含 Skill 技能库全生命周期测试）
├── web\                                 # Vue 3 + Vite 对话前端（标准企业级前端工程规范：Vue Router + Composables + 分层 API/Types + 分域 CSS + vue-tsc + ESLint + Prettier + Vitest）
│   ├── eslint.config.js                 # ESLint 9 Flat Config（Vue 3 + TypeScript + Prettier）
│   ├── .prettierrc.json                 # 代码格式化统一规范
│   ├── vitest.config.ts                 # Vitest 前端单元测试配置
│   └── src\
│       ├── router\index.ts              # Vue Router 4（/chat/:id、/skills，支持浏览器刷新直达与前进后退）
│       ├── types\                       # 按领域拆分的 TypeScript 类型定义（models.ts / chat.ts / skills.ts / index.ts）
│       ├── api\                         # 分层 HTTP/SSE 客户端（client.ts / models.ts / chat.ts / skills.ts / index.ts；api.ts 保留兼容重导出）
│       ├── composables\                 # 领域状态与业务逻辑（useChatWorkspace.ts / useWorkspacePane.ts / useToast.ts）
│       ├── styles\                      # 分域样式体系（tokens.css / layout.css / chat.css / skills.css / workspace-pane.css / index.css）
│       ├── utils\formatters.ts          # 公共纯函数（Markdown 渲染、文件名清洗、中文消息时间/Token/字节格式化、剪贴板复制）
│       ├── __tests__\                   # Vitest 单元测试（formatters.test.ts / diagram-svg.test.ts / useToast.test.ts）
│       ├── components\SvgIcon.vue       # 零依赖 1.7px 线宽单色 SVG 图标库（全站零 Emoji）
│       ├── components\ToastHost.vue     # 全局非阻塞 Toast 通知栈（全站替换原生 alert）
│       ├── components\StudioSidebar.vue # 左侧单行会话栏（已精简去掉鸡肋搜索框）、置顶/内联改名、工作台导航入口（技能库/后续专家与连接器）与底栏状态
│       ├── components\ChatTopbar.vue    # 极简顶栏（侧栏切换、可编辑会话标题、Token 明细/产物区开关/模型设置入口）
│       ├── components\ChatWelcomeStage.vue # 首屏居中欢迎态与三大业务入口卡 + 示例 Excel 入口
│       ├── components\ChatMessageList.vue  # 消息流、消息时间戳、执行步骤折叠轨迹、双层批量进度条、错误横幅与底部操作栏
│       ├── components\OptionConfigCard.vue # 交互确认卡片容器（装配内联表单与快捷操作按钮）
│       ├── components\ReqDocConfigForm.vue # 需求规格说明书内联可视化配置表单（模板/模式/层级开关/排版项）
│       ├── components\DiagramConfigForm.vue # 架构图与 UML 制图内联配置表单（三图种/字段/嵌入位置）
│       ├── components\ArtifactCards.vue # COSMIC Excel / 需求 Word / 架构与 UML 审图台（含筛选分页与源码切换）产物卡
│       ├── components\ChatComposer.vue  # 悬浮输入栏（快捷指令条、拖拽上传、/ 快捷技能与指令浮层、+ 级联技能菜单与胶囊标签、自定义模型菜单）
│       ├── components\WorkspaceSplitPane.vue # 类 OpenWork 右侧可收起/拖宽/全宽分屏产物区（文档预览「真实文档 / 结构化修订」双视图、自适应审图台、资产台账）
│       ├── components\DocxNativePreview.vue # 基于 docx-preview 的纯前端离线真实 Word (.docx) 排版预览（懒加载分包、自适应/100% 缩放）
│       ├── components\ExcelNativePreview.vue # 基于 @vue-office/excel 的纯前端离线真实 Excel (.xlsx) 工作簿预览（懒加载分包、多 Sheet 与合并单元格）
│       ├── components\ModelConfigModal.vue # 模型 CRUD、连通性检测与 OpenCode 地址配置弹窗
│       ├── components\RuntimeModal.vue  # OpenCode 运行态、Agents/MCP/Skills 拓扑巡检弹窗
│       ├── components\TokenUsageModal.vue # 本对话 Token KPI 与逐轮消耗明细弹窗
│       ├── components\SkillsWorkspace.vue  # WorkBuddy 风格全页技能库（已安装 + 推荐市场 + 搜索分类筛选 + 添加技能下拉）
│       ├── components\SkillDetailModal.vue # 技能详情预览、手动/AI 自然语言创建编辑、ZIP/MD 拖拽上传与安全检查弹窗
│       ├── App.vue                      # 极简顶层布局壳（从 4,197 行精简至 ~380 行，路由与 Composables 驱动）
│       ├── env.d.ts                     # Vite + Vue 单文件组件类型声明
│       └── diagram-svg.ts               # 浏览器端离线 UML 2.5 时序图 / 用例图 / 架构 JSON 转 SVG 渲染器
├── start-prod.ps1                       # 逐项核对 package.json 缺失依赖自动补装（离线便携包自动复用预编译 dist）+ 重编前后端 + 停旧 :3300 + 拉起 :4096 与 :3300
├── 双击启动_公司部署版.bat                # 公司电脑双击启动入口（调用 start-prod.ps1）
├── pack-for-company.ps1                 # 公司电脑离线绿色版打包脚本（自动携带 opencode-deps-seed）
├── ARCHITECTURE_GUIDE.md                # 完整架构全景与原理手册
├── AGENT_ORCHESTRATION_GUIDE.md         # OpenCode 与多 Agent 编排底层原理复习手册
├── SFPM_OpenCode_Studio_技术架构与功能介绍.pptx  # 19 页 16:9 技术架构与功能汇报 PPT（方案 A 四幕结构）
├── UI选型与演进方案对比评估报告.md       # 给项目经理汇报的 OpenWork / opencode web / 自研 Web 对比与演进方案
└── SESSION_HANDOFF_SUMMARY.md           # 本文档
```

---

## 3. 核心基线能力（2026-12-29 之前已交付）

* 三大核心链路（COSMIC Excel / 需求规格说明书 Word / 架构图与 UML）支持同会话接力与单点独立执行，内置 6 路 SSE 并发批量引擎、双层流式进度条、思考模型（`reasoning_content`）超时与进度适配、以及 `abort.flag` 350ms 即时急停。
* 按 `upstreamUrl|modelId` 独立分桶限流（默认同模型 12 路互不阻塞）、多会话读-合并-原子写缓存、上传瞬间内容预检（拦截伪 `.docx`、损坏表、0 行空表）与 `requiresUserConfirmation` 特殊表强制确认。
* `.opencode` 公共依赖目录联接共享（`<1ms`、0 联网、省 53MB/会话）与 `90s` 冷启动超时，文件统一按「原文件名 + YYYYMMDD」日期命名，`hiddenContext` 隐私隔离零暴露内部路径。

---

## 4. 近期核心交付汇总（2026-12-29 至 2026-12-31，`649c40e` 至 `01bae43`）

### 4.1 深度对比原 Java 基线并完成三大引擎质量对齐（`8f4862c`）
* **对比背景**：逐项对比 `G:\对比\opencode` 与 `G:\对比\原java程序` 在同一输入下的 COSMIC Excel、Word 需求文档（`requirement-doc (7).docx` 模板）与 17 张设计图，补齐全部基线差距同时保持 OpenCode 编排自由度：
* **COSMIC 引擎**：
  * [cosmic-engine.ts](file:///G:/sfpm-opencode-studio/server/src/cosmic-engine.ts)：导出前截断 `ws._rows` 彻底清理尾部空白幽灵行（实测从 4,330 行/120KB 瘦身至 113 行/18.4KB），并居中对齐合并后的层级列；
  * [cosmic-batch.ts](file:///G:/sfpm-opencode-studio/server/src/cosmic-batch.ts)：新增 `movementMode: 'full-erwx' | 'semantic'`（默认 `'full-erwx'`，每功能过程拆齐 `E+R+W+X` 4 CFP，可对话切换语义模式），升级行缓存键 `v: 2`，数据属性扩充至 6-10 个具象字段，子业务域数据组严格隔离防串味，新增确定性 `disambiguateSameModuleFunctionalProcesses` 同模块防撞名。
* **Word 需求文档引擎**：
  * 新增 [docx-template-cloner.ts](file:///G:/sfpm-opencode-studio/server/src/docx-template-cloner.ts)：零依赖实现原生 `.docx` 模板原包克隆（`buildDocxFromNativeTemplate`），100% 保留原模板 `styles.xml`（含 `<w:outlineLvl>` 导航窗格/自动目录）、`theme1.xml`、页边距与页眉页脚；内置模板同步补齐 `ensureDocxHeadingOutlineLevels`；
  * 需求表单与后端新增「起始标题级（1/2/3 级起步）」、「标题自动编号（1 / 1.1）」、「顶部文档大标题」三项自由排版开关；
  * 章节内排版顺序固化为：**标题 → `【功能描述】` → `【用例图】` → `【时序图】` → `【功能过程】`**；采用简洁图题（`【功能架构图】`/`【用例图】`/`【时序图】`），置顶架构图不额外制造顶层假 `Heading 1`。
* **架构图与用例图引擎**：
  * [diagram-engine.ts](file:///G:/sfpm-opencode-studio/server/src/diagram-engine.ts) / [diagram-svg.ts](file:///G:/sfpm-opencode-studio/web/src/diagram-svg.ts)：支持词边界换行（防止 `CMPP30` 等英文标识符被劈断）、HTML 自动 `sanitizeHtmlNoEmoji` 清洗防截图乱码方块、嵌入 Word 时自动隐藏 PNG 内部重复标题、用例图按功能过程 1:1 映射。

### 4.2 标准 UML 2.5 时序图全面升级（`cc1c9a7`）
* 全面升级 [diagram-engine.ts](file:///G:/sfpm-opencode-studio/server/src/diagram-engine.ts) 与 [diagram-svg.ts](file:///G:/sfpm-opencode-studio/web/src/diagram-svg.ts)（PNG 缓存键升至 `v4|`）：
  * 标准 3D 圆柱体 `database`（顶/底双镜像）；
  * `activate` / `deactivate`（及 `++`/`--`）白色激活条，消息箭头精准贴靠激活条左右边缘；
  * `alt` / `else` / `opt` / `loop` / `par` / `group`...`end` 标准五边形折角组合片段外框与虚线 `else` 分隔；
  * 经典商务单色风格、实心三角同步箭头、加粗数字步骤序号、最右侧自调用防裁切右留白（`rightExtra`）；
  * 提示词与 Skill（[diagram-batch.ts](file:///G:/sfpm-opencode-studio/server/src/diagram-batch.ts)、[picture-general/SKILL.md](file:///G:/sfpm-opencode-studio/opencode-assets/skills/picture-general/SKILL.md)、[diagram-designer.md](file:///G:/sfpm-opencode-studio/opencode-assets/agents/diagram-designer.md)）统一采用纯业务动宾短语，严禁夹杂 `E/R/W/X` 字母。

### 4.3 前端视觉全面“去 AI 味”重构：Antigravity / Claude 极简浅色工作台（`3bcd66e` / `09d7696`）
* **全站零 Emoji，统一线性 SVG 图标**：新增零依赖 [SvgIcon.vue](file:///G:/sfpm-opencode-studio/web/src/components/SvgIcon.vue)（1.7px 线宽单色图标），彻底替换 [App.vue](file:///G:/sfpm-opencode-studio/web/src/App.vue) 中的全部系统 Emoji。
* **浅色一体配色与单行侧栏**：[style.css](file:///G:/sfpm-opencode-studio/web/src/style.css) 移除深黑蓝侧栏与亮蓝/蓝紫渐变，改为浅暖灰侧栏（`#f5f5f4`）+ 纯白文档画布（`#ffffff`）+ 炭黑主按钮（`#18181b`）；会话列表压缩为单行标题 + 阶段微圆点 + 相对时间（悬停才显现置顶/改名/删除按钮），配 5px 透明轨道圆角极细滚条（并用 `@supports not selector(::-webkit-scrollbar)` 兼容 Chromium 121+ 与 Firefox）。
* **顶栏减负 + 取消对话气泡套娃 + 悬浮复合输入栏**：
  * 顶栏压缩至 `50px`（侧栏切换、可编辑标题、精简 Token 入口、资产入口、设置）；
  * 助手回复去掉外层卡片与阴影直接平铺文档画布，用户消息改为浅暖灰圆角块（`#f2f2ef`）；
  * 底部升级为居中悬浮圆角输入盒，内置附件上传、**自定义上拉模型选择器**（替换原生 `<select>`，底部附“管理与配置模型…”入口）与圆形炭黑发送/停止钮；
  * 首屏欢迎态精简为居中标题 + 3 张轻量业务入口卡 + 示例 Excel 快捷入口；全部弹窗、内联配置表单与产物卡同步切换为统一暖灰单色风格，原有功能 100% 保留。

### 4.4 汇报 PPT 全量同步与方案 A 四幕逻辑重排（`649c40e` / `ad5fbef` / `8eb189e` / `075a48d`）
* [SFPM_OpenCode_Studio_技术架构与功能介绍.pptx](file:///G:/sfpm-opencode-studio/SFPM_OpenCode_Studio_技术架构与功能介绍.pptx) 完成三轮同步与结构重排：
  * 全部 3 张实机界面图已替换为 **2 倍 Retina 渲染的新版极简浅色工作台截图**（COSMIC 交付卡 / 需求文档内联表单与 Word 卡 / 1280×720 架构图审图台）；
  * 按 **方案 A（四幕闭环，零超前引用）** 重排全 19 页顺序并同步章号（`01`-`18`）、页码（`1 / 19`-`19 / 19`）与前后衔接导语：
    1. **P1–P4**：封面 → 架构演进 → 为什么选择 OpenCode → 运行时总体架构；
    2. **P5–P9**：`opencode.json` 核心总装配清单（顺手修复右侧 JSON 框底部溢出）→ 7 个多 Agent 协作 → Agent 提示词设计 → 3 套 Skill 规范书 → 29 个 MCP 工具矩阵；
    3. **P10–P13**：OpenCode 集成协议（REST+SSE）→ 主控感知与单轮请求解剖 → 44 行 COSMIC 6 轮 ReAct 演练 → 大表 8 块 vs 3 块性能破局；
    4. **P14–P19**：三大核心功能实机展示 → 平台工程保障 → 源码工程地图（原 P5 后置作研发导航）→ 混合架构范式压轴总结。
  * 已通过 PowerPoint COM 导出全部修改与关键过渡页 PNG 目视验收通过。

### 4.5 前端架构选型调研、OpenWork / `opencode web` 实测与汇报文档（`06490b4`）
* **调研目标**：评估后续引入类 **腾讯 WorkBuddy** 平台能力（MCP 连接器、Skill 技能库、单兵专家与专家团队、分屏工作区、企业用户权限认证）时，应选择基于 OpenWork 二次开发、`opencode web` 还是在现有自研 Web UI 上继续演进。
* **本机实测与关键事实**：
  * 实机下载安装 **OpenWork `v0.18.84` 公开开源版**（避开 `winget` 默认指向的需强制登录 `cloud` 版本），实测安装包 **367.3 MB**、安装后占用磁盘 **1,112.8 MB（约 1.1 GB）**，Electron 多进程桌面端；
  * 核实 OpenWork 授权边界：MIT 免费版无多用户与权限管理；用户管理、RBAC、SSO/SCIM 全部在 `ee/`（OpenWork Den，Source-Available 协议，全公司超过 5 人生产使用需采购商业订阅，且原生偏向 Okta/Entra 等海外身份源）；
  * 在空白临时目录拉起并实机预览了本机自带的 **`opencode web`（v1.19.6）**，确认其偏向程序员 AI 编程网页 IDE（代码 Diff/文件树/配置驱动），不适合直接面向业务人员或承载 SFPM 垂直表单与审图台（临时预览服务已关闭）。
* **最终选型结论与交付**：
  * 形成面向项目经理的完整评估文档 [UI选型与演进方案对比评估报告.md](file:///G:/sfpm-opencode-studio/UI选型与演进方案对比评估报告.md)；
  * 明确推荐**坚持现有自研 Web 工作台底座 + 按 4 阶段吸收 WorkBuddy 平台化能力与 OpenWork 分屏交互**，同时保持底层 Skill 与 MCP 资产与 OpenCode 生态标准兼容。

### 4.6 WorkBuddy 风格 Skill 技能库与对话 `+` 级联选技能全链路落地（`aea800a` / `2ed0f16`）
* **后端技能注册中心与 OpenCode 热同步（[skill-manager.ts](file:///G:/sfpm-opencode-studio/server/src/skill-manager.ts)、[store.ts](file:///G:/sfpm-opencode-studio/server/src/store.ts)、[server.ts](file:///G:/sfpm-opencode-studio/server/src/server.ts)）**：
  * 抽离原硬编码的 3 个内置技能，构建持久化技能注册表（内置 3 套核心 SFPM 技能受保护不可删、可启停或一键复制为自定义副本；新增 8 套面向软件工程与办公协作的离线精选推荐技能：接口规格契约、测试大纲与边界用例、数据库模型、标书合规评审、需求变更影响评估、等保安全清单、项目评审纪要、研发项目周报）；
  * 完整开放 10 个 Skill REST API：`GET /api/skills`、详情、创建/更新、启停 `PATCH`、卸载 `DELETE`、复制副本、推荐一键安装、`.zip`/`SKILL.md` 上传解析与静态安全扫描（已消除反引号内 `<script>` 文档规则误报）、`.zip` 导出、以及调用当前配置大模型的 `POST /api/skills/ai-draft` 自然语言生成 `SKILL.md` 草案；
  * `prepareWorkspace` 动态将「已启用」技能同步至工作区并清理停用/卸载旧目录，按内容指纹计算 `configChanged` 自动触发 OpenCode 实例热重载；同步更新 [AGENTS.md](file:///G:/sfpm-opencode-studio/opencode-assets/AGENTS.md) 与 [sfpm-orchestrator.md](file:///G:/sfpm-opencode-studio/opencode-assets/agents/sfpm-orchestrator.md) 引导主控加载已启用技能。
* **WorkBuddy 风格全页技能库 UI（[SkillsWorkspace.vue](file:///G:/sfpm-opencode-studio/web/src/components/SkillsWorkspace.vue)、[SkillDetailModal.vue](file:///G:/sfpm-opencode-studio/web/src/components/SkillDetailModal.vue)）**：
  * 左侧边栏「新建会话」下方新增「技能库」导航入口（带实时启用数徽标），切入上下分层的技能中心：上半区「已安装技能」（开关启停、详情、试用、编辑/复制、导出 `.zip`、卸载），下半区「推荐技能库」（预览规范 + `+ 安装` 一键装配）；
  * 顶部支持搜索、分类筛选、`仅看已启用` 与 `+ 添加技能` 下拉菜单（AI 自然语言创建 / 手动编写 / 上传 `.zip` 或 `SKILL.md` 含安全检查）。
* **对话框 `+` 级联技能选择器与胶囊显式调用（[App.vue](file:///G:/sfpm-opencode-studio/web/src/App.vue)、[style.css](file:///G:/sfpm-opencode-studio/web/src/style.css)）**：
  * 输入框左下角升级为 WorkBuddy 同款 `+`/`×` 级联菜单（`添加文件 >` + `技能 >`，为后续挂载「专家」「连接器」留好自然位置），悬停/点击「技能」在右侧展开带搜索框的技能面板（柔色首字母徽标 + 技能名 + 单行说明 + 底部「管理技能」入口）；
  * 点选技能后在输入框顶部生成圆角技能胶囊（如 `COSMIC 功能点度量规范 ×`，支持多选、点 `×` 或空框退格移除；从技能库点「试用」也会同步挂载该胶囊）；
  * 发送消息时透传 `selectedSkillSlugs` 并持久化到用户消息的 `selectedSkills`（聊天气泡同步展示胶囊），后端隐式向主控注入优先加载对应 `skill` 标识的指令，零内部路径暴露。

### 4.7 前端企业级规范化重构、`/` 技能浮层、右侧分屏原生 Office 预览与 SSE 防泄漏修复（`af383ee` 至 `01bae43`）
* **前端模块化拆分与全面工程规范化（`af383ee` / `b6404bf` / `12bd147`）**：
  * 将原 4,197 行巨型单文件 `App.vue` 彻底拆分为 18+ 个高内聚组件、3 个领域 Composables（[useChatWorkspace.ts](file:///G:/sfpm-opencode-studio/web/src/composables/useChatWorkspace.ts)、[useWorkspacePane.ts](file:///G:/sfpm-opencode-studio/web/src/composables/useWorkspacePane.ts)、[useToast.ts](file:///G:/sfpm-opencode-studio/web/src/composables/useToast.ts)）、分层 `src/types/` 与 `src/api/`、以及 6 个分域 CSS（`src/styles/{tokens,layout,chat,skills,workspace-pane,index}.css`，移除旧 `style.css`），[App.vue](file:///G:/sfpm-opencode-studio/web/src/App.vue) 精简至 **380 行**纯布局壳；
  * 接入 **Vue Router 4**（`/chat/:id`、`/skills`，配合后端 SPA Fallback 支持 `F5` 刷新直达与浏览器前进后退）；新增全局非阻塞 [ToastHost.vue](file:///G:/sfpm-opencode-studio/web/src/components/ToastHost.vue) 替换全站原生 `alert()`；移除侧边栏冗余会话搜索框；
  * 补齐标准质量门禁：`vue-tsc --noEmit`（模板级全量类型检查）、ESLint 9 Flat Config + Prettier、Vitest 单元测试（3 组 9 用例，覆盖 `formatters`、`diagram-svg`、`useToast`），统一入口 `npm run check`。
* **输入框 `/` 快捷调用技能与指令浮层 & 消息时间戳（`e355b9d` / `79ea870`）**：
  * 在 [ChatComposer.vue](file:///G:/sfpm-opencode-studio/web/src/components/ChatComposer.vue) 实现 WorkBuddy 同款 `/` 浮层：列出「技能 (N)」与「指令 (4)」（`/skills`、`/new`、`/assets`、`/model`），支持实时模糊检索、常用技能本地持久化置顶、`↑`/`↓`/`Enter`/`Tab`/`Esc` 键盘操作，选中自动清除 `/关键词` 并挂载为技能胶囊；
  * 在 [ChatMessageList.vue](file:///G:/sfpm-opencode-studio/web/src/components/ChatMessageList.vue) 为所有用户消息与助手回复底部加上中文时间戳（如 `12月30日 16:39`，跨年带年份，悬停显示精确到秒的完整时间）。
* **类 OpenWork 右侧分屏产物区与原生 Word/Excel 真实预览（`49d4b75` / `fea6c41`）**：
  * 新增 [WorkspaceSplitPane.vue](file:///G:/sfpm-opencode-studio/web/src/components/WorkspaceSplitPane.vue) 替代原遮挡对话区的 3 个弹窗，实现「左聊右看」可收起/拖宽（带 iframe 拖拽保护与宽度持久化）/一键全宽（`Esc` 还原）的三栏工作台，包含「文档预览 / 审图台 / 资产台账」三标签页，支持流式产出自动刷新与会话切换自动联动；
  * 「文档预览」支持 **`真实文档` / `结构化修订`** 双视图切换：默认「真实文档」通过懒加载分包的 [DocxNativePreview.vue](file:///G:/sfpm-opencode-studio/web/src/components/DocxNativePreview.vue)（`docx-preview` + `jszip`，A4 纸张/模板页眉页脚/嵌入图/自适应宽度）与 [ExcelNativePreview.vue](file:///G:/sfpm-opencode-studio/web/src/components/ExcelNativePreview.vue)（`@vue-office/excel`，多 Sheet/合并单元格/原始底色列宽）渲染真实二进制文件；切到「结构化修订」保留关键词筛选与冻结「改行」/「修改本节」按钮一键回填左侧对话框。
* **启动脚本依赖检查升级 & OpenCode SSE 内部提示防泄漏修复（`d9fe046` / `01bae43`）**：
  * [start-prod.ps1](file:///G:/sfpm-opencode-studio/start-prod.ps1) 新增 `Get-MissingPackages`，逐项核对 `web` 与 `server` 的 `package.json` 依赖，拉代码新增依赖后双击自动 `npm install`，离线便携包则自动降级复用预编译 `dist`；
  * 修复 [opencode-bridge.ts](file:///G:/sfpm-opencode-studio/server/src/opencode-bridge.ts) 中 OpenCode SSE 把 `role: 'user'` 文本分片误拼入助手回复正文导致 `[系统提示：用户在本轮对话上传了以下文件...]` 泄漏的问题：新增 `message.updated` 角色跟踪、`isUserOrIgnoredPart` 过滤、`stripInjectedSystemBlocks` 兜底清洗及 `sanitizeTracePreview` 执行步骤路径脱敏，并在真实 OpenCode 1.19.6 E2E 中新增回归断言。

---

## 5. 环境事实与最新验证结果

* **本机环境**：Windows、Node `v24.12.0`、`opencode` `1.19.6`、Microsoft Edge、PowerPoint（支持 Python `win32com.client` COM 导出验证）；另已安装 OpenWork `v0.18.84` 公开版供对照体验（`C:\Users\85119\AppData\Local\Programs\@openworkdesktop\OpenWork.exe`，安装包在 `Downloads\openwork-win-x64-0.18.84.exe`，随时可卸载）。
* **最新验证结果**：
  * `G:\sfpm-opencode-studio\web`：`npm run check` → **exit 0**（`vue-tsc --noEmit` 0 错误、`eslint .` 0 错误 0 警告、`vitest run` **3 文件 9/9 PASS**、`vite build` 103 modules 懒加载分包正常），并经无头 Edge 实机验证 `/chat/:id` 与 `/skills` 路由及 `F5` 硬刷新、`/` 技能浮层、右侧分屏、真实 `.docx`/`.xlsx` 原生渲染与消息时间戳均 0 报错通过；
  * `G:\sfpm-opencode-studio\server`：`npm test` → **exit 0（6/6 PASS）**（含真实 OpenCode 1.19.6 SSE 防内部提示泄漏断言、Skill 技能库全生命周期测试）；
  * `start-prod.ps1` 已通过 PowerShell 5.1 语法与依赖检查实测，PPT 与选型文档均已完成校验并推送至 `origin/main`。

---

## 6. 后续演进规划与待办（已与选型报告对齐）

1. **阶段 1：打地基与降本**
   * ✅ **前端组件化拆分与企业级规范化**：已完成全部组件拆分、Vue Router 4、Composables、全局 Toast、分层 API/Types/CSS、`vue-tsc`/ESLint/Prettier/Vitest 门禁；
   * ⏳ **按 Agent 收紧 OpenCode MCP 工具白名单**：将 [store.ts](file:///G:/sfpm-opencode-studio/server/src/store.ts#L565-L645) 中 6 个子 Agent 共用的 `subagentToolPolicy` 升级为 `"sfpm-suite_*": false` + 单工具白名单，显著减少无效输入 Token 并防跨领域误调。
2. **阶段 2：WorkBuddy 式平台化管理中心（进度：Skill 技能库已完成 ✅）**
   * ✅ **技能库（Skills）**：已完成动态注册表、全页管理中心、推荐技能市场、AI 草案、ZIP 上传安全扫描、OpenCode 热同步、对话 `+` 级联选技能与 `/` 快捷浮层；
   * ⏳ **连接器（MCP）**：将 `opencode.json` 中的 `mcp` 配置抽为注册表与 CRUD API，前端新增「连接器」管理页（`/connectors`，含外部 MCP 连通测试）并在对话框 `+` 菜单接入「连接器 >」；
   * ⏳ **单兵专家 / 专家团队**：将 `agent` 装配抽离为可视化「专家团队中心」（`/experts`，支持复制扩展售前/测试/评审专家团、会话级锁定专家团、子专家独立绑定模型），并在对话框 `+` 菜单接入「专家 >」。
3. **阶段 3：分屏产物工作区与安全分级**
   * ✅ 吸收 OpenWork 交互长板，已完成右侧可收起/拖宽/全宽分屏产物区（左聊右看、流式自动刷新、行级/节级/图级回填修订）与 `docx-preview` / `@vue-office/excel` 真实文档双视图预览；
   * ⏳ 审图台支持直接编辑单张图表源码并实时预览保存；
   * ⏳ 外部写操作 MCP 支持在前端弹出轻量确认卡片（复用现有 `optionCard` 交互样式）。
4. **阶段 4：企业级协同与运维增强**
   * 对接公司统一登录（SSO / 飞书 / 企微 / LDAP）+ 轻量 RBAC + 用户级会话隔离；
   * 团队共享 Word 模板库、多版本指标对比（v1 → v2 CFP/功能过程/章节增减）、运行态弹窗扩展（按模型实时并发/排队数与旧会话共享目录联接迁移）。

---

## 7. 新会话开场提示（可直接复制发给新窗口）

> 请先阅读 `G:\sfpm-opencode-studio\SESSION_HANDOFF_SUMMARY.md` 了解项目完整上下文。注意严格不要修改 `G:\sfpm8\sfpm8`、`G:\sfpm-master-sfpm` 和 `G:\对比` 目录，所有开发均在 `G:\sfpm-opencode-studio` 内进行，改动验证通过后默认直接提交并推送到 `origin/main`。读完后我们继续：[在这里写你的新需求]
