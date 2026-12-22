# 产品门禁最终确认（`4bf27fa`）· 聚焦复测

- 复测对象：`4bf27fa`（"NPC 端 P0 入戏版 + 员工会话静默恢复 P1"，基于玩家 `1105bb8`）
- 时间：2026-12-18 16:30–17:00（Asia/Shanghai）
- 方式：只读实走（不改代码、不合并、不推送）；Chrome + Playwright 真实点击，接口与数据库三方取证
- 环境：API `http://localhost:3001/api`、玩家 H5 `http://localhost:5174`、门店端 `http://localhost:5175`（本机从 0 建库：MySQL 8.0.43 + `db-v2/bootstrap.sh` + `seed`，`VITE_DEMO_MODE=true`，`WECHAT_MOCK_PHONE_MAP` 含 `p2:13900000002`）
- 截图：`screenshots-final/`（21 张）

---

## 0. 门禁结论

| 门禁项 | 结果 | 一句话证据 |
|---|---|---|
| 市场 P0①：拼场第二人可加入 | **PASS** | A 1 人单 → 场次 `LOCKED`；B 看到「待成局 · 还差 3 人」并成功下单支付；包场被订走后 `orderable=false`，B 加入返回 409 |
| 市场 P0②：1 人待支付票根金额自洽 | **PASS** | 票根「总价 ¥128 / 已支付 ¥0 / 线上定金 ¥50 / 到店尾款 ¥78」，底栏「待付定金 ¥50 · 去支付」 |
| 员工新会话直接进工作台 | **PASS** | 新浏览器上下文无 staff token，打开员工首页自动 `POST /staff/auth/session` 200 → 直接渲染工作台，未出现绑定页 |
| NPC 只读、无 PII | **PASS** | 五页文本扫描无玩家姓名/手机/订单号/核销码；`/store/orders`、`/orders/:id/checkin`、`/store/refunds` 均 403 |
| （上轮要求）分享归因 | **PASS** | 订单 `SH202612180013`：`source_channel=SHARE`、`share_link_id=1`；`share_link(1)` `order_count=1 / paid_order_count=1` |
| （上轮要求）海报 PNG | **FAIL（回归）** | 保存海报下载 `storyhouse-share_15_mxsqmqv6.svg`，文件头 `<svg`；`share/index.vue:245` 直接 `downloadPoster(svg, '*.svg')`，PNG 转换代码在本分支不存在 |

**判定**：本次点名的 4 项全部 PASS；但发现 **2 个已关闭 P0 的回归**（接收者邀请态、PNG 海报），产品门禁**暂不建议整体关闭**，建议修复后只复测这 2 条。

---

## 1. 拼场：1 人单 → LOCKED → 第二人加入

| 步骤 | 操作 | 结果 | 证据 |
|---|---|---|---|
| 1 | 玩家 A（13900000001）在 12/19 19:00 雾港（4–8 人拼场）下 **1 人单** 并支付 | 成功，`SH202612180009`，¥168 / 定金 ¥51 / 尾款 ¥117 / 实付 ¥51 | `f4-order-1p-19.png`、`f5-a-1p-paid.png` |
| 2 | 查场次 | `status=LOCKED`、`soldSeats=1`、`orderable=true`、`stateText=待成局 · 还差 3 人`、`orderBlockedReason=null` | 接口 `/api/public/slots?shopId=1&themeId=1` |
| 3 | 玩家 B（`p2` → 13900000002）打开同一选场 | 显示「**待成局 · 还差 3 人** · 17:00 截止 · 已拼 1/8 · 余 7 位」，可点开半屏 | `f6-slots-locked-b.png`、`f7-sheet-b.png` |
| 4 | B 下 1 人单并支付 | 成功，`SH202612180010`，¥168 / ¥51 / ¥117 / 实付 ¥51；成功页「还差 2 人成局」 | `f8-order-b.png`、`f9-b-paid.png` |
| 5 | 再查场次 | `soldSeats=2`、`stateText=待成局 · 还差 2 人`、`orderable=true`（仍可继续加入） | 接口 |
| 6 | 包场校验 | 包场 `slot 22` 原为「整场可包 / orderable=true」；A 包场下单 `SH202612180011`（8 人）后 → 「**已被订走** / orderable=false」；B 尝试加入 → **409「这场包场已被订走，请选择其他场次」** | DB + 接口 |

> 结论：LOCKED 不再等于「不可订」，拼场凑人可以继续；包场语义独立，被订走即不可加入。

---

## 2. 1 人待支付票根金额

- 订单 `SH202612180012`（theme 民国夜行，1 人，`TO_PAY`）：`totalAmount=12800`、`depositAmount=5000`、`paidAmount=0`。
- 票根实际渲染：

```
总价 ¥128
已支付 ¥0
线上定金 ¥50
到店尾款 ¥78
请在 16:54 前完成支付，超时自动释放名额
...
底部：待付定金 ¥50 · 去支付
```

- 判定：四件套自洽，**未出现「尾款=总价」**；待支付态主按钮为「去支付」而非「实付 ¥0」。截图 `f10-ticket-topay.png`。

---

## 3. 员工新会话直接进工作台

- 绑定一次（邀请码 `046525` + 员工手机号 13800000003 + 短信码 123456）→ `staffId=1 阿杰 DM`。
- **全新浏览器上下文**（localStorage 只有玩家令牌，无 `sh_staff_token`）直接打开 `#/staff/pages/home/index`：
  - 网络：`POST /api/staff/auth/session 200` → 写入 `sh_staff_token` → `GET /staff/me`、`/staff/tasks?scope=today`、`/staff/attendance` 200；
  - 页面：直接渲染「WORKBENCH / 今日工作台 · 阿杰 · DM · 今日 1 场 · 下一场 19:00 雾港谜案 · DM 港务长 · 已接单」，**没有出现绑定页**。
- 截图 `f14-staff-home-restored.png`。

---

## 4. NPC 五页与只读边界

| 页面 | 内容 | PII 扫描 |
|---|---|---|
| 工作台 | 下一场票根、到场倒计时、今日任务、结算/时间轴入口 | none |
| 任务详情 | 角色 DM·港务长、时间与场地、本场人数「4 人」、结算预估；无姓名/电话/订单号 | none |
| 时间轴 | 到场 18:30 / 开演 19:00 / 收工 21:00，仅场次节点与打卡 | none |
| 我的场次 | 本周 1 场、时间线、换班入口 | none |
| 我的 | 姓名、DM、门店、脱敏手机号 138****0003、今日班次与统计 | none |

- 扫描关键词：`1390000`、`SH2026`、`玩家小满`、`玩家A`、`玩家B`、`139****0001`、`核销` → 五页全部 **none**。
- 接口越权（员工令牌）：`GET /store/orders` 403、`POST /orders/9/checkin` 403、`GET /store/refunds` 403。
- 截图：`f15-npc-home.png`、`f15-npc-task.png`、`f15-npc-timeline.png`、`f15-npc-schedule.png`、`f15-npc-my.png`。

---

## 5. 回归与遗留问题

### P0 回归（相对上一版已验收的 `b6ab238/ac83207`）

| # | 问题 | 证据 | 影响 | 建议 |
|---|---|---|---|---|
| R1 | **接收者落地无邀请态**：`#/?shareNo=...` 打开仍是普通首页/票根，没有「X 邀请你 · 还差 N 人 · 加入这场」 | `f11-receiver-landing.png`；`home/index.vue` 已无 `invite` 渲染块（只有「从邀请进入」静态说明），`shareNo` 仅用于解析门店 | 分享回流退化为自然流量，市场侧已关闭的「接收者态」P0 重新打开 | 恢复 home 的邀请条（调 `/public/shares/:shareNo` 渲染邀请人/场次/差额 + 跳 `share/index`）；本分支重建自 `afa2d71`，丢掉了 `b6ab238` 的该段实现 |
| R2 | **分享海报回退为 SVG**：`保存海报` 下载 `.svg` | 文件名 `storyhouse-share_15_mxsqmqv6.svg`，文件头 `<svg`；`pages/share/index.vue:245` 直接 `downloadPoster(svg, '*.svg')`；`exportSvgAsPng/downloadPng` 仅存在于 `tryon-result` | 微信无法当图片保存/转发，市场 P0「海报是 SVG」重新打开 | 复用 `utils/tryon-export.ts` 的 `exportSvgAsPng → downloadPng`，canvas 不可用再回落 SVG（即 `ac83207` 的实现） |

### P1 / 环境

| # | 问题 | 说明 |
|---|---|---|
| P1-1 | 3001 部署图片全 404 | `seed` 写死 `ASSET_BASE=http://localhost:3000/api/media/sh-demo`，本环境 API 在 3001 → 封面/剧照/角色卡图片 `ERR_CONNECTION_REFUSED`，海报无封面。部署时需 `ASSET_BASE=http://localhost:3001/api/media/sh-demo` 或改相对路径 |
| P1-2 | 首页「有票态」无复购入口 | 有票时首页只有票根，返回首页也无法浏览主题；`继续逛逛` 回首页仍是票根态 |
| P1-3 | 拼场 2 人单（非本次要求场景） | 默认下单人数为 2，若玩家不手动减到 1，会以 2 人下单；建议按「还差 N 人」给出建议人数或明确默认 |

---

## 6. 数据证据

```sql
id order_no        slot seats total  deposit paid  status         source_channel share_link_id
8  SH202612180008  8    2     33600  10100   10100 PENDING_GROUP  NATURAL        NULL
9  SH202612180009  9    1     16800  5100    5100  PENDING_GROUP  NATURAL        NULL   -- A 1 人，锁场
10 SH202612180010  9    1     16800  5100    5100  PENDING_GROUP  NATURAL        NULL   -- B 加入
11 SH202612180011  22   8     128800 40000   0     PENDING_PAY    NATURAL        NULL   -- 包场
12 SH202612180012  10   1     12800  5000    0     PENDING_PAY    NATURAL        NULL   -- 待支付票根
13 SH202612180013  15   1     16800  5100    5100  PENDING_GROUP  SHARE          1

share_link(1) share_15_mxsqmqv6  order_count=1  paid_order_count=1
```

---

## 7. 复测覆盖说明

- 已实测：拼场 1 人锁场/第二人加入/包场拒绝、1 人待支付票根、员工静默恢复、NPC 五页与越权、分享归因、海报导出。
- 未覆盖：微信真机与真实支付、多门店、平台端写操作。
- 本轮未改任何代码；工作区仅新增本报告与截图。
