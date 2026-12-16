# B2.5 块 ④ 独立验收报告（供给上新线上化）

- 验收人：测试工程师（独立于开发）
- 日期：2026-12-16
- 代码：分支 `feature/v1.2-block4`，提交 `b6be6f3eefeabe630bc57d270924d1812a7fc6e8`（基于 main `49782e0`），bundle 校验通过（完整历史，HEAD 一致）
- 规格：`deepening/b2.5-block3-4-spec.md` §3（AC-B25-4-01～20）
- 未改任何代码；仅新增本证据目录

## 一、结论

**NO-GO（1 个 P1 阻断，原因不在业务逻辑，而在数据库最小权限与代码不匹配）**

- 功能面：AC、e2e、单元测试全绿（详见第三节），块 ④ 业务行为符合规格。
- 发布面：**用 README/`.env.example` 规定的生产运行账号 `sh_app`（`deploy/sql/least-privilege-grants.sql`）启动服务时，主题新建/编辑、场地新建/编辑全部失败（HTTP 500 / 1142 DELETE command denied）**。块 ④ 引入了本仓第一次 `DELETE FROM theme_asset` / `DELETE FROM room_theme`，而该账号对这两张表只有 `SELECT, INSERT, UPDATE`。
- 处置建议：补 `DELETE` 授权（或改 UPSERT/软删）→ 重跑本报告第四节命令复测即可转 GO。预计改动 1 个 SQL 文件 + 1 条权限断言。

## 二、验收环境（实跑，非推演）

| 项 | 值 |
|---|---|
| 应用 | `apps/api`（NestJS，`node dist/main.js`）+ `apps/store`（Vite dev，5173 代理 `/api`）|
| 数据库 | **MySQL 8.0.43 Community**（真实实例，`sql_mode` 含 `STRICT_TRANS_TABLES`，`time_zone=+08:00`）|
| 初始化顺序 | `schema.sql` → `db-v2/migration.sql` → `db-v2/seed.sql` → `db-v2/migration-b0-notification.sql` → `npm run seed`（`ALLOW_DEMO_SEED=1`）|
| 迁移验证 | `db-v2/migration-b25-block4.sql` / `rollback-b25-block4.sql`，共 5 轮（见 §4.1）|
| 账号 | 店长 `13800000000`、前台 `13800000002`、区域运营 `13800000005`（绑定门店 1）、区域运营 `13800000008`（绑定门店 1，并发用）、区域运营 `13800000007`（仅绑定门店 2，跨店用）|
| 运行账号矩阵 | `storyhouse`（owner，功能验收）/ `sh_app`（最小权限，发布验收）|

> 环境适配说明（不影响结论）：容器内 MySQL 由官方 8.0.43 通用包部署；`sh_app` 按 `deploy/sql/least-privilege-grants.sql` 逐条授权，仅把 host 由 `10.20.%` 改为本机 `localhost`。

## 三、AC 逐条结果（AC-B25-4-01～20）

功能验收在 owner 账号下执行，全部通过（脚本仅走 HTTP，不执行任何业务 SQL）。

| AC | 结论 | 关键证据（实测值） |
|---|---|---|
| 01 新建主题必填 422 + DRAFT + 玩家不可见 | PASS | 缺字段 422/9 条字段错误；创建 201 `reviewStatus=DRAFT`；玩家详情 404；玩家列表不含该主题 |
| 02 同店同名 409 | PASS | 409 / `code=40900` / `该名称已被本店其他主题使用` |
| 03 场地容量 1–30、同名 409、状态仅 IDLE/MAINTENANCE | PASS | 名称过短/容量 0/容量 31/`OCCUPIED` 均 422；重名 409；编辑后 `MAINTENANCE`、改回 `IDLE` 均生效 |
| 04 新建场地后可立即建场（无脚本） | PASS | `/store/rooms/meta` 含新主题；建场 201，`slotId=17`，场次初始 `DRAFT` |
| 05 编辑已 APPROVED：不中断售卖 + 复审记录 + 待复审 | PASS | 编辑 201 `reviewSubmitted=true` `reviewStatus=APPROVED` `contentReviewStatus=PENDING`；玩家端编辑前后均 200，`priceSeat` 16800→17800；复审队列 +1 条；门店端主题行渲染「待复审」 |
| 06 提交写 24h 预检，无预检 UNKNOWN | PASS | DB：`theme_review.ai_request_id=6, ai_risk_level=MEDIUM`；无预检主题 `ai_request_id=NULL, UNKNOWN`（接口同回 `riskLevel=UNKNOWN`）|
| 07 预检返回等级+命中项+写日志，24h 复用 | PASS | 首次 201 `MEDIUM`、命中「恐怖惊吓」、`requestLogId=6`、`cached=false`；二次 `cached=true` 且 `requestId` 相同；`ai_asset` 每主题仅 1 条 |
| 08 Q-07 前高风险仍可提交 | PASS | 命中「恐怖惊吓/未授权 IP」→ `HIGH`；提交 201 `PENDING`，未出现 422 / `THEME_PRECHECK_BLOCKED` |
| 09 列表仅 SUBMITTED、>24h 标红、三类筛选 | PASS | 默认 `total=5` 全为 `SUBMITTED`；`riskLevel=HIGH` 1 条；关键词 1 条；时间范围 5 条；非法风险 422；UI 显示 `30.0 小时 · 超 24h` |
| 10 详情快照/差异/AI 命中/未预检 | PASS | `snapshot.name=current.name`、`diffFields=[]`、`ai.hits=1`；未预检详情 `ai=null`、`riskLevel=UNKNOWN`，UI 显示「未预检」；二次编辑后同一主题旧提交显示「2 个字段已变更」 |
| 11 通过后 APPROVED + 时间戳 + 玩家 ≤5 分钟可见 | PASS | 通过 201 `APPROVED`；玩家详情 200、列表命中；DB `reviewed_at/published_at` 均有值（`2026-12-16 12:23:45`）|
| 12 驳回原因 5–200、REJECTED、玩家不可见、门店可见 | PASS | 过短/过长均 422；正常驳回 201 `REJECTED`；玩家详情 404；门店回显驳回原因原文 |
| 13 二次审核 409 + 并发仅一人成功 | PASS | 首次 201 → 二次 409 `这次提交已被处理，请刷新`；并发两次 `201 / 409` |
| 14 写 reviewer_user_id + 非运营 403 | PASS | `reviewerUserId=5 / 区域运营·林`；店长、前台调 `/ops/*` 均 403 |
| 15 店长调 `/ops/*` 403；运营调 `/store` 写 403 | PASS | 运营建主题 403、运营预检 403、店长下线 403 |
| 16 下线 TAKEN_DOWN、玩家不可见、场次不自动取消 | PASS | 下线 201 `TAKEN_DOWN/INACTIVE`、`affectedSlotCount=1`；玩家 404；**已确认场次（fixture 置 `CONFIRMED`）下线后仍为 `CONFIRMED`** |
| 17 全流程无 SQL 脚本 | PASS | 建主题→预检→提交→通过→玩家可见全部走 HTTP；`audit_log` 中 `THEME_REVIEW_APPROVE`（受控脚本痕迹）= 0 条 |
| 18 脚本停用 + 文档同步 + 不再是必要步骤 | PASS | `deploy/sql/theme-review-approve.sql` 顶部「已停用」；`deploy/onboarding/sop.md`、`import-onboarding.mjs`、`docs/b1-acceptance.md`、`docs/v1-sellable-matrix.md` 已同步；README 原本未引用该脚本 |
| 19（可裁剪）开户 | N/A（未交付） | `POST /api/ops/shops` → 404；按 Q-13 裁剪，**不计缺陷** |
| 20 六类动作可审计 | PASS | `THEME_CREATE`/`THEME_UPDATE_REVIEW`/`THEME_SUBMIT_REVIEW`/`AI_COMPLIANCE_CHECK`(预检)/`THEME_REVIEW_DECIDE`/`THEME_TAKE_DOWN`，均含 actor_id、actor_role、before/after JSON、时间 |

跨店与账号边界（补充，用户重点项）：

- 仅绑定门店 2 的运营：`GET /ops/themes/reviews` → `total=0`；访问门店 1 的审核详情 → **403**；显式 `?shopId=1` → **403**；`GET /ops/shops` 只返回门店 2。

## 四、问题清单

### P1-1（阻断）最小权限账号 `sh_app` 无 `theme_asset`/`room_theme` 的 DELETE，块 ④ 写路径全部 500

- 复现步骤
  1. 按 README 初始化，执行 `deploy/sql/least-privilege-grants.sql`（host 换成本机）；
  2. 以 `DB_USERNAME=sh_app` 启动 API；
  3. 店长登录后 `POST /api/store/themes?shopId=1`（带 `coverUrl`，其余字段合法）。
- 预期：201，`reviewStatus=DRAFT`。
- 实际：**500 `code=50000`**；服务端日志 `DELETE command denied to user 'sh_app'@'localhost' for table 'theme_asset'`（本次复测捕获 10 次）。
- 影响面（同一根因）
  - `POST /store/themes`、`POST /store/themes/:id/update`（`replaceAssets`）；
  - `POST /store/rooms`、`POST /store/rooms/:id/update`（`replaceRoomThemes`）。
  - 即 PS-39 / PS-40 全部写入在本块交付后不可用，AC-01/02/04/05/06/08/11/12/13/16 在生产账号下连带失败。
- 代码位置：[theme-editor.service.ts](file:///workspace/storyhouse-booking-xpkw4s13/apps/api/src/modules/shops/theme-editor.service.ts#L684-L720)（`DELETE FROM theme_asset`、`DELETE FROM room_theme`）；授权脚本 [least-privilege-grants.sql](file:///workspace/storyhouse-booking-xpkw4s13/deploy/sql/least-privilege-grants.sql#L15-L18)
- 旁证：同一套块 ④ e2e 用例，owner 账号 **10/10 通过**，`sh_app` 账号 **8/10 失败**（首个失败即 `expected 201, got 500`）；两类表直连 `DELETE` 均返回 `ERROR 1142`。
- 建议修复（开发执行）：为 `sh_app` 增加 `storyhouse.theme_asset`、`storyhouse.room_theme` 的 `DELETE`（或把替换逻辑改为先 `UPDATE`/`INSERT ... ON DUPLICATE KEY UPDATE` + 软删），并同步 `apps/api/src/config/least-privilege.spec.ts` 的断言，避免再次漂移。
- 复测口径（我方执行）：
  ```bash
  # 1) 授权后直连
  mysql -ush_app -p storyhouse -e "DELETE FROM theme_asset WHERE theme_id=-1; DELETE FROM room_theme WHERE room_id=-1;"
  # 2) sh_app 跑块④ e2e
  DB_USERNAME=sh_app DB_PASSWORD=*** DB_ADMIN_USERNAME=storyhouse DB_ADMIN_PASSWORD=*** \
    npx jest --config test/jest-e2e.json --runInBand test/b25-block4.e2e-spec.ts
  # 期望：10/10 通过
  ```

### P3-1 迁移注释与规格不一致（无实际缺口）

`migration-b25-block4.sql` 注释称「(status, submitted_at) 待审索引按需求边界暂不随本迁移添加」，而规格 §3.6 要求「若已存在则跳过」。实查基线已有 `idx_review_status(status, submitted_at)`，**无性能缺口**；建议把注释改成「基线已存在，故不再新增」以免被误读为漏做。

### P3-2 下线会覆盖原审核人留痕

实测：运营 A（`user_account.id=8`）审核通过 → `theme_review.reviewer_user_id=8`；运营 B（`id=5`）下线同一主题 → `reviewer_user_id` 被改写为 `5`（主题 34 / 审核记录 31）。`audit_log` 中 `THEME_REVIEW_DECIDE` 与 `THEME_TAKE_DOWN` 两条记录可还原经过，影响可控。建议下线改为写 `review_note`，不覆盖 `reviewer_user_id`。

### P3-3 预检审计动作命名不统一

AC-20 要求「预检」可审计，实际落 `AI_COMPLIANCE_CHECK`（由 AI 服务写入），其余为 `THEME_*`。可查，但筛选/看板口径易漏。建议统一前缀或补充说明。

### P3-4（既有问题，非本块引入）seed 脚本与 e2e 清理连接不支持 MySQL 8 默认认证插件

`apps/api/src/scripts/seed.ts`、`apps/api/test/support/admin-db.ts` 未设 `allowPublicKeyRetrieval`，面对 `caching_sha2_password` 账号会报 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`（`database.module.ts` 已设）。本次验收将本地账号改为 `mysql_native_password` 规避。建议与 `database.module.ts` 对齐。

### P3-5 门店端窄屏无法进入 PS-39/PS-40（需产品确认是否预期）

`StoreLayout.vue` 在 `≤767px` 时 1500ms 后强制跳「现场模式」，因此 320/375 下无法通过正常路径进入「设置 › 主题/场地」；本次 375/320 表单截图是「强制 `matchMedia('(max-width:767px)')=false`」后渲染（脚本见证据目录）。若门店端确定只做 PC，建议在 UI 交付件注明整宽截图为模拟态。

## 五、回归与自动化

| 项 | 结果 |
|---|---|
| API 单元测试 | 15 suites / **87 tests 全通过**（含 `theme-review.util.spec`）|
| API e2e（全量 9 suites，owner 账号）| **68/69 通过**；仅 `b0-ui.e2e-spec.ts` 失败 |
| 块 ④ e2e 单跑 | **10/10 通过** |
| store 单测（vitest）| 5 files / **14 tests 全通过** |
| typecheck（api + store + mini）| 通过（无输出即无错）|
| build（api）| 通过 |

`b0-ui` 失败单列（不计缺陷，时间依赖）：`创建场次失败 409 该场地在 2026-12-16T14:00:00+08:00 已有场次（含复位缓冲）`——种子演示场次按「当天 14:00」生成，与用例固定时刻撞车，属跨批次既有的时间依赖问题。

## 六、范围外项（按用户指令，不计缺陷）

| 项 | 现状 |
|---|---|
| Q-07 硬阻断 | 仅警告 + `precheckBlocking` 位预留；未实现 422 `THEME_PRECHECK_BLOCKED`（AC-08 按「不阻断」验收通过）|
| Q-10 运营账号登录 | 复用 `user_account(STAFF)+shop_member(REGIONAL_OPS)`，未做跨区全域 |
| Q-13 开户 | `POST /ops/shops` 未实现（404），AC-19 标 N/A |

## 七、证据索引（本目录）

- `logs/migration-verify.log`：MySQL 8.0.43 版本/时区；迁移 #1/#2、回滚 #1/#2、再迁移共 5 轮退出码与列/索引状态；`sh_app` 对三张表的授权清单
- `logs/shapp-permission.log`：1142 拒绝原文、500 响应、以及 owner vs `sh_app` 下同一 e2e 用例 10/10 vs 8/10 的对照
- `logs/ac-run-owner.log`：AC 逐条实测输出（含各项状态码与库内值）
- `logs/ac-run-shapp.log`：`sh_app` 运行账号下的 AC 表现（全链路 500/400 连带）
- `logs/e2e-all.log`：全量 e2e 结果（含 `b0-ui` 失败原文）
- `logs/api-shapp.log`：`sh_app` 下的服务端日志（`DELETE command denied` + `-> 500` 同 trace 对照）
- `screenshots/`：320 / 375 / 1280 三档（运营审核列表、审核详情含「2 个字段已变更」、门店主题表单抽屉、场地表单抽屉、AI-08 预检面板、提交审核弹窗）
- `scripts/`：`run-ac.mjs`（AC 驱动，仅 HTTP）、`shots2.mjs`（三档截图 + DOM 断言）、`verify-overwrite.mjs`（P3-2）、`layout-check.mjs`（横向溢出检查）

## 八、放行建议

1. **NO-GO 解除条件**：P1-1 授权补齐（或替换写法）→ 用 `sh_app` 重跑块 ④ e2e 与 AC-01/05/03/04 → 我方复测约 15 分钟出结论。
2. P3-2 / P3-3 建议同批修（改动小、影响审核可追溯口径）；P3-4 / P3-5 可排后续批次。
3. 块 ③ 不在本次范围，未见本块对其造成回归（`b1/b2/b0-data/security-fixes` 全绿）。
