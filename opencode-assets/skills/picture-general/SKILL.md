---
name: picture-general
description: SFPM 系统功能架构图（HTML 1280×720 / 4层 JSON）、PlantUML 业务用例图与业务时序图绘制、防溢出与离线 SVG 渲染强校验规范。
---

# SFPM 系统架构图与 UML 设计图绘制规范

## 1. 功能架构图 · `html` 模式（推荐默认）
- **画布尺寸铁律**：最外层容器固定 `width: 1280px; height: 720px; box-sizing: border-box; overflow: hidden; padding: 20px 24px;`，纯离线静态 HTML + 内联 `<style>`。
- **视觉排版指南**：
  - 顶部精致系统主标题横幅（深蓝政务/科技渐变色，高约 56px）；
  - 主体采用 CSS Grid 多列分层业务域卡片（按一级模块分列或分层，内部二级模块采用浅色圆角分组框，三级功能点采用紧凑横向多列芯片标签 `display: flex; flex-wrap: wrap; gap: 6px;`）；
  - **严防 720px 高度溢出**：总 `<li>` 标签数严格控制在 **≤ 32 个**（细碎子项请归并或使用 `<span>` 紧凑芯片横向排列）。
- **安全与离线渲染红线**：严禁出现 `<script>`、`<link>`、`<iframe>`、`<img>`、`<svg>`、`on*=` 事件、`http://`、`https://`、`@import`、`url(`、`data:`，**严禁使用任何 Emoji 表情或装饰图标字符（如 ◇、❖、⚙ 等，防止无头截图出现乱码方块）**，严禁包裹 ```` ``` ```` 代码围栏。

## 2. 功能架构图 · `architecture-json` 模式
- 严格输出合法 4 层 JSON（不含代码围栏）：
  `{"groups":[{"title":"系统总名称","sections":[{"title":"一级业务域","nodes":[{"title":"二级模块","items":["核心功能1","核心功能2"]}]}]}]}`
- `groups` 数组长度必须严格为 `1`，`nodes` 内禁止再嵌套 `nodes`。

## 3. 业务用例图 · `plantuml` 模式
- 必须以 `@startuml` 开头、`@enduml` 结尾，包含 `left to right direction` 与 `title <模块名>用例图`。
- 角色声明：`actor "角色名" as A1`（1-4 个，直接提取自功能用户）。
- **用例声明（1:1 忠实于功能过程）**：`usecase "简洁业务用例名" as UC1`，严格与输入模块中去重后的功能过程一一对应（如模块内只有 2 条功能过程就只画 2 个椭圆，硬上限 12 个；严禁凭空编造总括椭圆，也严禁把校验/日志拆成用例）。
- 连线完整性：使用 `A1 --> UC1` 连线，**每个声明的 `UC` 都必须有连线，严禁孤立无连线椭圆**。

## 4. 业务时序图 · `plantuml-sequence` 模式
- 必须以 `@startuml` 开头、`@enduml` 结尾，包含 `title <模块名>业务时序图`。
- **参与者统一约束（3-4 列，严禁每个数据表拆一列）**：
  - 仅允许使用 `actor`、`participant`、`database` 三种关键字（严禁 `boundary`/`control`/`entity`/`collections`/`queue`）；
  - 固定由「1-2 个角色 `actor` + 1 个核心服务 `participant` + 1 个存储/结果记录 `participant`/`database`」组成。
- **按功能过程分组横幅 + 精炼 E/R/W/X 交互**：
  - 每条功能过程前必须加一行分组横幅：`== 功能过程1，完整功能过程名称 ==`；
  - 区块内按 `E -> R -> W -> X` 顺序绘制清晰交互（读取可用自调用 `S1 -> S1 : R 读取...`，返回用虚线 `-->`）；
  - **箭头标签控制在 8-22 字**（参考字段如「数据属性」仅供理解语义，严禁把整串属性名塞进箭头导致截断），无需手写数字序号（渲染器自动生成黑底圆圈序号 ①②③）。
