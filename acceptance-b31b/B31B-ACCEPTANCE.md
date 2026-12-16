# B3-1b 独立验收报告（平台运营端业务能力）

- 验收对象：`feature/v1.3-b3-1b @ 39b5b8ec7e48b40282d24dafc71b592922ea608a`
- 交付物：`storyhouse-booking-b31b-39b5b8e.bundle`（31,928,091 B，SHA256 `8f1cbaac…92d8502`，实测一致）
- 验收方式：只读验收（独立克隆、独立起库、独立黑盒调用），未改代码、未合并、未推送
- 结论：**GO**（无阻断缺陷；2 个低严重度问题、1 项范围待确认、3 条运行须知，见 §5/§6）

---

## 1. 环境与可复核命令

沙箱内无 MySQL，自建 MySQL 8.0.40（端口 3307，`utf8mb4_0900_ai_ci`，`+08:00`），用交付内的 `db-v2/bootstrap.sh` 建库。

```bash
# 1) 校验与克隆（已完成，SHA 与 HEAD 均一致）
sha256sum storyhouse-booking-b31b-39b5b8e.bundle
git clone --branch feature/v1.3-b3-1b <bundle> repo && git rev-parse HEAD   # 39b5b8ec…

# 2) 21 步建库（owner 建库 + sh_app 最小权限应用账号）
DB_HOST=127.0.0.1 DB_PORT=3307 DB_DATABASE=storyhouse_verify \
DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
APP_DB_HOST='127.0.0.1' APP_DB_PASSWORD=*** \
bash db-v2/bootstrap.sh

# 3) 全量 e2e（运行账号 sh_app；夹具用 owner）
cd apps/api && DB_USERNAME=sh_app DB_PASSWORD=*** DB_DATABASE=storyhouse_clean \
DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
npx jest --config test/jest-e2e.json --runInBand

# 4) 黑盒验收（服务以 sh_app 连库启动在 :3010）
NODE_ENV=test PORT=3010 DB_USERNAME=sh_app DB_PASSWORD=*** \
DB_DATABASE=storyhouse_verify npx ts-node -T src/main.ts
node verify.js   # 逐条断言见 evidence/
```

日志与输出：`evidence/`（bootstrap 全流程、e2e 四轮、路由清单、授权自检、构建日志）。

---

## 2. 建库与授权（21 步）

| 断言 | 实测 | 证据 |
|---|---|---|
| SHA256SUMS 基线校验通过（第 0 步） | `[OK] SHA256SUMS 校验通过` | `evidence/bootstrap.log` |
| 19 个 SQL + 授权模板齐全 | `[OK] 必需脚本齐全` | 同上 |
| 第 1 步 schema 33 表 / 3 视图 → 第 19 步 95 表 / 9 视图 | 逐步对象数递增，全部 `rc=0` | 同上 |
| 第 20 步授权按占位符渲染给 `sh_app` | `rc=0 least-privilege-grants.sql` | 同上 |
| 第 21 步演示数据 | `slots:15, orders:2, tasks:3, opsUsers:0`（未设 `OPS_BOOTSTRAP_PASSWORD` 故不建管理员） | 同上 |
| 授权自检 0 行 | `b31_missing_priv=0`、`b31_unexpected_delete=0` | `evidence/grants-selfcheck.txt` |
| `sh_app` 无 DDL / DELETE | `sh_app_ddl_privs=0`、`sh_app_dangerous_table_privs=0`、7 张新授权表 DELETE=0 | 同上 |
| 零 DDL | `git diff --stat 8c5b0fc..HEAD -- db-v2/` 输出为空；仅 `deploy/sql/least-privilege-grants.sql` 变更（新增 `ops_user.INSERT`、`dict_item.SELECT` 及对应自检行） | 见 §4 |

补充：`ops_user` 追加 `INSERT`（OPS-07 新建账号）、`dict_item` 追加 `SELECT`（巡检 12 项文案），两者都在自检清单内，未放开 DELETE。

---

## 3. API 覆盖与契约

运行中服务实际挂载 **33 条 `/api/ops/**` 路由**（`evidence/ops-routes.txt`）= 规格 29 条 + 4 条增量（`POST /ops/auth/logout`、`GET /ops/me`、`GET /ops/shops/:shopId`、`GET /ops/inspections/:inspectionId`）。

规格 29 条逐条命中：login / me / tenants / shops(GET,POST) / submit / approve / inspections(GET,POST,template) / tickets(GET,POST,:id,assign,close) / themes/reviews(GET,:id,decide) / take-down / templates(GET,versions,publish) / banners(GET,POST,publish) / accounts(GET,POST,disable) / audit-logs。

### 3.1 身份与边界（黑盒实测）

| 用例 | 期望 | 实测 |
|---|---|---|
| 平台登录令牌载荷 | 8h、`scope=platform`、`opsUserId`、`platformRole`、`shopIds=[]`、不含 `tenantId` | `expiresIn=28800 scope=platform opsUserId=1 role=PLATFORM_ADMIN tenantId=false` |
| 口令错误 / 账号不存在 | 统一 40100 | `401/40100`、`401/40100` |
| 平台令牌 → `/api/store/orders` | 40300 | `403/40300` |
| 平台令牌 → `/api/mini/messages` | 40300 | `403/40300` |
| 门店令牌 → `POST /api/ops/shops` | 40300 | `403/40300` |
| 门店令牌 → `POST /api/ops/themes/1/take-down` | 40300（REGIONAL_OPS 只读） | `403/40300` |
| REGIONAL_OPS → `GET /ops/shops`、`/ops/tenants`、`/ops/themes/reviews` | 200（过渡期只读面） | `200/200/200` |
| REGIONAL_OPS → `GET /ops/accounts` | 40300 | `403/40300` |
| 非 REGIONAL_OPS 门店角色（SHOP_MANAGER）→ `/ops/shops`、`/ops/tenants` | 40300 | `403/40300`、`403/40300` |
| 客服（CS）开户 / 审计 | 40300 | `403/40300`、`403/40300` |
| 内容审核员（无 tenant.manage）开户 / 读账号 | 40300 | `403/40300`、`403/40300` |

### 3.2 开户 / 复核 / 幂等

| 用例 | 实测 |
|---|---|
| 建店 201 + `PENDING`，同步建店长（`user_account(STAFF)` + `shop_member(SHOP_MANAGER)`） | `201 opsStatus=PENDING`；店长 `{"account_type":"STAFF","role_code":"SHOP_MANAGER"}` |
| 同 `Idempotency-Key` 重放 | 同 `shopId`，`SELECT COUNT(*) FROM shop WHERE name=…` = 1（未重复建店） |
| 同 Key 不同请求体 | `422/42200` |
| 同租户+城市+同名（新 Key） | `409/40900` |
| 提交 `PENDING→ONBOARDING` | `201 ONBOARDING` |
| 提交人=复核人 | `422/42200`「提交人与复核人不能是同一平台账号，请换人复核」 |
| 他人复核通过 | `201 READY`，`onboardedAt` 落库，`shop.ops_status='READY'`、`tenant_id=1` |
| 复核重放 | 同 `reviewedAt`；`OPS_SHOP_ONBOARD_APPROVE` 审计行数 = 1（不重复写） |
| 已 READY 由他人再复核 | `409/40900`「该门店状态已变更，请刷新后重试」 |
| 驳回（原因 <5 字 / 正常） | `422/42200` / `201` 且回 `PENDING` |

### 3.3 巡检

| 用例 | 实测 |
|---|---|
| `GET /ops/inspections/template` | `total=12`（字典 `dict_item(inspection_item)` 12 项） |
| 缺 1 项 | `422/42200`「还有 1 项未勾选：退款账户可用」 |
| 重复项 | `422/42200`「巡检项 门店信息完整 重复提交」 |
| 12 项提交（1 项不通过） | `201 totalItems=12 passedItems=11 result=FAIL` |
| 同 Key 重放 | 同 `inspectionId`（不新增记录） |
| 同日再提 | `409/40900`「该门店今日已提交巡检…」 |
| 列表 / 详情 | `total=1 failedItems=1`；详情 12 条逐项快照含备注（提交后不可改） |

### 3.4 工单

| 用例 | 实测 |
|---|---|
| 建单（P0） | `201 OPEN`，`slaDueAt=2026-12-17T08:15:39+08:00`，距 now = **240 min**（P0=4h 口径） |
| 幂等重放 | 同 `ticketId` |
| 指派 | `201 PROCESSING` |
| 结论 <5 字 | `422/42200` |
| 关闭 | `201 CLOSED`，`closedAt` 有值 |
| 关闭后改派 / 再关闭 | `409/40900`、`409/40900` |
| 时间线 | `NOTE,ASSIGN,CLOSE` |
| 超 SLA（改 `sla_due_at` 为过去） | `GET /ops/tickets?slaBreached=true` 命中且置顶（`first=超时单`） |

### 3.5 模板 / 运营位 / 账号 / 审计

| 用例 | 实测 |
|---|---|
| 编辑即新版本 | `201 version=2 status=PENDING_REVIEW` |
| 发布旧版本（版本冲突） | `409/40900` |
| 发布新版本 | `201 ACTIVE` |
| SMS 渠道兜底为空 | `422/42200`「SMS 渠道必须填写短信兜底文案」（库 `ck_tpl_sms` 也挡住 `NULL`） |
| 运营位 `end<=start` | `422/42200`「失效时间必须晚于生效时间」 |
| 运营位缺素材 | `422/42200`「请填写素材地址」 |
| 新建 → 发布 → 重复发布 | `DRAFT` → `PUBLISHED` → `409/40900` |
| 过期自动下线 | 改 `end_at` 为过去后读列表：`status=OFFLINE expired=true` |
| 新建账号 | `201` + `initialPassword` + `phoneMasked=134****9098` |
| 手机号重复 | `409/40900` |
| 停用自己 | `422/42200`「不能停用当前登录账号」 |
| 停用他人 | `201 DISABLED` |
| 审计按对象查 | `ops.shop` 命中 `CREATE/SUBMIT/APPROVE`；`ops.ticket` 3 条；越权留痕 `OPS_SCOPE_DENIED/OPS_PERMISSION_DENIED` 共 7 条 |
| 7 个列表结构 | 全部 `{list,total,page,pageSize}`（tenants/shops/inspections/tickets/templates/banners/accounts） |

### 3.6 审核迁壳（/ops/themes/reviews）

| 用例 | 实测 |
|---|---|
| 列表 / 详情 | `200`，详情字段含 `riskLevel/submitNo/waitingHours/snapshot/current/diffFields/ai/canDecide`（原契约保留） |
| 驳回原因 <5 字 | `422/42200`「驳回原因需为 5-200 字」 |
| 驳回 | `201`，`theme.review_status=REJECTED` |
| 重复审核 | `409/40900`「这次提交已被处理，请刷新」 |
| 审计 | `THEME_REVIEW_DECIDE` 3 条，`object_type='theme'`（沿用基线口径，未改动） |
| 批量通过 | 前端逐条 `decide`，两条低风险各返回 `201`；`batchBlockReason` 拦截「风险等级不一致」与「含 HIGH」；单条失败不影响其他条 |

---

## 4. 全量 e2e 与回归

| 轮次 | 库/账号 | 结果 |
|---|---|---|
| 交付分支 首轮 | 全新库 `storyhouse_clean`，运行账号 `sh_app` + 夹具 owner | **248/248 通过，27/27 套件**（`evidence/e2e-clean.log`） |
| 基线 `8c5b0fc` 首轮 | 全新库 `storyhouse_base` | 237/237 通过（B3-1b 净增 11 条用例，无删改旧用例） |
| 交付分支 同库重跑 | 同一 `storyhouse_clean` | 247/248（1 条 `b26-cast` 用例因残留数据取不到订单） |
| 基线 同库重跑 | 同一 `storyhouse_base` | 225/237（12 条失败，含同一 `b26-cast` 用例） |

结论：开发侧「248/248」**可复现**（前提：每次跑前重建库）。同库重跑不稳定属**基线既有问题**，非 B3-1b 引入（基线复现同类失败，且 B3-1b 未改这些套件）。

其它静态验证：`npm run typecheck` 三包全通过；`npm run test -w @storyhouse/store` 21/21（含平台菜单权限过滤 7 条、窄屏视口 2 条）；`npm run build -w @storyhouse/store` 成功。

前端页面（浏览器实测，账号 PLATFORM_ADMIN）：`/platform/login` 登录后进入平台壳，菜单 7 个业务入口齐全；7 个业务页均正常渲染且无报错——
`/platform/onboard`（4 行门店）、`/platform/inspections`（1 条巡检 11/12）、`/platform/tickets`（1 条超时单）、`/platform/reviews`（空态+批量通过按钮）、`/platform/config/templates`（26 条模板）、`/platform/config/banners`（1 条已下线）、`/platform/config/accounts`（5 个账号）。路由计数 **11 条** = 运营概览 1 + 业务页 7 + 详情页 3（`onboard/:shopId`、`tickets/:ticketId`、`reviews/:reviewId`），另有 `platform-forbidden` 不计入。

---

## 5. 问题清单

| # | 严重程度 | 问题 | 复现路径 | 实测 vs 期望 |
|---|---|---|---|---|
| P-1 | 低 | 门店已 `READY` 后，**由提交人本人**再复核返回 `42200`（同人校验先于状态校验），而非 `40900` | 建店→提交（A）→ B 复核通过→ A 再 `POST /ops/shops/:id/approve`（新 Key） | 实测 `422/42200`「提交人与复核人不能是同一平台账号」；按 brief §2 OPS-01b「非 ONBOARDING 操作 → 40900」期望 `40900`。他人重放返回 `40900` 正确 |
| P-2 | 低（契约） | 两处权限码与 brief §3 不一致：`GET /ops/shops` 用 `ops.shop.read`（brief 写 `ops.tenant.read`）；`GET /ops/accounts` 允许 `ops.user.manage` **或** `ops.ticket.handle` | 对比 `ops-tenant.controller.ts:24`、`ops-config.controller.ts:93` 与 brief §3 第 4/26 行 | 行为自洽（财务能看门店但看不到租户列表；客服能读账号供工单选人），但验收文档/权限矩阵需同步，否则易被判越权 |
| P-3 | 中（范围待确认） | AC-B31-10 的「玩家端仅在有效期内渲染」未落地：全仓仅 `ops-config.service.ts` 读写 `promo_banner`，玩家端（mini）无运营位接口；「过期自动下线」是**读列表时懒收口**，无人打开列表时库内仍为 `PUBLISHED` | `grep -rn promo_banner apps/` → 仅 ops-console；`UPDATE promo_banner SET status='PUBLISHED'` 后不调用列表接口，直接查库仍 `PUBLISHED` | 运营端判定与展示正确；玩家端渲染不在本次交付面内，需产品确认是否归 B3-4 或后续补 |
| P-4 | 低 | 驳回原因模板固定 4 条，无「其他」选项；自由度靠文本框 5–200 字校验兜底 | `OpsReviewDetailView.vue:19-24` | 与 brief「4–6 条 + 选其他必填≥5 字」不完全对齐，实际约束等价（文本框始终必填 5–200 字） |

## 6. 运行须知（非缺陷，但影响复验/CI）

1. **e2e 必须提供 owner 夹具账号**：仅用 `sh_app` 跑，27 套件中 27 个失败、205/248 用例失败（`Access denied for user 'storyhouse'` + 无 DELETE 权限）。这是最小权限设计的必然结果，CI 需注入 `DB_ADMIN_USERNAME/DB_ADMIN_PASSWORD`。
2. **e2e 需每次重建库**：同库重跑会出现基线用例失败（交付分支 247/248、基线 225/237），建议 CI 每次 `bootstrap.sh` 后跑一轮。
3. **时区强依赖**：巡检「当日重复」用 `CURDATE()`、SLA 用 `nowLocal()`，部署必须保证 DB 会话 `+08:00`（compose 已设 `DB_TIMEZONE=+08:00`），否则跨日/跨时区判定会偏移。

## 7. 已知取舍（已确认，不计缺陷）

- 业务页挂在 `/platform/*` 而非 `/ops/*`：路由实测符合，菜单/权限码映射一致。
- 平台账号新建无独立双人复核：已复核代码确认（`POST /ops/accounts` 单人即可创建），记为后续项；停用等高风险动作亦无双人复核（Q-B3-13 待定）。

## 8. 未覆盖 / 无法验证

- 移动端 375/320 实机渲染：浏览器工具无法改视口宽度，仅由单测 `isDesktopViewport(320/375)=false` 与模板「请使用桌面端」文案佐证（`PlatformLayout.vue:93`），未做像素级验收。
- 平台账号 MFA、登录限流 42900：本期默认关闭，未验证。
- 素材/图片真实上传与 CDN 可用性、导出类功能：不属本批范围。
- 跨租户越权（第二个租户）未构造，因 V1 仅单租户（与 brief §1.4.2 一致）；租户过滤逻辑仅代码审阅。
