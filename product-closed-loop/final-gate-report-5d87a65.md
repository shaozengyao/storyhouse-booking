# `5d87a65` 定点复测报告（替代 `4bf27fa` 的邀请态/海报结论）

- 复测对象：`5d87a65`（分支 `fix/invite-poster-regression-20261218-1645`，父提交 `4bf27fa`）
- bundle：`/trae/shared/.../npc/storyhouse-booking-invite-poster-5d87a65.bundle`，SHA256 `cbd50321…a911` 校验通过
- 时间：2026-12-18 17:20–17:40（Asia/Shanghai）
- 环境：自建 MySQL 8.0.43 + `bootstrap.sh` + `seed`；API 3001、玩家 5174、门店 5175；`VITE_DEMO_MODE=true`；mock 映射含 `p2:13900000002`
- 截图：`screenshots-5d87a65/`（16 张）
- 方式：只读实走（不改代码、不合并、不推送）

---

## 结论

| # | 复测项 | 结果 |
|---|---|---|
| 1 | 分享卡 → 受邀人加入（落地态 / 主按钮带 shareNo+slotId / 定位受邀场次 / 归因 SHARE） | **PASS** |
| 2 | PNG 海报（`.png` + PNG 文件头） | **PASS** |
| 3a | 拼场首单后第二人可加入 | **PASS** |
| 3b | 包场不可加入 | **PASS** |
| 3c | 1 人待支付票根（168/51/117） | **PASS** |
| 4 | 员工会话恢复 + NPC 五页只读不回退 | **PASS** |

**本轮无 FAIL。** 无新增 P0；仅 2 条环境/体验提示（见 §4），不影响门禁。

---

## 1. 分享卡 → 受邀人加入（PASS）

| 步骤 | 实测 | 证据 |
|---|---|---|
| 生成分享 | `share_16_mxssblo6`（场次 16 = 12/20 周日 19:00 雾港，4–8 人） | `POST /ai/share-cards` 201 |
| 受邀人 B（13900000002）打开 `#/?shareNo=…` | 首屏出现邀请条：**「玩家小满 邀请你」/「12月20日 周日 19:00 · 还差 4 人」/「加入这场 ›」**，门店名「星栖剧场·静安店 · 上海」正常 | `g1-receiver-landing.png` |
| 点邀请条 → 分享页 | 「玩家小满 邀请你 / 一起来开场 / 还差 4 人 / 星栖剧场·静安店 / 12月20日 周日 19:00 / 加入这场 19:00 · 还差 4 人」 | `g2-receiver-share.png` |
| 点主按钮 → 选场 | URL：`slots/index?themeId=1&entryScene=share&shareNo=share_16_mxssblo6&slotId=16`；**自动切到 12/20 并弹出 19:00 半屏**（0/8 · 17:00 截止） | `g3-slots-target.png` |
| 下单页 | URL：`order/index?slotId=16&themeId=1&date=2026-12-20&mode=GROUP&shareNo=share_16_mxssblo6&qr=`，**shareNo 与 slotId 均透传** | `g4-order-from-share.png` |
| 支付 | 1 人 ¥168 / 定金 ¥51 / 尾款 ¥117，实付 ¥51，订单 `SH202612180008` | `g5-paid-from-share.png` |
| 归因 | `source_channel=SHARE`、`share_link_id=1`；`share_link(1)`：`order_count=1`、`paid_order_count=1` | DB 查询 |

> 与前版差异：`4bf27fa` 落地页无邀请条、选场不定位；`5d87a65` 两条均恢复。

---

## 2. PNG 海报（PASS）

- 操作：分享页「保存海报」。
- 结果：下载 `storyhouse-share_16_mxssblo6.png`，文件头 `\x89 P N G \r \n \x1a \n`（1.6 MB），toast「海报已保存为 PNG，去微信分享吧」。
- 截图：`g6-poster.png`。
- 说明：本环境已把 seed 的媒体域名从 3000 改到 3001，封面图正常加载，canvas 导出未回落 SVG。

---

## 3. 其余点名 P0

### 3a 拼场首单 → 第二人加入（PASS）

| 步骤 | 实测 |
|---|---|
| A（13900000001）1 人单 12/19 14:00 | 下单支付成功 `SH202612180009`；成功页「还差 3 人成局」；场次 `LOCKED`、`orderable=true`、`待成局 · 还差 3 人`（`g7-a-1p-lock.png`） |
| B 打开同一选场 | 14:00 行显示「**待成局 · 还差 3 人** · 已拼 1/8 · 余 7 位」（`g8-b-sees-locked.png`） |
| B 下 1 人单并支付 | `SH202612180010` 成功；成功页「还差 2 人成局」；场次 `soldSeats=2`、`待成局 · 还差 2 人`、仍可加入（`g9-b-joined.png`） |

### 3b 包场不可加入（PASS）

- A 包场 12/21 14:00（8 人）→ `SH202612180011`；场次变为 `已被订走 / orderable=false / orderBlockedReason=这场包场已被订走`。
- B 尝试加入：**409**「这场包场已被订走，请选择其他场次」。
- 玩家端选场行显示「A厅·雾港 · 包场 · 已被订走 · 包场 · 共 8 人」：`g11-package-sold.png`。

### 3c 1 人待支付票根（PASS）

- 订单 `SH202612180012`（1 人 · 雾港）：`total=16800 / deposit=5100 / paid=0`。
- 票根实际渲染：**总价 ¥168 / 已支付 ¥0 / 线上定金 ¥51 / 到店尾款 ¥117**；底栏「待付定金 ¥51 · 去支付」；进度「提交订单 17:30 → 支付定金 截止 17:45」。
- 截图：`g10-unpaid-ticket.png`。

---

## 4. 员工会话与 NPC 只读（PASS）

- 绑定一次（邀请码 `995009` + 13800000003 + 短信码 123456）→ 阿杰 · DM · staffId 1。
- **全新上下文**（无 `sh_staff_token`）直接打开 `#/staff/pages/home/index`：
  - 网络：`POST /api/staff/auth/session 200` → `GET /staff/me`、`/staff/tasks?scope=today`、`/staff/attendance` 均 200；
  - 页面直达工作台（未出现绑定页），「19:00 开演 · 到场 18:30 · DM 港务长 · 已接单」。
  - 截图：`g12-staff-restore.png`。
- 五页（工作台/任务/时间轴/我的场次/我的）文案扫描关键串 `1390000 / SH2026 / 玩家A / 玩家B / 玩家小满 / 核销` → **全部 none**；任务页仅「本场角色 / 时间场地 / 人数」，明示「不含玩家信息」。截图 `g13-npc-*.png`。
- 越权：员工令牌 `GET /store/orders` 403、`POST /orders/9/checkin` 403、`GET /store/refunds` 403。

---

## 5. 数据快照

```sql
id order_no        slot seats total  deposit paid  status         source share_link_id
8  SH202612180008  16   1     16800  5100    5100  PENDING_GROUP  SHARE  1   -- 受邀单
9  SH202612180009  8    1     16800  5100    5100  PENDING_GROUP  NATURAL NULL -- A 首单
10 SH202612180010  8    1     16800  5100    5100  PENDING_GROUP  NATURAL NULL -- B 加入
11 SH202612180011  22   8     128800 40000   0     PENDING_PAY    NATURAL NULL -- 包场
12 SH202612180012  23   1     16800  5100    0     PENDING_PAY    NATURAL NULL -- 待支付票根

share_link(1) share_16_mxssblo6  order_count=1  paid_order_count=1
slot 8  LOCKED  sold 2/8  orderable=true  待成局 · 还差 2 人
slot 22 LOCKED  sold 8/8  orderable=false 已被订走
```

---

## 6. 环境/体验提示（非门禁项）

| # | 提示 | 说明 |
|---|---|---|
| E1 | seed 媒体域名默认 `localhost:3000` | 部署到 3001 时 `ASSET_BASE` 需同步，否则封面/剧照/海报素材 404（本次已手工改库到 3001 后复测） |
| P2 | 下单页默认 2 人 | 1 人成团场景需手动减人数；建议按「还差 N 人」预填或给出建议人数 |

---

## 7. 结论

`5d87a65` 已恢复 **邀请接收者态、受邀场次定位、PNG 海报**；拼场锁场后的第二人加入、包场拒绝、1 人待支付票根金额，以及员工静默恢复与 NPC 只读均无回退。**产品门禁可关闭**（本轮 6 项全 PASS）。
