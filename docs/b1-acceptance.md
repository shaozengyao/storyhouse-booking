# B1 验收清单（v1.1-b1）

> 依据 `product-review.md` v2.4 §7.0/§7.0.1：B1 共 52 条 AC，本批计入 31 条，21 条冻结（PS-38 / PS-08 / PL-08/09 整页 / PS-21 / PS-30 / Excel）；另有 §7.0.1 收口 AC-C01～C04。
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
| 代录主题 5 分钟可售且有审计 | 门店 `POST /api/themes/:id/submit-review` → `deploy/sql/theme-review-approve.sql`（B2.5 起改走运营端 `/ops/themes/reviews`，脚本已停用） |
| 无代客下单入口/文案 | 全仓检索 `代客下单/assist/provider=OFFLINE` 为 0 |

## 5. 独立验收修复记录（第二轮）

| # | 问题 | 修复 | 举证 |
|---|---|---|---|
| 1 | 区域运营越权 | `shop-access.ts` 去掉 REGIONAL_OPS 绕过，只认 `user.shopIds` | 单测 `shop-access.spec.ts`；e2e「区域运营只访问授权门店」1/9102 均 403 |
| 2 | PS-37 空场口径 | `emptySlots = 当日 sold_seats=0 场次数`；上座无已开场容量按 0%，空店由 `state=EMPTY` 表达，与 PS-02 同日同店一致 | e2e 断言 `occupancyRate` 为 number；单测空店 0 |
| 3 | PS-20 合计差 ≠0 | 看板实收改为与矩阵同源同日期基准（场次开场日、支付−退款），带筛选时不做整店对账 | e2e `consistent=true`、`revenueDiff=0` |
| 4 | B1-4 回写 0/6 | `prd-v2.md` §7.5/§8.8/§9.2/§9.3/§16 已回写；`design/handoff/page-spec-index.md` 增 PS-37/PL-17；`tokens.css` 增 B1 尺寸段与 `@media print` | 共享文件 diff |
| 5 | B1-5 空店失败 | 模板补齐第 3 主题与第 5 人，3 个主题均有可排班 DM；空店 dry-run 通过 | `deploy/onboarding/templates/`；空店实测 0 error |
| 6a | n<30 明细仍显示百分比 | 分组明细在 `insufficientSample` 时显示「样本不足」，不显示支付率/成局率 | `ReportsView.vue` |
| 6b | 非法日期 500 | 报表全部入参统一 `assertIsoDate`，非法返回 400 | e2e 非法日期 400 |
| 6c | Store 生产产物含演示文案 | 移除「支付通道暂未接入」「演示环境…」，其余改测试/模拟表述 | `npm run build` 后 `grep 演示 apps/store/dist` 为 0 |
| 6d | PS-37 缺 chip/平均上座/sticky/键盘/失败清空 | 5 个待办 chip、加权平均上座、门店列 sticky、按钮可 Tab/Enter、失败保留旧数据 | `MultiShopView.vue` |
| 6e | 消息中心邀请热区 <44px | 操作 chip `min-height:44px` | `pages/messages/index.vue` |
| 6f | `todayStart(180)` 时间敏感 | helper 显式生成未来截止；临近午夜回退包场模式，核销链路不变 | `b0-ui.e2e-spec.ts` |
| 7 | 生产包支付文案 | 改为「请在订单详情查看支付状态」；演示支付移入 `api/demo.ts`，由 `__DEMO_MODE__` 构建常量守卫 | 生产包扫描 `mock/settle`、`暂未开放`、`演示` 均为 0；`VITE_DEMO_MODE=true` 时才产出 demo chunk |
| 8 | PS-37 待办 chip 与落页两套口径 | chip 数统一由 `pendingCountsByShop` 提供（新增 `GET /api/store/overview/pending-counts`）；落页参数：`?view=group&filter=grouping\|diff1`、`?filter=pending&role=DM`、`?filter=pending-start`、`?refund=pending`；删除 `pendingReset` 与 `utils/todo.ts` | e2e AC-C01～C04；`battle.spec.ts` / `slot.spec.ts` |
| 9 | tokens.json 未同步 | 新增 `sizesB1`（11 个尺寸）与 `tokens.css` 逐项一致，版本 2.3.0 | 11/11 key 匹配 |
| 10 | 可售矩阵章节误写 | 改为 §9.2 页面清单 / §9.3 关键页面规格 | 文档 diff |
| 11 | 上座取整不一致 | PS-37 行内改为后端一位小数（37.5%），与 PS-02 一致 | `MultiShopView.vue` |
| 12 | DM 重复打印 | dry-run 结果 `Set` 去重 | `import-onboarding.mjs` |
| 13 | MySQL 8 保留字 `grouping` 作列别名导致总览三接口 500 | 计数别名改 `groupingCount`/`diff1Count`，`assign` 支持行别名；看板失败显示错误条并保留旧数据，不再静默全 0 | 全仓别名检索仅此一处；`pending-counts` / `overview/shops` / `reports/overview` 实测 200；e2e 55/55 |

## 6. v2.4 §7.0.1 收口（AC-C01～C04）

| AC | 验收标准 | 实现 / 举证 |
|---|---|---|
| C-01 | 1 号店缺DM chip = 今日 PENDING DM 任务数，落页逐条相等 | `pendingCountsByShop`（`task.status='PENDING' AND role_type='DM'`）；PS-08 `?filter=pending&role=DM` 走 `tasks.list` 的 `role` 过滤；e2e `AC-C01` 比对 chip 与列表行数 |
| C-02 | 9107 有缺岗、无待派任务时 chip=0，落页空态，异常列仍提示缺岗 | chip 只计任务；`gapSlots` 转 `DISPATCH_GAP` 异常标记；e2e `AC-C02` 断言 `missingDm=0`、列表 0 条、`anomalyFlags` 含 `DISPATCH_GAP` |
| C-03 | 9106 退款失败 chip=1，退款筛选默认 1 条，切「已退款」不重复计 | 退款筛选 `refund=pending`（PENDING/PROCESSING/FAILED）/`refund=refunded`（SUCCESS）；`CONFIRMED + refundStatus=FAILED` 挂副徽标；e2e `AC-C03` |
| C-04 | 5 个 chip 名称与 PRD 一致、无 `pendingReset`；待开 → 列表 → 进检查默认选中 | `PENDING_UNITS`/`PENDING_CONDITIONS`；PS-02 `?filter=pending-start` 行主操作带 `slotId`；PS-16 无参选最近待开场，无则空态（`utils/slot.ts`）；e2e `AC-C04` + `slot.spec.ts` |

## 7. 测试与未验证项

- typecheck：`npm run typecheck`（api/store/mini）通过。
- 单测：`npm test` → api 72/72、store 14/14（含 `battle.spec.ts`、`slot.spec.ts`）。
- e2e：`DB_USERNAME=sh_app … npm run test:e2e` → **55/55 通过**（含 B1-1 权限/日期、B1-2、B1-3、AC-C01～C04）。
- build：`npm run build` 通过（API + Store）；Store 生产产物演示文案与旧待办 key 扫描为 0。
- 未验证：8 店 P95 压测、真实订阅消息下发（B2-5 外部依赖）、UI 截图复核（S-B1U1/2/4 系列）。
