# StoryHouse 四视角闭环走查报告（玩家 / 店长 / DM / NPC + 平台）

- 走查人：资深产品经理（只读体验：不改代码、不合并、不推送）
- 时间：2026-12-18 13:40–14:35（Asia/Shanghai）
- 代码基线：`main`（本地 `7e2bcb1`，工作区分支 `trae/agent-3e20cc91a91c1cac`）；玩家 H5 为 main 旧版，未部署 `feature/push-open-immersive-20261218-1114`
- 环境：API `http://localhost:3000/api`、门店端 `http://localhost:5173`、玩家 H5 `http://localhost:5174`
- 证据：`screenshots/`（39 张关键截图，390×844 与 1440×900）；接口与数据证据在正文表格中直接引用
- 合并说明：本报告已复核并合并市场侧 7 个 P0（`market-loop/report.md`），去重后统一编号，市场项标注来源 `[市场]`

---

## 0. 结论先行

**主链路（买票）能走通，但“买票后”和“接收者侧”是断的；另有 2 个现场死锁。** 本次实际完成：下单 → mock 支付 → 票根 → 前台核销 → 选角 → 改签 → 退款 → 玩家侧状态回流；NPC 与平台可登录。

| 级别 | 数量 | 一句话 |
|---|---|---|
| P0 | 8 | 入口死路、归因断链、金额三处不一致、支付两步/默认不可用、截止场次仍可订、核销后无角色卡资产、先核销后选角死锁、分享物无入口且海报是 SVG |
| P1 | 9 | 核销码倒计时 1560:59、角色状态文案/按钮错、退款中仍可核销、改签成功无反馈、平台无经营数据、NPC 登录路径冲突等 |
| P2 | 7 | 金额口径、未来时间、文案与空态细节 |

**阻断点与临时绕行（先看这个）**

| 阻断 | 现象 | 临时绕行 |
|---|---|---|
| 玩家首次进入 | 无 `scene`/`shareNo` 时首页只有“请扫描门店码”，没有任何浏览/兜底入口 | 手动带 `#/?scene=STORE1`（本次即如此）或 `VITE_SINGLE_SHOP_ID=1` 单店构建 |
| 支付 | 默认 `VITE_DEMO_MODE` 未开启，“确认支付”只建单，订单停在待支付；`去支付` 提示“支付暂不可用，请联系门店” | 以 `VITE_DEMO_MODE=true npm run dev:mini` 启动（本次采用） |
| 截止场次 | 14:00 场（12:00 拼场截止）仍显示“可预订”，下单被 422 拒绝 | 只能手动改选次日场次；页面无“换一场”引导 |
| 核销后角色卡 | main 无“箱子/角色卡/散场资产”，核销后玩家只看到“进行中” | 无；需部署新分支 `pages/box` 或补能力 |
| 先核销后选角 | 已核销订单再选角 422“订单已结束或已取消”；撤销核销又被窗口拦截 | 只能先重置数据（本次为继续走查用 DBA 账号回滚状态），真实门店无此退路 |
| NPC 进入 | 员工手机号在小程序登录被 409 拒绝；`staff` 分包又要求玩家令牌 | 用玩家身份 + 门店码 `bind:1` + 员工手机号绑定（本次采用） |

---

## 1. 走查环境与配置（哪些不是产品缺陷）

本机无 MySQL 二进制，按仓库 `db-v2/bootstrap.sh` 语义自建 MySQL 8.0.43（复用工作区 `.runtime/mysql-data`），API 用 `node dist/main.js` 启动。以下为**环境配置**，不计入产品缺陷，但会在 P1 里提“启动文档缺失”：

| 配置 | 取值 | 原因 |
|---|---|---|
| `apps/api/.env` | `DB_USERNAME=sh_app/DB_PASSWORD=***`、`PAYMENT_PROVIDER=mock`、`WECHAT_MOCK_PHONE_MAP=demo:13900000001,npc:13800000004,dm:13800000003` | 玩家 mock 登录；NPC/DM 走小程序登录需要手机号映射 |
| `V1_STAFF_NAMESPACE_ENABLED` | `true`（`.env.example` 默认 `false`） | 默认关闭时 `/api/staff/*`、`/api/mini/staff/entry` 不可用，NPC 端无法进入 |
| `VITE_DEMO_MODE` | `true`（`.env.example` 默认 `false`） | 默认关闭时“确认支付”只建单，支付不可用 |
| 演示数据 | 新增 `qr_code.scene=STORE1`（shop 1） | 种子库无门店码，玩家入口无法解析门店 |

> 结论：`README` 只写 `npm run dev:all`，**没有写 `VITE_DEMO_MODE=true` 与 `V1_STAFF_NAMESPACE_ENABLED=true`**。新同学/走查者按文档启动，会在“支付”和“NPC 入口”两处直接卡死（见 P1-8）。

---

## 2. 闭环实走记录（步骤 / 账号 / 订单 / 场次 / 截图）

### 2.1 玩家主链路（成功段）

| # | 步骤 | URL | 账号 | 订单/场次 | 实际结果 | 截图 |
|---|---|---|---|---|---|---|
| A1 | 直接打开首页 | `/#/` | 自动 mock（未建单） | — | 只有“请扫描门店或海报上的小程序码进入”，无任何主题入口、无输入门店码/看全部主题兜底 | `h5-01-home.png` |
| A2 | 门店码进入首页 | `/#/?scene=STORE1` | mock 玩家 | 门店 1 | 正常：门店名、主题票堆、今晚 4 场、全部主题 | `h5-02-home-scene.png` |
| A3 | 主题详情 | `/#/pages/theme/index?id=1&entryScene=home` | 同上 | 主题 1 雾港谜案 | 信息完整（时长/人数/恐怖度/难度/内容提示/角色/试装） | `h5-03-theme-top.png` |
| A4 | 选场 | `/#/pages/slots/index?themeId=1` | 同上 | 12/18 14:00 等 | 列表正常；**14:00 场拼场截止 12:00 已过，仍标“可预订”** | `h5-04-slots.png` |
| A5 | 14:00 场下单 | 下单页 | 同上 | slot 1 | 填完信息点“确认支付” → `42200 该场次拼场已截止`，只弹 toast，无换场入口 | `h5-06-order.png`、`h5-07-order-filled.png` |
| A6 | 改选 12/19 14:00 | `/#/pages/order/index?slotId=8...` | 同上 | slot 8 | 4 人，合计 ¥672；页面“线上定金 ¥672” | `h5-11-order-4p.png` |
| A7 | 默认配置下支付 | 同上 | 同上 | 订单 7 `SH202612180007` | 点“确认支付”只建单，跳订单详情仍“待支付”，实付 ¥0；“去支付”提示“支付暂不可用” | `h5-13-ticket-topay.png` |
| A8 | 开启 DEMO 后支付 | 订单详情 | 同上 | 订单 7 | prepay + mock settle 成功；成功页“实付 ¥202”；订单 `CONFIRMED` | `h5-14-success.png` |
| A9 | 票根 | `/#/pages/order-detail/index?orderId=7` | 同上 | 订单 7 | 核销码 118328、到店验券、改签/申请取消；**未显示“尾款 ¥470 到店付”** | `h5-15-ticket-confirmed.png` |
| A10 | 核销码页 | `/#/pages/checkin/index?orderId=7` | 同上 | 订单 7 | 6 位码正常，但显示 **“1560:59 后自动刷新”** | `h5-16-checkin.png` |
| A11 | 分享页 | `/#/pages/share/index?slotId=8&orderId=7` | 同上 | share_8_mxsl5g9g | 邀请卡生成成功；海报 `imageUrl=data:image/svg+xml`；“暂未接入小程序码” | `h5-17-share.png`、`h5-26-share-poster.png` |

### 2.2 玩家分支：接收者 / 归因 / 改签 / 退款

| # | 步骤 | URL/接口 | 订单/场次 | 实际结果 | 截图/证据 |
|---|---|---|---|---|---|
| B1 | 接收者打开分享 | `/#/?shareNo=share_8_mxsl5g9g` | 门店 1 | 与普通首页**完全一致**：无邀请人、无差额、无“某某邀请你”，分享上下文丢失 | `h5-27-receiver-home.png` |
| B2 | 接收者继续下单 | 主题→选场→下单 | — | `theme` 跳转 `entryScene=home`，`slots` URL 无 `shareNo`，下单页 `shareNo=` 为空 | 代码 `apps/mini/src/pages/theme/index.vue:178/261/272` |
| B3 | 归因数据核对 | `POST /api/orders` | 订单 7 / 8 / 9 | 订单 7（页面链路）`source_channel=NATURAL, share_link_id=NULL`；显式带 shareNo 的订单 8 = `SHARE/3`；自然单 9 = `NATURAL/NULL` | DB 查询（见 §3.2） |
| B4 | 分享计数 | DB `share_link` | share 3 | `order_count=1`，订单 8 已支付 ¥100 后 `paid_order_count` 仍为 **0** | 无代码写 `paid_order_count`（仅报表读取） |
| B5 | 改签 | `/#/pages/reschedule/index?orderId=7` | 订单 7：12/19 14:00 → 12/18 19:00 | 改签成功（订单号/核销码不变），座位 8→0、2 号场 4→8；**成功后页面仍停留原页并弹 422“每单仅可改签 1 次”** | `h5-29-reschedule.png`、`h5-30-reschedule-selected.png`、`h5-31-reschedule-done.png` |
| B6 | 申请取消 | 票根 → 申请取消 → 行程有变 | 订单 7 | 生成退款单 `RF17975742128767P` ¥202，状态“等待门店确认”；**票根仍显示“到店验券 + 核销码”** | `h5-32-cancel-sheet.png`、`h5-33-cancel-done.png` |
| B7 | 退款完成回流 | 店长批准后约 35s | 订单 7 | 退款 `SUCCESS`，订单 `REFUNDED`，座位 8→4；玩家票根“已取消/退款已完成”，核销码消失 | `h5-34-refunded-ticket.png` |

### 2.3 门店（店长 13800000000 / 前台 13800000002）

| # | 步骤 | 页面 | 实际结果 | 截图 |
|---|---|---|---|---|
| C1 | 登录 | `/login` | 店长/前台均可登录（验证码 123456） | `store-01-login.png` |
| C2 | 工作台 | `/dashboard` | 今日场次 7、今日订单 1、今日营收 ¥202、上座率 0%、待核销 1 | `store-02-dashboard.png` |
| C3 | 排期 | `/schedule` | 房间×时间轴正常，19:00 场“已成局 4/8” | `store-03-schedule.png` |
| C4 | 订单池 | `/orders` | 仅今日 1 单；明日订单需改日期筛选（默认今日，无提示） | `store-04-orders.png` |
| C5 | 核销台（场次不符） | `/orders` 核销台 | 输入明日订单码 118328 → 42203“这张码属于 2026-12-19 的场次，不是今天” | `store-06-checkin-outwindow.png` |
| C6 | 核销（窗口外补录） | 同上 | 码 812010 → 42204“窗口外”，店长可“补录”并填原因 → 核销成功，订单 `CHECKED_IN` | `store-07-checkin-window.png`、`store-08-force-prompt.png`、`store-09-checkin-success.png` |
| C7 | 重复核销 | 同上 | 再扫同码 → 409“已于 14:01 由演示店长核销”，出现“撤销” | `store-10-duplicate.png` |
| C8 | 撤销核销 | 同上 | 42205“撤销核销需在核销时间窗内（18:30–19:30）”→ **补录成功的单无法撤销** | `store-11-revert.png` |
| C9 | 选角（核销后） | `/schedule` → 19:00 → 选角 | 分配沈砚 → 422“订单已结束或已取消，无法分配角色”（实际状态为进行中） | 接口日志 |
| C10 | 选角（核销前） | 同上 | 重置订单状态后可分配；角色池 6 人、意愿单 1 单；分配后玩家端立即显示 | `store-13-casting.png`、`store-16-cast-done.png` |
| C11 | 退款队列 | `/refunds` | 待审批 1 单，批准后自动退款成功，队列清空 | `store-17-refunds.png`、`store-18-refund-approved.png` |

### 2.4 NPC（13800000004 / 小雨，NPC）

| # | 步骤 | 页面 | 实际结果 | 截图 |
|---|---|---|---|---|
| D1 | 员工手机号登录小程序 | `POST /api/mini/auth/login` | 409“该手机号已开通门店员工账号，请切换为「门店员工」登录”——小程序内无“切换”入口，直接死路 | 接口日志 |
| D2 | 门店码绑定 | `POST /api/staff/auth/bind` | 用玩家身份 + `scene=bind:1` + 员工手机号绑定成功，返回员工令牌（staffId 3） | 接口日志 |
| D3 | 工作台 | `/#/staff/pages/home/index` | 门店名、姓名/NPC、18:30 到场、已接单、雾港 19:00；**无核销入口** | `npc-01-home.png` |
| D4 | 任务详情 | `/#/staff/pages/task/index?id=2` | 顶部明示“只展示场次与角色，不含玩家信息”；角色/服装/厅/人数 4 人；时间线 18:30→19:00→21:00；结算预估 ¥180 | `npc-02-task.png` |
| D5 | 场次表 | `/#/staff/pages/schedule/index` | 本周 1 场、时间线、换班入口 | `npc-03-schedule.png` |
| D6 | 结算单 | `/#/staff/pages/settlement/index` | 本月 ¥0“还没有可结算的场次”，与任务页 ¥180 预估无口径说明 | `npc-04-settlement.png` |

> 隐私结论：NPC 全流程未见玩家姓名、手机号、订单号、核销码；仅“4 人”。符合红线。但**绑定路径与登录冲突**是真问题（P1-7）。

### 2.5 平台（13700000000 / OpsAdmin123）

| # | 步骤 | 页面 | 实际结果 | 截图 |
|---|---|---|---|---|
| E1 | 平台登录 | `/platform/login` | 独立会话登录成功 | — |
| E2 | 运营概览 | `/platform` | 只有平台身份、17 个权限码、1 家门店、模块“已接入”列表；**没有任何订单/GMV/玩家/场次数据**，无法与门店、玩家核对 | `platform-01-overview.png` |

### 2.6 异常与越权（接口实测）

| 场景 | 请求 | 结果 | 判定 |
|---|---|---|---|
| NPC 访问门店订单 | `GET /api/store/orders` | 403“员工身份不能访问该接口” | 通过 |
| NPC 核销 | `POST /api/orders/1/checkin` | 403 | 通过 |
| 玩家核销 | 同上（玩家令牌） | 403“核销需由门店工作人员操作” | 通过 |
| 前台批准退款 | `POST /api/store/refunds/1/approve` | 403 | 通过（但前台 UI 也看不到退款入口，需店长操作） |
| DM 看退款队列 | `GET /api/store/refunds` | 403 | 通过 |
| 重复核销 | 已核销订单再核销 | 409“该订单已核销，请勿重复操作” | 通过 |
| 重复支付回调 | `POST /api/payments/mock/settle` ×2 | 第二次 `duplicate:true`，不重复扣款 | 通过 |
| 重复下单（同幂等键） | `POST /api/orders` ×2 | 返回同一订单 8 | 通过 |
| 已退款订单再核销 | `POST /api/orders/7/checkin` | 422“仅已成局订单可核销” | 通过 |
| 失效门店码 | `POST /api/mini/public/qr-codes/resolve` | 404“二维码无效或已停用” | 通过 |
| 无角色 | 订单详情 | “未登记/未分配”，不伪造角色卡 | 通过 |
| 空态（无票/无门店） | 首页 | 有说明但**无出路**（见 P0-1） | 不通过 |

---

## 3. 市场侧 7 个 P0 的根因复核（去重后并入 P0）

### 3.1 接收者落地页无接收者态 `[市场]` → 本报告 P0-1
- 复现：`/#/?shareNo=share_8_mxsl5g9g` 打开首页，与普通首页逐字相同（无邀请人、无“已成局/还差 N 人”、无邀请语）。
- 根因：`apps/mini/src/pages/home/index.vue` 只用 `shareNo` 解析门店上下文（`utils/shop-context.ts:103-118`），**不渲染任何接收者态**；分享页 `openLanding()` 跳主题时也没带 `shareNo`（`pages/share/index.vue:239-246`）。
- 影响：接收者不知道“谁邀请我、差几个人”，分享转化退化为普通自然流量。

### 3.2 回流订单不归因（`share_link_id=NULL`）`[市场]` → 本报告 P0-2
- 数据证据：
  ```
  id=7 SH202612180007  source=NATURAL share_link_id=NULL   ← 页面链路（scene→home→theme→slots→order）
  id=8 SH202612180008  source=SHARE   share_link_id=3      ← 接口显式带 shareNo
  id=9 SH202612180009  source=NATURAL share_link_id=NULL
  ```
- 根因不是接口：`orders.service.ts:451-474` 归因逻辑正确（同场次才归因）。断点在**前端导航丢参**：
  - `pages/theme/index.vue:178/261/272` 跳选场只带 `themeId/shopId/characterId`，不带 `shareNo` 与 `qr`；
  - `pages/slots/index.vue:104` 下单时读取的 `shareNo/qr` 因此恒为空；
  - 同理 `qr_code_id` 也恒为 NULL（物料码归因一起断）。
- 附带数据缺陷：`share_link.paid_order_count` 无任何写入方（全仓仅报表读取），订单 8 已付 ¥100 仍为 0，`order_count` 却 +1。

### 3.3 分享物无入口且海报是 SVG `[市场]` → 本报告 P0-8
- 票根页只有“改签/申请取消/联系门店”，**没有“邀请同场”**；分享入口只在支付成功页。
- `POST /api/ai/share-cards` 返回 `imageUrl=data:image/svg+xml;...`；`pages/share/index.vue:225` 以 `.svg` 下载。微信/H5 都无法把 SVG 当分享图，`savePoster` 在 H5 也不可用。
- “暂未接入小程序码，请在小程序内搜「戏舍」”为兜底文案，说明分享物没有可扫描入口。

### 3.4 截止场次仍显示可预订 `[市场]` → 本报告 P0-5
- 复现：12/18 14:00 场（`groupDeadline=12:00`，当前 13:5x）在选场页显示“可预订/还差 4 人”，可进半屏与下单页，最终 422。
- 根因：`pages/slots/index.vue:76-94` 只判断 `status==='CONFIRMED' || remainingSeats<=0`，**未判断 `groupDeadline` 是否已过**；公开场次接口也没有 `orderable` 字段，服务端校验只在下单时发生。
- 同类：包场“已被订走/已成局”有判断，拼场截止没有。

### 3.5 下单页 / 实扣 / 待支付金额三处打架 `[市场]` → 本报告 P0-3
- 证据：下单页 4 人“拼场费用 ¥672 / 线上定金 ¥672”；实际 `POST /api/payments/prepay` `amount=20200`（¥202）；票根“实付 ¥202”。
- 根因：`pages/order/index.vue:52-56` 拼场模式 `deposit = total`，注释写“拼场沿用现有全额定金口径”，而后端按 `depositRate=0.3` 计算 `depositAmount`（`orders.service.ts:441-446`）。
- 影响：玩家以为要付全款，实际只付 30%；票根又不写尾款，到店才知道还差 ¥470。

### 3.6 “确认支付”实际只是建单 `[市场]` → 本报告 P0-4
- 非 DEMO 构建：`pages/order/index.vue:219-228` 直接 `redirectTo` 订单详情（待支付），按钮文案仍是“确认支付”；`pages/order-detail/index.vue:367-370` 的“去支付”只弹“支付暂不可用，请联系门店”。
- DEMO 构建：`prepay + settleDemoOrder` 两步后才算成功，失败无独立失败页（只 toast）。
- 影响：语义错误 + 默认配置不可支付，是本次走查第一个卡点。

### 3.7 散场后无可分享资产 `[市场]` → 本报告 P0-6
- main 的 `pages.json` 无 `pages/box`，无 `order_role_card` 相关页面；核销后玩家票根只从“待到场”变“进行中”，`我的角色` 仍是“未登记”，没有任何可保存/分享的本场资产。
- 对照：新分支已实现 `GET /api/mini/orders/:id/box`（核销发卡、撤销作废、再核销复用卡号），但**未部署**；设计验收报告也标注 NO-GO（字体号、契约登记）。
- 结论：market 的“散场无资产”在 main 是能力缺失，不是视觉问题。

---

## 4. P0 修复清单（8 条，可直接排期）

> 统一格式：页面/接口/数据 → 复现步骤 → 期望行为 → 建议修复 → 验收标准。分类标签：`功能缺陷` / `mock 限制` / `文案视觉` / `数据缺失`。

### P0-1 玩家入口死路：无门店上下文时没有任何出路
- 页面：`pages/home/index.vue`；接口：`POST /mini/public/qr-codes/resolve`、`GET /public/shares/:shareNo`
- 分类：功能缺陷（信息架构）
- 复现：清空本地缓存，直接打开 `http://localhost:5174/#/` → 只有“请扫描门店码”。
- 期望：三种首屏态（有票/无票已识别/未识别），未识别时给两条真实路径：扫门店码、从朋友邀请进入；并给“查看全部门店/输入门店码”的受控兜底（内部/演示环境）。
- 建议：首页把 `scene/shareNo` 解析失败与“无参数”区分；无参数时渲染“上锁的箱子 + 两个入口 + 客服”，不要只留一句说明。演示环境提供 `VITE_SINGLE_SHOP_ID` 单店构建说明。
- 验收：无参数进入时，页面存在 ≥2 个可点击出路；点击“扫门店码”在支持环境可调 `scanCode`，不支持时展示可复制说明；带失效 `scene` 时提示“这张门店码已失效”，不落任意门店。

### P0-2 分享/物料归因断链（`share_link_id`、`qr_code_id` 恒空）
- 页面：`pages/theme/index.vue:178/261/272`、`pages/slots/index.vue:104`、`pages/share/index.vue:239-246`
- 分类：功能缺陷（数据链路）
- 复现：从 `#/?shareNo=share_8_mxsl5g9g` 进入 → 主题 → 选场 → 下单，订单 7 `source=NATURAL, share_link_id=NULL`；显式带参的订单 8 为 `SHARE/3`。
- 期望：整条导航透传 `shareNo` 与 `qr`（进主题、选场、下单、改签），分享落地直达同场次选场并显示接收者态；服务端已能正确归因，不需要改表。
- 建议：主题页从 `onLoad` 读 `shareNo/qr` 存 ref，三个跳转 URL 全部带上；分享页 `openLanding` 带 `shareNo`；选场页顶部展示“XX 邀请你 / 已成局 / 还差 N 人”；下单页把 `shareNo` 原样提交。另补 `paid_order_count` 更新（支付成功事务内 +1）。
- 验收：从分享链接完整下单后 `booking_order.source_channel='SHARE'` 且 `share_link_id` 非空；分享单支付后 `share_link.paid_order_count` +1；二维码链路 `qr_code_id` 非空；改签后归因不丢。

### P0-3 金额三处不一致（定金口径）
- 页面：`pages/order/index.vue:52-56/465-466`；接口：`POST /api/payments/prepay`、`POST /api/orders`
- 分类：功能缺陷 + 文案视觉
- 复现：选 4 人 → 下单页“线上定金 ¥672” → 支付实扣 ¥202 → 票根“实付 ¥202”，尾款 ¥470 只在核销页出现。
- 期望：下单页明确“总价 ¥672 / 线上定金 ¥202（30%）/ 到店尾款 ¥470”，三处一致；下单页与票根都能看到尾款。
- 建议：前端 `deposit` 改为 `Math.round(total * depositRate)` 或直接展示后端 `depositAmount`（下单前用规则计算，下单后用接口返回）；票根增加“尾款”行。
- 验收：同一订单在下单页、支付成功页、票根、订单列表、核销页的“总价/定金/尾款/实付”四个数字完全一致；无“全额定金”错误文案。

### P0-4 “确认支付”只是建单 + 默认不可支付
- 页面：`pages/order/index.vue:219-228`、`pages/order-detail/index.vue:363-380`；配置：`apps/mini/.env.example`
- 分类：功能缺陷 + mock 限制
- 复现：默认 `VITE_DEMO_MODE=false` 启动，点“确认支付”→ 建单成功、跳详情、仍“待支付”；点“去支付”→ “支付暂不可用，请联系门店”。
- 期望：按钮语义与结果一致；演示环境默认可用 mock 支付；生产环境要么调起支付，要么明确“订单已保留，请稍后支付”，不允许死路。
- 建议：按钮改“提交订单并支付”；`VITE_DEMO_MODE` 在 README 启动步骤中显式给出；DEMO 关闭时把“支付暂不可用”改成可继续的“稍后支付 + 倒计时 + 客服”，并在票根主行动保留“去支付”。
- 验收：默认命令启动后可完成一次 mock 支付；DEMO 关闭时点击“提交订单并支付”后订单状态与页面文案一致，且仍可再次发起支付。

### P0-5 拼场截止后仍可预订、下单才报错
- 页面：`pages/slots/index.vue:76-94`；接口：`GET /public/slots`、`POST /api/orders`
- 分类：功能缺陷
- 复现：12/18 13:5x 打开 12/18 14:00 场（截止 12:00）→ 显示“可预订”→ 填单 → 422“该场次拼场已截止”。
- 期望：截止后场次显示“拼场已截止/可包场”，不可进下单页；若仍失败，提供“换一场/改包场”入口。
- 建议：公开场次接口补 `orderable:boolean` 与 `unorderableReason`（后端按 `groupDeadline/status/remaining` 统一计算）；前端 `openSheet` 与样式都用该字段；下单 422 时在弹层内给换场按钮。
- 验收：截止场次在选场页不可点、文案明确；构造“刚好截止”用例（当前时间 = deadline）前后 1 分钟行为一致；下单失败不出现无出路提示。

### P0-6 核销后没有角色卡/箱子/可分享资产
- 页面：`pages.json`（无 `pages/box`）、`pages/order-detail/index.vue`、`pages/my-characters/index.vue`；接口：`GET /api/mini/orders/:id/box`（仅新分支）
- 分类：功能缺陷 + 数据缺失
- 复现：订单 1 核销后，票根只显示“进行中”，我的角色仍“未登记”，无角色卡、无本场道具、无分享资产。
- 期望：核销成功 → 箱子打开 → 角色卡（本场角色）+ 保存/分享；撤销核销 → 箱子回锁、角色卡作废。
- 建议：部署 `feature/push-open-immersive-20261218-1114`（`pages/box` + `order_role_card`），并先修该分支两个已知 P1（字号、契约 `auth.kind`）；main 未部署前，至少在票根“进行中”给“本场角色：沈砚”与“联系门店”兜底说明，不要展示空卡。
- 验收：核销后 1 次刷新内可见角色卡；撤销核销后角色卡不可见且再次核销复用同一卡号；角色卡保存/分享无前置条件；全程无抽卡/概率文案。

### P0-7 先核销后选角不可逆（现场死锁）
- 页面：`/schedule` → 选角；接口：`POST /api/store/slots/:id/casting/assign`、`POST /api/orders/:id/checkin/revert`
- 分类：功能缺陷（业务规则）
- 复现：订单 1 补录核销（窗口外）→ 选角分配沈砚 → 422“订单已结束或已取消，无法分配角色”；再撤销核销 → 42205“撤销核销需在核销时间窗内”。
- 期望：已核销订单仍允许店长改派/补派角色（写审计），或允许店长强制撤销核销；至少不能出现“两个动作互锁”。
- 建议：选角校验把 `CHECKED_IN/IN_PROGRESS` 视为可分配（仅 `COMPLETED/CANCELLED` 拒绝）；错误文案改成真实状态；`revert` 支持 `force`（店长+原因+审计），与 `checkin force` 对齐。
- 验收：核销后仍能分配/改派角色且玩家端立即生效；窗口外补录的订单可由店长撤销；审计日志同时记录 checkin force 与 revert force；错误文案不再出现“已结束或已取消”。

### P0-8 分享物无入口、海报为 SVG
- 页面：`pages/order-detail/index.vue`（无分享入口）、`pages/share/index.vue:207-232`、`pages/success/index.vue`；接口：`POST /api/ai/share-cards`
- 分类：功能缺陷 + mock 限制
- 复现：核销后/票根页找不到“邀请同场”；分享页海报为 `data:image/svg+xml`，H5 下载为 `.svg`；“暂未接入小程序码”。
- 期望：票根常驻“邀请同场”；海报输出 PNG（1080×1440），带门店名/时间/真实余位/小程序码（或明确“无码”时的可复制门店名）；保存与分享并列。
- 建议：AI 分享卡接口落 PNG（或前端 Canvas 导出 PNG）；票根增加分享入口；小程序码用后端生成的 `qr_code` 真实码；H5 不支持保存时给“长按图片/复制文案”兜底。
- 验收：票根可一步进入分享；保存得到 PNG 且可被微信识别；分享落地带 `shareNo`；分享按钮无红点/无解锁条件。

---

## 5. P1 清单（9 条）

| # | 问题 | 页面/接口/数据 | 复现 | 期望/建议 | 分类 |
|---|---|---|---|---|---|
| P1-1 | 核销码页倒计时 `1560:59` | `pages/checkin/index.vue` | 打开订单 7 核销码页 | 应为 `04:59` 之类的 mm:ss；修 timer 格式化（当前疑似把毫秒/分钟混算） | 功能缺陷 |
| P1-2 | “我的角色”状态与按钮错 | `pages/my-characters/index.vue`、`pages/order-detail/index.vue` | 进行中订单显示“订单已结束或已取消，无法申请更换”；已退款订单仍显示“登记意愿”可点 | 按订单状态映射文案：`CHECKED_IN/IN_PROGRESS` = “已开场，角色已锁定”；`CANCELLED/REFUNDED` 隐藏入口 | 文案视觉 + 功能缺陷 |
| P1-3 | 退款申请中仍展示核销码与“到店验券” | 票根、`POST /orders/:id/refund-request` | 提交退款申请后票根主行动未变 | 退款待确认时主行动改“查看退款进度”，核销码置灰/隐藏；前台核销台拦截“退款中”订单 | 功能缺陷 |
| P1-4 | 改签成功无成功态，仍停留并报 422 | `pages/reschedule/index.vue` | 确认改签成功后刷新候选 → “每单仅可改签 1 次” | 成功后展示“已改签至 X，核销码不变”并返回票根；不得把候选接口 422 当主提示 | 功能缺陷 |
| P1-5 | 平台运营概览无经营数据 | `/platform`、`PlatformOverviewView.vue` | 登录平台只看到身份/权限/模块 | 至少给门店数、今日订单、GMV、退款、上座率（脱敏聚合），并与门店端同口径；否则删除“可查看租户”暗示 | 功能缺陷 + 数据缺失 |
| P1-6 | NPC 首次进入路径冲突 | `POST /mini/auth/login`、`/mini/staff/entry`、`staff-feature.guard.ts` | 员工手机号 409“切换为门店员工登录”；默认 `V1_STAFF_NAMESPACE_ENABLED=false` | 小程序内提供“我是员工 → 门店码绑定”明确入口；员工手机号登录时引导绑定而不是拒绝；默认演示构建开启 staff 开关 | 功能缺陷 + 文案视觉 |
| P1-7 | 票根不显示尾款/退款规则 | 票根、订单列表 | 实付 ¥202，尾款 ¥470 只在核销页 | 票根“费用”区展示总价/已付/尾款；订单列表标注“已付定金 ¥202 · 尾款 ¥470” | 文案视觉 |
| P1-8 | 启动文档缺失关键开关 | `README.md`、`apps/mini/.env.example`、`apps/api/.env.example` | 按 README 启动 → 支付不可用、NPC 404 | 写明 `VITE_DEMO_MODE=true`、`V1_STAFF_NAMESPACE_ENABLED=true`、`WECHAT_MOCK_PHONE_MAP` 与演示门店码；给一键 demo 启动脚本 | 文案视觉（文档） |
| P1-9 | NPC 任务预估 ¥180 与结算 ¥0 无口径 | `staff/pages/task`、`staff/pages/settlement` | 任务页“本场结算（预估）¥180”，结算单本月 ¥0“还没有可结算” | 结算单显示“待结算 ¥180（收工后入账）”，或任务页标注“未收工不计入本月” | 文案视觉 |

---

## 6. P2 清单（7 条）

| # | 问题 | 位置 | 建议 |
|---|---|---|---|
| P2-1 | 订单列表金额用总价“¥672”，不标定金/尾款 | `pages/orders/index` | 与 P1-7 统一口径 |
| P2-2 | 时间线出现未来时间“支付成功 16:00” | 订单详情（seed 数据） | seed 时间按当前时间回填，或前端对 `> now` 节点标“计划” |
| P2-3 | 核销码在“待到场”就展示，未提示窗口 18:30–19:30 | 票根 | 票根加“核销窗口 18:30–19:30”，窗口外置灰并给原因 |
| P2-4 | 撤销核销后“最近核销”仍保留成功/重复记录，视觉易误解 | 核销台 | 记录区加“已撤销”标记与操作人 |
| P2-5 | 分享页“暂未接入小程序码，请在小程序内搜「戏舍」” | 分享页 | 接入真实码前，改为门店名+地址可复制，不承诺搜索可达 |
| P2-6 | 平台端菜单标“已接入”但页面为空数据 | `/platform` | 无数据的模块标“未开放”，避免运营误解 |
| P2-7 | 门店订单池默认仅今天，明日订单无引导 | `/orders` | 顶部给“今日/明日/全部”快捷筛选，或空态提示改日期 |

---

## 7. 分类索引

| 分类 | 条目 |
|---|---|
| 功能缺陷 | P0-1、P0-2、P0-3、P0-4、P0-5、P0-6、P0-7、P0-8、P1-1、P1-3、P1-4、P1-5、P1-6 |
| mock 限制 | 支付全 mock（无失败回调、DEMO 开关）；分享卡为 SVG、H5 无法调起微信分享/保存相册；单店数据无法验证跨店；核销窗口需 force 补录 |
| 文案视觉 | P0-3（定金文案）、P1-2、P1-6、P1-7、P1-8、P1-9、P2-1~P2-7 |
| 数据缺失 | 无 `COMPLETED`/已散场订单（无法验证散场态）；main 无 `order_role_card`；`paid_order_count` 永不更新；平台无经营指标；仅 1 家门店，跨店越权无法覆盖 |

---

## 8. 建议修复顺序（两周内可验证）

1. **先解死路**：P0-1 入口兜底 / P0-4 支付可用与按钮语义 / P0-5 截止场次 —— 让“能买到票”。
2. **再补归因**：P0-2 透传 `shareNo/qr` + `paid_order_count` —— 让市场能算账。
3. **再对金额**：P0-3 定金/尾款四处一致 —— 减少退款与投诉。
4. **最后补现场**：P0-7 核销/选角解耦 + P0-6/P0-8 部署新分支（角色卡/箱子/PNG 海报）—— 让“买票后”成立。
5. P1 一起收：倒计时、角色状态文案、退款中主行动、改签成功态、平台指标、NPC 入口与启动文档。

---

## 9. 待确认（不自行拍板）

| # | 事项 | 现状/冲突 | 本报告默认 | 需要谁确认 |
|---|---|---|---|---|
| 1 | 拼场定金口径 | 前端“全额定金” vs 后端 30% | 以 30% 为准 | 产品/财务 |
| 2 | 截止场次是否允许“转包场” | 当前直接 422 | 允许并给入口 | 运营/门店 |
| 3 | 分享落地是否直达选场 | 现落主题、丢参 | 直达同场次选场并显示接收者态 | 产品/运营 |
| 4 | 平台概览指标范围 | 当前无数据 | 至少 5 个聚合指标 | 运营/数据 |
| 5 | 角色卡发放时点 | 新分支“核销后发卡” | 维持核销后发放、撤销作废 | 运营/门店 |
| 6 | 员工小程序登录 | 员工手机号被拒 | 允许登录后引导绑定 | 产品/技术 |
| 7 | 是否本轮部署新分支 | 分支已验收 NO-GO（字号/契约） | 先修两项 P1 再部署 | 产品/测试 |

---

## 10. 附：本次产生的订单/场次/角色（可复现）

| 对象 | 值 | 最终状态 |
|---|---|---|
| 玩家 mock 账号 | 13900000001（小满，code=demo） | — |
| 订单 7 | `SH202612180007`，4 人，¥672（定金 ¥202） | 先改签至 12/18 19:00（slot 2），后整单退款 `RF17975742128767P`，`REFUNDED` |
| 订单 8 | `SH202612180008`，2 人，¥196（定金 ¥100），`share_link_id=3` | `CONFIRMED`（验证归因与支付幂等） |
| 订单 9 | `SH202612180009`，自然流量对照 | `PENDING_PAY` |
| 订单 1 | `SH202612189100`，4 人，核销码 `812010`，角色沈砚 | `CHECKED_IN`（补录核销；为继续选角测试曾用 DBA 回滚一次状态） |
| 核销记录 | 14:01 演示店长补录；重复核销 409；撤销核销 42205 | 见 `store-09/10/11.png` |
| 分享链接 | `share_8_mxsl5g9g`（slot 8）、`share_12_mxsl6ti8`（slot 12） | `order_count=1`，`paid_order_count=0` |

---

## 11. 截图索引（`screenshots/`）

- 玩家：`h5-01-home.png`（无门店死路）、`h5-02-home-scene.png`、`h5-03-theme-top.png`、`h5-04-slots.png`、`h5-05-slot-sheet.png`、`h5-06-order.png`、`h5-11-order-4p.png`、`h5-13-ticket-topay.png`、`h5-14-success.png`、`h5-15-ticket-confirmed.png`、`h5-16-checkin.png`（1560:59）、`h5-17-share.png`、`h5-18-my-characters.png`、`h5-19-orders.png`、`h5-20-order1-ticket.png`、`h5-21-order1-checked-in.png`、`h5-24-ticket-with-role.png`、`h5-26-share-poster.png`、`h5-27-receiver-home.png`、`h5-29~31-reschedule*.png`、`h5-32-cancel-sheet.png`、`h5-33-cancel-done.png`、`h5-34-refunded-ticket.png`、`h5-35-checked-in-with-role.png`、`h5-36-my-characters-checked-in.png`
- 门店：`store-02-dashboard.png`、`store-03-schedule.png`、`store-04-orders.png`、`store-05-checkin-tab.png`、`store-06-checkin-outwindow.png`、`store-07-checkin-window.png`、`store-08-force-prompt.png`、`store-09-checkin-success.png`、`store-10-duplicate.png`、`store-11-revert.png`、`store-13-casting.png`、`store-16-cast-done.png`、`store-17-refunds.png`、`store-18-refund-approved.png`
- NPC：`npc-01-home.png`、`npc-02-task.png`、`npc-03-schedule.png`、`npc-04-settlement.png`
- 平台：`platform-01-overview.png`
