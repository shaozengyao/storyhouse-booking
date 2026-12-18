# StoryHouse 最终合并版 · 每版体验门禁复测报告（玩家 / 门店 / NPC / 平台）

- 复测对象：**玩家 `b6ab238` + NPC `ac83207`**（`ac83207` 以 `b6ab238` 为父提交，等效最终合并版）
- 复测时间：2026-12-18 15:20–16:05（Asia/Shanghai）
- 方式：**真实路径走查**（只读，不改代码、不合并、不推送），Playwright 驱动 Chrome 实测 H5 / 门店端 / 平台端，命令+接口+数据库三方取证
- 环境：API `http://localhost:3000/api`、玩家 H5 `http://localhost:5174`、门店端 `http://localhost:5175`
- 代码获取：远端无该哈希，从团队共享盘 bundle 导入 → 本地分支 `retest/merged-20261218-1525`
- 数据库：本机自建 MySQL 8.0.43，`db-v2/bootstrap.sh` 从零初始化（97 表 + 9 视图），`npm run seed` 生成 50 场演示数据
- 启动参数：`VITE_DEMO_MODE=true`、`V1_STAFF_NAMESPACE_ENABLED=true`、`WECHAT_MOCK_PHONE_MAP=demo:13900000001,npc:13800000004,dm:13800000003`、`PAYMENT_PROVIDER=mock`
- 截图：本目录 `screenshots-retest/`（61 张，390×844 与 1440×900）
- 本轮新建订单：`SH202612180008`（3 人）、`SH202612180009`（4 人·分享单）、`SH202612180010`（4 人·退款单）

---

## 0. 结论先行

**上一轮 8 个 P0 全部关闭（PASS），其中 2 条带保留意见（不阻断主链路）。** 市场侧 7 个 P0 经本轮实测全部消除，未再复现。

| # | P0 项 | 结果 | 关键证据 |
|---|---|---|---|
| P0-1 | 首页无扫码兜底 / 接收者态 | **PASS**（保留意见） | 首页给「扫门店码 / 看看正在演的主题 / 输入门店码 / 从朋友邀请」四入口 + 「当前可浏览：星栖剧场·静安店 · 3 个主题」；`#/?shareNo=...` 渲染邀请条「一位玩家 邀请你 · 12月19日 14:00 · 还差 4 人 · 加入这场 ›」 |
| P0-2 | 分享归因断链 + 计数 | **PASS** | 订单 `SH202612180009`：`source_channel=SHARE`、`share_link_id=3`；`share_link` 3 号：`order_count=1`、`paid_order_count=1`（此前恒 0） |
| P0-3 | 金额三处不一致 | **PASS** | 下单页 ¥672 / 定金 ¥202 / 尾款 ¥470；支付单 `amount=20200`；票根「总价 ¥672 · 定金 ¥202 · 尾款 ¥470 · 已付 ¥202」；成功页「实付 ¥202」；门店订单池「¥672 / 已付 ¥202」 |
| P0-4 | 支付两步 / 默认不可用 | **PASS** | 点「确认支付」→ `POST /orders` → `POST /payments/prepay` → `POST /payments/mock/settle` → 支付完成页，无二次跳转；文案「实付 ¥202」 |
| P0-5 | 截止场次仍显示可预订 | **PASS** | 选场页 16:00 行「已截止 · 14:00 截止 · 拼场已截止，可换一场」并置灰；点击仅 toast 不跳转；接口 `orderable=false`；强行提交 422 `该场次拼场已截止，可选择包场或邻近场次` |
| P0-6 | 核销后无箱子/角色卡 | **PASS** | 核销后票根出现「邀请同场 / 到店核销码 / 去箱子」；箱子「本场道具箱 · 已开箱」；分配角色后角色卡 `01/06 苏曼卿`，DB `order_role_card` 有 ISSUED 记录 |
| P0-7 | 先核销后选角死锁 | **PASS** | 已核销订单在门店选角面板分配成功（`POST /store/slots/4/casting/assign` 201）；window 外撤销无 force → 42205，`force=true` → 200 且写审计原因 |
| P0-8 | 分享入口 + SVG 海报 | **PASS** | 票根新增「邀请同场」；保存海报下载 `storyhouse-share_4_mxso9k3i.png`（文件头 `\x89PNG`），toast「海报已保存为 PNG，去微信分享吧」；分享页去掉「暂未接入小程序码」话术 |

**剩余问题：P0 = 0；P1 = 5；P2 = 4**（见 §5）。没有阻断，本轮未触发「先报阻断」条件。

---

## 1. 玩家主链路实走（390×844）

| # | 步骤 | URL / 接口 | 结果 | 截图 |
|---|---|---|---|---|
| A1 | 首次进入（无 scene） | `/#/pages/home/index` | 「箱子还锁着」+ 四个兜底入口 + 可浏览门店提示 | `r1-home-fallback.png` |
| A2 | 点「看看正在演的主题」 | 同页 | 单店直接进店，出现票根与「本场道具箱 · 还锁着」 | `r2-home-shop.png` |
| A3 | 主题详情 | `/#/pages/theme/index?id=2` | 完整（故事/角色/试装/加购/近期场次「19:30 可预订」） | `r3-theme.png` |
| A4 | 选场（截止/可订对照） | `/#/pages/slots/index?themeId=3&shopId=1` | 16:00「已截止」、20:00「可预订 · 定金 ¥50」 | `r4-slots-theme3.png` |
| A5 | 点截止场次 | 同页 | toast「拼场已截止，可换一场」，URL 不变 | `r5-deadline-toast.png` |
| A6 | 确认订单页 | `/#/pages/order/index?slotId=4&shopId=1` | 总价 ¥256 / 定金 ¥100 / 尾款 ¥156，底栏「现在支付定金 ¥100 · 到店 ¥156」 | `r6-order.png` |
| A7 | 改 3 人并提交 | 同上 | ¥384 / ¥150 / ¥234，三处同步 | `r7-order-3p-filled.png` |
| A8 | demo 支付 | `POST /orders` → `/prepay` → `/mock/settle` | 一步完成，成功页「实付 ¥150」 | `r8-pay-result.png` |
| A9 | 生成分享 | `/#/pages/share/index?slotId=4&orderId=8` | 邀请卡 + 「进入这场戏 / 保存海报 / 复制邀请文案」 | `r9-share.png` |
| A10 | 保存海报 | 同上 | 下载 PNG（1.6MB），toast 提示 PNG | `r10-poster.png` |

**金额一致性（三方核对）**

| 订单 | 下单页 | 支付单 `payment_record.amount` | 票根/成功页 | 门店订单池 |
|---|---|---|---|---|
| 8 `SH202612180008` | 384 / 150 / 234 | 15000（DEPOSIT） | 实付 ¥150，已付 ¥150 | ¥384 / 已付 ¥150 |
| 9 `SH202612180009` | 672 / 202 / 470 | 20200（DEPOSIT） | 实付 ¥202 | ¥672 / 已付 ¥202 |
| 10 `SH202612180010` | 672 / 202 / 470 | 20200（DEPOSIT） | 实付 ¥202 → 退款 ¥202 | 已退款 |

---

## 2. 接收者侧 / 分享归因实走

| # | 步骤 | 结果 | 证据 |
|---|---|---|---|
| B1 | 接收者打开 `#/?shareNo=share_8_mxsobl16` | 出现邀请条：邀请人、`12月19日 周六 14:00 · 还差 4 人`、「加入这场 ›」 | `r11-receiver-landing.png` |
| B2 | 点邀请条 → 分享落地页 | 接收者态：只有「加入这场 14:00 · 还差 4 人」「先看主题」，无转发压力 | `r12-receiver-share.png` |
| B3 | 点「加入这场」→ 选场页 | URL 保留 `entryScene=share&shareNo=...&slotId=8`；但页面停在**今天**，需手动点「明天」才看到 14:00 | `r13-receiver-slots.png`、`r15b-slots8.png` |
| B4 | 选 14:00 → 确认拼场 → 下单页 | URL `order/index?slotId=8&...&shareNo=share_8_mxsobl16`，shareNo 已透传 | `r17-order-share.png` |
| B5 | 4 人支付 | 实付 ¥202，成功页 | `r18-share-paid.png` |
| B6 | 数据核对 | `SH202612180009`：`source_channel=SHARE`、`share_link_id=3`；`share_link(3)`：`order_count=1`、`paid_order_count=1` | 见 §6 SQL |
| B7 | 重复支付回调 | `POST /payments/mock/settle {orderId:9}` → `duplicate:true`，`paid_order_count` 仍为 1（未重复累加） | 接口返回 + DB |

**保留意见（不阻断）**：接收者邀请人显示「一位玩家」而非「玩家小满」。原因是 H5 mock 登录没有 `wx_user_id`，`share_link.inviter_wx_user_id` 为 NULL，服务端回落默认昵称。真实小程序登录后应能解析；属 **mock 限制**，列入 P2。

---

## 3. 异常 / 回退链路

| 场景 | 操作 | 结果 | 判定 |
|---|---|---|---|
| 截止场次拒单（服务端） | `POST /orders {slotId:6,seats:2,rulesAccepted:true}` | 422 `42200 该场次拼场已截止，可选择包场或邻近场次` | PASS |
| 改签成功态 | 订单 9：12/19 14:00 → 12/18 19:00 | 页面进入「已改签 / 已改签至 19:00 · 订单号与核销码不变 / 核销码 143559 / 返回票根」，**无 422 死循环** | PASS |
| 退款中票根隐藏核销码 | 订单 10 → 申请取消 → 行程有变 | 票根核销码区整体消失、快捷区无「到店核销码」、主按钮「查看退款进度」、卡片「审批中，核销码已隐藏」、退款单 `RF179757986795610P` ¥202 | PASS |
| 退款完成回流 | 店长批准 → worker 约 30s | 订单 `REFUNDED`、退款 `SUCCESS`、票根「已取消 · 退款已完成 ¥202」、箱子「已取消」 | PASS |
| 重复核销 | 已核销订单再核销 | 409 `该订单已核销，请勿重复操作` | PASS |
| 撤销核销（窗口内/外） | 无 force | 42205 + 窗口信息（19:00–20:00） | PASS |
| 撤销核销（店长强制） | `force=true, reason=店长窗口外强制撤销` | 200；订单回 `CONFIRMED`；角色卡 `VOID`（收回）；审计 `ORDER_CHECKIN_REVERT_FORCE` 带原因 | PASS |
| NPC 只读边界 | NPC 令牌调 `/store/orders`、`/orders/8/checkin`、`/store/refunds` | 全部 403 | PASS |

> 注：本轮核销为「窗口外补录」（当前 15:39，场次 19:30），用于覆盖 force 分支；真实门店在窗口内核销为常态路径。

---

## 4. NPC 五页与门店 / 平台

### 4.1 NPC（13800000003 / 123456，员工「阿杰 DM」，今日 19:00 雾港谜案）

绑定路径：门店端「打卡码」页取 6 位邀请码 `545959`（30 分钟轮换）→ 小程序绑定页输入邀请码 + 手机号 + 短信码 `123456` → 返回 accessToken。

| 页面 | 结果 | 截图 |
|---|---|---|
| S-01 今日工作台 | 下一场大卡：19:00 开演 / 18:30 到场 / 距到场 2h40m / 角色 DM·港务长 / 已接单；今日 1 场；底部「任务 / 打卡 / 请假 / 我的」 | `r30-npc-home.png` |
| S-02 任务详情 | 只展示场次与角色（主题、场地、人数 8、妆造 30 分钟、无等戏）；结算预估 ¥300；明示「本场手册、到齐确认、异常上报为后续版本能力」 | `r31-npc-task.png` |
| S-03 今日时间轴 | 到场 18:30 / 开演 19:00 / 收工 21:00，状态「接下来 / 未到」；说明「不记录玩家信息」 | `r32-npc-timeline.png` |
| S-04 我的场次 | 本周 1 场，时间线完整，换班入口 | `r33-npc-schedule.png` |
| S-05 我的 | 姓名/角色/门店/脱敏手机号、今日班次、统计、常用入口；明示不展示玩家姓名电话人脸 | `r34-npc-my.png` |

结论：五页齐全、无核销入口、无玩家隐私（仅聚合人数「8 人」），只读边界接口层 403 兜底。

### 4.2 门店（13800000000 / 123456）

| 页面 | 结果 | 截图 |
|---|---|---|
| 工作台 | 今日场次 7、今日订单 2、营收 ¥352（=150+202，与支付单一致）、待核销 2 | `s2-dashboard.png` |
| 订单池 | `SH202612180008 ¥384 / 已付 ¥150`、`SH202612189100 ¥672 / 已付 ¥202` | `s3-orders.png` |
| 核销台（窗口外） | 「窗口外 · 补录 · 核销时间 19:00–20:00」+「尾款 ¥234 未付」+「店长确认后可补录（需原因）」 | `s5-checkin-result.png` |
| 补录核销 | 成功，最近核销记录 15:39 玩家小满 民国夜行 | `s7-checkin-done.png` |
| 选角 | 6 角色池 + 意愿清单；核销后分配苏曼卿成功（1/6 已定） | `s10-casting-tab.png`、`s12-cast-done.png` |
| 退款队列 | 待审批 1 → 批准后队列清空，退款成功 | `s13-refunds.png`、`s14-refund-approved.png` |
| 报表接口 | `grossRevenue=55400`、`refundAmount=20200`、`revenue=35200`，与工作台 ¥352 一致 | — |

### 4.3 平台（13700000000 / OpsAdmin123）

- 登录成功，进入 `/platform`；「经营数据」区：门店数 **1（真实）**，订单数/核销数/退款数均显示「**暂未接入**，等待平台汇总接口，不展示估算值」。
- 结论：不再有假数，但跨店经营数据仍不可核对（P1，见 §5）。
- 截图：`p1-platform.png`

---

## 5. 剩余问题清单（已与市场侧 7 个 P0 去重）

### 5.1 市场侧 7 个 P0 复核结果

| 市场 P0 | 本轮结论 | 根因复核 |
|---|---|---|
| 接收者落地页无接收者态 | **关闭** | `home/index.vue` 已渲染邀请条并透传 shareNo；`share/index.vue` 有 `isReceiver` 分支 |
| 分享物无入口、海报是 SVG | **关闭** | 票根「邀请同场」；`exportSvgAsPng → downloadPng`，下载真实 PNG |
| 回流订单不归因（share_link_id=NULL） | **关闭** | 主题/选场/下单全链路带 `shareNo`；订单 9 `SHARE/3` |
| 截止场次仍可预订 | **关闭** | 服务端下发 `orderable/unorderableReason`，前端置灰+拦截，提交兜底 422 |
| 下单页/实扣/待支付金额打架 | **关闭** | `depositPreview()` 与 `calcDeposit()` 同口径；三处 + 支付单一致 |
| 「确认支付」实际只建单 | **关闭** | demo 模式建单→prepay→settle 一次完成；真实模式文案/流程分离 |
| 散场后无分享资产（角色卡未部署） | **关闭** | `pages/box` 已部署；核销+选角后角色卡 ISSUED，箱子 READY |

### 5.2 P1（明显影响体验，5 条）

| # | 问题 | 证据 | 复现步骤 | 期望 | 建议 |
|---|---|---|---|---|---|
| P1-1 | **补录核销原因未落审计**：补录弹窗收集的原因没有随请求提交，`audit_log.reason` 为 NULL | `CheckinDesk.vue:253-276` 取到 `value` 后只调 `confirmCheckin(orderId, true)`；`ordersApi.checkin` body 仅 `{force}`；DB `ORDER_CHECKIN_FORCE.reason=NULL` | 核销台扫窗口外订单 → 补录 → 确认 | 审计记录必须带原因（弹窗默认值「玩家迟到，店长确认补录」至少应入库） | 前端把 reason 传入 `checkin(orderId, force, reason)`，后端 DTO 增加 `reason` 并在 `audit_log.reason` 落库；空原因 422 |
| P1-2 | **已绑定员工在新会话无法进入工作台**：绑定页显示「已绑定」，点「进入员工工作台」被 home 的 token 校验弹回绑定页；`我的`→后台通行证同路径 | `staff/pages/bind/index.vue:164` 直接 `reLaunch` home；`staff/pages/home` 无 staff token 时 `redirectTo(bind)`；`profile/index.vue:24` 同样直跳 | 清缓存/换设备后进入员工端 → 已绑定 → 进入工作台 | 已绑定应静默换发 staff token 或提供「重新验证手机号」入口 | 复用 `POST /staff/auth/bind`（同手机号+短信码可换发 token）在 enter 前调用；或提供 `GET /staff/me` 恢复 |
| P1-3 | **分享落地不定位被分享场次**：`slotId` 只在「当天已加载列表」里匹配，目标场次在别的日期时被静默丢弃 | `slots/index.vue:54-60`、`:139`；实测 `?slotId=8&shareNo=...` 仍停在 12/18，只显示 19:00 已成局场 | 分享 12/19 场次 → 接收者点「加入这场」 | 自动切到目标场次所在日期并高亮/展开该场次 | 用 `slotId` 反查 slot 后设 `activeDate`（已有 `GET /public/slots/:id`） |
| P1-4 | **已退款订单在票根列表仍展示核销码**：详情已隐藏，列表仍显示「核销码 925010」 | `r37-orders-tab.png`；对比 `r35-refunded-ticket.png` 详情无码 | 退款完成后打开「票根」列表 | 列表与详情同口径：退款中/已退款不展示核销码，改为「退款处理中/已退款」 | 列表复用详情状态判断，`refundStatus!=='NONE'` 时不渲染码区 |
| P1-5 | **平台经营数据仍缺失**：订单/核销/退款显示「暂未接入」 | `p1-platform.png` | 平台登录 → 运营概览 | 至少给出门店维度的订单数、核销数、退款额（只读） | 新增 `/api/platform/overview` 聚合 `booking_order`/`payment_record`/`refund_record`，或接入门店报表视图 |

补充 P1 观察（不单独编号，建议一并修）：

- 有票态首页只有票根，没有「再买一张/看其他主题」入口，「继续逛逛」回到首页仍是票根态（`success/index.vue:205 goHome`）——复购路径被截断，建议票根下方加「再订一场」。
- 核销后（含补录）票根立刻显示「演出进行中」，即便距开演还有 3h50m；建议按 `slot.startAt` 判定，未开演显示「已到店 · 待开演」。

### 5.3 P2（优化，4 条）

| # | 问题 | 说明 |
|---|---|---|
| P2-1 | 接收者看到「一位玩家 邀请你」 | H5 mock 无 `wx_user_id`，`inviter_wx_user_id=NULL`；真实小程序应显示昵称，建议 H5 也回落分享创建者昵称 |
| P2-2 | 门店工作台「客单价 ¥0」 | 今日订单 2 但客单价未计算，展示为 0 易误解 |
| P2-3 | 分享页/海报无小程序码 | H5 环境无法生成码，文案已改为「微信搜「戏舍」小程序进店」，可接受；建议小程序内出真实码 |
| P2-4 | 核销台「最近核销」只存内存 | 刷新页面即清空，现场交接班时无历史；建议落 `audit_log` 查询 |

---

## 6. 数据证据（SQL 原样）

```sql
-- 订单金额与归因
id  order_no         slot seats total deposit paid  status     source_channel share_link_id
8   SH202612180008   4    3     38400 15000   15000 CONFIRMED  NATURAL        NULL
9   SH202612180009   8    4     67200 20200   20200 CONFIRMED  SHARE          3
10  SH202612180010   9    4     67200 20200   20200 REFUNDED   NATURAL        NULL

-- 支付单
id 8  order 8  DEPOSIT  amount 15000  SUCCESS
id 9  order 9  DEPOSIT  amount 20200  SUCCESS
id 10 order 10 DEPOSIT  amount 20200  SUCCESS

-- 分享计数（重复回调后仍为 1，未重复累加）
id 3  share_no share_8_mxsobl16  order_count 1  paid_order_count 1

-- 角色卡（核销后选角发放；撤销核销收回）
id 2  order 8  character 111  card_no 01/06  status ISSUED → VOID（撤销核销后）

-- 退款
RF179757986795610P  order 10  amount 20200  SUCCESS

-- 审计
ORDER_CHECKIN_FORCE       reason NULL            ← P1-1
ORDER_CHECKIN_REVERT_FORCE reason 店长窗口外强制撤销
```

---

## 7. 复测边界与未覆盖项

- 未覆盖：微信小程序真机 & 真实微信支付、真实短信、多门店（当前仅 1 家）、平台写操作与工单流。
- H5 下员工入口存在「已绑定但无法进入」的会话问题（P1-2），复测时通过注入 `staff_token` 继续验证五页；真实小程序首次绑定后同会话可进入。
- 演示数据：`npm run seed` 生成 D-2 至 D+6 共 50 场，今日 16:00 场（截止 14:00）天然成为「截止场次」样本，无需改库造数。

---

## 8. 与前次报告的关系

- 前次（`product-closed-loop/report.md`）8 P0 / 9 P1 / 7 P2：**8 个 P0 全部关闭**；P1 中「核销码倒计时 1560:59」「改签无反馈」「退款中仍可核销」「尾款不展示」「平台无经营数据（假数）」已修（平台由假数据改为「暂未接入」）。
- 市场侧 7 P0 全部关闭；本轮新增 P1-1（补录原因不入库）、P1-2（员工会话恢复）、P1-3（分享落地不定位）、P1-4（列表仍显示核销码）为本轮实测新发现。
