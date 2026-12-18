# 玩家端补丁 `5d87a65` 独立验收报告（邀请接收者态 / PNG 海报回归修复）

- 验收人：测试工程师（只读；未改代码、未合并、未推送）
- 时间：2026-12-18 17:33–17:55（Asia/Shanghai）
- 被测：分支 `fix/invite-poster-regression-20261218-1645`，HEAD **`5d87a65`**（`5d87a65…a97f`），父 `4bf27fa`
- Bundle：`storyhouse-booking-invite-poster-5d87a65.bundle`，SHA256 `cbd50321…a911`（**一致**）
- 环境：同 commit 自建（Debian 13 / Node 22.23.4 / MySQL 8.0.43 端口 3307 / Chrome 157），干净库 `db-v2/bootstrap.sh` 23 步 + seed
- 证据：`evidence/`（10 份日志/JSON）+ `screenshots/`（7 张）

## 0. 结论：**有阻塞（不可发布）**

补丁自身要修的 4 件事（邀请接收者态、邀请人昵称、PNG 海报、海报/落地）全部修复且可复现；冷缓存全量 e2e **337/337**、`b1-messages` 隔离修复有效。但本分支基线为 `1105bb8`（基于新 main `3006920`），**不包含上一轮已验收通过的玩家端修复**：box 契约再次是 `store`（权限矩阵与运行时冲突）、玩家票根/道具箱字号回退到 7.5px（rpx）、票根出现“本场你演”。若以 `5d87a65` 作为发布对象，这些已确认的验收标准将不成立，故判阻塞。

| 级别 | 数量 | 摘要 |
| --- | --- | --- |
| P0 | 2 | ① box 契约 `store` 回归 → 矩阵给 4 类员工 200，运行时 403；② 玩家字号/文案回归（7.5px、“本场你演”） |
| P1 | 1 | 新增的邀请接收者页正文 8.5–11.5px，低于 12px 下限 |
| P2 | 2 | 接收者页未用“分享不设奖励”原句（已用等效合规句）；票根 1 人态无核销码（未成局，合理） |

---

## 1. 补丁自身修复项（全部通过）

| 项 | 实测 |
| --- | --- |
| 邀请人昵称 | `GET /api/public/shares/INV174221` → `inviterName=玩家小满`、`needText=还差 2 人`、`shareable=true`（`public.service` 已 `LEFT JOIN wx_user`） |
| 邀请接收者态 | 未登录打开 `#/pages/share/index?shareNo=INV174221`：显示「玩家小满 邀请你」+「加入这场 · 还差 2 人」+「先看主题」；**无**「帮我转发/生成分享卡」；note 改为「邀请来自 玩家小满；角色卡在核销后发放，与分享无关。」（等效合规） |
| PNG 海报 | 分享页点「保存海报」：SVG blob 2483B → 下载 `storyhouse-share_7_*.png`，内容 `data:image/png;base64,iVBORw0KGgo`（真 PNG） |
| 落地 | 接收者「加入这场」带 `shareNo` 进选场，归因保留 |
| 员工会话恢复（4bf27fa 修复不回退） | 只注入玩家令牌（无 `sh_staff_token`）打开员工首页 → 自动恢复并渲染「今日工作台」，不再落「绑定身份」；`POST /api/staff/auth/session` 200 且返回员工令牌 |
| NPC 只读边界 | `GET /api/staff/tasks` 与 `/staff/me`：无 11 位完整手机号、无 playerName/playerPhone/playerAvatar/contact*；`me` 仅 `138****0004`；`4bf27fa..5d87a65` 未改任何 staff 页面 |
| `b1-messages` 隔离 | diff 确认在 `beforeAll` 先清空该玩家 `notification_record(channel='INBOX')`；冷缓存全量 337/337 一次通过 |

## 2. 回归与门禁

| 项 | 结果 |
| --- | --- |
| 全量 e2e（**冷缓存**：`jest --clearCache` + 清 `/tmp/jest_*`） | **337 / 337，41 suites，87.5s**，0 flake |
| typecheck | api / store / mini 通过 |
| `contracts:check` | 33 / 33（端点 360） |
| `permissions:verify` | 360 端点 / 10 身份 / 3600 单元格 / 27 模块；200:884、201:370、204:3、401:333、403:2010 |
| 构建 | H5 `DONE`、mp-weixin `DONE`、store `built in 8.21s`、api `dist/main.js` 生成 |
| mini 单测 | 13 files / 97 tests |
| 拼场 | 1 人 GROUP 下单：total 9800、deposit 5000、paid 5000、`PENDING_GROUP`；选场页同时出现「拼场/包场」标签 |
| 包场 | PACKAGE 下单：total 96000 = `slot.package_price`、seats 10、`PENDING_PAY`；仅包场场次下 GROUP 被拒 42200「该场次仅支持包场」 |
| 1 人票根 | 票根显示「1 人 · 拼场」「待成局」，金额 98/50，无横向溢出（375/320） |

## 3. 阻塞项（P0）与复现步骤

### P0-1 box 契约回退为 `store`，权限矩阵与运行时再次冲突

复现：
1. `packages/contracts/src/endpoints/casting.ts:38` → `auth: { kind: 'store' }`（上一轮已验收为 `player`）。
2. 读 `packages/contracts/generated/permission-matrix.json` 中 `/api/mini/orders/:orderId/box`：`shopManager / frontDesk / dm / regionalOps = 200`。
3. 运行时：`GET /api/mini/orders/7/box` 玩家 200、**店长 403**（`当前账号无权限执行该操作`）。
4. `npm run permissions:verify` 仍通过（只校验矩阵自洽）。
影响：权限文档与契约失真；合并后上一轮 P1-2 修复丢失。

### P0-2 玩家字号与文案回退（低于 12px、角色口吻回归）

复现（H5 375 宽）：
1. `#/pages/order-detail/index?orderId=126` → DevTools 查票面：`开场/厅/人数/总价/已支付` = **7.5px**（`14rpx`），`待成局` 印章 **9px**，`STORYHOUSE` **7px**；同页出现 **「本场你演」**（上一轮已改为「本场角色」）。
2. `#/pages/box/index?orderId=7` → `P2` **6.5px**（`13rpx`）、`ROLE CARD` **7.5px**（`15rpx`）。
3. 实测 `order-detail` 可见文本中 45 条 <12px（含功能性标签与数值）；`box` 同样为 rpx。
说明：这是本分支基线 `1105bb8` 的既有状态（`4bf27fa..5d87a65` 未改这两页），但属于**已验收标准未落地**，不是本次补丁引入；发布前需把 bfb2684/b6ab238 的字号与文案修复合并/回移。

### P1 邀请接收者页正文低于 12px

接收者态实测：`poster__brand` 10px、`poster__inviter` 10.5px、`poster__copy` 11.5px、`info-block__when/need` 10/10.5px、`info-block__note` **8.5px**、`foot-note` 10px。属本次新增布局，建议统一到 ≥12px。

### P2

1. 接收者态未用原句「分享不设奖励，也不解锁角色卡」，改为「邀请来自 X；角色卡在核销后发放，与分享无关。」——语义合规，建议产品确认口径。
2. 1 人拼场票根未展示核销码（订单 `PENDING_GROUP` 未成局），显示「待成局」，符合状态机，无需处理。

## 4. 未覆盖

- mp-weixin 真机/开发者工具渲染（仅构建通过，视觉为 H5 375/320）。
- 员工端五页仅抽查工作台实渲染 + 只读接口；其余四页因 `4bf27fa..5d87a65` 零改动 + e2e 3 条通过，判定未回退（未逐页截图）。
- 正常动效中间态（截图均在 reduced-motion 下）。
- 跨店（seed 单门店）。

## 5. 证据索引

| 文件 | 内容 |
| --- | --- |
| `evidence/quality.log` | typecheck / 契约 33 / 权限 3600 / mini 97 |
| `evidence/bootstrap.log` | 干净库 23 步、seed |
| `evidence/e2e-cold.log` | 冷缓存 337/337、41 suites |
| `evidence/builds.log` | H5 / mp-weixin / store / api 构建 |
| `evidence/func.log` | 邀请落地、拼场、包场、绑定、会话恢复、只读边界 |
| `evidence/font-regression.log` | 票根/接收者页 <12px 明细（含 class） |
| `evidence/func-ui.json` | 接收者态断言、1 人票根、拼场/包场标签、海报 PNG、会话恢复 |
| `screenshots/` | share-receiver-375/320、ticket-1p-375/320、slots、share-own、staff-restore-375 |
