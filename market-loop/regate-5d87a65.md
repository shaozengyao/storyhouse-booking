# 市场门禁复测（5d87a65）：邀请接收者态 / PNG 海报 / R1·R3·包场回归

> 复测人：资深市场运营 ｜ 2026-12-18 17:50
> 版本：`5d87a65 fix(P0): 恢复分享落地邀请接收者态与海报 PNG 导出（基于 4bf27fa）`
> bundle：`storyhouse-booking-invite-poster-5d87a65.bundle`，SHA256 `cbd5032…8a911` 校验一致
> 方式：bundle 重建（`git worktree` @5d87a65），API 3001 / 玩家 5174 / 门店 5175；DB 全新 `bootstrap.sh` + seed（97 表 / 50 场 / 7 单）；玩家端单店构建 `VITE_SINGLE_SHOP_ID=1`，`VITE_DEMO_MODE=true`、mock 支付
> 补丁范围：`apps/api/public.service.ts`(+3)、`apps/mini/pages/share/index.vue`(+71)、`home/index.vue`(+82)、`poster.spec.ts`(+新)、e2e 1 条

## 0. 结论

| # | 项 | 判定 | 证据 |
|---|---|---|---|
| 1 | 分享卡落地页 = 接收者态（邀请人昵称、还差 N 人、门店/时间） | **PASS** | 显示「玩家小满 邀请你」「还差 2 人」「星栖剧场·静安店 · 12月19日 周六 19:00」；无"分享给好友/保存海报/邀请语" |
| 1b | 「加入这场」带 `shareNo+slotId`、定位受邀场次、直接下单、归因 SHARE | **PASS** | 一步落到 12/19 19:00 并弹确认单；订单 `SH202612180009` = `SHARE / share_link_id=1` |
| 2 | PNG 海报恢复 | **PASS** | 下载 `storyhouse-share_9_mxss9hsu.png`，1 644 209 B，文件头 `89504e470d0a1a0a` |
| 3 | R1 拼场可加入 / R3 1 人待支付 / 包场不可加入 | **PASS ×3** | 见 §3，无回归 |

**市场门禁：这两条 P0（邀请闭环、海报格式）已关闭；上一轮 P1-A/C 被顺带修掉，其余 P1/P2 仍开放。**

---

## 1. 新 P0（分享卡 → 受邀人加入）—— PASS

### 1.1 接收者态

`/#/pages/share/index?shareNo=share_9_mxss9hsu`（B：13900000002）：

```
邀请同场
戏舍 · STORYHOUSE
玩家小满 邀请你          ← 邀请人昵称（不再是接收者自己）
一起来开场
还差 2 人
星栖剧场·静安店 / 12月19日 周六 19:00 / 还差 2 人
微信搜「戏舍」小程序进店；到店出示票根核销码
[加入这场 19:00 · 还差 2 人]   [先看主题]
邀请来自 玩家小满；角色卡在核销后发放，与分享无关。
```

- 不再出现「邀请语 40/40」「分享给好友」「保存海报」「复制邀请文案」（发起人动作已对接收者隐藏）。
- 落地接口已返回 `inviterName`：`GET /api/public/shares/share_9_mxss9hsu` → `{"inviterName":"玩家小满","needText":"还差 2 人","slot":{"id":"9","startAt":"2026-12-19T19:00:00+08:00","soldSeats":2,"minPlayers":4,"remainingSeats":6,"status":"可拼场"}}`
- 截图：`shots/n2-01-b-landing.png`

### 1.2 一步加入 + 定位 + 归因

1. 点「加入这场 19:00 · 还差 2 人」→ `/#/pages/slots/index?themeId=1&entryScene=share&shareNo=share_9_mxss9hsu&slotId=9`
2. 页面自动切到 **明天 12/19**，19:00 行显示「待成局 · 还差 2 人（已拼 2/8）」，并**直接弹出该场确认单**（`shots/n2-02-b-after-join.png`）
3. 确认拼场 → 下单页 URL 带 `shareNo=share_9_mxss9hsu&date=2026-12-19`（`shots/n2-04-b-order.png`）
4. 支付 → `SH202612180009`（2 人，336/101/235，实付 101）；支付页口径一致（`shots/n2-05-b-success.png`）

数据层：

| 订单 | source_channel | share_link_id |
|---|---|---|
| SH202612180008（A 自然下单） | NATURAL | NULL |
| **SH202612180009（B 受邀）** | **SHARE** | **1** |

`share_link(share_9_mxss9hsu)`：`inviter_wx_user_id=1`、`order_count=1`、`paid_order_count=1`；slot 9 → `CONFIRMED`、`sold_seats=4`（成局）。

---

## 2. PNG 海报 —— PASS

- 分享页「保存海报」→ 浏览器下载 `storyhouse-share_9_mxss9hsu.png`
- 大小 1 644 209 B，文件头 `89 50 4E 47 0D 0A 1A 0A`（PNG），此前为 `storyhouse-*.svg`（`<svg`）
- 实现：H5 走 `exportSvgAsPng → downloadPng(..., .png)`，画布不可用才回落 SVG
- 截图/文件：`shots/n3-02-share-page.png`、`shots/n3-03-after-save-poster.png`、`shots/poster-storyhouse-share_9_mxss9hsu.png`

---

## 3. R1 / R3 / 包场 回归

| 项 | 判定 | 实测 |
|---|---|---|
| R1 拼场首单后可加入（状态与文案） | **PASS** | slot 9 首单后 `LOCKED sold 2`；落地/选场均为「待成局 · 还差 2 人」；B 加入后成局 4/8 |
| R3 1 人待支付票根 | **PASS** | `SH202612180010`：总价 168 / 线上定金 51 / 到店尾款 **117** / 实付 0；底部「待付定金 ¥51 + 去支付」（`shots/n3-01-unpaid-ticket.png`） |
| 包场不可加入 | **PASS** | 包场单 `SH202612180011`（¥588）后，`GET /api/public/slots/13` → `orderable=false, stateText=已被订走, reason=这场包场已被订走` |

---

## 4. 本轮顺带修掉的 P1

| 上轮编号 | 状态 | 证据 |
|---|---|---|
| P1-A「暂未接入小程序码…」对内话术 | **已修** | 改为「微信搜「戏舍」小程序进店；到店出示票根核销码」 |
| P1-C 接收者看到发起人操作 | **已修** | 接收者只有「加入这场 / 先看主题」+ 合规说明 |
| P1-B 邀请语 40/40 截断 | **部分修** | 接收者态已无邀请语输入；**发起人态仍是 `40/40` 硬截断**（`…还差 2 人成局，·`） |

未修、不再重复展开：素材包「暂未接入」、门店来源归因口径、分享物无小程序码/短链。

## 5. 新增/残留 P2

1. 接收者海报主标题回落为通用「一起来开场」，建议改成主题名或「还差 N 人成局」（发起人侧是 AI 生成的「还差 2 人成局」，两侧不一致）。
2. 成局后的已付票根底部只剩「实付 ¥101 / 到店验券」，无再次邀请入口（拼场中才有「邀请同场」）；如需持续拉人，建议成局前一直保留。
3. 支付完成页仍有「成局提醒还在开通中」的占位文案。

---

## 6. 截图索引（`market-loop/regate-5d87a65/shots/`）

- 接收者落地：`n2-01-b-landing.png`
- 加入后定位 + 确认单：`n2-02-b-after-join.png`
- B 下单 / 支付完成：`n2-04-b-order.png`、`n2-05-b-success.png`
- A 票根（发起人态分享页）：`n1-03-a-ticket.png`、`n3-02-share-page.png`
- R3 待支付票根：`n3-01-unpaid-ticket.png`
- 海报 PNG：`poster-storyhouse-share_9_mxss9hsu.png`、`n3-03-after-save-poster.png`

## 7. 复现

1. A（demo/13900000001）选场 → 明天 19:00 → 2 人 → 支付 → `SH202612180008`；票根「邀请同场」得 `share_9_mxss9hsu`。
2. B（demo2/13900000002）打开 `/#/pages/share/index?shareNo=share_9_mxss9hsu` → 「加入这场 19:00 · 还差 2 人」→ 确认拼场 → 支付 → `SH202612180009`。
3. 查库：`select order_no,source_channel,share_link_id from booking_order where id>=8;` / `select share_no,inviter_wx_user_id,order_count,paid_order_count from share_link;`
4. 海报：分享页「保存海报」，看下载文件名与文件头。
5. R3：B token `POST /api/orders {slotId:8,seats:1}` 不支付 → 打开 `/#/pages/order-detail/index?orderId=10`。
