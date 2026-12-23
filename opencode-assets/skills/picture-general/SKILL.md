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
- **安全与离线渲染红线**：严禁出现 `<script>`、`<link>`、`<iframe>`、`<img>`、`<svg>`、`on*=` 事件、`http://`、`https://`、`@import`、`url(`、`data:`，严禁包裹 ```` ``` ```` 代码围栏。

## 2. 功能架构图 · `architecture-json` 模式
- 严格输出合法 4 层 JSON（不含代码围栏）：
  `{"groups":[{"title":"系统总名称","sections":[{"title":"一级业务域","nodes":[{"title":"二级模块","items":["核心功能1","核心功能2"]}]}]}]}`
- `groups` 数组长度必须严格为 `1`，`nodes` 内禁止再嵌套 `nodes`。

## 3. 业务用例图 · `plantuml` 模式
- 必须以 `@startuml` 开头、`@enduml` 结尾，包含 `left to right direction` 与 `title <模块名>用例图`。
- 角色声明：`actor "角色名" as A1`（1~5 个，取自功能用户）。
- 用例声明：`usecase "核心业务用例名" as UC1`（**3~10 个核心业务闭环，硬上限 12 个**；严禁把“接收报文/参数格式校验/写日志/返回状态”等底层子步骤拆成独立用例椭圆）。
- 连线完整性：使用 `A1 --> UC1` 连线，**每个声明的 `UC` 都必须有连线，严禁孤立无连线椭圆**。

## 4. 业务时序图 · `plantuml-sequence` 模式
- 必须以 `@startuml` 开头、`@enduml` 结尾，包含 `title <模块名>业务时序图`。
- **参与者关键字铁律（保障前端离线 SVG 渲染器 100% 正常绘制生命线）**：
  - **仅允许使用 `actor`、`participant`、`database` 三种关键字**！
  - 例如：`actor "运维人员" as U1`、`participant "签名采集服务" as S1`、`database "端口白名单库" as DB1`。
  - **严禁使用 `boundary`、`control`、`entity`、`collections`、`queue`**！
- 消息箭头按 `E -> R -> W -> X` 真实业务时序编排（如 `U1 -> S1 : 发起查询请求`、`S1 -> DB1 : 查询签名状态`、`DB1 --> S1 : 返回记录`、`S1 --> U1 : 返回分页结果`），若有 `alt / else / opt / loop` 必须与 `end` 严格配对。
