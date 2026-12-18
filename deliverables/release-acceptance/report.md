# v1.3 整合终版独立验收报告（`1bc66d4`）

- 验收人：测试工程师（只读；未改代码、未合并、未推送）
- 时间：2026-12-18 19:46–20:15（Asia/Shanghai）
- 被测：`release/v1.3-integration-20261218-1916`，HEAD **`1bc66d4733dd5f2d19edc8fbf25a0c35edba76cf`**
- Bundle：`storyhouse-booking-release-v1.3-integration-1bc66d4.bundle`，SHA256 `64f31df8…4a28`（**一致**）
- 环境：同 commit 自建（Debian 13 / Node 22.23.4 / MySQL 8.0.43:3307 / Chrome 157），干净库 `db-v2/bootstrap.sh`（23 步，97 表 + 9 视图）+ seed

## 0. 结论：**可发布**

五项验收全部 PASS；未发现 P0/P1。仅有 4 项 P2（口径/文案级），其中“矩阵放行、运行时拒绝”的差异按要求**只报告不修**，运行时方向为更严格，无越权风险。

## 1. 逐项结论

| # | 项目 | 结论 | 关键证据 |
| --- | --- | --- | --- |
| 1 | 全量 e2e / typecheck / 契约 / 权限 / 四端构建 | **PASS** | e2e **345/345，43 suites，87.7s**（冷缓存）；typecheck 三端通过；`contracts:check` **33/33**；`permissions:verify` **362 端点 / 3620 单元格 / 27 模块**（200:880、201:366、204:3、401:335、403:2036）；api、store、h5、mp-weixin 全部构建成功 |
| 2 | box 契约一致性 | **PASS** | 矩阵 `player=200`，`staff/shopManager/frontDesk/dm/regionalOps/platform*=403`，`anonymous=401`；运行时实测 **匿名 401 / 玩家 200 / 店长 403 / 前台 403 / 平台 403**，逐项与矩阵一致 |
| 3a | 门店归因按 share_no 分行 | **PASS** | 同场两卡各 1 单：`GA195738A`、`GA195738B` 两行，`orders=1、paidOrders=1`，标签含邀请人「玩家小满」，行金额 5000；`NO_SHARE` 行 5 单未混入；按卡下钻 `total=1`，明细 `netAmount=5000` |
| 3b | 平台经营汇总 vs 门店看板 | **PASS** | 平台 `GET /api/ops/reports/summary?date=2026-12-19`：店铺行 `orders=7、paidAmount=5000、checkedIn=0`；门店 `GET /api/store/reports/overview?shopId=1&date=…`：`kpis.todayOrders=7、revenue=5000、completedOrders=0`，口径一致 |
| 3c | 素材包 | **PASS** | `GET /api/store/themes/1/asset-pack`：四类 `COVER=1 / GALLERY=4 / PORTRAIT=6 / COSTUME=12`（totalCount 23）；玩家令牌 **403**；空态（软删主题 3 素材并下线角色后）四类均 0，恢复后 5/6 复原；`createZip` 独立产出 zip：`zipfile.testzip()=None`、中文文件名 UTF-8 正确、字节数 7/20 与源一致 |
| 4 | 不回归 | **PASS** | 见 §2 |
| 5 | `/api/mini/*` 口径差异扫描 | **有差异（只报告）** | 见 §3 |

## 2. 不回归明细（PASS）

- 邀请接收者态：未登录打开 `shareNo` 落地显示「玩家小满 邀请你 / 加入这场 / 还差 2 人」，无「帮我转发/生成分享卡」，375/320 无溢出。
- PNG 海报：保存海报 → SVG blob 2383B → 下载 `storyhouse-*.png`，内容 `data:image/png;base64,iVBORw0KGgoA`（真 PNG）。
- 拼场/包场：选场页同时出现「拼场/包场」；包场单 `total=96000 = package_price`、`seats=10`、`PENDING_PAY`；1 人拼场单 `total=12000、deposit=5000`。
- 1 人票根：显示「1 人」、金额与核销码区完整，375/320 无溢出。
- 员工会话恢复：只注入玩家令牌打开员工端 → 自动恢复并渲染「今日工作台」，不落绑定页。
- NPC 五页只读：首页/任务/时间轴/我的/绑定均渲染（375，`<12px=0`、无横向溢出）；`/api/staff/tasks`、`/staff/me` 无完整手机号、无 player PII，`me` 仅 `138****0004`。
- 动效：`ix-door-open` 点击后 `door-layer.is-open` 生效；角色卡点「翻面」→ `role-card__inner--flip` 生效；`ix-lid-open`/`ix-card-rise` 关键帧存在，`prefers-reduced-motion` 双段降级；截图 `card-flipped-375`、`door-opened-375`、`box-card-375`。

## 3. 扫描发现（只报告，不修）

“矩阵放行、运行时拒绝”共 5 个 GET 端点（店长令牌实测）：

| 端点 | 矩阵（shopManager） | 运行时 |
| --- | --- | --- |
| `/api/mini/orders/:orderId/addons` | 200 | **403**「仅小程序玩家可查看加购项」 |
| `/api/mini/orders/:orderId/refund` | 200 | **403**「仅玩家本人可申请退款」 |
| `/api/mini/orders/:orderId/reschedule-candidates` | 200 | **403**「仅玩家本人可申请退款」 |
| `/api/mini/orders/:orderId/character-intents` | 200 | **403**「仅小程序玩家可登记角色意愿」 |
| `/api/mini/me/character-intents` | 200 | **403**「仅小程序玩家可登记角色意愿」 |
| `/api/mini/orders/checkin/lookup`（共享路径） | 200 | **403**（mini 命名空间下） |

根因与上次 box 相同：`/api/mini/*` 玩家专属端点仍以 `kind: 'store'`（或共享路径）登记，生成物给员工角色 200。影响仅文档/契约准确性（运行时更严格），**建议后续统一改 `kind: 'player'`**，不阻断发布。

另：`GET /api/mini/public/slots` 不传任何参数时返回 **500**（契约三个 query 均为可选），带 `shopId=1` 正常 200；建议补默认值或返回 400。

## 4. P2 清单

1. `/api/mini/*` 五个端点矩阵与运行时口径不一致（见 §3，只报告）。
2. `GET /api/mini/public/slots` 缺参返回 500（契约参数均 optional）。
3. 玩家页面仍有 9px 装饰性微标签：票根 5 处（`STORYHOUSE`/`ADMIT ONE`/`01`~`03`）、道具箱 9 处（`戏舍·本场道具箱`/`NO.`/`内层/INNER TRAY`/`ROLE CARD`/`已发放/固定发放`/`02/道具`/`01`~`03`）、推门 2 处、分享接收者 1 处。正文均已 ≥12px，属装饰层，未达“零 <12px”的理想口径。
4. 同一数据库连续跑第二轮全量 e2e 会因 `listMyIntentOrders LIMIT 10` 窗口残留出现 `b26-cast`/`b26-role` 失败（发布报告已声明为基线既有、非本次引入；本次冷启动 345/345 通过）。Team 口径为“跑前重置库”。

## 5. 未覆盖

- mp-weixin 真机渲染（仅构建通过，视觉为 H5 375/320）。
- 平台经营汇总的多门店聚合（seed 仅 1 家门店，跨店汇总未构造）。
- 素材包在门店端 UI 的完整下载交互（仅验证接口四类/权限/空态 + zip 工具产物可解压；UI 截图见交付方证据）。
- 正常网络下的长动效过程（截图均在 reduced-motion 下）。
- 同库复跑 flake 的独立复现（仅记录发布报告结论，未再跑第二轮）。

## 6. 复现命令

```bash
# 干净库
DB_HOST=127.0.0.1 DB_PORT=3307 DB_DATABASE=storyhouse DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD=*** ./db-v2/bootstrap.sh
# 冷缓存全量 e2e（在 apps/api 先 npx jest --clearCache）
MINI_MIN_SUPPORTED_VERSION= DB_HOST=127.0.0.1 ... npm run test:e2e -- --forceExit
# 门禁
npm run typecheck && npm run contracts:check && npm run permissions:verify
# 归因/汇总/素材包（证据原文见 evidence/gate3.log）
GET /api/store/reports/attribution?shopId=1&groupBy=card&from=2026-12-19&to=2026-12-19
GET /api/ops/reports/summary?date=2026-12-19
GET /api/store/themes/1/asset-pack
```

## 7. 证据索引

| 文件 | 内容 |
| --- | --- |
| `evidence/00-bundle.log` | bundle SHA256、HEAD、与 5d87a65 的差异规模 |
| `evidence/bootstrap.log` | 干净库 23 步、106 对象 |
| `evidence/e2e.log` | 345/345、43 suites、87.7s |
| `evidence/quality.log` | typecheck、契约 33、权限 362/3620、mini 97 |
| `evidence/builds.log` | api / store / h5 / mp-weixin |
| `evidence/gate3.log` | box 矩阵+运行时、归因分行、汇总对比、素材包四类/权限/空态、mini 扫描 |
| `evidence/zip-check.log` | `createZip` 产物 testzip/文件名/大小 |
| `evidence/font-detail.log` | 9px 装饰标签明细 |
| `evidence/anim.log` `flip.log` | 推门 `is-open`、角色卡 `role-card__inner--flip` |
| `evidence/ui3.json` | 14 个页面组合（375/320）的溢出/字号/功能断言 |
| `screenshots/` | 15 张：接收者态、1 人票根、选场、道具箱、推门、翻面、员工恢复、NPC 五页等 |
