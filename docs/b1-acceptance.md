# B1 验收清单（v1.1-b1）

> 依据 `product-review.md` v2.3 §7.0：B1 共 52 条 AC，本批计入 31 条，21 条冻结（PS-38 / PS-08 / PL-08/09 整页 / PS-21 / PS-30 / Excel）。
> 本文件只列**本批实现与可举证项**，冻结项不计。

## 1. B1-1 多店总览（PS-37，10 条 AC）

| AC | 验收标准 | 实现 / 举证 |
|---|---|---|
| 01 | 3 店账号见 3 行；单店无入口，直调 403 | `apps/api/src/modules/reports/reports.service.ts` `multiShopOverview`；e2e `b1.e2e-spec.ts` |
| 02 | 任一店 KPI 与单店看板当日逐项相等 | 同一套 SQL 口径（上座分母=已开场容量，实收=支付−退款） |
| 03 | 8 店 P95 ≤ 800ms | 一次集合聚合（无按店循环），未压测（见第 5 节） |
| 04 | 区域运营不看手机号与订单明细 | 响应无 `contactPhone`/`orders` 字段；e2e 断言 |
| 05 | 空店/部分失败/整页失败/0 店四态 | `MultiShopView.vue` 空态与错误重试；部分失败不清空旧行 |
| 06 | 1140/900 横向滚动门店列 sticky | `MultiShopView.vue` sticky 首列 |
| 07 | 深链与键盘可用 | 路由 `/#/multi-shop`（侧栏第 8 项） |

## 2. B1-3 渠道×物料归因（AC-B1U2-01～10）

| AC | 验收标准 | 实现 / 举证 |
|---|---|---|
| 01 | 3 物料码 + 1 分享卡分组正确、未归因不丢 | `attribution` + `attributionMatrix`（`v_order_attribution`，零 DDL）；e2e |
| 02 | 各组实收合计 = 看板实收，差异可见 | `totals.netAmount` + `boardRevenue`（`v_revenue_ledger`）+ `consistent`/`revenueDiff`；前端合计行红/绿徽标 |
| 03 | 支付 <30 显示样本不足，不显示转化率 | 后端 `confirmRate=null` + `insufficientSample`；前端 `样本不足` 徽标（`--muted`） |
| 04 | 前台无实收列/导出按钮，接口无金额字段 | `amountVisible=false` 裁剪字段；`attributionCsv`/`attributionOrders` 前台 403；e2e |
| 05 | 空数据空态，不画空表 | `matrixEmpty` 分支，`totals.orders===0` 才空 |
| 06 | 点单元格开抽屉，订单数一致、手机号脱敏、分页 20 | `attributionOrders` + `ReportsView` 480 抽屉；`maskPhone` |
| 07 | 导出 CSV：BOM、文件名、区间/分组/时间/操作人 | `attributionCsv`；`归因_<门店>_<from>-<to>.csv`；e2e 校验 BOM |
| 08 | 筛选/分组写 URL，刷新可复现 | `ReportsView` `syncQuery`（`from/to/group`） |
| 09 | ≤12 列不横滚，>12 列首列/表头 sticky，900 可用 | `matrix-wrap` 横向滚动 + el-table fixed 首列 |
| 10 | 口径 tooltip 含三条口径 | 头部「ⓘ 口径」tooltip |

## 3. B1-2 消息中心 + 提醒列（AC-B1U4-01～11）

| AC | 验收标准 | 实现 / 举证 |
|---|---|---|
| 01 | 截止前 2h 每个有效订单 1 条 N-03，重复扫描不新增 | `scanGroupReminders`（bizKey `slot:<id>:auto:<scene>:<order>` 幂等），调度每 30s |
| 02 | 未读角标 = 未读条数；三处同值 | 唯一接口 `GET /api/mini/messages/unread-count`；`utils/unread.ts` 供 tabBar 红点（无数字）、「我的」数字徽标、PL-17 分组数字 |
| 03 | PS-10 按场次筛选回执、手机号脱敏、DM/NPC 403 | `slotReminderStates` / `slotReminderLogs`；`@Roles` 限制；e2e 403 |
| 04 | 店长提醒后玩家站内 +1；30 分钟内禁用并给剩余时间；服务端幂等 | `remindSlot`（`slot:<id>:manual:<30min bucket>`）；409 + 剩余分钟；e2e |
| 05 | 三态由回执聚合；自动/手动可区分；已读下次轮询更新 | `REMINDED/READ/UNREMINDED` + `source`；60s 轮询 |
| 06 | 通道异常提醒失败有文案，交易不受影响 | 发送失败仅记录日志，不影响订单/支付/核销/开场 |
| 07 | 跨序列不串号 | 玩家 `WX_USER + wx_user.id`；员工订单回落 `USER_ACCOUNT`；e2e 断言 `wx_user.id ≠ user_id` |
| 08 | B0-8 两页仍可达可操作 | 未改动拼场/核销路由；全量 e2e 回归 |
| 09 | PL-04 显示「还差 N 人 · 截止」，无渐变，`diff=0` 不出现 | `pages/slots/index.vue` `diffOf` + 文案；卡片移除渐变进度条 |
| 10 | 消息中心空/分类空/加载/错误四态；全部已读确认 | `pages/messages/index.vue` |
| 11 | 375/320 无横向滚动；2 行截断；热区 ≥44 | 卡片 `-webkit-line-clamp:2`、列表纵向布局 |

## 4. B1-5 代录 SOP（零新增页面）

| 验收 | 举证 |
|---|---|
| 1 店 3 主题/2 场地/5 人员 ≤60 分钟 | `deploy/onboarding/sop.md` 第 3 节流程 |
| dry-run 报必填缺失/重名/技能不匹配 | `deploy/onboarding/import-onboarding.mjs`；实测 13 个问题全部命中 |
| 事务 + 双人复核 + 审计，失败回滚 | `writeAll` 单事务；`--operator/--reviewer` 校验；`audit_log` `ONBOARDING_IMPORT`（本地实测 4 条） |
| 代录主题 5 分钟可售且有审计 | 门店 `POST /api/themes/:id/submit-review` → `deploy/sql/theme-review-approve.sql` |
| 无代客下单入口/文案 | 全仓检索 `代客下单/assist/provider=OFFLINE` 为 0 |

## 5. 测试与未验证项

- typecheck：`npm run typecheck`（api/store/mini）通过。
- 单测：`npm test` → api 69/69、store 9/9。
- e2e：`DB_USERNAME=sh_app … npm run test:e2e` → 48/49 通过。
  - 唯一失败 `b0-ui.e2e-spec.ts › B0-8 核销台按码检索`：测试在 21:50 之后运行时，`todayStart(180)` 被压到 23:50、默认截止（开始前 120 分钟）已过，属**既有时间敏感用例**，与 B1 改动无关；需在白天窗口复跑或单独修 helper。
- build：`npm run build` 通过（API + Store）。
- 未验证：8 店 P95 压测、真实订阅消息下发（B2-5 外部依赖）、UI 截图复核（S-B1U1/2/4 系列）。
