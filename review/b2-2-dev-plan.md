# B2-2 员工自助：技术准备与实现计划

> 状态：仅技术准备，**未改代码、未建迁移、未提交**。
> 形态已定：玩家小程序分包，不新增第三个工程；请假审批人 = 店长。
> 本文件用于对齐产品/UI/DBA 规格，规格确认后再按第 5 节批次开工。

## 1. 结论

1. **技术路线可行**：现有 `task` 的接单/拒单/签到已经按“本人任务”做了权限收敛，员工端可直接复用，不需要重写派单逻辑。
2. **真正缺的不是接口数量，而是身份链路**：目前没有员工登录/绑定接口，`staff_wechat_bind` 零引用，并且 `staff.user_id` 允许为空（示例数据里老周、王师傅就没有账号）。这是开工前必须先定模型的地方。
3. **分包不碰玩家主包导航**：员工页全部放 `staff/` 分包，主包只保留一个轻入口页承接扫码/分享落地；员工页不使用原生 tabBar，改用分页内自定义底栏，避免与玩家 tabBar 冲突。
4. **建议新增 JWT `scope` 声明**（`PLAYER` / `STAFF`）：目前只靠 `roles` 区分，员工 token 没有 `wxUserId`，部分玩家接口会走到空值分支，属于隐性风险。
5. **零 DDL 可做完**：`staff_leave`、`staff_wechat_bind`、`settlement_record`、`staff_availability` 都已建；只需补最小权限授权。若绑定需要一次性令牌，优先复用 `qr_code.scene`，不新增表。

## 2. 现状核对

### 2.1 `/api/staff/*` 现有开关

| 项 | 现状 | 位置 |
|---|---|---|
| 命名空间开关 | `V1_STAFF_NAMESPACE_ENABLED`，默认 `false` | `apps/api/src/modules/tasks/tasks.module.ts:8` |
| 已注册的 staff 接口 | 仅 `staff/tasks`，继承 `TasksController` | `apps/api/src/modules/tasks/staff-tasks.controller.ts:9` |
| 默认行为 | 未开启时 `/api/staff/tasks` 404；e2e 有断言 | `apps/api/test/acceptance-fixes.e2e-spec.ts:281` |
| 配置样例/文档 | `.env.example:49`、`README.md:127` | — |

已暴露能力（开启后）：`GET /staff/tasks`、`POST /staff/tasks/:id/accept`、`/decline`、`/checkin`。

### 2.2 鉴权现状

| 项 | 现状 | 影响 |
|---|---|---|
| 全局守卫 | `JwtAuthGuard` + `RolesGuard` 全局注册 | 新接口默认受保护，必须显式 `@Roles` |
| 员工登录 | 只有 `/auth/login` 的 `accountType=STAFF`（手机号 + mock 验证码），依赖 `user_account.account_type='STAFF'` + `shop_member` | 小程序内没有员工登录入口，也没有绑定 |
| 玩家登录 | `/mini/auth/login`，只签发 `PLAYER` + `wxUserId` | 员工分包不能直接复用 |
| 员工任务权限 | `TasksService.loadTask()`：非店长/前台时要求 `staff.user_id === 当前 userId` | 可直接复用，无需改 WHERE |
| 员工列表范围 | `TasksService.list()`：DM/NPC 只看 `st.user_id = 当前 userId` | 可直接复用 |
| 审计 | accept/decline/checkin 已写 `audit_log`（操作人/时间/对象/前后值） | 请假审批、绑定需沿用同一口径 |

### 2.3 表结构核对

| 表 | 关键字段 | 现状 | 缺口 |
|---|---|---|---|
| `staff` | `user_id`（可空）、`home_shop_id`、`per_show_fee`、`status` | 已用 | `user_id=NULL` 的员工无法登录 |
| `staff_shop` | 可服务门店 | 已用 | 无 |
| `staff_skill` | 主题/角色/难度 | 已用 | 无 |
| `staff_availability` | 周几 + 时段 | **零引用** | 员工“可排时间”页需要接口 |
| `task` | `status`：OPEN/PENDING/CONFIRMED/DECLINED/CHECKED_IN/DONE/ABSENT/REPLACED/SETTLING/SETTLED | 已用 | 员工端没有“完成/签退”接口 |
| `staff_leave` | `shop_id/staff_id/start_at/end_at/reason_type/reason/status/reviewed_by/reviewed_at` | **零引用** | 无接口、无审批 UI、无任务联动 |
| `staff_wechat_bind` | `staff_id/app_id/openid/unionid/expire_at/status`，唯一键 `(app_id,openid)` | **零引用** | 无绑定/解绑/免登逻辑 |
| `settlement_record` | `task_id/staff_id/shop_id/amount/status/period` | **零引用** | 我的收入无数据来源口径 |
| 最小权限脚本 | 已授权 `staff/staff_skill/staff_shop` | — | **缺** `staff_leave`、`staff_wechat_bind`、`staff_availability`、`settlement_record` |

### 2.4 可复用点

| 能力 | 复用方式 |
|---|---|
| 任务列表/接/拒/签到 | 直接开放现有 `TasksService`；拒单已保留 `DECLINED` 历史并生成 `OPEN` 待改派任务 |
| 审计 | `AuditService.write()`，`appSource` 传 `STAFF`（`app-source.ts` 已有 `STAFF` 枚举） |
| 门店审批视角 | 门店端已有人员列表、任务列表、请假/替补入口位；审批接口放 `store/staff/leaves/*`，仅店长 |
| 一次性令牌 | 优先复用 `qr_code`（`scene` ≤32 字符、`material=DM_CARD`、`status`），不建新表 |
| 订阅消息 | 员工任务变更走 N-11/N-14；当前真实下发仍 `EXTERNAL_BLOCKED`，站内兜底 |

### 2.5 缺口清单（按阻塞度）

**P0（不定就无法开工）**
1. 员工账号从哪来：`staff.user_id=NULL` 的人如何开通（店长代开 vs 员工自助注册）。
2. 绑定凭证：扫码一次性令牌存哪里、有效期多久、能否解绑/换微信。
3. 员工 token 与玩家 token 的隔离规则（是否新增 `scope`，员工能否看订单金额/玩家手机号）。

**P1（接口缺口）**
4. `staff/auth/*`：绑定、登录、当前身份、解绑。
5. `staff/leaves`：提交/撤回/我的请假；`store/staff/leaves`：店长审批。
6. 请假通过后的任务联动（改派/转 OPEN/只提醒）。
7. `staff/income`：按场收入的取数口径（任务费用 vs 结算记录）。
8. `staff/tasks/:id/complete`（签退/完成）是否需要，以及由谁触发。
9. `staff/availability`：可排时间是否纳入本批（PRD 4.4“我的”里有）。
10. 最小权限补 4 张表。

**P2**
11. 员工入口在主包的位置与扫码 scene 规则。
12. 消息深链（订阅消息 → 任务详情）与 7 天免登。

## 3. 小程序分包与身份切换

### 3.1 目录与路由

现状：`apps/mini/src/pages.json` 只有主包 13 页，`subPackages` 为空；tabBar 为玩家“首页/订单/我的”。

计划（不改玩家主包页面）：

```text
pages.json
├── pages（主包，只加 1 页）
│   └── pages/staff-entry/index        扫码/分享落地 + 身份判断 + 跳分包
└── subPackages
    └── root: "staff"
        ├── pages/tasks/index          我的任务（今日/本周）
        ├── pages/task-detail/index    场次/角色/费用/接单/拒单/请假/打卡
        ├── pages/leave/index          提交请假 + 我的请假记录
        ├── pages/income/index         我的收入（只读）
        ├── pages/profile/index        可排时间/账号/解绑/切换为玩家
        └── pages/bind/index           手机号+验证码绑定（或扫码结果落地）
```

**tabBar 隔离**：uni-app 原生 tabBar 只能挂主包页面，员工页是分包非 tab 页，进入后原生 tabBar 不显示。员工页用 `staff/components/StaffTabBar.vue` 做页内底栏（任务/收入/我的），不注册到 `tabBar.list`，因此：
- 玩家 tabBar 不变；
- 员工页不会出现“首页/订单/我的”玩家导航；
- 返回玩家身份 = `uni.reLaunch('/pages/home/index')`。

### 3.2 身份与 token

现状：只有一个 `sh_mini_token`，`ensureLogin()` 自动用 `code='demo'` 登玩家（`apps/mini/src/utils/api.ts:13-62`）。

计划：
- 存储两个 key：`sh_mini_token`（玩家）、`sh_staff_token`（员工）、`sh_active_identity`（`PLAYER|STAFF`）。
- `api-client` 的 `getToken` 改为按 activeIdentity 读取；员工请求统一走 `/staff/*`。
- 进入员工分包前必须校验 `staffToken`：调用 `GET /staff/auth/me`，失败则跳 `staff/pages/bind`。
- 切换按钮：员工“我的 → 切换为玩家”只切 activeIdentity 并 `reLaunch` 玩家首页；反向从玩家“我的 → 员工助手”进入前校验员工 token，未绑定则跳绑定页。
- JWT 增加 `scope`：`PLAYER`（含 `wxUserId`）/ `STAFF`（含 `staffId`、`roles=DM/NPC/VENUE`）。`RolesGuard` 之外再加一个轻量 `IdentityScopeGuard`，避免员工 token 误入玩家订单接口。

### 3.3 绑定流程（两个方案，等产品/DBA 选）

| 方案 | 流程 | 优点 | 风险 |
|---|---|---|---|
| A. 扫码绑定（推荐） | 店长在门店端“人员”生成一次性码（复用 `qr_code`，`scene=E|<shopId>|<random>`，`material=DM_CARD`）→ 员工微信扫码 → `pages/staff-entry` 带 scene → `POST /staff/auth/bind-by-scene` → 校验码 ACTIVE 且未过期 → 绑定 openid 到 `staff_wechat_bind` → 签发员工 token → 码置 DISABLED | 不依赖短信；绑定即门店授权 | `qr_code` 无过期字段，需要 DBA 定“过期=按 created_at + N 分钟”还是加字段 |
| B. 手机号绑定 | 员工输入手机号 + 验证码（mock 阶段固定码）→ 匹配 `staff.phone` → 绑定 openid | 无码也能用；兼职换设备方便 | 手机号撞号/离职回收；与玩家手机号可能重复 |

两种方案都需回答：`staff.user_id` 为空时，是“绑定即创建 `user_account(STAFF)` + `shop_member(DM/NPC)`”，还是“店长先开通账号，员工只能绑定已有账号”。**这是数据模型变更，必须产品/DBA 拍板后再写。**

## 4. 后端模块划分

建议新增一个 `apps/api/src/modules/staff/`，不把所有东西塞进 `tasks`：

```text
modules/staff/
├── staff.module.ts
├── staff-auth.controller.ts      /staff/auth/*
├── staff-auth.service.ts         绑定、登录、me、解绑
├── staff-leave.controller.ts     /staff/leaves + /store/staff/leaves
├── staff-leave.service.ts        提交/撤回/审批 + 任务联动
├── staff-income.controller.ts    /staff/income
├── staff-income.service.ts       settlement_record + task 聚合
└── staff-profile.controller.ts   /staff/availability（若纳入）
```

### 4.1 接口清单（草案）

| 方法 | 路径 | 角色 | 复用/说明 |
|---|---|---|---|
| POST | `/staff/auth/bind-by-scene` | 公开+scene | 校验一次性码，写 `staff_wechat_bind` |
| POST | `/staff/auth/bind-by-phone` | 公开 | 手机号+验证码，写绑定 |
| POST | `/staff/auth/login` | 公开 | openid → 有效绑定 → 员工 token |
| GET | `/staff/auth/me` | DM/NPC/VENUE | 返回 staffId、门店、角色、绑定状态 |
| POST | `/staff/auth/unbind` | DM/NPC | `status=REVOKED` + 审计 |
| GET | `/staff/tasks` | DM/NPC/VENUE | 复用 `TasksService.list`（自身范围） |
| POST | `/staff/tasks/:id/accept` | 本人 | 复用 |
| POST | `/staff/tasks/:id/decline` | 本人 | 复用，原因必填 |
| POST | `/staff/tasks/:id/checkin` | 本人 | 复用 |
| POST | `/staff/tasks/:id/complete` | 本人 | **待定**：签退/完成是否本批 |
| GET | `/staff/leaves` | 本人 | 我的请假 |
| POST | `/staff/leaves` | 本人 | 提交/撤回（同一路径用 action 区分） |
| GET | `/store/staff/leaves` | 店长 | 待审批列表 |
| POST | `/store/staff/leaves/:id/approve` | 店长 | 审批通过 + 任务联动 |
| POST | `/store/staff/leaves/:id/reject` | 店长 | 审批拒绝 + 原因 |
| GET | `/staff/income` | 本人 | 按 `period` 聚合，只读 |
| GET/POST | `/staff/availability` | 本人 | 若纳入本批 |

> 遵循团队约定：只用 GET/POST，不用 PATCH/PUT/DELETE。

### 4.2 请假状态机与任务联动

- `PENDING → APPROVED / REJECTED / CANCELLED`，审批人必须是 `shop_member.role_code='SHOP_MANAGER'` 且 `staff.home_shop_id` 对应门店。
- 审批通过时的任务处理有 3 种口径，必须产品选：
  1. **复用拒单语义**（推荐）：请假时间窗内该员工 `PENDING/CONFIRMED` 任务置 `DECLINED`（`decline_reason='请假'`），并生成 `OPEN` 待改派任务，保留原任务历史；
  2. 只把任务标 `ABSENT`，由店长手工改派；
  3. 只发站内提醒，不改任务状态（最轻）。
- 无论选哪种，审批与任务变更必须在同一事务，写审计（请假单号、影响任务 ID 列表）。

### 4.3 我的收入

数据来源两者都存在，需产品定口径：
- `task.fee_amount`：派单时约定的按场费用，任务 `DONE/SETTLED` 后可见；
- `settlement_record`：门店确认为结算后的金额与周期。

建议：页面展示“按场费用（任务）+ 结算状态（settlement_record）”，默认只读、只返回本人；不返回玩家手机号、订单金额。若本批 `settlement_record` 仍无写入路径，则先展示任务费用并明确“待门店结算”。

### 4.4 最小权限与审计

实现时需在 `deploy/sql/least-privilege-grants.sql` 补：

```text
staff_leave          SELECT, INSERT, UPDATE
staff_wechat_bind    SELECT, INSERT, UPDATE
staff_availability   SELECT, INSERT, UPDATE
settlement_record    SELECT
```

审计动作建议：`STAFF_BIND`、`STAFF_UNBIND`、`LEAVE_APPLY`、`LEAVE_CANCEL`、`LEAVE_APPROVE`、`LEAVE_REJECT`，全部带 `app_source=STAFF`、操作人、对象、前后值。

## 5. 建议实施批次（等规格确认后）

| 批次 | 内容 | 前置 |
|---|---|---|
| B2-2a | 分包骨架 + 员工登录/绑定 + `staff/tasks` 只读与接/拒/打卡 | DBA 绑定模型、产品账号开通口径 |
| B2-2b | 请假提交/撤回 + 店长审批 + 任务联动 | 产品选联动口径、UI 审批页 |
| B2-2c | 我的收入 + 绑定/解绑 + 可排时间（若纳入） | 产品定收入口径、DBA 补授权 |
| B2-2d | 消息深链、7 天免登、切换身份打磨 | 订阅消息外部依赖可仍为 `EXTERNAL_BLOCKED` |

每批交付：typecheck/单测/e2e/build + 验收清单；不 push、不动 main。

## 6. 测试计划（实现时）

- 单测：绑定 token 过期/复用、请假时间窗与状态机、收入聚合口径、scope 守卫。
- e2e：
  - 未绑定员工访问 `/staff/*` → 401/403，不 5xx；
  - 绑定后只看本人任务；接/拒/打卡后门店列表状态同步；
  - 请假审批通过后任务按选定口径变更且审计可查；
  - 员工 token 访问玩家订单/金额接口被拒；
  - 店长审批越权（跨店）403；
  - 解绑后 token 失效。
- 兼容：`V1_STAFF_NAMESPACE_ENABLED=false` 时 `/api/staff/*` 仍 404，玩家包不受影响。

## 7. 需产品 / UI / DBA 确认的问题

### 产品
1. `staff.user_id=NULL` 的员工（如老周、王师傅）如何开通账号：店长代开，还是员工绑定手机号时自动创建？
2. 绑定方式选 A 扫码还是 B 手机号，或两者都要？
3. 请假审批通过后，任务联动选 4.2 的哪一种口径？
4. 我的收入展示“任务费用”还是“结算金额”，未结算如何表述？
5. 员工端是否需要“完成/签退”，还是只到“打卡”？
6. 员工是否可见本人任务的费用金额？（PRD 4.4 有“我的收入”，但 B2-1 验收写“员工不可见金额”）

### UI
7. 员工分包的任务列表/详情/请假/收入四页视觉稿；是否沿用暗夜主题。
8. 页内底栏（任务/收入/我的）与玩家 tabBar 的切换动效、入口位置（玩家“我的”里的员工助手入口）。
9. 绑定页的扫码失败/手机号撞号/账号未开通三种错误态。
10. 店长端请假审批入口放“人员”还是“派单”页。

### DBA
11. `staff_wechat_bind.app_id` 用小程序 AppID 还是保留 `staff_h5`？同一 openid 同时是玩家和员工时唯一键是否够用。
12. 一次性绑定码复用 `qr_code` 是否可接受？过期策略（加字段 vs 按 `created_at`+N 分钟）与消费后置 `DISABLED` 是否够。
13. 绑定即创建 `user_account(STAFF)` + `shop_member(DM/NPC)` 是否会破坏现有账号/权限模型？是否改为店长先开通。
14. `staff_leave` 审批通过后的任务状态变更是否允许改写历史任务，还是只新增 `OPEN` 替班任务。
15. 最小权限补 4 张表（见 4.4）是否按 SELECT/INSERT/UPDATE 最小化。
16. 员工 token 增加 `scope` 声明是否可接受；是否需要旧 token 兼容期。

## 8. 风险与不做

- **绑定率低** → 接单率假低；需要店长端“未绑定员工”提示（UI 待定）。
- **拒单/请假后无人可派** → 跨店调剂仍属 V1.2，本批只在门店内改派。
- **身份混用** → 若不做 `scope`，员工 token 访问玩家接口可能出现空数据或 500；列为 P0。
- **不做**：跨店调剂、员工排班算法、工资结算线上化、真实订阅消息下发（仍 `EXTERNAL_BLOCKED`）。
