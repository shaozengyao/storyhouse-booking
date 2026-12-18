# 市场门禁复测（终版 4bf27fa）：拼场加入 / 待支付票根 / 归因 / 海报

> 复测人：资深市场运营 ｜ 2026-12-18 16:55（Asia/Shanghai）
> 被测版本：`4bf27fa`（玩家 `1105bb8` 的 P0 修复 + NPC 员工会话恢复）
> 入口：玩家 `http://127.0.0.1:5174/`、门店 `http://127.0.0.1:5175/login`（13800000000/123456）、API `http://127.0.0.1:3001`
> 方式：只读体验，不改代码、不合并；本机按同一 commit 重建运行（`git worktree` 检出 4bf27fa）
> 环境说明：玩家端为**单店构建**（`VITE_SINGLE_SHOP_ID=1`），因为库里 `qr_code` 无任何门店码行，多店形态无法从首页进入门店；`VITE_DEMO_MODE=true`、`PAYMENT_PROVIDER=mock`、`WECHAT_MOCK_PHONE_MAP=demo2:13900000002`。数据库为 `db-v2/bootstrap.sh` 全新建库 + seed（97 表 / 50 场 / 7 单）。
> 与 1105bb8 的关系：`git diff 1105bb8 4bf27fa -- apps/mini apps/api` 只含 NPC 员工页与 staff 鉴权，**玩家页面零差异**，因此本结论对 1105bb8 同样成立。

---

## 0. 结论（先看这里）

| 项 | 判定 | 证据 |
|---|---|---|
| **R1 拼场首单后受邀人加入（服务端状态与文案）** | **PASS** | slot 9 首单后 `LOCKED`，公开接口 `orderable=true`、`stateText=待成局 · 还差 2 人`；B 同场下单成功 `SH202612180009` |
| **R1 受邀人从分享卡进入并加入（真实用户路径）** | **FAIL（新 P0）** | 分享落地页是"发起人视图"，唯一入口「进入这场戏」丢掉 `shareNo/slotId` → 选场停在今天 → 受邀场次（12/19 19:00）不可见，无法加入、无归因 |
| **R3 1 人待支付票根金额** | **PASS** | `SH202612180010`：总价 168 / 线上定金 51 / 到店尾款 **117** / 已支付 0；底部「待付定金 ¥51」+「去支付」 |
| **包场仍不可加入** | **PASS** | slot 13 包场单后 `orderable=false`、`已被订走`、`这场包场已被订走` |
| **分享归因（数据层）** | **PASS** | `SH202612180009`：`source_channel=SHARE`、`share_link_id=1`；支付后 `order_count=1 / paid_order_count=1` |
| **分享归因（门店报表）** | **P1 异常** | 漏斗正确（分享 2 / 访问 7 / 下单 1 / 支付 1）；但「来源归因」表只出现 `NO_SHARE 1 单 ¥202`，把两笔定金合并成 1 单且标为非分享 |
| **PNG 海报** | **FAIL（回退）** | 「保存海报」下载文件为 `storyhouse-share_8_mxsqs35t.svg`（2 483 B，文件头 `3c737667` = `<svg`），不是 PNG |

**市场门禁建议：暂不关闭。** 交易与金额侧的两条 P0 已修好，但"分享卡 → 受邀人加入"这条传播主路径仍然不通（新 P0），海报同时从 PNG 回退成 SVG（传播物料不可直接发朋友圈/相册）。

---

## 1. R1 拼场首单后受邀人加入

### 1.1 服务端状态（PASS）

| 步骤 | 实测 |
|---|---|
| A 下单 slot 9（雾港 12-19 19:00，min 4）2 人并支付 | 订单 `SH202612180008`，总价 336 / 定金 101 / 尾款 235，`source_channel=NATURAL`；slot 9 → `LOCKED, sold_seats=2` |
| 公开场次接口（B token） | `status=LOCKED`、`orderable=true`、`orderBlockedReason=null`、`stateText=待成局 · 还差 2 人`、`needPlayers=2` |
| 拼场截止 / 满员 / 包场分支 | 截止后「拼场已截止」、满员「已满员，待成局」、包场被订走「已被订走」三支均按预期（见 1.3） |

截图：`shots/r1-09-b-slot9-located.png`（选场页 12/19 19:00 行「待成局 · 还差 2 人」，确认单「已拼 2/8 · 成局差额 还差 2 人」）

### 1.2 受邀人加入（深链口径）PASS，归因正确

- B（13900000002，`demo2`）打开 `/#/pages/slots/index?themeId=1&entryScene=share&shareNo=share_9_mxsqmy95&slotId=9`
  → 自动切到 **明天 12/19** 并直接弹出该场确认单（`shots/r1-09`）→ 确认拼场 → 下单页金额 336/101/235 → 支付
- 订单 `SH202612180009`：2 人，336/101，`source_channel=SHARE`、`share_link_id=1`
- `share_link(1)`：`order_count=1`、`paid_order_count=1`；slot 9 → `CONFIRMED`、`sold_seats=4`（成局）
- 截图：`shots/r1-11-b-order-page.png`、`shots/r1-13-b-success.png`

### 1.3 包场不可加入（PASS）

- 将 slot 13 配成 `sale_mode=PACKAGE`；A 包场下单 `SH202612180011`（¥588）后，B 读取该场次：
  `saleMode=PACKAGE, status=LOCKED, soldSeats=10, orderable=false, stateText=已被订走, reason=这场包场已被订走`
- 复现：`GET /api/public/slots/13`（B token）。

### 1.4 真实分享卡路径（FAIL，新 P0）

复现（B 视角，3 步）：
1. 打开 A 分享出来的卡片链接 `/#/pages/share/index?shareNo=share_9_mxsqmy95`
   → 页面标题「邀请同场」，海报写「**玩家0002 邀请你**」（玩家0002 是接收者 B 自己的昵称，不是邀请人 A 的「玩家小满」）；
   → 按钮为发起人动作：分享给好友 / 保存海报 / 复制邀请文案；接收者只有「进入这场戏」（`shots/r1-06-b-share-landing.png`）。
2. 点「进入这场戏」→ `/#/pages/theme/index?id=1&entryScene=share`（**shareNo 丢失**，`shots/r1-07-b-theme-from-landing.png`）。
3. 主题页「选择场次」→ `/#/pages/slots/index?themeId=1&entryScene=share`（**既无 shareNo 也无 slotId**）
   → 默认停在「今天 12/18」，列表只有今天 19:00（已成局 4/8），**受邀的 12/19 19:00 不在视野内**（`shots/r1-08-b-slots-from-theme.png`）。

影响：
- 接收者无法从分享卡走到受邀场次，「还差 2 人」在落地页之后断掉；即使自己切日期找到该场，订单也变 `NATURAL`，邀请人拿不到回流数据。
- 落地页把接收者自己的昵称当邀请人，属于身份错位（信任问题）。
- 目前唯一可用的"受邀加入"入口是带 `slotId` 的深链，而 App 自身不生成这种链接（`onShareAppMessage` 只给 `shareNo`）。

改法（给产品经理）：
- 分享落地页区分「发起人 / 接收者」两态：接收者态显示 `邀请人昵称 + 还差 N 人 + 门店 + 时间`，主按钮为「加入这场 19:00 · 还差 2 人」，次按钮「先看主题」；
- 「进入这场戏 / 加入这场」跳转必须带上 `shareNo` 与 `slotId`，直接落到选场并定位该场、打开确认单；
- 邀请人昵称取 `share_link.inviter`（当前库里有 `inviter_wx_user_id=1`，可直接展示），不要回落到本地昵称。

验收标准：接收者只点一次「加入这场」即进入该场确认单；下单 `source_channel=SHARE`、`share_link_id` 非空；落地页显示的是邀请人昵称。

---

## 2. R3 1 人待支付票根（PASS）

订单 `SH202612180010`（1 人，slot 8 雾港 12-19 14:00，未支付）：

| 位 | 显示 |
|---|---|
| 票根 | 总价 ¥168 ／ 已支付 ¥0 ／ 到店尾款 **¥117** |
| 订单信息 | 总价 ¥168 / 线上定金 ¥51 / 到店尾款 ¥117 / 实付金额 ¥0 |
| 底部栏 | `待付定金 ¥51` + `去支付` |

- 三处口径自洽：168 = 51 + 117，尾款不再等于总价；底部不再出现"实付 ¥0"。
- 截图：`shots/r3-01-unpaid-1p-ticket.png`
- 备注（P2）：订单信息里仍有一行「实付金额 ¥0」，语义上可与底部「待付定金」并存，但建议未支付时隐藏该行或改为「未支付」。

---

## 3. 分享归因 / 海报

### 3.1 归因数据层 PASS

| 订单 | 场景 | source_channel | share_link_id |
|---|---|---|---|
| SH202612180008 | A 自然下单 | NATURAL | NULL |
| SH202612180009 | B 受邀深链下单并支付 | **SHARE** | **1** |

`share_link(1) = share_9_mxsqmy95`：`inviter_wx_user_id=1`（邀请人已落库）、`order_count=1`、`paid_order_count=1`。

### 3.2 门店报表（P1 异常）

通过门店端「数据 → 来源归因」同源接口实测（`from=to=2026-12-18`，`updatedAt=16:46:31`）：

- `share-funnel`：`shares=2, opens=7, visitors=7, orders=1, paidOrders=1, conversionRate=14.3%` —— 分享带来的下单/支付**有**统计。
- `attribution?groupBy=card` / `channel`：只有一行 `NO_SHARE / 非分享 · orders=1 · amount=20200`。
  - 两笔已付定金 101+101=202 被合并成「1 单」，且被标成「非分享」，与 `SH...009` 的 `SHARE` 事实不一致。
- 截图：`shots/p1-03-store-reports.png`、`shots/p1-04-reports-按分享卡.png`、`shots/p1-04-reports-分享漏斗.png`

影响：商家看到「分享没带来订单」，会直接否掉分享运营；建议按 `share_link_id` 分组重算（订单数应 2、其中分享 1），并在分享行展示卡号/邀请人。

### 3.3 PNG 海报 FAIL（回退）

- 分享页点「保存海报」→ 浏览器下载 `storyhouse-share_8_mxsqs35t.svg`，2 483 B，文件头 `3c737667`（`<svg`）。
- 代码路径：`apps/mini/src/utils/poster.ts` 生成 SVG 后 `downloadPoster(svg, \`storyhouse-${...}.svg\`)`，H5 未走 canvas → PNG 分支。
- 影响：SVG 在微信相册/朋友圈不可直接用，等于"能保存但发不出去"；主题海报（theme-poster）另走 canvas，不受影响。
- 截图/文件：`shots/r3-02-share-page-order8.png`、`shots/poster-storyhouse-share_8_mxsqs35t.svg`
- 验收标准：H5 保存得到 `image/png` 且文件名 `.png`，1080 宽，可直接进相册。

---

## 4. 其他 P1（不阻断本轮两条 P0，但影响传播）

1. **P1-A 分享页话术回退**：海报信息区仍印「暂未接入小程序码，请在小程序内搜「戏舍」」（`shots/r1-06`）。上一轮该句已改为「微信搜「戏舍」小程序进店」，本版又出现"暂未接入"这种对内措辞，不建议给玩家看。
2. **P1-B 邀请语仍是 40/40 截断**：`雾港谜案 · 12-19 19:00 · A厅·雾港，还差 2 人成局，·`（尾字被切）。40 字硬截断会切在半句，建议按语义截断或"标题 + 两行"排版。
3. **P1-C 分享页对接收者暴露发起人操作**：分享给好友/保存海报/复制邀请文案 与「进入这场戏」同权重；接收者应只看到「加入这场」+「先看主题」。
4. **P1-D 商家素材包 / 准备度只有壳**：票根「门店准备度」已有（箱子/开箱状态/角色卡 6 张），「素材包（剧照 / 角色卡）」显示「暂未接入 ›」（`shots/r1-04-a-ticket.png`）；门店端无可下载素材入口。
5. **P1-E 门店归因口径**（见 3.2）。
6. **P1-F 分享链接无码无短链**：海报仅有文字"小程序搜：戏舍"，无小程序码/短链，线下物料与朋友圈场景转化会漏。

---

## 5. P2

1. 待支付票根「实付金额 ¥0」行（见 §2）。
2. 成功页/票根仍有"门店还在安排角色"占位（`r3-01`），未支付时读起来像已安排。
3. 分享页加载时控制台出现多次 `ERR_CONNECTION_REFUSED`（资源指向非 5174 端口），不影响功能但会拖慢首屏。

---

## 6. 复现步骤（最短路径）

**R1（PASS 部分）**
1. A（demo/13900000001）选场 → 明天 → 19:00 → 确认拼场 → 2 人 → 勾规则 → 去支付 → `SH202612180008`。
2. A 票根 →「邀请同场」→ 生成 `share_9_mxsqmy95`。
3. B（demo2/13900000002）打开 `/#/pages/slots/index?themeId=1&entryScene=share&shareNo=share_9_mxsqmy95&slotId=9` → 确认拼场 → 支付 → `SH202612180009`（SHARE）。
4. 查库：`select order_no,source_channel,share_link_id from booking_order where id>=8;` / `select * from share_link;`

**R1（FAIL 部分）**
5. B 改为从 `/#/pages/share/index?shareNo=share_9_mxsqmy95` 进入 → 点「进入这场戏」→「选择场次」→ 停在今天，看不到 12/19 19:00。

**R3**
6. B token `POST /api/orders {slotId:8,seats:1,...}` 不支付 → 打开 `/#/pages/order-detail/index?orderId=10`。

---

## 7. 截图索引（`market-loop/regate-4bf27fa/shots/`）

- 分享落地（接收者视图）：`r1-06-b-share-landing.png`
- 落地 → 主题（丢 shareNo）：`r1-07-b-theme-from-landing.png`
- 主题 → 选场（停在今天）：`r1-08-b-slots-from-theme.png`
- 受邀深链定位 + 待成局：`r1-09-b-slot9-located.png`
- B 下单页 / 成功页：`r1-11-b-order-page.png`、`r1-13-b-success.png`
- A 票根（邀请同场）：`r1-04-a-ticket.png`
- R3 待支付票根：`r3-01-unpaid-1p-ticket.png`
- 分享页（海报入口）：`r3-02-share-page-order8.png`、`poster-storyhouse-share_8_mxsqs35t.svg`
- 门店数据：`p1-03-store-reports.png`、`p1-04-reports-按分享卡.png`、`p1-04-reports-分享漏斗.png`
