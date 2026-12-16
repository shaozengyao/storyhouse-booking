# NPC 用工与「龙套演员」排班产品方案

> 版本：v1.0｜日期：2026-12-16｜作者：资深产品经理
> 基线：本工作区 `main @ 36a725b`（只读核对，`git status` 干净；不提交）
> 输入（已读）：`README.md`、`docs/v2-multi-app-plan.md`、`docs/b2-acceptance.md`、`docs/tech-architecture.md`、`deepening/product-deepening.md`、`deepening/b2.5-block1-2-spec.md`、`deepening/b2.5-block3-4-spec.md`、`/trae/shared/.../deepening/player-experience-product.md`；`apps/api`（auth / shops / slots / tasks / imports / notifications / public / scheduler）、`apps/store`（Dispatch / Settings / Schedule）、`apps/mini`（13 页 / pages.json）、`packages/types`、`db-v2/*.sql`、`deploy/onboarding/*`
> 未读：`prd-v2.md`、`review/b2-1-employee-spec.md`、`review/b2-1-acceptance.md`、`review/product-review.md`（不在本工作区）
> 边界：只做产品方案与规格建议；**不改代码、不提交、不改既有文档**。所有 DDL 均为产品侧数据模型建议，由 DBA 评审后落迁移。
> 口径：`可核对` = 本工作区 main 代码/SQL 可验证；`分支待确认` = 用户所述员工自助 7 页所在分支未合入本工作区，只能按文档口径判断；`未实现` = 文档有、main 代码无。

---

## 0. 一页结论

1. **产品缺的不是「另一个 App」，而是 NPC 侧的「时间与到场闭环」。** 当前系统里 NPC 只是一个 `staff` 档案 + 一条 `task` 派单记录；NPC 不知道自己几点到场、妆造多久、等戏算不算钱、能不能换班、这周跨店有没有冲突。门店也不知道「现在谁有空、谁在等戏、谁能 30 分钟内补位」。这才是「龙套怎么安排自己的时间」的真问题。
2. **现状的根因是把 NPC 当固定员工建模。** `staff.home_shop_id` 把人和一家店绑死；`employment_type` 只有 `FULL/PART`；费用只有 `per_show_fee`；任务时间等于场次时间；打卡只证明「到岗」；请假与改派语义脱钩；拒单生成的 `OPEN` 任务仍复制原 `staff_id`。这不是 UI 缺页，是模型不成立。
3. **三种形态里推荐 A 的增强版 A+：在现有微信小程序内新增 `staff/` 分包，做成「NPC 工作台」，不新建第三个工程。** 复用微信登录、任务、打卡、收入、通知与审计；用「扫码/邀请进店 + 一键授权」降低采用门槛；用角色化 token 与门店隔离控制权限。**B 独立 NPC 小程序只在平台级演员池成为独立业务时才成立；C 只做门店后台只能做降级模式，不能作为主形态。**
4. **MVP 只做五件事：我的档期、到场时间（call time）与妆造、等戏/待命、换班/请假、按场收入预估。** 不做抢单市场、不做自动排班、不做工资代发、不做玩家评分、不做人脸/连续定位。先把「NPC 愿意用、门店能补位、数据可追溯」跑通，再谈平台化。
5. **关键缺口是 7 个：** ① 无 call time/妆造/交通时间；② 无角色个体（只有 DM/NPC 人数）；③ 无等戏/standby；④ 无跨店可用性；⑤ 无换班/代班；⑥ 请假与任务不联动；⑦ 无按场/按小时/等待/妆造/交通的结算归属。另有 3 个数据/类型问题：`staff_shop` 有表无能力、`OPEN` 任务仍挂人、`HOST` 类型漂移。
6. **形态结论不是「NPC 要不要端」，而是「NPC 归属谁」：** 短期 NPC 是门店资产（A+，门店自己招、自己结算）；长期若平台要做跨店演员池，才需要 B。这个决定影响数据模型、结算主体与门店渠道政策，必须拍板（Q-NPC-01）。
7. **与既有路线图的关系：** 员工自助（B2-1/B2-2）目前 NO-GO/未开工；B2.5 块⑤「员工闭环」与 NPC 工作台改的是同一批表。建议把块⑤扩展为「人员闭环」，NPC 工作台作为其 P0 子集，避免两批重复改表。若坚持先修 B2-1，则 NPC MVP 作为「第一个真实使用者」同步修 P0，不另起工程。

---

## 1. 先盘现状：产品里没有「NPC」，只有「固定员工」

### 1.1 口径纠正（必须先说清，否则后面全是错位）

| # | 用户口径 | 本工作区实际 | 影响 | 本文处理 |
|---|---|---|---|---|
| 1 | 「B2-1 员工自助 7 页」 | `docs/b2-acceptance.md` 中 **B2-1 = Excel 导入**，**B2-2 = 员工自助（未开工）**；`deepening/product-deepening.md` 又把员工自助写作 B2-1（分支 `feature/v1.1-b2-1 @ 02e9377`，NO-GO） | 同一编号指两件事，验收/排期会继续打架 | 本文统一写「员工自助（B2-1/B2-2）」，并注明分支口径 |
| 2 | `apps/api/src/modules/staff` | **main 不存在该目录**；只有 `apps/api/src/modules/tasks/staff-tasks.controller.ts` 空壳，默认 `/api/staff/tasks` 404（`README.md:129-132`） | 无法逐行核对 7 页实现；`staff_task/staff_attendance/staff_leave/staff_income` 在 main 不存在 | 按「7 页能力存在」做复用判断，分「main 可核对 / 分支待确认」两档 |
| 3 | `staff_task` | main 使用 **`task`** 表（`apps/api/src/scripts/seed.ts:382-393`、`slots.service.ts:717`） | 数据模型引用会对不上 | 统一用 `task`，并说明 `staff_task` 为分支命名 |
| 4 | `theme_role_requirement` 只有 DM/NPC/HOST 人数 | 后端 DTO 实际是 **`DM/NPC/CONTROL/MAKEUP`**（`slots/dto/slot.dto.ts:15-30`）；`packages/types` 声明 **`DM/NPC/HOST`**（`packages/types/src/index.ts:27-31`）；seed 只写 DM/NPC | `HOST` 是类型漂移；角色口径不统一会污染 NPC 角色分配 | 本文用后端枚举；`HOST` 列为待清理/待确认 |
| 5 | 7 页含「绑定、任务、打卡、请假、收入、我的、审批」 | `staff_wechat_bind`、`staff_leave` 在 `docs/b2-acceptance.md:94-101` 称「已建」，但 main 无 DDL/代码可核 | 不能假设表已存在；DBA 需确认分支库结构 | 数据模型按「可能已有、需对齐」处理，不直接假设 |

> 结论：**本工作区能核对的只有 main 的 `staff / staff_shop / staff_skill / task / theme_role_requirement / slot_role_requirement` 与派单链路。** 7 页员工自助属于未合并分支，本文对其做「能力复用判断」，不把分支当已交付。

### 1.2 main 可核对的资产与真实边界

| 资产 | 现状 | 对 NPC 的意义 | 证据 |
|---|---|---|---|
| `staff` | 人员档案：`user_id`、`home_shop_id`、`name`、`phone`、`employment_type(FULL/PART)`、`per_show_fee`、`status`、`note` | 有「人」，但把人和一家店、一个每场价绑死 | `seed.ts:189-195` |
| `staff_shop` | 多店关系表存在，但**只被导入/种子写入，所有查询仍用 `home_shop_id`** | 「多店」有表无能力 | `imports.service.ts:389-392`；`shops.service.ts:389-403` |
| `staff_skill` | `staff_id`、`theme_id`（可空）、`role_type(DM/NPC/CONTROL/MAKEUP)`、`difficulty(A/B/C)` | 可做技能匹配；没有等级/认证/有效期 | `seed.ts:196-203` |
| `task` | `shop_id`、`slot_id`、`staff_id`、`role_type`、`character_name`（可选文本）、`difficulty`、`fee_type`、`fee_amount`、`status`、`assigned_by/at`、`confirm_at`、`checkin_at`、`decline_reason`、`substitute_for_task_id` | 有派单，没有 call time/妆造/等戏/角色个体 | `slots.service.ts:715-733`；`tasks.service.ts:82-99` |
| `theme_role_requirement` | 主题级 `role_type/role_count/difficulty` | 只有人数，不落到个人/角色 | `seed.ts:134-138`；`slots.service.ts:1223-1240` |
| `slot_role_requirement` | 建场时从主题复制 `role_type/role_count/difficulty` | 场次级人数，仍不落到个人/角色 | `slots.service.ts:298-305` |
| 派单 API | `POST /api/slots/:id/assign`；硬校验 `staff.home_shop_id === slot.shop_id`，否则 422「V1 仅支持派单给本店人员」 | **跨店在 API 层直接堵死，不是 UI 没做** | `slots.service.ts:639-653, 678-680` |
| 冲突检查 | 同员工 `task` 时间重叠（`s.start_at < slot.buffer_end_at AND s.buffer_end_at > slot.start_at`） | 可复用为跨店冲突底座；但没有「可用性/等戏」 | `slots.service.ts:699-713` |
| 任务操作 | `accept` / `decline` / `checkin`；拒单后生成 `OPEN` 替接任务 | 可复用状态机；但 `OPEN` 任务**仍复制原 `staff_id`**，等于「待改派」还挂在本人名下 | `tasks.service.ts:137-241`，尤其 `185-195` |
| 通知 | `TASK_ASSIGNED = N-11`，派单时 channel=`WECOM` | 企微适合全职员工，不适合龙套 NPC；NPC 需要微信订阅消息/短信 | `notifications.service.ts:27-38`；`slots.service.ts:746-764` |
| 员工列表 | `listStaff` 只查 `home_shop_id`，技能从 `staff_skill` 拼 | 门店看不到「跨店可来的 NPC」，也看不到「今天谁有空」 | `shops.service.ts:389-420` |
| 门店派单页 | 候选人 = 本店 `staff` 中 `roleTypes` 含当前角色的人；无可用性、无冲突、无等戏、无角色 | 门店只能「按名单试」，冲突要提交后才知道 | `DispatchView.vue:44-46` |
| 人员设置 | 设置 › 人员是**只读表格**：姓名/用工/技能/每场费/状态 | 没有邀请、绑定、解绑、合规、多店、费率覆盖 | `SettingsView.vue:534-558` |
| 小程序 | 13 个玩家页面，无 staff 分包/入口 | NPC 侧没有入口 | `apps/mini/src/pages.json` |
| 账号体系 | 门店登录走 `user_account(account_type='STAFF') + shop_member`；小程序登录是玩家 | NPC 若走门店账号，需要脚本/店长开号；不能自助 | `auth.service.ts:123-170` |

### 1.3 员工自助 7 页逐页复用判定

> 说明：7 页实现不在本工作区，以下「现有能力」以 main 可核对资产 + 文档描述推断；具体以分支验收为准。

| 页面 | 现有能力 | 可复用（直接/改造后） | 必须改造 | 不能复用（固定员工假设） |
|---|---|---|---|---|
| 绑定 | `staff_wechat_bind`（文档称已建）、手机号+验证码、员工账号 | 身份校验、手机号脱敏、token 底座 | 邀请码/门店码、一个微信绑一个演员档案、重复绑定 409、解绑审批、多店关系 | 「店长脚本开号」；「一个账号只属一家店」 |
| 任务 | `task` + `/api/tasks` 自助范围；接/拒/签到 | 列表、详情、接单、拒单、签到、审计 | call time、角色个体、费用明细、跨店、缺口、换班、等戏 | 「一个任务=一个场次=一个人」，没有角色/到场时间 |
| 打卡 | `task.checkin_at` | 时间戳、审计 | 到场方式（扫码/定位/手动）、妆造/就绪/上场/收工、迟到/爽约、等戏时长 | 「打卡=出勤」，只判断到岗 |
| 请假 | 分支 `staff_leave` | 申请/审批基础 | 影响任务清单、跨店审批、批准后禁止再派、半天粒度 | 「请假与任务无关」 |
| 收入 | 分支 `staff_income` | 只读列表 | 按任务快照、按店归属、等待/妆造/交通、结算状态、异议 | 「收入=per_show_fee 求和」 |
| 我的 | 员工资料 | 基本资料、技能展示 | 合规字段、绑定/解绑、证件、通知设置、履历 | 「员工档案」而非「演员档案」 |
| 审批 | 分支店长审批 | 同意/拒绝 | 换班、请假、补卡、费用异议、补位建议、SLA、审计 | 「只有请假审批」 |

**复用比例判断：** 页面骨架与登录/任务/审计可复用约 **50%**；但**数据模型与状态机只能复用 30% 左右**，因为 call time、角色、等戏、换班、跨店、结算归属都不存在。**不能把 7 页改名就叫 NPC 端。**

### 1.4 哪些地方是按「固定员工」设计的

| # | 固定员工假设 | 代码/文档证据 | 对 NPC 的后果 |
|---|---|---|---|
| F-01 | 一个人属于一家店 | `staff.home_shop_id`；`listStaff` 只查 home；`assign` 硬校验 home=slot.shop | 跨店接活不可能；连锁/多店 NPC 被排除 |
| F-02 | 用工只有全职/兼职 | `employment_type FULL/PART`（`import-spec.ts:21`） | 龙套/临时/自由职业者没有合法分类 |
| F-03 | 一个每场价 | `staff.per_show_fee`；`task.fee_type` 默认 `PER_SHOW` | 无法表达按小时、等待、妆造、交通、夜班、多角色加价 |
| F-04 | 任务时间=场次时间 | `task` 只有 `slot_id`，时间从 `slot.start_at/end_at` 取 | 没有到场时间、妆造时间、提前量；NPC 不知道几点到 |
| F-05 | 一个任务只对应角色类型，不落到角色 | `theme_role_requirement` 只有 `role_type/role_count`；`task.character_name` 是可选自由文本 | 「NPC 2 人」无法告诉 NPC 演谁、穿什么、带什么 |
| F-06 | 打卡=出勤 | 只有 `task.checkin_at` | 等戏、妆造、上场、收工都无法记录；等待时长无法计费 |
| F-07 | 拒单=同一个人的 OPEN 任务 | `tasks.service.ts:185-195` 复制原 `staff_id` | 门店以为已释放，实际还挂人；改派会重复/冲突 |
| F-08 | 请假与任务互不影响 | 文档 E-4：请假获批后替接任务仍指派给休假本人 | 员工看到休假期间的任务，信任受损 |
| F-09 | 收入=任务费用求和 | 分支 `staff_income` 只读；main 无结算表 | 多店归属、等待/妆造/交通、结算状态都没有 |
| F-10 | 派单通知走企微 | `TASK_ASSIGNED` channel=`WECOM` | 龙套 NPC 不一定有企微；微信订阅/短信才是主通道 |
| F-11 | 人员由店长维护 | 设置 › 人员只读；账号靠脚本/店长开 | NPC 不能自助完善资料/技能/收款信息 |
| F-12 | 不需要合规字段 | `staff` 无出生日期/监护人/工时/证件 | 未成年、夜班、工时、定位合规无法校验 |

### 1.5 NPC 临时/多店/换班/等戏/standby 到底缺什么

| 场景 | 当前能力 | 缺什么 | 直接后果 |
|---|---|---|---|
| 临时档期 | 门店按名单派单，NPC 接/拒 | 可用性声明、可接时间窗、临时缺口广播 | 店长逐个打电话；NPC 错过；空场 |
| 多店 | `staff_shop` 有表，但查询/派单只用 `home_shop_id` | 跨店关系生效、跨店日历、跨店冲突、跨店结算归属 | 连锁 NPC 无法复用；跨店派单 422 |
| 换班 | 只有拒单；拒单生成 OPEN | 换班/代班对象、替班人确认、门店审批、截止时间、费用转移 | 临时有事只能拒单，门店重新找人 |
| 请假 | 分支有申请/审批 | 影响任务清单、批准前必须先处理任务、跨店审批 | 批了假任务还在本人名下（E-4） |
| 等戏 | 无 | 场前等/场间等/临时待命、等戏时长、等待补贴 | NPC 干等没钱；门店不知道谁在店里能补位 |
| standby | 无 | 待命窗口、可到场时间、待命费、派单优先级 | 临时缺人只能现场抓人；无凭据 |
| 角色分配 | 只有角色类型人数；`character_name` 自由文本 | 主题角色库、场次角色位、角色-人员绑定、角色卡/妆造说明 | NPC 不知道演谁；门店无法按角色查缺口 |
| 结算 | 只有 `per_show_fee` | 按场/按小时、等待/妆造/交通/夜班、多店归属、结算单 | 收入算不清；跨店谁付钱不清 |
| 合规 | 无 | 年龄、监护人、工时、夜班、定位、个人信息 | 未成年/超时/隐私风险 |
| 评价/培训 | 无 | 准时率、爽约、完成场次、技能认证、角色履历 | 龙套没有成长路径；门店无法择优 |
| 降级 | 无 | NPC 不绑定时的「门店代维护 + 短信/微信通知」 | 一绑定率低，整套流程就瘫 |

### 1.6 对上一版（员工自助 7 页 / B2-1）的逐条改进点（不粉饰）

| 序 | 上一版的问题 | 为什么是问题（不是「没做完」） | 本轮处置 |
|---|---|---|---|
| 1 | 以「员工」为中心，不是以「档期」为中心 | NPC 打开端的第一诉求是「我哪天、几点、去哪、演谁、多少钱」，不是「我的任务列表」 | 首页改为「今日/本周档期 + 待确认 + 等戏」 |
| 2 | 用 `home_shop_id` 把人和店绑死 | 龙套天然多店；跨店是供给弹性的来源 | `staff_shop` 升级为真实用工关系；派单改查关系表 |
| 3 | 只有 `FULL/PART` | 龙套/临时/自由职业不是「兼职」二字能覆盖；影响合同/保险/结算 | 增加 `FREELANCE/TEMP`（或 `engagement_type`），由 DBA/法务确认 |
| 4 | 任务时间=场次时间 | NPC 需要「到场时间」，妆造/换装/交通都要提前 | 增加 `call_time`、`makeup_min`、`release_at`；默认由门店规则算，可覆盖 |
| 5 | 角色只有人数，不落到个人 | 「NPC 2 人」无法排角色；龙套可能一人多角/串场 | 增加 `theme_character` / `slot_character`；MVP 可选，回退角色人数 |
| 6 | 打卡只证明到岗 | 等戏/妆造/上场/收工才是 NPC 的时间成本 | 增加 `task_time_log` 事件流；打卡只是其中一个事件 |
| 7 | 拒单后 OPEN 任务仍挂原 staff | 门店以为释放，实际还占人；改派会重复/冲突 | 拒单只置 `DECLINED`，缺口写入 `shift_gap`（不带 staff_id） |
| 8 | 请假与改派语义冲突（E-4） | 批了假还派任务，NPC 不信任系统 | 请假审批前必须处理受影响任务；批准后禁止再派 |
| 9 | 跨店在 API 层直接 422 | 不是 UI 缺失，是能力缺失 | 改为 `staff_shop` ACTIVE + 冲突校验 + 门店策略；默认允许受邀跨店 |
| 10 | 收入只有每场费 | 等戏/妆造/交通/夜班没有口径；多店不知道谁付 | 任务费用快照 + 按店归属 + 结算状态；MVP 只预估，不代发 |
| 11 | 通知只有派单，且走企微 | 龙套不一定有企微；变更/换班/提醒才是高频 | 微信订阅 + 站内 + 关键短信；企微只给核心员工 |
| 12 | 没有 NPC 侧入口 | 门店只能电话/微信群找人 | 小程序 `staff/` 分包 + 扫码/邀请进店 |
| 13 | 没有降级路径 | 绑定率低时整套流程不可用 | 门店可代维护 + 短信/微信卡片；绑定是增强，不是前提 |
| 14 | 类型 `HOST` 与后端 `CONTROL/MAKEUP` 漂移 | 角色口径不一致，派单/统计/UI 都会错 | 统一枚举；`HOST` 映射/清理，需确认业务含义 |
| 15 | 没有合规字段 | 未成年/夜班/工时是硬风险 | `staff_compliance` + 派单拦截 + 审计；法务确认边界 |

---

## 2. NPC 用工特征：他们不是员工，是「按场次出售时间的人」

### 2.1 四类 NPC 画像

| 画像 | 典型特征 | 核心诉求 | 对产品的含义 |
|---|---|---|---|
| P1 龙套型兼职 NPC | 18-25 岁，学生/自由职业；每周 2-5 场；2-3 家店；价格敏感、忠诚度低；微信原生 | 快速找到活、知道几点到、当天/当周拿钱、临时能请假/换班 | 入口必须极轻（扫码/邀请，不装 App）；信息必须极短（时间/地点/角色/钱）；不能要求填长表单 |
| P2 核心 NPC/DM | 1 家店为主；每月 10-20 场；靠角色/口碑成长 | 稳定档期、角色成长、收入可预期、被尊重 | 需要履历/技能/认证/优先派单；但不能牺牲 P1 的轻量 |
| P3 场控/妆造/后勤 | 不演戏，但同样按场次到店；有技能（CONTROL/MAKEUP） | 知道几点到、做什么、算多少钱 | 与 NPC 共用「人员工作台」，但隐藏角色/剧本信息 |
| P4 店长/前台/调度 | 需要补缺口、控成本、处理临时变更 | 30 秒找到能来的人、避免冲突、留痕 | 门店端要「缺口优先 + 候选人理由 + 一键邀请」，不是加一张大表 |

### 2.2 一个 NPC 的一天：时间轴与产品缺口

| 时点 | NPC 实际发生的事 | 当前产品 | 缺口 |
|---|---|---|---|
| T-3d | 在微信群看到「今晚缺 2 个 NPC」 | 无缺口池；门店逐个问 | 看不到本店缺口；报名无入口 |
| T-1d | 确认接活，想知道几点到、穿什么、演谁 | 只有场次开始时间；角色是可空文本 | 无 call time、无角色卡、无妆造说明 |
| T-3h | 出发前确认地址/交通/联系人 | 任务里没有地址/联系人/交通提示 | 要回微信问店长 |
| T-60m | 到店、扫码/签到、开始妆造 | 只有 `checkin` | 没有到场方式、妆造开始/结束 |
| T-30m | 妆造完成，等开场 | 无 | 场前等戏没有状态/时长 |
| T0 | 上场 | 场次开始 | 任务没有「上场/下场」事件 |
| T+90m | 第一场结束，等下一场/复位 | 无 | 场间等戏无法记录；不知道下一场几点 |
| T+120m | 收工，想知道今天赚多少 | 只有每场费 | 无等待/妆造/交通；无收入预估 |
| T+1d | 门店确认费用 | 无 | 无「待确认/已确认/已结算」状态 |
| T+30d | 结算 | 无 | 无结算单/多店归属 |

### 2.3 六个真实矛盾

1. **时间碎片化 vs 固定排班**：NPC 的时间是「场次 + 妆造 + 等戏 + 交通」的碎片，不是 9:00-18:00。产品必须按「时间块」建模，而不是按「员工班次」。
2. **多店供给 vs 单店归属**：NPC 想多接活，门店想优先用自己人；平台想撮合。三者利益不一致，必须用「门店关系 + 门店同意」而不是一个全局人才库。
3. **临时变更 vs 责任留痕**：换班/请假/迟到/爽约都是高频，但当前只有「拒单」一个动作，且拒单后的任务还挂人。没有留痕就没有结算与评价。
4. **等戏 vs 计费**：等戏是成本，但「等」很难证明。必须用双方可见的时间日志 + 门店确认，而不是自动扣费。
5. **龙套低门槛 vs 合规高风险**：越轻的入口越容易漏掉年龄/监护人/工时；合规必须在绑定和派单两个点拦截，不能靠事后。
6. **门店降本 vs NPC 增收**：门店想少付等待费，NPC 想多算等待；产品要把「谁请求等戏、等了多久、谁确认」写清楚，否则一定扯皮。

### 2.4 需求优先级（KANO 简化）

| 层级 | 需求 | 说明 |
|---|---|---|
| 必须有（不做就不使用） | 档期、call time、角色、地点、联系人、接/拒、到场、收入预估 | 缺一个，NPC 就回微信问 |
| 期望型（越全越愿意用） | 等戏、换班、请假、跨店日历、通知、费用明细 | 决定留存与口碑 |
| 兴奋型（差异化） | 本店缺口推荐、待命优先派单、角色履历、技能成长、结算透明 | 决定 NPC 是否主动推荐给同行 |
| 不做（MVP） | 公开抢单/竞价、玩家评分、社交社区、工资代发 | 复杂/合规/口碑风险 |

---

## 3. 三种形态比较与推荐

### 3.1 形态定义

| 形态 | 定义 | 工程形态 | NPC 入口 |
|---|---|---|---|
| **A 现有员工端扩 NPC 模块** | 在现有 `staff/` 分包（员工自助）内增加 NPC 档期/等戏/换班/收入；复用登录、任务、打卡、收入 | 不新增工程；小程序分包 + 门店端升级 | 微信小程序内「演员工作台」 |
| **A+（本文推荐）** | A 的增强版：**NPC-first 的 IA/文案/首页**，不是把 7 页员工端改名；独立入口/独立 token，但与玩家同一个小程序 | 同上 | 扫码/邀请进店 + 「我是演员」入口 |
| **B 独立 NPC 小程序** | 新建第三个工程/NPC 专属小程序，平台级身份，跨店接活 | 新 appid、新工程、新审核、新登录 | 独立小程序 |
| **C 不做 NPC 端** | 只做门店后台调度；NPC 通过电话/微信群/短信接收任务 | 只改门店端 | 无 |

### 3.2 加权评分（1-5，5 最好）

| 评估维度 | 权重 | A/A+ | B | C | 说明 |
|---|---:|---:|---:|---:|---|
| NPC 采用意愿 | 30% | **4** | 2 | 1 | A+ 同小程序扫码/邀请即可用；B 要装新小程序/注册；C 没有 NPC 侧 |
| 门店运营复杂度 | 25% | **4** | 3 | 2 | A+ 一个地方管；B 多一套后台/账号；C 全靠店长电话 |
| 开发成本 | 20% | 3 | 2 | **5** | A+ 复用登录/任务/审计；B 新工程+审核+双身份；C 最省 |
| 权限/数据隔离 | 10% | 3 | **4** | **5** | A+ 同小程序需角色/token 隔离；B 天然分端；C 无 NPC 访问 |
| 结算与多店归属 | 15% | **4** | **5** | 2 | A+ 用 `task.shop_id + staff_shop` 可做；B 平台身份更顺；C 手工 |
| **加权总分** | 100% | **3.70** | 2.90 | 2.60 | A+ 胜出；B 的隔离/结算优势不足以抵消采用与成本 |

**敏感性检查：**
- 若把「NPC 采用意愿」权重提到 40%、成本降到 15%，A+ 仍第一（约 3.75 vs B 2.85 vs C 2.55）。
- 若平台确定要做「跨店演员池」并把结算/隔离权重提到 40%，B 会接近 A+；但前提是供给密度与门店同意机制已解决，不是 MVP 阶段。
- 若门店只有 1-2 家、NPC 绑定率预计 <30%，C 的短期成本优势会上升；此时用 C 做降级，不应直接上 B。

### 3.3 逐项评估

#### NPC 采用意愿

- **A+**：NPC 已经在微信里；扫码/点邀请 → 微信授权 → 手机号绑定，路径最短。小程序分包不增加安装成本。首页直接给「今天几点到、演谁、多少钱」，有使用理由。
- **B**：多一个小程序 = 多一次搜索/扫码/授权/注册；对低频龙套是明显摩擦。除非平台能持续给活，否则装完就沉睡。
- **C**：NPC 没有任何自助；所有信息靠店长发微信。对店长是负担，对 NPC 是「被动等通知」，无法安排自己的时间。
- **假设 A-02**：目标 NPC 以微信小程序为主要工具，不习惯装新 App；需试点验证（绑定率、7 日回访）。

#### 门店运营复杂度

- **A+**：门店只多一个「人员调度台」；NPC 自己维护可用性/资料，门店只处理异常（缺口、待确认、换班、请假、迟到）。默认「NPC 不填也能派」，避免增加前置工作。
- **B**：门店要多一套 NPC 账号/权限/结算视图；NPC 池与门店关系仍需维护；双后台容易数据不一致。
- **C**：门店要手工维护所有信息、打电话、记录变更；短期最熟，长期最累，且没有数据资产。

#### 开发成本

- **A+**：复用 `staff / staff_skill / task / slots.assign / notifications / audit / auth`；新增约 8 张表、7 个 NPC 页、4 个门店页/抽屉；**M-L**。
- **B**：新工程 + 新 appid + 新登录/审核 + 双身份 + 跨店结算；**L+**，且运营/审核成本另计。
- **C**：只改门店端；**S-M**，但解决不了 NPC 侧时间管理。
- 说明：此处只给相对量级，不给日历承诺；实际排期由研发按依赖拆分。

#### 权限/数据隔离

- **A+**：同一个小程序，必须做「玩家 token / NPC token」分离、`staffId` 作用域、`staff_shop` 门店校验、跨店冲突只回「已有安排」不回店名。做得好可达到 B 的隔离水平；做不好会串号/越权。**这是 A+ 的最大技术风险，不是产品形态问题。**
- **B**：独立端天然隔离，但仍要防「一个 NPC 多店」的数据泄漏；且平台身份会看到跨店数据，反而需要更复杂的授权。
- **C**：没有 NPC 访问，隔离最简单；但门店端仍要防跨店。

#### 结算与多店归属

- **A+**：`task.shop_id` 是付款方；`staff_shop.per_show_fee` 可覆盖；任务费用快照 + 按店汇总即可。需要修 `home_shop_id` 假设与 `staff_shop` 写入。
- **B**：平台身份 + 平台钱包最顺，但会把平台变成结算/劳务中介，涉及合同、发票、保险、资金合规；不是产品单方面能定。
- **C**：手工结算，无归属数据；跨店场景直接放弃。

### 3.4 推荐：A+（现有员工端内「NPC 工作台」），不是第三个 App

**推荐理由（按重要性）：**
1. **采用门槛最低**：微信内扫码/邀请即用，符合龙套「低频、临时、怕麻烦」的特征。
2. **复用最多**：登录、任务、审计、通知、门店派单底座都能复用；新增的是「档期/等戏/换班/角色/结算」这些真正缺的层。
3. **门店不用学两套系统**：一个门店端「人员调度台」覆盖 DM/NPC/场控/妆造；NPC 一个入口覆盖多店。
4. **不把平台变成劳务中介**：MVP 仍是门店与 NPC 直接结算，平台只做工具；避免一上来就碰资金/合同/保险。
5. **可演进到 B**：数据模型（person-level staff + staff_shop + task.shop_id）与 API 不绑死形态；若未来平台池成立，可把 `staff/` 分包抽成独立小程序，后端不大改。

**A+ 的产品定位一句话：**
> 不是「员工自助加 7 页」，而是「演员工作台」：让 NPC 知道**几点到、演谁、等多久、赚多少、能不能换**；让门店知道**现在谁有空、缺谁、谁在等戏、谁能补位**。

### 3.5 B 的触发条件与 C 的适用场景

**B 独立 NPC 小程序只在以下条件同时满足时启动：**
- 平台级演员池成为独立业务（不是单店 SaaS 的附属）；
- ≥10 家店、≥300 名活跃 NPC，跨店缺口需求占比 >30%；
- 门店同意「NPC 可被其他店看到/邀请」的渠道政策；
- 结算/合同/保险/个税/发票方案已定；
- 有独立增长团队做 NPC 侧拉新与留存。
> 在此之前做 B，会得到「一个没人装的小程序 + 一套没人维护的双身份」。

**C 只做门店后台适用于：**
- 试点期 NPC 绑定率 <30%，或大量 NPC 不用智能手机/微信；
- 单店、NPC 池 <20 人、店长愿意手工维护；
- 作为 A+ 的**降级模式**：门店代维护可用性 + 打印 call sheet + 短信/微信卡片；NPC 不绑定也能被派单。
> C 不是主形态；它是「A+ 跑不动时的兜底」，不是「不做 NPC 端」的长期答案。

### 3.6 形态边界（明确不做）

- 不做独立 NPC App（MVP）。
- 不做公开抢单/竞价/悬赏市场。
- 不做平台代发工资/劳务合同/保险（MVP）。
- 不做玩家对 NPC 的公开评分。
- 不做人脸识别/连续定位/轨迹监控。
- 不做全自动排班算法（先做缺口 + 候选人 + 人工确认）。
- 不做一人多角/角色包（MVP 后）。
- 不做跨店公开人才库（MVP 后）。

---

## 4. 推荐形态的产品设计

### 4.1 应用边界与角色

| 应用 | 使用者 | 新增/改动 | 边界 |
|---|---|---|---|
| 门店协作端（PC） | 店长、前台、调度、财务 | `/dispatch` 升级为「人员调度台」；设置 › 人员升级；审批收件箱 | 只看本店/授权门店；不展示其他店任务与 NPC 收入 |
| 玩家小程序（现有） | 玩家 | 不改主包；新增 `staff/` 分包（独立入口、独立 token） | 玩家与 NPC 身份隔离；玩家 token 不能调 staff API |
| NPC 工作台（小程序分包） | DM/NPC/场控/妆造 | 7 页 | 只看本人任务/收入/可用性；跨店只到「本人任务」粒度 |
| 平台运营端（现有 ops） | 区域运营 | MVP 不加 NPC 池；只读供给指标（Phase 3 再扩） | 不看个人手机号/收入明细，除非授权审计 |
| API 业务中台 | 三端 | 新增 `/api/staff/*`、`/api/store/staff/*`；扩 `task`/`staff_shop` | 统一信封、审计、权限守卫 |

### 4.2 权限矩阵

| 能力 | NPC 本人 | DM | 场控/妆造 | 店长 | 前台 | 财务 | 区域运营 |
|---|---|---|---|---|---|---|---|
| 本人任务/档期 | R/W | R/W | R/W | R（本店） | R（本店当日） | R（本店） | 聚合 R |
| 本店全部任务 | — | — | — | R/W | R（当日） | R | R（授权店） |
| 派单/改派 | — | — | — | W | 可发起，不可审批 | — | — |
| 换班/请假审批 | 申请 | 申请 | 申请 | W | 可查看 | — | — |
| 人员档案 | 本人 R/W（受限） | 本人 | 本人 | 本店 R/W | 本店 R（脱敏） | 本店 R（结算） | 聚合 R |
| 绑定/解绑 | 申请 | 申请 | 申请 | 审批/邀请 | — | — | 审计 R |
| 收入 | 本人 R | 本人 | 本人 | 本店 R | — | 本店 R/W（结算） | 聚合 R（脱敏） |
| 合规字段（生日/监护人） | 本人 R/W | 本人 | 本人 | 本店 R（受限） | — | — | 授权 R |
| 跨店冲突 | 只回「已有安排」 | 同左 | 同左 | 只回本店可见信息 | — | — | 聚合 |

**硬规则：**
- 玩家 token 不能访问 `/api/staff/*`；NPC token 不能访问玩家订单（除非同一 `wx_user` 且显式授权）。
- 门店 A 不能看到门店 B 的任务、NPC 收入、NPC 手机号；跨店冲突只回「该时段已有安排」，不回店名/场次。
- 前台看不到费用明细；财务看不到玩家手机号；区域运营默认只看聚合。
- 所有绑定/解绑、改派、审批、补卡、费用调整写 `audit_log`。

### 4.3 信息架构与页面清单

#### NPC 工作台（小程序分包 `staff/`）

| 编号 | 页面 | 层级 | 入口 | 核心内容 | 状态 |
|---|---|---|---|---|---|
| NPC-01 | 工作台（今日） | tab | 扫码/邀请落地、微信消息 | 今日任务时间轴、待确认、等戏开关、待办 | 正常/空/未绑定/加载/错误 |
| NPC-02 | 我的档期 | tab | 工作台 | 月/周日历 + 列表；跨店；请假/等戏块 | 正常/空/冲突/加载 |
| NPC-03 | 任务详情 | 二级 | 工作台/档期/消息 | call time、场次、角色、地点、联系人、费用、角色卡、操作 | 按状态分支 |
| NPC-04 | 等戏/可接 | tab | 工作台 | 可接开关、时间窗、本店缺口、待命状态 | 正常/无缺口/已报名/过期 |
| NPC-05 | 换班与请假 | 二级 | 任务详情/档期 | 换班申请、指定替班、请假、影响任务 | 正常/待审批/被拒/已取消 |
| NPC-06 | 收入 | 二级 | 工作台/我的 | 按月/按店汇总、任务明细、费用拆解、状态 | 空/加载/待确认/已确认 |
| NPC-07 | 我的与绑定 | tab | 工作台 | 资料、技能、门店、合规、绑定/解绑、通知 | 正常/待完善/未绑定 |

> 小程序原生 tabBar 不能按分包切换；`staff/` 内用自定义底部导航（工作台/档期/等戏/我的），或从「我的」进入后用页面栈。**不复用玩家 tabBar。**

#### 门店协作端（PC）

| 编号 | 页面/组件 | 入口 | 核心内容 | 备注 |
|---|---|---|---|---|
| ST-NPC-01 | 人员调度台 | 侧栏「人员调度」（现 `/dispatch`） | 日期、缺口卡、人员时间轴、等戏池、待确认/待审批 | 保留现有派单/接单/拒单能力 |
| ST-NPC-02 | 派单/候选人抽屉 | 调度台/排期页 | 场次角色覆盖、候选人（可用性/冲突/技能/费用）、call time/角色/费用 | 升级现有 `DispatchView` 抽屉 |
| ST-NPC-03 | 审批与异常收件箱 | 调度台 Tab / 顶栏 | 换班、请假、待确认超时、迟到/爽约、费用异议 | 异常驱动，不一锅端 |
| ST-NPC-04 | 人员档案 | 设置 › 人员 | 多店、技能、费率、绑定状态、合规、指标、邀请/解绑 | 升级只读表格 |

### 4.4 核心流程

#### F1 建档与绑定（NPC 首次进入）

1. 门店在「人员档案」新建/导入 NPC（姓名、手机号、用工类型、技能、可带主题、主店）。
2. 店长点「邀请」生成 **一次性邀请码/门店码**（有效期 7 天，可撤销）。
3. NPC 微信扫码/点群链接 → 小程序 `staff/bind` → 微信授权 → 手机号验证 → 匹配 `staff` 档案。
4. 若手机号已绑其他微信 / 微信已绑其他档案 → 409 `BIND_CONFLICT`，提示联系店长解绑；**不泄露对方姓名/门店**。
5. 绑定成功 → 建 `staff_wechat_bind`；NPC 补资料（头像、紧急联系人、出生日期、可接区域）；门店确认 `staff_shop` ACTIVE。
6. 若 NPC 同时属于多店：绑定一次，`staff_shop` 多条；工作台按「本人所有 ACTIVE 门店」聚合。

**状态：** `UNBOUND → BOUND → ACTIVE`；异常 `PHONE_MISMATCH / ALREADY_BOUND / STAFF_DISABLED / SHOP_DISABLED`。
**规则：** 一个 openid 只能绑一个 `staff_id`；一个 `staff_id` 只能有一个 ACTIVE openid；绑定幂等；解绑需店长审批 + 短信验证。

#### F2 接活/确认（门店派单 → NPC 接单）

1. 门店在调度台选场次/角色/候选人 → 填 call time（默认 `start_at - makeup_min - prep_min`）、角色、费用 → 派单 `PENDING`。
2. NPC 收到微信订阅消息（未授权则站内红点/短信兜底）→ 打开任务详情。
3. NPC 接单 `CONFIRMED`；或拒单（必填原因）→ 任务 `DECLINED` + 生成 `shift_gap`（`staff_id` 为空，`reason=DECLINE`）。
4. 门店看到缺口，立即邀请候选人；NPC 可重新接。
5. 超过响应截止（默认 call time - 2h）未确认：提醒一次；门店看到「待确认超时」；**不自动拒单**。

**状态：** `PENDING → CONFIRMED / DECLINED / EXPIRED`；门店可 `CANCELLED`（需原因）。
**规则：** 拒单原因必填；缺口不带原 staff；同一 NPC 同场次同角色不可重复；跨店冲突服务端校验。

#### F3 到场、妆造、等戏、上场、收工

1. NPC 到店 → 任务详情点「到场」→ 扫码门店码/定位/手动（手动需原因）→ `task_time_log(ARRIVED)`。
2. 开始妆造 → `MAKEUP_START`；完成 → `READY`。
3. 场前等待：若门店要求提前到场，记录 `STANDBY_START/END`；若 NPC 自愿在店等，可开「等戏」。
4. 上场 → `SHOW_START`；下场 → `SHOW_END`；收工 → `RELEASED`。
5. 系统计算：到场延误（`ARRIVED - call_time`）、妆造时长、等戏时长、上场时长；写 `task_time_log`，不直接改费用。
6. 门店可在调度台纠正时间（需原因），写审计；NPC 看到「门店已更正」。

**状态（task 主状态不变，事件流补充）：** `CONFIRMED → CHECKED_IN → DONE`；异常 `LATE / NO_SHOW` 由事件与时间推导。
**规则：** 不连续定位；定位只用于到场校验；等戏时长需双方可见；费用确认在结算环节，不在打卡时自动扣。

#### F4 换班/代班（单任务转出）

1. NPC 在任务详情点「找人代班」→ 选原因（临时有事/生病/交通/其他）→ 可选「让店长安排」或「指定替班」。
2. 指定替班：系统只列**同店/同角色技能/该时段无冲突/已绑定**的候选人；不显示其他店任务。
3. 替班人收到邀请 → 接受/拒绝；接受后进入门店审批。
4. 店长审批通过 → 原子事务：原任务 `SWAPPED`；新任务给替班人 `PENDING`（或直接 `CONFIRMED`，按门店规则）；审计；双方通知。
5. 截止：默认 call time - 2h 后 NPC 不能自行发起，只能店长改派；门店可配置。
6. 替班人拒绝/超时 → 请求 `EXPIRED`；NPC 可重试或转「请假」。

**状态：** `PENDING → TARGET_ACCEPTED → APPROVED / REJECTED / EXPIRED / CANCELLED`。
**规则：** 换班不改变场次/角色/费用总额（费用随任务转移）；跨店替班需双方门店同意（MVP 默认只允许同店）。

#### F5 请假

1. NPC 选时间范围/类型/原因 → 系统列出受影响任务（跨店全部列出，按店分组）。
2. 每个受影响任务必须选「申请代班」或「放弃任务（门店确认）」；未处理不能提交。
3. 提交后 → 各店店长分别审批自己门店的任务；所有受影响店都通过后，请假 `APPROVED`。
4. 批准后：`staff_leave` 生效；该时段禁止派单；已处理任务按换班/取消结果落地。
5. 拒绝：任务保持原状；NPC 可重新申请。

**状态：** `PENDING → APPROVED / REJECTED / CANCELLED`；任务关联 `staff_leave_task`。
**规则：** 请假批准前不能有「仍挂本人」的有效任务；半天粒度；跨店请假需各店同意（Q-NPC-09）。

#### F6 收入预估与确认

1. 任务派单时写费用快照：`fee_base`（每场）、`fee_makeup`、`fee_wait_per_hour`、`fee_transport`、`fee_night`、`fee_multi_role`。
2. NPC 在任务详情看到「预估收入」与拆解；完成后进入「待门店确认」。
3. 店长在调度台/收入页确认（可调整，需原因）→ `CONFIRMED`。
4. NPC 看到「已确认/待结算」；MVP 不做代发。
5. NPC 可对费用「提疑问」→ 生成备注/待办给店长；店长回复；审计（MVP 轻量）。

**规则：** 金额以任务快照为准，不随门店费率改动重算；跨店按 `task.shop_id` 归属；不显示玩家订单金额/手机号。

#### F7 门店补位（缺口 → 候选人 → 邀请）

1. 调度台按日期展示：场次角色覆盖、缺口数、待确认、等戏人数、请假/换班待审批。
2. 缺口卡点开 → 候选人抽屉：按「技能匹配 → 无冲突 → 可用/等戏 → 距离/历史负荷 → 费用」排序，显示**不推荐原因**（技能不符/时段冲突/未绑定/未成年限制）。
3. 店长可「直接派单」或「邀请多名」；邀请生成 `PENDING` 任务，先接先得；其余自动撤回/过期。
4. 等戏池：显示当前在店、可 15/30 分钟内补位的人；一键邀请。
5. 派单成功后缺口 `FILLED`；失败/超时缺口保持 `OPEN`，进入异常收件箱。

**规则：** 候选人只来自本店 ACTIVE `staff_shop`（跨店需门店策略）；冲突校验在事务内；不泄露其他店任务。

#### F8 异常处理（迟到/爽约/临时取消）

1. 超过 call time + 宽限（默认 15 分钟）未到场 → 标记 `LATE`；超过开场仍未到 → `NO_SHOW`（店长确认）。
2. 店长可发起「临时改派」→ 生成紧急缺口，优先等戏池/附近可用人。
3. NPC 可提交「迟到原因」；店长确认；影响准时率，不自动罚款。
4. 所有异常写 `task_time_log` + `audit_log`；进入人员指标。

### 4.5 状态模型

#### 任务主状态（在现有基础上扩展）

| 状态 | 含义 | 进入 | 退出 | 备注 |
|---|---|---|---|---|
| `PENDING` | 待 NPC 确认 | 门店派单/邀请 | 接单/拒单/超时/取消 | 现有 |
| `CONFIRMED` | 已接单 | NPC 接单 | 到场/取消/换班 | 现有 |
| `CHECKED_IN` | 已到场 | 到场事件 | 完成/异常 | 现有，语义改为「到场」 |
| `DONE` | 已完成 | 收工/门店确认 | — | 现有 |
| `DECLINED` | 已拒单 | NPC 拒单 | — | 现有；不再生成挂本人的 OPEN |
| `OPEN` | 待改派（兼容旧数据） | 历史拒单 | 新派单/取消 | **新逻辑用 `shift_gap`；旧数据只读兼容** |
| `REPLACED` | 已被替换 | 旧派单归档 | — | 现有 |
| `SWAPPED` | 已换班 | 换班审批通过 | — | 新增 |
| `CANCELLED` | 门店取消 | 店长取消 | — | 新增 |
| `NO_SHOW` | 爽约 | 店长确认 | — | 新增（或由事件推导） |

> 为避免状态爆炸，**到场/妆造/等戏/上场/收工不进入主状态**，写 `task_time_log`；UI 用「主状态 + 事件」派生展示。这样兼容现有 `CHECKED_IN/DONE`，也便于补卡/更正。

#### 可用性状态（派生）

| 状态 | 判定 | 门店看到 | NPC 看到 |
|---|---|---|---|
| `AVAILABLE` | 无任务冲突 + 有 AVAILABLE 时间块 | 可派 | 可接 |
| `STANDBY` | 已到场 + 主动待命/门店要求待命 | 等戏池、可补位 | 待命中 |
| `BUSY` | 有 CONFIRMED/CHECKED_IN 任务且时间重叠 | 已排 | 进行中 |
| `LEAVE` | `staff_leave` APPROVED 覆盖 | 请假 | 请假 |
| `OFF` | 无可用性声明/未绑定 | 未知（可派但需确认） | 未设置 |
| `LATE/NO_SHOW` | 事件推导 | 异常 | 异常 |

### 4.6 等戏/standby 设计（关键差异化）

**三种等戏，必须分开：**

| 类型 | 定义 | 谁发起 | 计费默认 | 产品动作 |
|---|---|---|---|---|
| 场前等戏 | 门店要求提前到场（妆造/彩排/安全说明） | 门店（call time 提前） | 计入 call time，不额外等戏费；可按门店规则给妆造费 | 任务详情显示「为什么提前到」 |
| 场间等戏 | 同一 NPC 同一天两场之间在店等待 | 系统/门店 | 默认不计费；门店可配置「等待补贴」 | 档期自动连排；等戏块可见 |
| 临时待命 | NPC 不在店，承诺 X 分钟内可到；或已在店可补位 | NPC 自愿/门店请求 | 门店请求的待命计费；NPC 自愿不计费直到被派 | 「等戏/可接」开关 + 门店等戏池 |

**规则：**
- 等戏必须**双方可见**：NPC 开启/结束，门店看到；门店请求待命也需 NPC 确认。
- 等戏时长 = `STANDBY_END - STANDBY_START`，扣除已上场时间；由门店在结算时确认。
- 不做连续定位；「可到场时间」由 NPC 自报，门店可按历史准时率打折。
- 等戏费不自动扣；MVP 只记录时长 + 预估，结算由门店确认（避免争议）。

### 4.7 角色分配设计（从「人数」到「角色位」）

**现状：** `theme_role_requirement` 只有 `role_type/role_count/difficulty`；`task.character_name` 是自由文本。门店知道「NPC 2 人」，但不知道「演谁」。

**方案：**
- 新增 `theme_character`（主题角色库）：角色名、角色类型、难度、角色简介、服装/妆造说明、妆造分钟、是否可反串、是否需特殊技能。
- 新增 `slot_character`（场次角色位）：建场时从 `theme_character` 复制；每个角色位有 `headcount`；`task.slot_character_id` 绑定到具体角色位。
- 兼容：
  1. 有 `slot_character` → 按角色位算覆盖/缺口；
  2. 没有 → 回退 `slot_role_requirement` 人数；
  3. 再没有 → 回退 `theme_role_requirement`；
  4. `character_name` 仍可作为自由文本备注。
- 角色卡：任务详情展示角色名、简介、服装、妆造、台词/走位提示；若 AI-07 已有 ADOPTED 手册/角色卡，直接展示（解决 AI-07「有产出无消费」）。

**MVP 边界：** 先做「角色名 + 妆造说明 + 角色位覆盖」，不做一人多角/角色包；一人多角放 Phase 2（需要 `task_group_id` 与冲突规则）。

### 4.8 结算设计（MVP 只做「算得清」，不做「发得出去」）

**费用项：**

| 费用项 | 说明 | MVP | 后续 |
|---|---|---|---|
| `fee_base` | 每场基础费 | ✅ | — |
| `fee_makeup` | 妆造补贴/妆造师费 | ✅ | — |
| `fee_wait` | 等戏补贴（按 30 分钟/小时） | ✅ 预估，门店确认 | 自动计算 |
| `fee_transport` | 交通补贴（按店/区域固定） | ✅ | 按距离 |
| `fee_night` | 夜班补贴（22:00 后） | 可选 | ✅ |
| `fee_multi_role` | 一人多角加价 | — | ✅ |
| `hourly_rate` | 按小时 | — | ✅ |

**结算状态：** `ESTIMATED（未完成）→ PENDING（完成待门店确认）→ CONFIRMED（门店已确认）→ SETTLED（已结算/已支付，Phase 2）`。
**归属：** 每个任务归属 `task.shop_id`；跨店任务由使用店支付；`staff_shop.per_show_fee` 可覆盖默认价。
**原则：** 费用在派单时快照；门店调整需原因 + 审计；NPC 可见拆解；不做自动扣款/代发。

### 4.9 合规设计（必须前置，不要等出事）

| 风险 | 产品动作 | 默认规则 | 待确认 |
|---|---|---|---|
| 未成年 | 绑定采集出生日期；派单校验 | <16 禁止；16-18 需监护人同意 + 限制夜班/恐怖主题/最长工时 | 法务确认（Q-NPC-04） |
| 工时/休息 | 记录 call time/收工；超时提醒 | 单日上限、连续工作提醒；不自动罚款 | 门店规则 |
| 个人信息 | 手机号/生日/定位最小化；脱敏 | 前台只看脱敏；定位仅到场；保留期 90 天 | 隐私政策（Q-NPC-10） |
| 劳务关系 | 文案写「劳务/合作」不写「工资」 | 平台不做雇主；结算由门店 | 法务/财务 |
| 安全 | 紧急联系人；安全须知；事件上报 | 绑定必填紧急联系人；任务详情展示安全提示 | 保险/事故流程 |
| 内容 | 恐怖/亲密互动提示 | 未成年/特殊主题拦截；NPC 可拒绝 | 运营标准 |

---

## 5. MVP 规格

### 5.1 MVP 目标与边界

**目标（可验证）：**
1. NPC 能在微信内完成绑定，看到「今天几点到、演谁、多少钱」。
2. NPC 能接/拒、到场、妆造、等戏、收工，门店能看到时间线。
3. 门店能在 10 分钟内从缺口找到候选人并发出邀请。
4. NPC 能发起换班/请假，门店能审批，任务不再挂休假人。
5. 收入按任务快照 + 门店归属算得清，NPC 能看到明细。

**MVP 不做：**
- 公开抢单/竞价、跨店公开人才库；
- 自动排班算法、AI 推荐排序（先用规则排序）；
- 工资代发、个税、发票、保险；
- 玩家对 NPC 评分、UGC；
- 一人多角/角色包；
- 人脸/连续定位/轨迹；
- 独立 NPC 小程序。

### 5.2 页面规格（可直接给 UI/开发）

#### NPC-01 工作台（今日）

- **结构：** 顶部问候 + 日期 + 门店切换（多店）；「今日最早 call time」；待确认卡；今日时间轴；等戏开关；待办（换班结果/请假结果/收入待确认）。
- **字段：** `date`、`tasks[]`（callTime/showTime/role/character/shop/status）、`pendingCount`、`standby`、`todos[]`。
- **状态：** 加载骨架；空态「今天没有安排，去『等戏』看看本店缺不缺人」；未绑定「先绑定演员档案」；错误「重试」。
- **动作：** 接/拒（任务卡内）；进入详情；开/关等戏；进入档期/收入。
- **权限：** 仅本人；多店聚合只显示本人任务。
- **数据：** `GET /api/staff/workbench?date=`。

#### NPC-02 我的档期

- **结构：** 月/周切换 + 日期条 + 列表；按日期分组；每条：门店、call time、show time、角色、状态；冲突/请假/等戏块。
- **筛选：** 全部/待确认/已确认/已完成/请假。
- **状态：** 空「本月还没有安排」；冲突「该时段有两场，请联系店长」；加载/错误。
- **动作：** 进入详情；从日期发起请假；切换月份。
- **数据：** `GET /api/staff/schedule?from=&to=`。

#### NPC-03 任务详情

- **结构：**
  - 头部：主题名、门店、状态；
  - 时间区：**call time（大字）**、开场、预计收工、妆造分钟；
  - 地点区：地址、场地、地图、联系人（店长/舞台监督）；
  - 角色区：角色名、类型、难度、服装/妆造说明、是否自备；
  - 费用区：基础/妆造/等戏预估/交通/合计；「以门店确认为准」；
  - 手册区：AI-07 角色卡/手册（ADOPTED 则只读展示；否则「按标准流程」）；
  - 操作区：按状态。
- **状态与动作：**

| 任务状态 | 主操作 | 次操作 | 禁用说明 |
|---|---|---|---|
| PENDING | 接单 | 拒单（填原因） | 超时后「已超时，请联系店长」 |
| CONFIRMED | 到场 | 地图/联系/找人代班 | 距 call time <2h 隐藏「代班」 |
| CHECKED_IN | 开始妆造/就绪 | 等戏 | 未到 call time 不显示「就绪」 |
| DONE | 查看收入 | 提疑问 | — |
| DECLINED/SWAPPED | 查看记录 | 返回 | — |

- **数据：** `GET /api/staff/tasks/:id`；动作接口见 §5.4。

#### NPC-04 等戏/可接

- **结构：** 顶部「我现在可接」开关 + 时间窗（现在/2h/4h/自定义）+ 范围（本店/附近）；「本店缺口」列表；「待命中」卡；规则说明。
- **缺口卡：** 时间、角色、缺口人数、费用预估、距离（可选）、「报名」/「等店长邀请」。
- **状态：** 未绑定；无缺口「本店今天不缺人，开着等戏有缺口会通知你」；已报名「等待店长确认」；已接受；已过期。
- **规则：** 只显示本人 ACTIVE 门店；报名不等于派单，需店长确认；不连续定位。
- **数据：** `GET/POST /api/staff/availability`、`GET /api/staff/gaps`、`POST /api/staff/gaps/:id/apply`。

#### NPC-05 换班与请假

- **结构：** Tab「换班」「请假」。
- **换班：** 选任务（未来、未过截止）→ 原因 → 让店长安排/指定替班（候选人列表）→ 提交 → 状态时间线 → 取消。
- **请假：** 时间范围/类型/原因 → 受影响任务（按店分组）→ 每个任务选「申请代班/放弃任务」→ 提交 → 状态。
- **状态：** 待审批/已通过/被拒（原因）/已取消/已过期；请假有「需先处理 X 个任务」。
- **文案：** 「请假前先把场次交出去，别让店长临时找人。」
- **数据：** `/api/staff/swap-requests`、`/api/staff/leaves`。

#### NPC-06 收入

- **结构：** 月份选择；汇总（预估/待确认/已确认/已结算）；按店分组；任务明细。
- **明细：** 日期、门店、主题、角色、基础、妆造、等戏、交通、合计、状态。
- **详情：** 计算拆解 + 时间日志 + 「有疑问」。
- **状态：** 空/加载/错误；「待门店确认」「已确认」「待结算」。
- **规则：** 快照金额；不显示玩家信息；跨店按店分组。
- **数据：** `GET /api/staff/income?month=`、`GET /api/staff/income/:taskId`、`POST /api/staff/income/:taskId/dispute`。

#### NPC-07 我的与绑定

- **结构：** 头像/姓名/脱敏手机；门店列表；技能/角色；合规状态（生日/监护人/证件）；绑定/解绑；通知设置；帮助。
- **状态：** 待完善（缺紧急联系人/生日）；未绑定；已绑定；解绑审批中。
- **动作：** 编辑资料；扫码绑定新店；申请解绑；订阅消息开关。
- **规则：** 手机号不可自改（需店长+短信验证）；解绑需店长审批；合规字段仅本人/授权角色可见。
- **数据：** `GET/POST /api/staff/profile`、`POST /api/staff/auth/*`。

#### ST-NPC-01 人员调度台

- **结构：**
  - 顶部：日期、门店（多店切换）、汇总（场次/缺口/待确认/等戏/待审批）；
  - 左/上：缺口卡列表（按 call time 排序，红色）；
  - 中：人员时间轴（行=人员，列=时间；任务块/可用块/请假块/等戏块）；
  - 右/下：待确认、待审批、异常；
  - 点击缺口 → ST-NPC-02；点击任务 → 任务抽屉。
- **状态：** 今日人员已齐；无缺口；加载；错误。
- **权限：** 本店；多店经理切换；前台只读当日。
- **数据：** `GET /api/store/staff/schedule?date=`、`GET /api/store/shift-gaps`。

#### ST-NPC-02 派单/候选人抽屉

- **结构：** 场次信息 + 角色覆盖；call time（自动算，可改）；角色位选择；费用拆解；候选人列表；备注。
- **候选人行：** 姓名、技能、用工类型、可用/等戏/已排、冲突原因、历史准时率、费用、距离（可选）；「邀请」「直接派单」。
- **排序：** 技能匹配 → 无冲突 → 可用/等戏 → 历史准时率 → 负荷 → 费用。
- **校验：** 技能、冲突、跨店策略、未成年限制、绑定状态；错误就地提示。
- **数据：** `GET /api/store/staff/candidates?slotId=&roleType=&characterId=`、`POST /api/store/tasks/assign`。

#### ST-NPC-03 审批与异常收件箱

- **Tab：** 换班、请假、待确认超时、迟到/爽约、费用异议。
- **行：** 谁、哪场、什么时间、原因、影响、建议替班；「通过/拒绝（填原因）」。
- **SLA：** >2h 未处理高亮；开场前 4h 未处理置顶。
- **数据：** `/api/store/staff/swap-requests`、`/api/store/staff/leaves`、`/api/store/staff/attendance`。

#### ST-NPC-04 人员档案

- **结构：** 列表（姓名/门店/角色/技能/绑定/合规/准时率/场次）；详情抽屉（资料、技能、费率、可用性、合规、指标、邀请/解绑）。
- **动作：** 邀请、解绑、暂停、编辑技能、费率覆盖、查看历史；全部审计。
- **数据：** `GET /api/store/staff/:id/profile`、`POST /api/store/staff/:id/invite`、`POST /api/store/staff/:id/unbind`。

### 5.3 数据模型（建议，由 DBA 评审）

#### 5.3.1 现有表改造

| 表 | 改造 | 字段 | 说明/索引 |
|---|---|---|---|
| `staff` | 增列 | `avatar_url`、`birth_date`（或 `age_band`）、`emergency_contact_name`、`emergency_contact_phone`、`source(IMPORT/INVITE/SELF)`、`updated_at` | `birth_date` 敏感，仅合规角色可读 |
| `staff` | 语义调整 | `home_shop_id` 保留为「主店」；新增 `primary_shop_id` 可暂不建 | 兼容旧查询；新查询走 `staff_shop` |
| `staff_shop` | 增列 | `id`（若无）、`status(ACTIVE/PAUSED/LEFT)`、`is_primary`、`per_show_fee`（覆盖）、`hourly_rate`、`can_standby`、`priority`、`joined_at`、`left_at` | `UNIQUE(staff_id, shop_id)`；`INDEX(shop_id, status)`；从 `staff.home_shop_id` 回填 |
| `staff_skill` | 可选增列 | `certified_at`、`valid_until`、`level` | Phase 2；MVP 先复用 |
| `task` | 增列 | `slot_character_id`、`call_time`、`release_at`、`fee_base`、`fee_makeup`、`fee_wait_per_hour`、`fee_transport`、`fee_night`、`fee_total_estimated`、`settlement_status(NONE/PENDING/CONFIRMED/PAID)`、`source(ASSIGN/INVITE/STANDBY/SWAP)` | `INDEX(staff_id, call_time)`、`INDEX(shop_id, call_time)`、`INDEX(slot_id, status)`；`fee_base = fee_amount` 回填 |
| `task` | 状态扩展 | `SWAPPED`、`CANCELLED`、`NO_SHOW` | 若 DB 为 ENUM，需 DBA ALTER；`OPEN` 保留只读兼容 |
| `theme_role_requirement` | 保留 | 不删 | 角色人数兜底 |
| `slot_role_requirement` | 保留 | 不删 | 场次人数兜底 |

#### 5.3.2 新增表

| 表 | 关键字段 | 唯一/索引 | 说明 |
|---|---|---|---|
| `staff_wechat_bind` | `id`、`staff_id`、`openid`、`unionid`、`phone`、`status(ACTIVE/UNBOUND)`、`bound_at`、`last_login_at` | `UNIQUE(openid)`、`UNIQUE(staff_id)`、`INDEX(phone)` | 一个微信一个档案；解绑保留历史 |
| `staff_compliance` | `id`、`staff_id`、`birth_date`、`guardian_name`、`guardian_phone`、`guardian_consent_at`、`id_verified_at`、`night_shift_allowed`、`max_hours_per_day`、`note` | `UNIQUE(staff_id)` | 敏感；单独表便于权限 |
| `theme_character` | `id`、`theme_id`、`character_name`、`role_type`、`difficulty`、`description`、`script_excerpt`、`costume_note`、`makeup_min`、`sort_no`、`status` | `UNIQUE(theme_id, character_name)` | 主题角色库 |
| `slot_character` | `id`、`slot_id`、`theme_character_id`、`character_name`、`role_type`、`headcount`、`difficulty`、`makeup_min`、`sort_no`、`status` | `UNIQUE(slot_id, character_name)`、`INDEX(slot_id)` | 场次角色位；建场复制 |
| `task_time_log` | `id`、`task_id`、`event`、`occurred_at`、`actor_type(STAFF/STORE/SYSTEM)`、`actor_id`、`note`、`created_at` | `INDEX(task_id, occurred_at)` | 事件流；不改主状态 |
| `staff_availability` | `id`、`staff_id`、`shop_id`（可空）、`start_at`、`end_at`、`type(AVAILABLE/STANDBY/UNAVAILABLE)`、`source(SELF/STORE/SYSTEM)`、`status(ACTIVE/CANCELLED)`、`note` | `INDEX(staff_id, start_at)`、`INDEX(shop_id, start_at, type)` | 可用性/待命 |
| `staff_leave` | `id`、`staff_id`、`shop_id`（可空）、`start_at`、`end_at`、`leave_type`、`reason`、`status(PENDING/APPROVED/REJECTED/CANCELLED)`、`approver_id`、`approved_at` | `INDEX(staff_id, start_at)`、`INDEX(shop_id, status)` | 请假 |
| `staff_leave_task` | `id`、`leave_id`、`task_id`、`resolution(REASSIGN/CANCEL/KEEP)`、`resolved_at` | `UNIQUE(leave_id, task_id)` | 请假影响任务 |
| `task_swap_request` | `id`、`task_id`、`from_staff_id`、`to_staff_id`、`reason`、`status(PENDING/TARGET_ACCEPTED/APPROVED/REJECTED/EXPIRED/CANCELLED)`、`target_responded_at`、`approver_id`、`approved_at`、`expires_at` | `INDEX(task_id, status)`、`INDEX(to_staff_id, status)` | 换班 |
| `shift_gap` | `id`、`shop_id`、`slot_id`、`slot_character_id`、`role_type`、`character_name`、`needed_count`、`call_time`、`reason(NEW/DECLINE/LEAVE/SWAP/NO_SHOW/CANCEL)`、`status(OPEN/FILLED/CANCELLED)`、`source_task_id`、`filled_task_id` | `INDEX(shop_id, slot_id, status)`、`INDEX(status, call_time)` | 缺口池；不带 staff_id |
| `staff_settlement`（Phase 2） | `id`、`shop_id`、`staff_id`、`period_start`、`period_end`、`status(DRAFT/CONFIRMED/PAID)`、`total_fen`、`confirmed_by`、`confirmed_at`、`paid_at` | `UNIQUE(shop_id, staff_id, period_start)` | 结算单 |
| `staff_settlement_item`（Phase 2） | `id`、`settlement_id`、`task_id`、`item_type(BASE/MAKEUP/WAIT/TRANSPORT/NIGHT/ADJUST)`、`amount_fen`、`note` | `INDEX(settlement_id)` | 结算明细 |

#### 5.3.3 关键关系

```text
staff 1 ── n staff_shop n ── 1 shop
staff 1 ── 1 staff_wechat_bind
staff 1 ── 1 staff_compliance
staff 1 ── n staff_availability
staff 1 ── n staff_leave 1 ── n staff_leave_task n ── 1 task
staff 1 ── n task n ── 1 slot 1 ── n slot_character 1 ── n task
task 1 ── n task_time_log
task 1 ── n task_swap_request
shop 1 ── n shift_gap n ── 1 slot
```

#### 5.3.4 数据迁移与兼容

1. **回填 `staff_shop`**：`INSERT ... SELECT id, home_shop_id, 'ACTIVE', 1 ... FROM staff`；幂等。
2. **回填 `task.fee_base = fee_amount`**；`call_time` 默认 `slot.start_at - 30min`（或门店规则）。
3. **回填 `slot_character`**：有 `theme_character` 的主题复制；没有则生成「角色 1..N」占位，`headcount` 来自 `slot_role_requirement`。
4. **兼容读**：新查询优先 `staff_shop`；无行时回退 `home_shop_id`；`task.slot_character_id` 为空时回退 `character_name`/role。
5. **旧 `OPEN` 任务**：只读兼容；不再新建；存量由门店改派/取消。
6. **权限**：新表按门店/本人隔离；`sh_app` 只授 SELECT/INSERT/UPDATE，无 DELETE（沿用现有最小权限约定）。

### 5.4 API 清单

> 统一信封 `{ code, message, data, traceId }`；只 GET/POST；金额整数分；时间 `Asia/Shanghai`；写操作审计。

#### NPC 工作台（`/api/staff/*`）

| # | 方法 | 路径 | 用途 | 权限 | 关键入参/出参 | 备注 |
|---|---|---|---|---|---|---|
| S-01 | POST | `/api/staff/auth/bind` | 邀请码+手机号绑定 | 公开（邀请码） | 入：`inviteToken, phone, code, openid`；出：`token, staffId, shops[], roles[]` | 幂等；冲突 409 `BIND_CONFLICT` |
| S-02 | POST | `/api/staff/auth/login` | 已绑定登录 | 公开 | 入：`openid, phone, code`；出：`token, staffId` | 与玩家 token 分离 |
| S-03 | POST | `/api/staff/auth/unbind` | 申请解绑 | NPC | 入：`reason, code`；出：`status` | 需店长审批 |
| S-04 | GET | `/api/staff/profile` | 本人资料 | NPC | 出：资料/门店/技能/合规/绑定 | 手机号脱敏 |
| S-05 | POST | `/api/staff/profile` | 更新资料 | NPC | 入：头像/紧急联系人/生日/区域 | 生日仅合规角色可读 |
| S-06 | GET | `/api/staff/workbench` | 今日工作台 | NPC | 入：`date`；出：`tasks/pending/standby/todos` | 多店聚合本人 |
| S-07 | GET | `/api/staff/schedule` | 档期 | NPC | 入：`from,to`；出：`tasks/leaves/availability` | 跨店本人 |
| S-08 | GET | `/api/staff/tasks/:id` | 任务详情 | NPC 本人 | 出：call time/角色/费用/手册/联系人 | 越权 403 |
| S-09 | POST | `/api/staff/tasks/:id/accept` | 接单 | NPC 本人 | 出：`status=CONFIRMED` | 仅 PENDING |
| S-10 | POST | `/api/staff/tasks/:id/decline` | 拒单 | NPC 本人 | 入：`reason`；出：`status=DECLINED, gapId` | 原因必填；生成 gap |
| S-11 | POST | `/api/staff/tasks/:id/checkin` | 到场 | NPC 本人 | 入：`method(QR/LOCATION/MANUAL), code?, lat?, lng?, reason?` | 手动需原因 |
| S-12 | POST | `/api/staff/tasks/:id/events` | 妆造/就绪/等戏/上场/收工 | NPC 本人 | 入：`event, occurredAt?, note?`；出：`timeLog` | 事件白名单 |
| S-13 | GET | `/api/staff/availability` | 可用性 | NPC | 入：`from,to`；出：`list` | — |
| S-14 | POST | `/api/staff/availability` | 设置可接/待命 | NPC | 入：`startAt,endAt,type,shopId?,note?` | 冲突校验 |
| S-15 | POST | `/api/staff/availability/cancel` | 取消 | NPC | 入：`id` | 状态 CANCELLED |
| S-16 | GET | `/api/staff/gaps` | 本店缺口 | NPC | 入：`from,to,shopId?`；出：缺口卡 | 仅 ACTIVE 门店 |
| S-17 | POST | `/api/staff/gaps/:id/apply` | 报名缺口 | NPC | 出：`applicationStatus` | 门店确认后派单 |
| S-18 | POST | `/api/staff/tasks/:id/swap-requests` | 发起换班 | NPC 本人 | 入：`reason,toStaffId?`；出：`requestId` | 截止校验 |
| S-19 | POST | `/api/staff/swap-requests/:id/respond` | 替班人接受/拒绝 | NPC 被邀请人 | 入：`action(ACCEPT/DECLINE)` | 仅目标人 |
| S-20 | POST | `/api/staff/swap-requests/:id/cancel` | 取消 | 发起人 | 出：`status=CANCELLED` | 审批前 |
| S-21 | GET | `/api/staff/leaves` | 请假列表 | NPC | 出：`list` | — |
| S-22 | POST | `/api/staff/leaves` | 申请请假 | NPC | 入：`startAt,endAt,type,reason,resolutions[]` | 有任务必须处理 |
| S-23 | POST | `/api/staff/leaves/:id/cancel` | 取消请假 | NPC | — | PENDING/APPROVED 可取消；APPROVED 需门店确认 |
| S-24 | GET | `/api/staff/income` | 收入汇总 | NPC | 入：`month,shopId?`；出：`summary,items` | 按店分组 |
| S-25 | GET | `/api/staff/income/:taskId` | 收入明细 | NPC 本人 | 出：费用拆解/时间日志 | — |
| S-26 | POST | `/api/staff/income/:taskId/dispute` | 费用疑问 | NPC 本人 | 入：`note`；出：`status` | 门店待办 |
| S-27 | GET | `/api/staff/notifications` | 站内消息 | NPC | 出：`list` | 复用现有 |
| S-28 | POST | `/api/staff/notifications/read` | 已读 | NPC | 入：`ids[]` | — |
| S-29 | POST | `/api/staff/subscriptions` | 微信订阅授权 | NPC | 入：`templateId, granted` | 模板过审前只落库 |

#### 门店端（`/api/store/*`）

| # | 方法 | 路径 | 用途 | 权限 | 关键入参/出参 | 备注 |
|---|---|---|---|---|---|---|
| T-01 | GET | `/api/store/staff/schedule` | 人员调度台 | 店长/前台 | 入：`date,shopId`；出：`staff[],tasks[],gaps[],leaves[],standby[]` | 门店隔离 |
| T-02 | GET | `/api/store/staff/candidates` | 候选人 | 店长/前台 | 入：`slotId,roleType,characterId?`；出：`list[{staffId,available,conflictReason,score}]` | 不含其他店任务 |
| T-03 | POST | `/api/store/tasks/assign` | 派单 | 店长/前台 | 入：`slotId,staffId,roleType,slotCharacterId?,callTime?,fee*`；出：`taskId,status` | 复用/扩 `slots.assign` |
| T-04 | POST | `/api/store/tasks/:id/cancel` | 取消任务 | 店长 | 入：`reason` | 生成 gap |
| T-05 | POST | `/api/store/tasks/:id/reassign` | 改派 | 店长 | 入：`staffId,reason` | 原子；审计 |
| T-06 | GET | `/api/store/shift-gaps` | 缺口列表 | 店长/前台 | 入：`date,status`；出：`list` | 按 call time |
| T-07 | POST | `/api/store/shift-gaps/:id/invite` | 邀请候选人 | 店长/前台 | 入：`staffIds[]`；出：`tasks[]` | 先接先得；幂等 |
| T-08 | POST | `/api/store/shift-gaps/:id/cancel` | 取消缺口 | 店长 | 入：`reason` | — |
| T-09 | GET | `/api/store/staff/:id/profile` | 人员档案 | 店长/前台 | 出：资料/技能/门店/合规/指标/绑定 | 手机号按角色脱敏 |
| T-10 | POST | `/api/store/staff/:id/invite` | 生成邀请 | 店长 | 出：`inviteToken, qrUrl, expiresAt` | 一次性/可撤销 |
| T-11 | POST | `/api/store/staff/:id/unbind` | 解绑 | 店长 | 入：`reason` | 审计；NPC 确认 |
| T-12 | POST | `/api/store/staff/:id/status` | 暂停/恢复 | 店长 | 入：`status(ACTIVE/PAUSED/LEFT)` | 不删除 |
| T-13 | GET | `/api/store/staff/leaves` | 请假审批列表 | 店长 | 入：`status`；出：`list` | 本店 |
| T-14 | POST | `/api/store/staff/leaves/:id/decide` | 审批请假 | 店长 | 入：`action(APPROVE/REJECT),reason` | 有未处理任务 422 |
| T-15 | GET | `/api/store/staff/swap-requests` | 换班审批列表 | 店长 | 入：`status` | 本店 |
| T-16 | POST | `/api/store/staff/swap-requests/:id/decide` | 审批换班 | 店长 | 入：`action,reason` | 原子改派 |
| T-17 | GET | `/api/store/staff/attendance` | 出勤/异常 | 店长/前台 | 入：`date`；出：`arrived/late/noShow/waitMinutes` | 事件派生 |
| T-18 | POST | `/api/store/staff/attendance/:taskId/correct` | 补卡/更正 | 店长 | 入：`event,occurredAt,reason` | 审计；NPC 可见 |
| T-19 | GET | `/api/store/staff/income` | 费用确认 | 店长/财务 | 入：`month,shopId`；出：`list` | Phase 2 结算 |
| T-20 | POST | `/api/store/staff/income/:taskId/confirm` | 确认费用 | 店长 | 入：`amounts,reason?` | 快照调整；审计 |

#### 公共（`/api/public/*`）

| # | 方法 | 路径 | 用途 | 权限 | 备注 |
|---|---|---|---|---|---|
| P-01 | GET | `/api/public/staff-invites/:token` | 邀请落地 | 公开 | 只回门店名/脱敏姓名/有效期 |
| P-02 | POST | `/api/public/staff-invites/resolve` | 解析邀请 | 公开 | 入：`token`；出：`shopId,staffIdMasked` |

#### 错误码建议

| 码 | 含义 | HTTP |
|---|---|---|
| `40901` | 绑定冲突（手机号/微信已绑） | 409 |
| `40902` | 任务时段冲突 | 409 |
| `40903` | 换班/替班冲突 | 409 |
| `42201` | call time 不合法（晚于开场/早于现在） | 422 |
| `42202` | 请假仍有未处理任务 | 422 |
| `42203` | 未成年/合规限制 | 422 |
| `42204` | 跨店不允许/门店未授权 | 422 |
| `40301` | NPC 作用域越权 | 403 |
| `40401` | 缺口/邀请不存在或已过期 | 404 |

### 5.5 验收标准（AC-NPC）

> 每条都可被测试/演示验证；默认以 main 现有能力为回归基线。

#### A. 绑定与身份（AC-NPC-01～05）

| 编号 | 验收标准 |
|---|---|
| AC-NPC-01 | 同一 `openid` + 同一手机号重复绑定，返回同一 `staffId`，不新增 `staff_wechat_bind` 行；HTTP 200，`code=0`。 |
| AC-NPC-02 | 不同 `openid` 绑定已绑手机号 → 409 `BIND_CONFLICT`；响应不包含原绑定人姓名/门店/手机号。 |
| AC-NPC-03 | 一个 `staff_id` 只能有一个 ACTIVE openid；一个 openid 只能绑一个 `staff_id`；DB 唯一索引兜底。 |
| AC-NPC-04 | 未绑定/玩家 token 调 `/api/staff/*` → 401/403；NPC token 调玩家订单接口不能看到他人订单。 |
| AC-NPC-05 | 解绑需店长审批 + 短信验证；解绑后该 openid 不能再拉取任务/收入；审计记录 `before/after`。 |

#### B. 档期与任务（AC-NPC-06～10）

| 编号 | 验收标准 |
|---|---|
| AC-NPC-06 | 任务详情显示 `callTime`；默认 = `slot.start_at - makeup_min - prep_min`；门店覆盖值优先；无配置时默认提前 30 分钟，并显示「默认提前 30 分钟」。 |
| AC-NPC-07 | 接单后 `PENDING→CONFIRMED`；拒单必填原因，`CONFIRMED` 前可拒；拒单后原任务 `DECLINED`，`shift_gap` 新建且 `staff_id` 为空；门店调度台立即出现缺口。 |
| AC-NPC-08 | 超过响应截止（默认 call time -2h）未确认：系统发一次提醒；门店看到「待确认超时」；不自动拒单、不自动改派。 |
| AC-NPC-09 | 同一 NPC 同一时段跨店任务冲突：服务端 409 `TASK_CONFLICT`；响应只回「该时段已有安排」，不回其他门店名/场次/角色。 |
| AC-NPC-10 | 档期页跨店聚合本人任务，按 call time 排序；同一天多任务显示门店 chip；冲突/请假/等戏块可见；不出现其他 NPC 信息。 |

#### C. 到场、妆造与等戏（AC-NPC-11～15）

| 编号 | 验收标准 |
|---|---|
| AC-NPC-11 | 到场支持扫码/定位/手动；手动必填原因；三种方式都写 `task_time_log(ARRIVED)`，门店调度台 5 秒内可见（轮询/刷新）。 |
| AC-NPC-12 | NPC 可记录 `MAKEUP_START/READY/SHOW_START/SHOW_END/RELEASED`；事件按时间排序；重复事件幂等（同一任务同一事件同分钟不重复写）。 |
| AC-NPC-13 | 等戏：NPC 可开/关 `STANDBY` 时间窗；门店等戏池显示「在店/可到时间」；被派单后自动结束待命并写事件。 |
| AC-NPC-14 | 迟到：`ARRIVED > callTime + 15min` → 标记 `LATE`；门店可见；NPC 可填原因；不自动罚款/扣费。 |
| AC-NPC-15 | 收工后等戏时长 = 待命结束 - 待命开始 - 已上场时间；收入预估按门店配置费率计算；门店可更正时间并写审计。 |

#### D. 换班与请假（AC-NPC-16～20）

| 编号 | 验收标准 |
|---|---|
| AC-NPC-16 | 换班：NPC 发起 → 目标接受 → 门店审批 → 原子改派；原任务 `SWAPPED`，新任务归属目标；费用随任务转移；双方收到通知；任一环节失败整体回滚。 |
| AC-NPC-17 | 距 call time <2h 时，NPC 不能自行发起换班（按钮隐藏/422）；店长仍可改派；截止时间可按门店配置。 |
| AC-NPC-18 | 请假：受影响任务必须逐个选择「申请代班/放弃任务」；未处理不能提交（422 `LEAVE_HAS_ACTIVE_TASKS`）；批准后该时段禁止再派。 |
| AC-NPC-19 | 跨店请假：各店分别审批自己门店任务；所有受影响店通过后请假才 `APPROVED`；任一拒绝则 `REJECTED`，任务保持原状。 |
| AC-NPC-20 | 请假/换班审批通过后，NPC 档期与门店调度台同步；不会出现「休假中仍挂任务」；审计可查审批人/时间/原因。 |

#### E. 门店调度（AC-NPC-21～24）

| 编号 | 验收标准 |
|---|---|
| AC-NPC-21 | 调度台按日期显示人员时间轴、缺口、待确认、等戏、请假；缺口数 = 角色位需求 - 已确认/已到场人数；无角色位时回退角色人数。 |
| AC-NPC-22 | 候选人列表排除时段冲突/技能不符/未绑定/未成年限制；每行显示不推荐原因；跨店候选人仅 `staff_shop ACTIVE` 且门店策略允许；排序确定。 |
| AC-NPC-23 | 缺口邀请生成 `PENDING` 任务；同一 `gap+staff` 重复邀请幂等；多人邀请先接先得，其余自动过期/撤回；不重复占用同一人。 |
| AC-NPC-24 | 门店可补卡/更正到场时间，必填原因；NPC 端显示「门店已更正」；审计记录 before/after；不能删除原始事件。 |

#### F. 收入与合规（AC-NPC-25～28）

| 编号 | 验收标准 |
|---|---|
| AC-NPC-25 | 收入明细 = 任务费用快照（基础/妆造/等戏/交通/夜班/多角色）；门店改费率不回溯已派任务；按 `task.shop_id` 分组；不显示玩家手机号/订单金额。 |
| AC-NPC-26 | 费用疑问：NPC 提交后门店待办可见；门店回复后 NPC 可见；全程审计；MVP 不做资金动作。 |
| AC-NPC-27 | 未成年：`birth_date` <16 禁止绑定/派单；16-18 需监护人同意；夜班（结束 >22:00）与恐怖主题（horror_level ≥4）默认拦截，店长可授权覆盖并写审计。 |
| AC-NPC-28 | 合规字段仅本人/店长/授权角色可见；前台/区域运营看不到生日/监护人；导出/列表脱敏。 |

#### G. 兼容、隔离与降级（AC-NPC-29～32）

| 编号 | 验收标准 |
|---|---|
| AC-NPC-29 | 现有派单/接单/拒单/签到回归通过；无 `staff_shop` 行的老数据回退 `home_shop_id`；旧 `OPEN` 任务只读兼容，不新增。 |
| AC-NPC-30 | 门店 A 不能读取门店 B 的任务/收入/人员档案；跨店冲突只回「已有安排」；多店经理切换门店后数据隔离仍生效。 |
| AC-NPC-31 | 降级：NPC 未绑定，店长可手工维护可用性/call sheet；NPC 可通过短信/微信卡片查看任务并回复；不阻塞派单。 |
| AC-NPC-32 | 所有绑定/解绑、派单/改派、换班/请假审批、补卡、费用调整写 `audit_log`（actor/app_source/before/after/reason）。 |

### 5.6 指标与埋点

| 指标 | 口径 | 假设目标（试点校准） |
|---|---|---|
| 绑定率 | 已绑定 ACTIVE NPC / 门店 ACTIVE NPC | ≥70% |
| 接单率 | CONFIRMED / 派单 PENDING | ≥85% |
| 平均响应时长 | 派单 → 接/拒 | ≤30 分钟 |
| 缺口填补率 | FILLED gap / OPEN gap | ≥80% |
| 平均填补时长 | gap 创建 → 派单成功 | ≤10 分钟 |
| 等戏利用率 | 等戏被派单时长 / 等戏总时长 | ≥40% |
| 爽约率 | NO_SHOW / CONFIRMED | ≤5% |
| 换班成功率 | APPROVED / 发起 | ≥70% |
| NPC 30 日留存 | 30 天内再次接单 / 首单 NPC | ≥50% |
| 跨店接活占比 | 非主店任务 / 总任务 | 观察值 |
| 单场调度耗时 | 店长从打开缺口到派单 | ≤2 分钟 |

**埋点：** `staff_bind_success`、`staff_task_view`、`staff_accept/decline`、`staff_arrive`、`staff_standby_toggle`、`staff_swap_request`、`staff_leave_request`、`store_gap_open`、`store_candidate_view`、`store_invite_send`、`store_assign_success`、`staff_income_view`。

---

## 6. 风险、依赖与降级

### 6.1 风险表

| # | 风险 | 概率/影响 | 触发信号 | 缓解 |
|---|---|---|---|---|
| R-01 | NPC 不愿绑定/使用 | 高/高 | 绑定率 <30%，7 日回访 <20% | 同小程序扫码/邀请；不装 App；门店可代操作；短信/微信卡片；试点激励 |
| R-02 | 门店嫌维护可用性麻烦 | 中/高 | 调度台长期空白；店长仍打电话 | 异常驱动；默认「未设置也可派」；批量邀请；等戏池自动汇总 |
| R-03 | 等戏计费扯皮 | 高/中 | 费用异议多、结算慢 | 双方可见时间日志；门店确认；费率透明；MVP 不自动扣费 |
| R-04 | 跨店挖人/渠道冲突 | 中/高 | 门店投诉 NPC 被其他店挖走 | 门店-owned 池；跨店需门店策略/同意；不做公开人才库 |
| R-05 | 数据模型迁移风险 | 中/高 | `home_shop_id` 兼容问题、旧 OPEN 任务 | 回填 + 双读 + 回退；旧数据只读；灰度开关；DBA 评审 |
| R-06 | 状态/事件过多导致 bug | 中/中 | 重复打卡、状态卡死 | 主状态不变 + 事件流；幂等键；状态条件更新；审计 |
| R-07 | 收入争议/算错 | 中/高 | NPC 投诉、门店拒付 | 任务快照；明细拆解；门店确认；疑问通道；不自动代发 |
| R-08 | 未成年/工时合规 | 低/高 | 未成年夜班、超时 | 绑定年龄门禁；派单拦截；监护人同意；法务评审；审计 |
| R-09 | 个人信息/定位合规 | 中/高 | 隐私投诉、审核驳回 | 最小化采集；仅到场定位；脱敏；保留期；隐私政策 |
| R-10 | 微信订阅消息未过审 | 高/中 | 模板驳回 | 站内为准；短信关键兜底；不伪造 SENT（沿用现有约定） |
| R-11 | 账号串号/越权 | 中/高 | 玩家看到 staff 接口、A 店看到 B 店 | token 分离；staffId 作用域；门店校验；唯一索引；e2e 越权用例 |
| R-12 | 与 B2-1/块⑤ 重复改表 | 高/中 | 两批同时改 `task/staff` | 合并为一个「人员闭环」批次；先定数据模型再并行 |
| R-13 | 龙套没有智能机/微信 | 低/中 | 试点出现无法绑定 | C 降级：门店代维护 + 短信/电话；打印 call sheet |
| R-14 | 角色库维护成本高 | 中/中 | 门店不填角色 | 角色可选；默认「角色 1..N」；AI-07 生成角色卡草稿（已有能力） |

### 6.2 外部依赖

| 依赖 | 用途 | 状态 | 降级 |
|---|---|---|---|
| 微信小程序 appid/审核 | NPC 分包/订阅消息 | 现有小程序可复用；订阅模板需过审 | 站内 + 短信 |
| 微信订阅消息模板 | call time/变更/换班/结算 | 未接 | 站内为准；关键短信 |
| 短信通道 | 未绑定/关键提醒 | 现有 mock | 真实通道需采购 |
| 支付/代发 | 结算 | 未接 | MVP 不做代发 |
| 电子签/合同 | 劳务关系 | 无 | MVP 不做；线下 |
| 保险 |  NPC 安全 | 无 | 门店自行；Phase 3 |
| 实名/年龄校验 | 合规 | 无 | 人工/证件上传；法务确认 |

### 6.3 降级方案（C 模式）

当 NPC 绑定率低或门店不愿维护时：
1. 门店在调度台手工维护「可用/请假/等戏」；
2. 系统生成 call sheet（可打印/导出）；
3. NPC 通过短信/微信卡片接收任务，回复「1 接/2 拒」；
4. 店长代打卡/代记录时间；
5. 收入仍按任务快照，门店确认。
> 降级不阻塞派单，但会失去 NPC 侧自助与部分数据；作为过渡，不作为长期形态。

---

## 7. 分期与范围

### 7.1 Phase 1（MVP，建议本批）

**P0（先跑通闭环）：**
- 数据：`staff_shop` 回填/升级、`staff_wechat_bind`、`task.call_time/fee_*`、`shift_gap`、`task_time_log`、`slot_character`（可选回退）。
- NPC：绑定/资料（NPC-07）、工作台（NPC-01）、档期（NPC-02）、任务详情 + 接/拒/到场/收工（NPC-03）。
- 门店：调度台（ST-NPC-01）、候选人/派单（ST-NPC-02）、人员档案/邀请（ST-NPC-04）。
- 通知：派单/变更/提醒站内 + 微信订阅（未过审则站内）。
- 审计：绑定/派单/改派/补卡/费用调整。

**P1（MVP 内第二刀）：**
- 等戏/可接（NPC-04）+ 门店等戏池。
- 换班/请假（NPC-05）+ 审批收件箱（ST-NPC-03）。
- 收入预估/明细（NPC-06）。
- 合规字段与拦截（未成年/夜班）。
- 指标看板（调度台内嵌）。

**MVP 验收门槛：**
1. 单店试点：≥20 名 NPC，绑定率 ≥70%；
2. 缺口填补率 ≥80%，平均填补 ≤10 分钟；
3. 无越权/串店 P0；
4. 现有派单/核销/订单不回归；
5. 审计齐全，无「休假仍挂任务」。

### 7.2 Phase 2（效率与结算）

- 双向换班（A↔B 互换）、跨店请假统一审批；
- 缺口公开报名（仅绑定门店）、等戏自动计费 + 门店确认；
- 结算单/月度对账/按小时/交通/夜班/多角色；
- 微信订阅消息全量、日历导出、出勤报表；
- 角色库完整、一人多角/角色包、技能认证/培训；
- 门店间「共享 NPC」策略（需门店同意）。

**触发条件：** ≥3 家店稳定使用、≥50 名活跃 NPC、缺口填补率 <70% 或收入异议 >5%。

### 7.3 Phase 3（平台级演员池，可选）

- 平台级 NPC 池/独立小程序（B）；
- 跨店公开缺口/竞价（谨慎）；
- 评价/信用/保险/合同/个税/发票；
- 平台结算/代发（需金融合规）；
- 区域运营 NPC 供给看板。

**触发条件：** ≥10 家店、≥300 名活跃 NPC、跨店缺口需求 >30%、门店渠道政策与法务/财务方案就绪。

### 7.4 明确不做（本方案周期内）

- 独立 NPC App（Phase 3 前）；
- 公开抢单/竞价/悬赏；
- 平台代发工资/劳务合同/保险；
- 玩家对 NPC 公开评分；
- 人脸/连续定位/轨迹；
- 全自动排班；
- 一人多角（Phase 2 前）；
- 跨店公开人才库（Phase 3 前）。

---

## 8. 与现有路线图的关系

### 8.1 与员工自助（B2-1/B2-2）

- 员工自助目前 **NO-GO/未开工**；NPC 工作台不应在未修复的底座上直接堆功能。
- **建议：** 把 NPC 工作台作为员工自助的「第一个真实场景」，在 MVP 内同步修 B2-1 的 P0/P1：重复绑定 409、token 续期、冲突接单、出码端、缺卡判定、范围标识。
- **不新建第三个工程**；复用 `staff/` 分包与门店端。

### 8.2 与 B2.5 块⑤「员工闭环」

- 块⑤原范围：门店员工台（打卡码/解绑/请假/补卡/出勤异常）+ AI-07 手册 + 打印 + 账号邀请。
- NPC MVP 与块⑤重叠：绑定、请假、补卡、出勤、手册、账号邀请。
- **建议：** 将块⑤改名为「人员闭环（含 NPC 工作台）」，NPC 作为 P0 子集先做；DM/场控/全职员工的工资/排班后做。这样避免两批同时改 `task/staff/staff_leave`。
- 若用户坚持块⑤先做，则 NPC 只做「档期/等戏/换班」增量，绑定/请假/补卡复用块⑤，需一次数据模型对齐。

### 8.3 为什么现在重开「NPC 端」

- `product-deepening.md:198` 把「NPC 独立端」列入「本轮不做」；但当时没有 NPC 侧真实痛点输入，且 B2-1 未 GO。
- 现在的新证据：用户明确反馈「很多 NPC 相当于龙套，不知道怎么安排时间」；现有派单/请假/跨店/等戏的数据缺口会直接阻断供给弹性。
- 重开不等于扩范围：**只做 NPC 工作台 + 门店调度增强，不做独立 App/市场/代发**；用 MVP 门槛验证，不达标就退回 C 降级。
- 停止条件：试点绑定率 <30%、门店拒绝维护可用性、缺口填补率无改善 → 停止 NPC 端投入，保留门店调度与短信通知。

### 8.4 商业价值假设（待市场运营验证）

| 对象 | 价值 | 可量化指标 | 假设 |
|---|---|---|---|
| 门店 | 更快补位、更少空场、更少电话 | 缺口填补率、填补时长、空场率 | 填补时长下降 50% |
| 门店 | 等戏/妆造/交通成本可见 | 单场人力成本、等待时长 | 成本口径统一 |
| NPC | 档期自主、收入透明、跨店接活 | 绑定率、30 日留存、接单率 | 留存提升 |
| 平台 | 供给侧数据、跨店池、SaaS 增购 | 活跃 NPC、跨店占比 | 可作为 Pro/连锁版卖点 |
| 商业化 | 人员调度/结算模块增购；跨店池服务费；培训认证 | ARPU、增购率 | Phase 2/3 验证 |

> 以上为目标假设，不是承诺；需试点与市场运营共同校准。

---

## 9. 待拍板问题（不自行拍板）

| # | 问题 | 影响 | 默认处理（不阻塞草案） | 是否卡开工 |
|---|---|---|---|---|
| Q-NPC-01 | **NPC 归属**：门店资产还是平台资产？ | 决定 A+/B、结算主体、跨店政策、数据模型 | 短期门店-owned（A+）；平台池 Phase 3 | **是**（数据模型/权限） |
| Q-NPC-02 | 是否允许 NPC 跨店接活？谁同意？ | 决定 `staff_shop` 策略、候选人范围、渠道冲突 | 允许受邀跨店；目标店邀请 + 本店关系 ACTIVE；不做公开池 | **是**（API/权限） |
| Q-NPC-03 | 等戏是否计费、费率、起算点？ | 决定费用模型与争议 | 门店请求的待命计费；NPC 自愿不计；场间等默认不计；费率门店配置 | **是**（结算） |
| Q-NPC-04 | 未成年用工边界？ | 合规/上架/保险 | <16 禁止；16-18 监护人同意 + 夜班/恐怖限制；法务确认 | **是**（合规） |
| Q-NPC-05 | 结算周期/主体/是否代发？ | 财务/合同/发票 | 门店按月结算；平台不代发；MVP 只确认 | 否（Phase 2） |
| Q-NPC-06 | 角色颗粒度：必须配置角色库吗？ | UI/数据/门店负担 | 可选；无角色库回退人数；默认「角色 1..N」 | 否 |
| Q-NPC-07 | 一人多角/角色包是否 MVP？ | 排班/费用/冲突 | MVP 不做；Phase 2 | 否 |
| Q-NPC-08 | 换班截止时间与审批权？ | 运营/体验 | call time -2h；店长审批；前台可发起不可批 | **是**（规则） |
| Q-NPC-09 | 跨店请假谁批？ | 流程/权限 | 各店分别批自己任务；全通过才生效 | **是**（流程） |
| Q-NPC-10 | 绑定/解绑规则？ | 安全/客服 | 一个微信一个档案；解绑店长审批 + 短信 | **是**（安全） |
| Q-NPC-11 | 定位/个人信息保留多久？ | 合规/隐私 | 仅到场定位；日志 90 天；生日仅合规可见 | 否（法务） |
| Q-NPC-12 | 与 B2-1/块⑤ 的批次关系？ | 排期/重复改表 | 合并为「人员闭环」，NPC 为 P0 | **是**（排期） |
| Q-NPC-13 | 通知渠道优先级？ | 到达率/成本 | 站内 > 微信订阅 > 短信关键；不伪造 SENT | 否 |
| Q-NPC-14 | `HOST` 的业务含义？ | 角色枚举/统计 | 暂映射 `CONTROL`；确认后统一 | 否（但需清理） |
| Q-NPC-15 | 是否需要平台运营端 NPC 池？ | 范围/商业化 | MVP 不做；Phase 3 | 否 |

---

## 10. 假设

| # | 假设 | 若假设不成立的影响 |
|---|---|---|
| A-01 | 未来 12 个月 NPC 仍以门店自招为主，平台池不是主业务 | 若平台池是战略，B 需提前，数据模型要加平台身份/钱包 |
| A-02 | 目标 NPC 以微信小程序为主，不习惯装新 App | 若大量 NPC 不用微信，C 降级为主 |
| A-03 | 门店能提供 call time/妆造分钟；不能则用默认 30 分钟 | 默认值不准会导致到场/等戏争议 |
| A-04 | 主流结算仍是按场 + 补贴，按小时是少数 | 若按小时为主，费用模型需前置 |
| A-05 | MVP 不做代发，门店线下结算 | 若要求平台代发，需金融/劳务合规，Phase 提前 |
| A-06 | 一个 NPC 可多店，但有一个主店 | 若人人单店，`staff_shop` 可简化 |
| A-07 | 未成年 NPC 比例低但必须处理 | 若比例高，合规/保险/培训成本大幅上升 |
| A-08 | 微信订阅消息可能延迟/未过审，站内是真相源 | 若强依赖订阅，需短信预算/通道 |

---

## 11. 证据索引

| 主题 | 证据 |
|---|---|
| 人员/技能/多店表 | `apps/api/src/scripts/seed.ts:188-206`；`apps/api/src/modules/imports/imports.service.ts:383-412` |
| 只按主店查人员 | `apps/api/src/modules/shops/shops.service.ts:389-420` |
| 跨店派单硬拦截 | `apps/api/src/modules/slots/slots.service.ts:639-653, 678-680` |
| 派单冲突校验 | `apps/api/src/modules/slots/slots.service.ts:699-713` |
| 任务状态/接拒/签到 | `apps/api/src/modules/tasks/tasks.service.ts:137-241` |
| 拒单生成挂本人的 OPEN | `apps/api/src/modules/tasks/tasks.service.ts:176-195` |
| 主题/场次角色人数 | `apps/api/src/modules/slots/slots.service.ts:1223-1240`；`slots.service.ts:298-305` |
| 角色枚举 | `apps/api/src/modules/slots/dto/slot.dto.ts:15-30`；`packages/types/src/index.ts:27-31` |
| 派单通知走企微 | `apps/api/src/modules/slots/slots.service.ts:746-764`；`apps/api/src/modules/notifications/notifications.service.ts:27-38` |
| 门店派单候选人无可用性 | `apps/store/src/views/DispatchView.vue:44-46` |
| 人员设置只读 | `apps/store/src/views/SettingsView.vue:534-558` |
| 小程序无 staff 入口 | `apps/mini/src/pages.json` |
| `/api/staff` 默认 404 | `README.md:129-132`；`apps/api/src/modules/tasks/staff-tasks.controller.ts:1-9` |
| 员工自助 B2-2 未开工 | `docs/b2-acceptance.md:87-104` |
| 员工端缺陷 E-1～E-4 / 块⑤ | `deepening/product-deepening.md:61-72, 255-265` |
| NPC 端曾列「本轮不做」 | `deepening/product-deepening.md:198` |
| 玩家侧角色配置错位 | `/trae/shared/.../deepening/player-experience-product.md:14, 39`（同工作区只读核对） |

---

## 12. 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v1.0 | 2026-12-16 | 首版：现状口径纠正；7 页复用判定；固定员工假设 12 条；NPC 缺口 14 条；三形态加权比较；推荐 A+；MVP 7 个 NPC 页 + 4 个门店页；数据模型/API/32 条 AC/风险/分期/15 个待拍板。 |
