# 玩家端「数字道具箱 / 推开就入戏」P0+P1 交付报告

## 1. 交付概览

| 项 | 内容 |
| --- | --- |
| 分支 | `feature/push-open-immersive-20261218-1114` |
| 基线 | 任务给定 `ccb5576`，但仓库不存在该提交；实际以 `origin/main` = `7e2bcb1`（Merge PR #11）为基线 |
| 代码提交 | `fdd7dd9` feat(mini): 玩家道具箱与角色卡 P0+P1 及共享视觉系统（另有环境自动提交 `0ef1c0f`） |
| 范围 | 仅 `apps/mini`（玩家端）+ 必要只读/最小 API + `packages/*` 契约与类型 + `db-v2`/授权脚本；`apps/store` 未改动 |
| 未做 | 未合并 `main`、未 push、未 force、未改根 README、未操作线上/真实数据 |
| 交付物 | 分支 commit + git bundle + 本报告 + 375/320 截图（`screenshots/p1/`） |

设计依据：产品包 `page-inventory.md` / `design-brief-for-ui.md` / `copy-deck.md` / `player-journey.md`；设计包 `design-system.md` / `implementation-notes.md` / `player/`；运营包 `social-mechanics.md`。

## 2. 实现范围

### 2.1 共享视觉系统（`apps/mini` 内）

- 令牌：`apps/mini/src/styles/immersive-tokens.scss`
  - 暗绿底 `#080E0C`、纸面 `#F2E8D5`、朱红 `#C8452F`、烫金 `#D9B26A`，字体层级（正文最小 12px）、圆角、间距，以及 `i-title` / `i-mono` / `i-paper` / `i-reduce` mixin。
- 全局样式：`apps/mini/src/styles/immersive.scss`
  - `.sh-page` / `.ix-page` / `.ix-grain`（静态 radial-gradient 噪点，无滚动 blur/backdrop-filter）/ `.ix-nav` / `.ix-eyebrow` / `.ix-paper` / `.ix-ticket` + `.ix-notch`（票根打孔）/ `.ix-wax`（火漆）/ `.ix-stamp`（印章：文字+颜色+边框三重编码）/ `.ix-chip` / `.ix-btn`（朱红主按钮 + 4px 深色底边、金色、ghost、disabled、小号）/ `.ix-sheet`。
  - 动画 `ix-rise` / `stamp-in` / `lid-open` / `door-open` / `light-open`，统一在 `prefers-reduced-motion: reduce` 下降级；320 宽媒体查询；对既有 `.sh-btn` / `.sh-btn--ghost` / `.sh-chip--on` / `.sh-nav__title` 做全局覆盖以统一风格。
- 可复用组件：`apps/mini/src/components/immersive/`
  - `IxGrain.vue`（噪点层）、`IxWaxSeal.vue`（火漆）、`IxStamp.vue`（印章）、`IxCountdown.vue`（真实倒计时，clock + 文案）、`IxTicket.vue`（main/stub 双 slot + 打孔）、`IxDoorOverlay.vue`（推门全屏层）、`IxRoleCard.vue`（角色卡正反面）、`IxCountdown.vue`。
- `uni.scss` 引入令牌，`App.vue` 引入全局样式。`apps/store` 一行未改。

### 2.2 玩家 P0 页面

| 页面 | 改动 |
| --- | --- |
| `pages/home` | 三态：有票（票根 + 真实倒计时 + 盒子入口）/ 无票（主题横滑卡堆 + 今晚余位 + 门店卡）/ 未登录锁定；错误态与加载态；轮播 banner 移除，改主题堆；票根用 `IxTicket`，火漆盖“票”；票根角色位在未分配时显示“门店还在安排角色” |
| `pages/theme` | “主题档案”导航、“DOSSIER”档案封面、火漆“档”、故事区“封存的故事 / SEALED / 拆封”、“面具墙 · 本场角色”、角色注“试装是概念卡…核销后发放”、底部“试装概念”入口 |
| `pages/slots` | 标题“选场 · 对号入座”，新增规则条；场次卡改票根样式（金色时间、虚线分隔、渐变），保留原有筛选/分页/售罄/成局逻辑 |
| `pages/order` | 标题“入场登记”，卡片补 kicker/note，CTA 改“去支付”，保留原下单/加购/优惠/协议逻辑 |
| `pages/order-detail` | 顶部改票根（主题/日期/时间/厅/人数/角色/金额/6 位核销码文字，**不画二维码**），加印章与倒计时，新增盒子入口（`loadBoxState` 与主数据 `Promise.all`），保留退款/改签/加购/核销码刷新等全部能力 |
| `pages/orders` | 标题“票根夹”，订单卡改为左 NO. 存根 + 虚线 + 暗绿渐变票面 |
| `pages/share` | 三主题邀请句按运营文档分开（雾港“我不是凶手，因为那晚我根本不在码头。”；民国“第七个人还没来。”；星尘“房费不收钱，收一段记忆。”）作为兜底，新增“分享不设奖励，也不解锁角色卡。” |
| `pages/tryon` | 标题“面具墙 · 试装概念卡”，“挑一张面具”，脚注说明试装不是本场角色 |
| `pages/tryon-result` | 保留模板/AI 双引擎、重试 ≤2、保存与分享；脚注“试装概念卡仅作风格示意，不是本场角色；本场角色在核销后发放。” |
| `pages/success` | 标题“支付完成”，hero 改系统口吻“支付完成，名额已锁定”，提示“向前台报核销码入场” |
| `pages/profile` | 员工入口改“后台通行证 · 仅员工可见”；新增“我的道具箱”入口；订单→“票根夹”；我的角色→“试装概念卡 / 不是本场角色” |

业务能力、订单状态机、支付/退款/核销链路均未改动（只在订单详情增加了只读盒子请求）。

### 2.3 玩家 P1：`pages/box` + 角色卡 + 推门

- 新增唯一玩家页面 `apps/mini/src/pages/box/index.vue`（`pages.json` 注册，custom nav）：
  - 外层票箱（箱盖 + 火漆 + 锁）与内层本场道具箱；角色卡是箱内卡面，**不新增独立路由**。
  - `load()` 内先 `await ensureLogin()` 再解析 `orderId`，避免无 token 401；支持 scene 参数与订单列表兜底。
  - 状态：`LOCKED` / `PENDING_CARD` / `READY` / `FINISHED` / `MISSED` / `CLOSED`，文案分别为“箱子还锁着”“角色卡正在准备”“本场卡面已就绪”“已散场”“未到场”“已取消”；未核销、无角色、无立绘都有兜底，不伪造数据。
  - 无立绘时 `assetMissing` 走文字卡；有立绘可全屏查看并保存（H5 `uni.previewImage` + 长按保存提示；文字卡走后端真实字段复制到剪贴板）。
- 角色卡数据：由新增 `order_role_card` 发放记录 + 现有 `theme_character` / `theme_costume` 真实字段派生；卡号格式“角色序号/在线角色总数”（如 `01/06`），立绘为发放时快照。
- 推门：`IxDoorOverlay.vue` 接入现有 `pages/checkin` 成功态，三个主题各一套 variant（雾港 harbor / 民国 republic / 星尘 stardust），可跳过；同场用 `sh_door_<orderId>` 只展示一次；成功态新增“打开本场道具箱”按钮。核销仍由现有前台/玩家核销接口完成，权限模型未改，推门只是展示层。

### 2.4 P1 文案/入口页

- `pages/today`：新增“今天两件事”（取票 / 开箱），读取现有订单，无票跳首页。
- `pages/my-characters`：标题“试装概念卡”，intro“试装概念 / 不是本场角色”，空态“核销后在道具箱发放角色卡”。
- `pages/theme-poster`：试装概念海报、“换一张面具”、脚注“不代表本场角色”。
- `pages/reschedule`：标题“改签 · 换一场”，业务规则未改。
- `pages/messages`：标题“消息”、分类“角色卡”、空态文案。
- `pages/help`：核销码路径改“我的 › 票根”；新增“箱子什么时候开？”FAQ，明确分享不解锁。
- `pages/profile`：新增“我的道具箱”入口（见 2.2）。

### 2.5 文案合规

- 全包角色口吻仅两处：“推开门”（推门层）与“你拿到了这张卡”（角色卡）。
- 支付、授权、失败、退款、核验全部系统口吻；`success` / `order` / `order-detail` / `help` 已按此改写。
- “道具箱”仅作容器名；“角色卡”固定发放，无抽卡 / 盲盒 / 重抽 / 稀有度；分享明确“不设奖励，也不解锁角色卡”。
- 三个主题邀请句按运营文档分开，不混用。

### 2.6 可用性

- 375 为主，320 下首页 / 选场 / 票根 / 箱子均无横向溢出（截图已验证）；正文不小于 12px。
- 状态不只用颜色：印章为“文字 + 颜色 + 边框”三重编码；锁定/失效同时有文字说明。
- 动效遵循 `prefers-reduced-motion`；无滚动中 blur/backdrop-filter；同屏 transform 动画 ≤2。
- 单手可达：主要操作在底部/拇指区（票根 CTA、箱子开箱按钮、推门跳过按钮）。

### 2.7 资产

- 仅使用仓库现有 61 张媒体资产；AI 情绪板未作为上线素材。
- 订单核销码用现有 6 位文字码，未绘制假二维码。

## 3. 数据 / 契约变更（单列）

### 3.1 新增表 `order_role_card`

迁移：`db-v2/migration-p1-role-card.sql`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | BIGINT UNSIGNED PK | |
| `order_id` | BIGINT UNSIGNED，`UNIQUE` | 一单一张，幂等键 |
| `slot_id` / `shop_id` | BIGINT UNSIGNED | 场次/门店冗余，权限与报表过滤 |
| `character_id` | BIGINT UNSIGNED | 发放时角色，固定不随机 |
| `card_no` | VARCHAR(16) | 卡面编号，如 `03/06` |
| `asset_url` | VARCHAR(512) NULL | 发放时立绘快照；NULL 走文字卡 |
| `status` | ENUM('ISSUED','VOID') | 作废用 `VOID`，不 DELETE |
| `issued_at` / `voided_at` | DATETIME | 发放 / 作废时点 |
| `created_at` / `updated_at` | DATETIME | |

索引：`uk_order_role_card_order(order_id)`、`idx_order_role_card_slot`、`idx_order_role_card_character`、`idx_order_role_card_shop_status`。

回填：对“已核销且仍有生效 `slot_character_cast` + `theme_character`”的历史订单 `INSERT IGNORE` 补卡；无生效角色时不回填，不编造。

### 3.2 写入时机与幂等

- 核销成功：`apps/api/src/modules/orders/orders.service.ts` 在核销事务内调用 `RoleCardService.issueForOrder`，SQL 为 `INSERT ... ON DUPLICATE KEY UPDATE status='ISSUED', voided_at=NULL`；重复核销不会产生第二张卡，也不改角色/卡号/首次发放时点。
- 撤销核销：同一事务内 `voidForOrder` 将 `status` 置 `VOID`，保留证据；再次核销复用同一行恢复 `ISSUED`（卡号不变）。
- 读取：`RoleCardService.findIssuedByOrder` 只取 `status='ISSUED'`，资料仍取 `theme_character` / `theme_costume` 真实字段。

### 3.3 迁移 / 回滚 / 幂等实测

- 迁移脚本：`db-v2/migration-p1-role-card.sql`（`CREATE TABLE IF NOT EXISTS` + `INSERT IGNORE`）。
- 回滚脚本：`db-v2/rollback-p1-role-card.sql`（`DROP TABLE IF EXISTS`，注释说明 DROP 会移除表级授权，再次升级需重跑授权）。
- 实测（已有库）：
  1. 执行 rollback → 表不存在；
  2. 执行 migration → 回填 1 行；
  3. 重复执行 migration → 仍 1 行（幂等）；
  4. 再 rollback + migration → 1 行；
  5. 手工重新 `GRANT SELECT, INSERT, UPDATE` 给 `sh_app` 后校验通过。
- 新库：`db-v2/bootstrap.sh` 全流程 23 步（原 22 步 + 新增迁移）成功，97 张表。

### 3.4 bootstrap 与校验和

- `db-v2/bootstrap.sh`：`STEPS_TOTAL=23`；`REQUIRED_SQL` 增加 `migration-p1-role-card.sql`；新增步骤 21 执行迁移（授权 22、seed 23 顺延）。
- `db-v2/SHA256SUMS`：登记 `migration-p1-role-card.sql` 与 `rollback-p1-role-card.sql`，`sha256sum -c` 全部 OK。

### 3.5 授权（最小权限，无 DELETE）

- `deploy/sql/least-privilege-grants.sql`：
  - 新增 preflight `sp_grant_preflight_p1_card`，缺表即中止；
  - `GRANT SELECT, INSERT, UPDATE ON storyhouse.order_role_card TO 'sh_app'@'10.20.%';`
  - 自检：缺权限报错；出现 `DELETE` 视为失败。应用账号没有 DELETE，作废走 `UPDATE status='VOID'`。

### 3.6 seed 演示数据

- `apps/api/src/scripts/seed.ts`：
  - 新增 D-2 19:00「民国夜行」已散场场次（放在计划末尾，避免影响依赖“首条场次是今日”的既有用例），订单 `COMPLETED` + 全额支付；
  - 写入 `slot_character_cast`（active）与 `order_role_card`（`01/06`，角色 111 苏曼卿），用于箱子“有卡”演示；
  - seed 清理时先删 `order_role_card` 与相关 `slot_character_cast`，保证可重复执行。

### 3.7 新增接口（GET，统一信封）

- `GET /api/mini/orders/:orderId/box`（`apps/api/src/modules/casting/casting.mini.controller.ts`）
  - 鉴权：玩家本人订单（`requirePlayerOrder`），越权返回 404；
  - 返回 `{ orderId, box: { state, stateText, hint, opened, openedAt, lockedReason }, card: MiniBoxRoleCard | null }`；
  - `card` 字段：`characterId/name/archetype/summary/portraitUrl/assetMissing/tags/cardNo/costumes/issuedAt`。
- 只读，无写接口；未新增 POST。

### 3.8 契约与类型登记

- `packages/types/src/index.ts`：`PlayerBoxState`、`MiniBoxRoleCard`、`MiniOrderBox`。
- `packages/api-client/src/index.ts`：`orderBox(orderId)`。
- `packages/contracts/src/endpoints/casting.ts`：登记 `GET /api/mini/orders/:orderId/box`（auth = store，200 envelope）。
- 生成物同步：`packages/contracts/generated/{openapi.json,types.ts,permission-matrix.json}`、`docs/b3-3b-permission-matrix.md`。
- `packages/contracts/test/contract.test.mjs`：端点数量 358 → 359。

### 3.9 对现有 305 条 e2e 的影响

- 全量 e2e：**311 / 311 通过（37 suites）**，305 基线无回退，新增 6 条全部通过。
- 影响点与处理：
  - seed 新增 D-2 场次若放在计划首位会让“首条场次是今日”的既有用例（b1）挂到 D-2，已移到末尾；
  - 新增表与授权对既有用例无影响；`order_role_card` 只在核销/撤销核销事务内写入。
- 新增 e2e：`apps/api/test/p1-box.e2e-spec.ts`（6 条）
  1. 未核销 → 箱子 `LOCKED`；
  2. 核销成功 → 发卡、重复核销 409、一单一张；
  3. 已核销无角色 → `PENDING_CARD`；
  4. 撤销核销 → `VOID`，再次核销复用卡号；
  5. 无立绘 → `assetMissing=true`；
  6. 越权访问他单 → 404。

## 4. 测试证据

| 验证 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `npm run typecheck`（api/store/mini） | 通过 |
| 契约校验 | `npm run contracts:check` | 通过（359 端点） |
| 权限矩阵 | `npm run permissions:verify` | 通过（359 端点 / 10 身份 / 3590 单元格 / 27 模块） |
| 小程序单测 | `npm run test -w @storyhouse/mini` | 78 / 78 通过（11 文件） |
| 全量 e2e | `MINI_MIN_SUPPORTED_VERSION= DB_HOST=127.0.0.1 DB_PORT=3307 DB_DATABASE=storyhouse DB_USERNAME=root DB_PASSWORD=rootpass DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=rootpass npm run test:e2e -- --forceExit` | 311 / 311 通过（37 suites，58s） |
| 干净库 | `db-v2/bootstrap.sh` + seed | 23 步成功，97 张表，50 场，7 单 |
| H5 构建 | `npm run build:h5 -w @storyhouse/mini` | 通过（仅既有 Sass `@import` deprecation 警告） |
| 微信小程序构建 | `npm run build:mp-weixin -w @storyhouse/mini` | 通过（同上警告） |
| SQL 校验和 | `cd db-v2 && sha256sum -c SHA256SUMS` | 全部 OK |
| 迁移回滚 | 见 3.3 | 幂等、可回滚 |

e2e 复现说明：本机 `apps/api/.env`（未跟踪）里 `MINI_MIN_SUPPORTED_VERSION=1.3.0` 会让没有 `x-client-version` 的用例统一返回 40301，因此跑 e2e 时把该变量置空以关闭客户端版本门；这是本地环境配置，与本次改动无关。干净库为“DROP DATABASE → `db-v2/bootstrap.sh`（23 步）→ 全量 e2e”。

## 5. 截图（`screenshots/p1/`）

375：`home-ticket-375`（有票/待入场）、`home-noticket-375`（无票）、`home-locked-375`（未登录锁定）、`theme-375`、`slots-375`、`ticket-375`（订单详情票根）、`orders-375`（票根夹）、`box-locked-375`、`box-pending-375`、`box-card-375`、`box-ready-375`、`door-375`（推门）、`tryon-375`、`tryon-result-375`。

320：`home-ticket-320`、`slots-320`、`ticket-320`、`box-card-320`、`box-ready-320`（验证不横向溢出）。

## 6. 未实现 / 风险

1. **台词/本场任务/线索/箱内道具未建模**：属 P2，本次未建表、未造数据；箱内只保留“本场道具”占位，不展示假内容。
2. **角色卡保存方式**：H5 用 `uni.previewImage` + 长按保存、文字卡复制真实字段，未做 canvas 合成卡面；小程序端保存能力受平台限制。
3. **box 页面依赖核销时序**：核销与发卡在同一事务，若门店端使用旧版本接口（未走本次 orders.service 路径）则不会发卡；已通过迁移回填覆盖历史已核销订单。
4. **tabBar 仍为 首页/票根/我的**：未把“今日”提为 tab，运营要求的入口在首页与票根夹内。
5. **少量旧样式残留**：个别既有状态 chip（如选场“已成局”）仍使用旧青色，不在本次改动范围。
6. **320 装饰文案**：极小宽度下部分装饰性英文（eyebrow）字号接近 12px 下限，未再压缩。
7. **基线差异**：`ccb5576` 在仓库不存在，实际基线为 `7e2bcb1`，如需严格对齐请确认。
8. **推门一次性**：同场只展示一次（localStorage 标记），清缓存会重复展示；如需服务端控制需新增字段（本次未做）。

## 7. 对 NPC P0 的影响（供下一步）

- `order_role_card` 仅服务玩家箱内角色卡；NPC 工作台的选角/角色分配仍读 `slot_character_cast`，本次未改其读写路径。
- 新增 `RoleCardService` 可在 NPC 端“本场角色发放状态”中复用，但当前无 NPC 侧接口与展示；若下一步要做 NPC 角色卡查看/补发，需要新增只读接口与权限登记（建议沿用本次 GET + 信封 + `sh_app` 最小权限模式）。
- 撤销核销会作废角色卡，NPC 端如展示发放状态需同步该状态语义（`ISSUED` / `VOID`）。

---

# 8. 市场复测 P0/P1 修复（2026-12-18 第二批）

## 8.1 范围与结论

本轮针对市场/产品复测的 2 个 P0 与 7 条 P1（含追加 2 条）修复，未合并 `main`、未 push。

| 项 | 问题 | 处理 |
| --- | --- | --- |
| P0-1 | 拼场首单后 `slot.status=PUBLISHED→LOCKED`，选场把 LOCKED 判为不可订，文案「拼场已截止」 | 公开选场新增服务端唯一口径 `orderable / orderBlockedReason / stateText / needPlayers`：拼场 LOCKED 在 `groupDeadline` 前且有余位时 `orderable=true`，文案「待成局 · 还差 N 人」；包场被订走仍不可加入；下单校验与 `orderable` 同步 |
| P0-2 | 1 人待支付票根金额错：尾款显示总价、底部实付 ¥0 | 新增 `depositPreview / balanceOf / amountSummaryOf` 统一总价/定金/尾款/实付；下单页不再用总价当定金；票根、票根夹、成功页同口径；待支付底部显示「待付定金」而非「实付 ¥0」 |
| P1-1 | 受邀链接落地停在「今天」tab；跨场次分享静默变 NATURAL | 落地以 `slotId` 为权威定位日期并打开对应确认单；跨场次 `shareNo` 下单返回 422「这场邀请只适用于原场次」，不再静默降级 |
| P1-2 | 同 slot 重复生成 shareNo、邀请人为 NULL | `share-cards` 复用同场次 ACTIVE shareNo，补写 `inviter_wx_user_id`（不覆盖已有邀请人） |
| P1-3 | 成功页暴露 `EXTERNAL_BLOCKED` | 改为「成局提醒还在开通中：授权会先记录…」，异常码同样做可读映射 |
| P1-4 | 商家准备度/素材包入口缺失 | 订单详情新增「门店准备度」（道具箱 / 开箱状态 / 角色卡 N 张）与素材包入口；无数据源明确「暂未接入」，不编造 |
| P1-5 | 主题海报 1/3 留白、邀请语 40 字 | 海报正文与信息卡整体上移收紧留白；邀请语 AI/落地/海报统一 40 字截断 |
| P1-6 | 补录核销原因没入库 | 核销 DTO 新增 `reason`，门店端补录弹窗把原因随核销提交并落 `audit_log.reason`（`ORDER_CHECKIN_FORCE`） |
| P1-7 | 已退款订单票根列表仍显示核销码 | 列表与详情统一：退款申请中/已退款隐藏核销码，列表显示退款状态文案 |

## 8.2 关键实现位置

- `apps/api/src/modules/public/public.service.ts`：`mapSlot` 计算 `orderable / stateText / needPlayers / orderBlockedReason`，列表与详情共用。
- `apps/api/src/modules/orders/orders.service.ts`：包场仅 PUBLISHED 可下单；拼场截止文案统一；`shareNo` 跨场次拒绝；核销审计写 `reason`。
- `apps/api/src/modules/ai/ai.service.ts` + `ai.controller.ts`：分享卡复用 shareNo、落邀请人。
- `apps/api/src/modules/payments/payments.service.ts`：支付成功后累加 `share_link.paid_order_count`（分享归因支付口径）。
- `apps/mini/src/utils/order-pricing.ts`：`depositPreview / balanceOf / amountSummaryOf`（1/4/6 人单同一公式）。
- `apps/mini/src/pages/slots|order|order-detail|orders|success|share`、`apps/mini/src/utils/poster.ts`：选场口径、金额四件套、落地定位、40 字截断与海报版式。
- `apps/store/src/components/CheckinDesk.vue`、`apps/store/src/api/orders.ts`：补录原因采集与提交。

## 8.3 验证记录（干净库）

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 干净库 | `DROP DATABASE → db-v2/bootstrap.sh --skip-grants`（含 seed） | 97 表 / 9 视图，50 场次 |
| 全量 e2e | `apps/api` 下 `jest --config test/jest-e2e.json --runInBand` | 干净库 38 套 / 325 条全部通过（≥322） |
| typecheck | `npm run typecheck` | api / store / mini 全通过 |
| 契约 | `npm run contracts:check` | 359 条路由，33 个契约测试通过 |
| 权限 | `npm run permissions:verify` | 端点 359 / 身份 10 / 单元格 3590，全覆盖通过 |
| 构建 | `build:h5`、`build:mp-weixin`、`build`（store/api） | 全部成功 |

新增自动化用例（`apps/api/test/closed-loop-p0.e2e-spec.ts`，14 条）：
首单锁场后仍可加入、第二人同场加入、包场被订走不可加入、容量边界、截止边界、
跨场次 shareNo 拒绝、分享号复用与邀请人、1/4/6 人金额、分享落地定位、
受邀下单归因 + `paid_order_count`、支付达成局、列表与详情口径一致。

单测（`apps/mini/src/utils/order-pricing.spec.ts`）：1/4/6 人定金、尾款与四件套口径。

## 8.4 截图（`docs/screenshots/closed-loop-p0/`）

- `slots-375` / `slots-320`：拼场锁场后仍显示「待成局 · 还差 1 人」，已成局场次置灰；320 无横向溢出、定金按比例（¥51）展示。
- `order-fee-375`：下单页费用区「拼场费用 ¥336 / 线上定金 ¥101 / 到店尾款 ¥235」，底部口径改为「线上定金 ¥101」并附总价/尾款。
- `ticket-375` / `ticket-320`：待支付票根显示 总价 ¥168 / 已支付 ¥0 / 线上定金 ¥51 / 到店尾款 ¥117，底部为「待付定金 ¥51」。
- `order-375` / `order-320`、`orders-375`：下单页与票根夹在 375/320 下的布局与金额展示。

截图使用干净库演示数据（订单 `SH202612180124`，1 人待支付，主题「雾港谜案」¥168/人）。

## 8.5 未完成 / 说明

1. 素材包、真实小程序码仍无数据源，页面统一显示「暂未接入」，不画假码。
2. 「商家准备度」的角色卡总数取自主题角色配置，发放状态取自订单角色卡接口；未新增接口。
3. 本轮未改 NPC 工作台逻辑，NPC 合并时需以本 HEAD 为新基线。

---

# 9. 回归补丁：邀请接收者态 + 海报 PNG（基线 `4bf27fa`）

## 9.1 结论与范围

最终合并版 `4bf27fa` 把两条已关闭的 P0 带回了旧实现：`shareNo` 落地只剩普通首页/票根，海报又退回 `.svg`。本轮直接在 `4bf27fa` 上打补丁，不重做 NPC 五页。

| 项 | 内容 |
| --- | --- |
| 补丁分支 | `fix/invite-poster-regression-20261218-1645`（从 `4bf27fa` 拉出） |
| 范围 | `apps/mini/src/pages/home/index.vue`、`apps/mini/src/pages/share/index.vue`、`apps/api/src/modules/public/public.service.ts`、新增 1 个 e2e + 1 个单测；`apps/mini/src/staff/*` 与员工会话恢复（`staff-auth.*`、`staff-session-restore.e2e-spec.ts`）一行未改 |
| 未做 | 未合并 `main`、未 push、未 force；`ASSET_BASE=3000` 的演示图片问题留给部署侧，代码里不硬改 |

## 9.2 P0-1 邀请接收者态（`#/?shareNo=…`）

- `apps/mini/src/pages/home/index.vue`
  - 恢复 `invite` 状态与 `api.getShareLanding(shareNo)` 调用：`shareNo` 仍由 `resolveShopContext` 解析门店，同时拿到邀请人/场次/还差人数。
  - 恢复邀请卡渲染块（`<template v-else>` 首位）：「X 邀请你 / 12月19日 周六 19:00 · 还差 4 人 / 加入这场 ›」，样式沿用 rpx（26/24rpx），不破坏 320/375。
  - 恢复 `openInvite()`：带 `shareNo` 进接收者页；恢复 `attribution()`，首页进主题继续携带 `shareNo/qr`，归因链不断。
- `apps/mini/src/pages/share/index.vue`
  - 恢复 `isReceiver` 接收者态：只带 `shareNo` 时不再二次生成分享卡（避免一次邀请被重复计数），海报署名用 `inviterName`。
  - 恢复接收者动作：「加入这场 19:00 · 还差 4 人」+「先看主题」+「邀请来自 X」；隐藏「邀请语编辑/分享给好友」。
  - `openLanding()` 改为直接进该场次选场页（`/pages/slots/index?themeId=…&slotId=…&shareNo=…`），选场页既有逻辑按 `slotId` 定位日期并打开该场确认单，不再停在「今天」。
  - 海报页脚文案恢复为「微信搜「戏舍」小程序进店；到店出示票根核销码」，去掉「暂未接入小程序码」话术。
- `apps/api/src/modules/public/public.service.ts`：`getShareLanding` 补 `LEFT JOIN wx_user u ON u.id = l.inviter_wx_user_id` 并返回 `inviterName`（空则「一位玩家」），字段口径与 `share_link` 一致。

## 9.3 P0-2 海报必须真 PNG

- `apps/mini/src/pages/share/index.vue`：`savePoster()` 恢复走 `savePosterFile()`；H5 下 `exportSvgAsPng(svg)` → `canvas.toDataURL('image/png')` → `downloadPng(dataUrl, '*.png')`，埋点带 `format: 'png'`；canvas 不可用时才回落 SVG；小程序端仍走 `downloadPoster` 原能力（`#ifdef H5` 条件编译，mp-weixin 构建不含 canvas 代码）。
- 新增 `apps/mini/src/utils/poster.spec.ts`：断言海报文案/场次信息、不画假二维码；断言 H5 导出为 `data:image/png;base64`，解码后前 4 字节为 `\x89PNG`，文件名 `.png`，`downloadPng` 触发一次下载。

## 9.4 新增 e2e（`apps/api/test/share-invite-regression.e2e-spec.ts`，6 条）

1. 落地返回邀请人昵称（非「一位玩家」、不含 mock 字样）→ 首页可渲染「X 邀请你」。
2. 落地返回「还差 3 人」+ 原场次/余位/门店，免登录可读。
3. 受邀人从落地加入原场次：订单落在该 slot 且 `source_channel=SHARE`、`share_link_id` 指向原 shareNo。
4. 受邀人加入后落地人数刷新：「还差 4 人」→「还差 3 人」，`soldSeats` 同步。
5. 失效邀请 404，不返回门店/场次，不伪造。
6. 落地字段足以渲染海报（门店/时间/还差人数/主题齐全），且不含 `PUBLISHED/LOCKED` 内部枚举。

另修一处**测试隔离**（非产品逻辑）：`apps/api/test/b1-messages.e2e-spec.ts` 在 `beforeAll` 清空 demo 玩家的 `INBOX` 未读，避免其他用例残留消息导致「提醒前未读为 0」随执行顺序偶发失败；冷缓存顺序下曾复现 1 条失败，修复后冷/热缓存均全绿。

## 9.5 验证记录（干净库）

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 干净库 | `DROP DATABASE → db-v2/bootstrap.sh --skip-grants` | 97 表 / 9 视图 / 50 场次 |
| 全量 e2e（冷缓存） | `jest --config test/jest-e2e.json --runInBand --no-cache` | **41 套 / 337 条全部通过**（含新增 6 条，≥331） |
| 全量 e2e（热缓存） | 同上（不带 `--no-cache`） | 41 套 / 337 条全部通过 |
| typecheck | `npm run typecheck` | api / store / mini 全通过 |
| 契约 | `npm run contracts:check` | 33 个契约测试通过 |
| 权限 | `npm run permissions:verify` | 端点 360 / 身份 10 / 单元格 3600 全覆盖 |
| 构建 | `build:h5`、`build:mp-weixin`、`build -w @storyhouse/store`、`build -w @storyhouse/api` | 全部成功 |
| 小程序单测 | `npm run test -w @storyhouse/mini` | 13 套 / 97 条全部通过（含海报 PNG 2 条） |

## 9.6 截图（`docs/screenshots/invite-poster-regression/`）

演示数据：干净库 + 分享卡 `shareNo=share_9_mxsrl2j5`（场次 9 · 雾港谜案 · 12-19 19:00 · 还差 4 人），邀请人「玩家小满」。

- `home-invite-375.png`：`#/?shareNo=…` 首页顶部出现「玩家小满 邀请你 / 12月19日 周六 19:00 · 还差 4 人 / 加入这场 ›」，下方仍是原票根。
- `home-invite-320.png`：320 宽下邀请卡单行不溢出、不换行错位。
- `share-receiver-375.png`：接收者页显示邀请人、还差人数、「加入这场 19:00 · 还差 4 人」「先看主题」，无「暂未接入小程序码」话术，也无转发动作。

## 9.7 说明

1. 上一条消息里的两条 P1（补录核销原因落审计、退款单票根列表隐藏核销码）在 `4bf27fa` 中未被回归，本轮验证仍在：`apps/store/src/components/CheckinDesk.vue` 提交 `reason`、`apps/mini/src/pages/orders/index.vue` 用 `refundLocked()` 隐藏核销码并展示退款状态。
2. `ASSET_BASE` 指向 3000 端口导致演示图片 404 的问题由部署侧修复，本轮不在代码里改常量。
3. 320 下票根右缘的既有无损裁切沿用上一版样式，本轮只保证新增邀请卡在 320 无溢出。
