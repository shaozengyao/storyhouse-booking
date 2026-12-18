# 最终合并版独立门禁复验报告（玩家闭环 b6ab238 + NPC ac83207）

- 复验人：测试工程师（只读；不改代码、不合并、不推送）
- 时间：2026-12-18 15:20–15:40（Asia/Shanghai）
- 环境：Debian 13 / Node 22.23.4 / MySQL 8.0.43（自建 3307）/ Chrome 157
- 交付校验：
  - 玩家闭环 bundle `storyhouse-booking-closed-loop-b6ab238.bundle`，SHA256 `2b4fd517…`，HEAD **`b6ab238`**（`b6ab238…d8d32`）
  - NPC bundle `storyhouse-booking-npc-immersive-ac83207.bundle`，SHA256 `e479fc4d…`，HEAD **`ac83207`**（`ac83207…408d9`）
  - **父子关系确认**：`b6ab238` 是 `ac83207` 的祖先（`git merge-base --is-ancestor` = YES）；`b6ab238..ac83207` 差异仅 24 个文件（NPC 五页 / `staff-npc` / `npc.scss` / 测试 / 交付物），`apps/store` 0 改动——即以 `ac83207` 为最终对象复验可覆盖玩家闭环版。

## 0. 结论：**GO**

8 个 P0 全部通过；NPC 五页只读边界成立；干净库 bootstrap 23 步 + seed 通过；全量 e2e **322/322**（重跑）且发现 1 次 `b1-messages` 偶发（测试隔离问题，非产品回归，已定位）；契约/权限/类型检查/三端构建通过。无剩余 P0/P1，剩 5 项 P2。

## 1. 八个 P0 复核

| # | P0 | 结果 | 实测证据 |
| --- | --- | --- | --- |
| 1 | 首页无扫码兜底 | **通过** | `GET /api/public/shops` 与 `/api/mini/public/shops` 均 200，返回真实门店「星栖剧场·静安店 / 3 个主题」；无门店上下文首页为「扫门店码 / 看看正在演的主题 / 输入门店码 / 从朋友邀请进入」双入口兜底（`screenshots/home-fallback-375.png`、`-320`） |
| 2 | 分享归因 | **通过** | 分享落地 `inviterName=玩家小满`；下单 `SH202612180116` 落 `source_channel=SHARE`、`share_link_id=7`；支付回调后 `share_link.order_count=1`、`paid_order_count=1`；重复回调仍 1/1（幂等） |
| 3 | 金额三处一致 | **通过** | 下单页：总价 ¥256 / 线上定金 ¥100 / 到店尾款 ¥156（256=100+156）；同笔订单票根：总价 ¥240 / 已付 ¥100 / 尾款 ¥140；票根夹显示「已付定金 ¥100 · 到店尾款 ¥140」；API 订单 `total_amount=24000, deposit_amount=10000, paid_amount=10000`，与后端 `calcDeposit(24000,2,0.3,5000)=10000` 一致（定金≠总价） |
| 4 | demo 支付语义 | **通过** | `POST /api/payments/prepay` 返回 `mock=true, amount=10000, provider=MOCK`；签名回调后订单 `CONFIRMED`、`paid_amount=10000` 并生成核销码；demo 构建下单页主按钮为 **「确认支付」**（非「提交订单」），真实模式为「提交订单」（`screenshots/order-demo-375.png`） |
| 5 | 截止场次 `orderable=false` | **通过** | `GET /api/public/slots/1` → `orderable=false`、`unorderableReason=拼场已截止，可换一场`；同页未来场次 `orderable=true`；选场页展示「已截止」印章 + 原因 + 换一场（`screenshots/slots-deadline-375.png`） |
| 6 | 核销后箱子/角色卡 | **通过** | 派角→店长核销 201→`GET /api/mini/orders/116/box`：`state=READY`、`card=01/06 沈砚`、`assetMissing=false`、一单一张（`screenshots/box-card-375.png`） |
| 7 | 先核销后选角 | **通过** | 未派角先核销 201 → 箱子 `PENDING_CARD`、`card=null`（不伪造）；核销后派角 → 箱子 `READY`、卡 `01/06 沈砚`，`order_role_card` 仅 1 行 |
| 8 | 票根邀请 / PNG 海报 | **通过** | 票根快捷区「邀请同场 / 到店核销码 / 去箱子」；分享页「分享不设奖励，也不解锁角色卡」、无假二维码；H5 保存海报实测生成 SVG(2506B)→ 下载 `storyhouse-share_196_mxsoejux.png`，内容 `data:image/png;base64,iVBORw0K`（真实 PNG） |

附加校验：核销码为真实 6 位数据（`987194`），页面明示不展示二维码；`/api/mini/orders/:id/box` 仍仅玩家本人 200。

## 2. NPC 五页与只读边界

- 五页均可渲染（375/320）：S-01 今日工作台、S-02 任务详情、S-03 时间轴、S-05 绑定身份、S-10 我的；**overflowX=0、<12px 文本 0 条**（`evidence/npc-ui.log`、`screenshots/npc-*-375/320.png`）。
- 只读边界（API 实测）：`GET /api/staff/tasks?scope=today` 与 `/tasks/:id/timeline` 响应体**无完整 11 位手机号、无 playerName/playerPhone/playerAvatar/contactPhone/contactName**；`GET /api/staff/me` 仅返回 `phoneMasked=138****0004`，无明文 phone。
- 绑定链路实测：`POST /api/mini/auth/login` → `POST /api/staff/auth/bind`（scene=`bind:1` + 手机号 + mock 验证码）→ 返回员工令牌；`GET /api/mini/staff/entry` 显示 `bound=true`。
- 边界说明：核销、玩家核验、异常上报/手册/剧本未实现且无入口，S-02 仅一句静态说明（代码审查确认）。

## 3. 回归与 flake 记录

| 项 | 结果 |
| --- | --- |
| 干净库 `db-v2/bootstrap.sh` | 23/23 步，97 表 + 9 视图 = 106 对象；seed 50 场 / 7 单 / 3 任务 |
| 全量 e2e 第 1 次 | **321 / 322**（39 suites，88.1s）→ 唯一失败 `b1-messages`：`unread-count` 期望 0 实得 1 |
| 全量 e2e 第 2 次（重建干净库） | **322 / 322**（39 suites，60.9s） |
| flake 定位 | `app.e2e-spec + b1-messages` 同跑通过（23/23）；脏库（已有未读 INBOX 记录）单跑 `b1-messages` 必失败 → 属测试隔离缺陷：`b1-messages` 断言前未清理/未读 `notification_record`，与产品逻辑无关；建议 teardown 清理该玩家 INBOX 或先 `read-all`。出现率：2 次全量中 1 次 |
| `contracts:check` | 33 / 33；端点 361 |
| `permissions:verify` | 361 端点 / 10 身份 / 3610 单元格 / 27 模块（200:895、201:366、204:3、401:332、403:2014） |
| typecheck | api / store / mini 通过 |
| 构建 | H5 通过（含 `VITE_DEMO_MODE=true` 复验）、mp-weixin 通过、**apps/store 构建通过** |
| mini 单测 | 13 files / 94 tests 通过 |
| `apps/store` 改动 | 1 文件 `PlatformOverviewView.vue`（+76 行，P1-8 平台经营数据），`ac83207` 相对 `b6ab238` 为 0 |

复现命令：
```bash
# 取代码
git clone <bundle> repo && cd repo
# 干净库
DB_HOST=127.0.0.1 DB_PORT=3307 DB_DATABASE=storyhouse DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD=*** ./db-v2/bootstrap.sh
# 全量 e2e（版本门禁需临时置空）
MINI_MIN_SUPPORTED_VERSION= DB_HOST=127.0.0.1 DB_PORT=3307 DB_DATABASE=storyhouse \
DB_USERNAME=root DB_PASSWORD=*** DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
npm run test:e2e -- --forceExit
# P0 断言
bash evidence/../tooling/p0-check.sh   # 见 evidence/p0-checks.log 的请求/响应原文
```

## 4. 剩余问题

**P0：无。P1：无。**

P2：
1. **`b1-messages` e2e 隔离缺陷**（见上）：建议清理 `notification_record` 或断言前读已读，降低发布门禁误报。
2. **演示媒体绝对地址仍为 `http://localhost:3000/api/media/...`**（角色卡 `portraitUrl` 快照）：远程预览/真机需注入可访问 `ASSET_BASE`；`assetMissing` 只兜底 `NULL`，不覆盖 404 断链。
3. **`apps/store` 有 1 文件改动**（平台运营概览「经营数据」+76 行）：与本轮之前“玩家箱只动 mini/api”的口径不同，属闭环批次 P1-8 的有意改动；store 构建/typecheck 通过，建议发布说明注明。
4. **NPC 页面依赖微信绑定态**：仅注入员工令牌时五页会跳「绑定身份」（设计如此）；H5 联调/自动化需同时注入 `sh_staff_token` 并完成绑定，建议补充文档。
5. **店长账号访问 `/api/staff/me` 返回 403**（店长非员工档案）：NPC 端仅对 staff 角色开放；若店长需从员工端查看，需产品确认。

## 5. 未覆盖

1. mp-weixin 真机/微信开发者工具渲染（仅构建通过，视觉以 H5 375/320 模拟）。
2. 小程序内保存海报的真实端能力（本轮验证 H5 PNG 生成与下载；小程序端仍依赖长按/截图兜底）。
3. 跨店隔离（seed 仅 1 家门店）。
4. 正常动效中间态（截图均在 `prefers-reduced-motion: reduce` 下）。
5. 退款/改签链路本轮仅依赖既有 e2e（全量通过），未单独走 UI 复核。

## 6. 证据索引

| 文件 | 内容 |
| --- | --- |
| `evidence/00-environment-bundle.log` | 环境、两个 bundle SHA256、HEAD、父子关系、改动范围 |
| `evidence/bootstrap-fresh.log` | 干净库 23 步、97 表/9 视图、seed |
| `evidence/p0-checks.log` | P0-1/2/3/4/5/6 请求与响应原文、DB 断言、幂等回调 |
| `evidence/p0-7-npc.log` | P0-7 先核销后选角、NPC 只读边界 |
| `evidence/e2e-full.log` `e2e-full-2.log` | 第 1 次 321/322、第 2 次 322/322 |
| `evidence/e2e-flake-pair.log` `e2e-flake-rerun-single.log` | flake 定位 |
| `evidence/quality.log` `builds.log` `store-build.log` | 契约/权限/单测/构建 |
| `evidence/ui-audit.log` `ui-audit.json` | 22 个页面组合（375/320）字号与溢出 |
| `evidence/npc-ui.log` | NPC 五页渲染与字号/溢出 |
| `evidence/demo-poster.log` `poster-png.log` | demo 支付文案、海报 PNG 下载 |
| `evidence/orders-money.log` | 票根夹金额口径 |
| `screenshots/` | 24 张：首页兜底、选场截止、下单金额、票根、箱子、分享接收、NPC 五页（375/320）+ demo 下单 + 票根夹 |
