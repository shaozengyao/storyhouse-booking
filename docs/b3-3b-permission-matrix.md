# B3-3b 权限矩阵：角色 × 端点 × 期望状态码

> 本文件由 `npm run permissions:generate` 生成，请勿手改；源为控制器装饰器 + 全局守卫 + `db-v2/seed.sql`。

## 一、口径

| 项 | 说明 |
| --- | --- |
| 端点 | 362 条（方法 + 路径，含多命名空间展开） |
| 身份 | 10 类（未登录 + 9 类身份） |
| 单元格 | 3620 个，覆盖率 100% |
| 模块 | 27 个 |

身份口径：未登录（anonymous）、玩家（player / PLAYER）、员工（员工令牌）（staff / NPC）、店长（shopManager / SHOP_MANAGER）、前台（frontDesk / FRONT_DESK）、DM（dm / DM）、区域运营（regionalOps / REGIONAL_OPS）、平台超管（platformAdmin / PLATFORM_ADMIN）、平台运营（platformOps / PLATFORM_OPS）、平台财务（platformFinance / PLATFORM_FINANCE）

判定顺序与状态码：

1. `@Public` → 放行（成功码，通常是 200/201）；
2. 无令牌 → **401**；
3. 平台令牌只能访问 `/api/ops/**`，其他令牌不能访问 `/api/ops/**`（过渡期 REGIONAL_OPS 保留 GET `shops/tenants/themes`）→ 违反即 **403**；
4. `@Roles` 未命中 → **403**；
5. 平台令牌缺 `@RequirePermission` 权限码 → **403**（权限码来源 `db-v2/seed.sql`）；
6. 员工令牌（scope=staff）只能访问 `/api/staff/**`、`/api/mini/staff/**` → 其他 **403**；
7. 员工命名空间内玩家令牌 → **403**（`@AllowPlayerInStaff` 的绑定接口除外）；
8. `@Public` 但要求 HMAC 签名头的服务端回调（支付回调）→ 缺签名 **401**。

`422` 列：契约登记了 422 且存在放行身份时标 ✅，表示业务校验失败可返回 422（具体身份见 JSON `validation422.principals`）。

> 假设：`V1_STAFF_NAMESPACE_ENABLED=true`；关闭时 `/api/staff/*` 一律 404。

## 二、状态码分布

| 状态码 | 单元格数 |
| --- | --- |
| 200 | 880 |
| 201 | 366 |
| 204 | 3 |
| 401 | 335 |
| 403 | 2036 |

## 报表（28 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/overview/pending-counts` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/overview/shops` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/reports/attribution/csv` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/reports/attribution/matrix` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/reports/attribution/orders` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/reports/attribution` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/reports/channels` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/reports/groups` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/reports/occupancy` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/reports/overview` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/reports/share-funnel` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,REGIONAL_OPS |
| `GET /api/reports/themes` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `POST /api/reports/weekly/push` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/reports/weekly` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE |
| `GET /api/store/overview/pending-counts` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/store/overview/shops` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/store/reports/attribution/csv` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/store/reports/attribution/matrix` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/store/reports/attribution/orders` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/store/reports/attribution` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/store/reports/channels` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/store/reports/groups` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/store/reports/occupancy` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/store/reports/overview` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `GET /api/store/reports/share-funnel` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,REGIONAL_OPS |
| `GET /api/store/reports/themes` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `POST /api/store/reports/weekly/push` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/store/reports/weekly` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE |

## 财务对账（16 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/finance/reconcile-runs/diffs/:id/resolve` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FINANCE |
| `GET /api/finance/reconcile-runs/diffs` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `GET /api/finance/reconcile-runs` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `POST /api/finance/reconcile-runs` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FINANCE |
| `POST /api/finance/reconciliation/orders/:orderId/repair` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/finance/reconciliation/orders` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `GET /api/finance/reconciliation` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `GET /api/finance/transactions` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `POST /api/store/finance/reconcile-runs/diffs/:id/resolve` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FINANCE |
| `GET /api/store/finance/reconcile-runs/diffs` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `GET /api/store/finance/reconcile-runs` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `POST /api/store/finance/reconcile-runs` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FINANCE |
| `POST /api/store/finance/reconciliation/orders/:orderId/repair` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/store/finance/reconciliation/orders` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `GET /api/store/finance/reconciliation` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `GET /api/store/finance/transactions` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |

## 场次（22 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/shops/:shopId/slots` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/slots/:slotId/assign` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/slots/:slotId/cancel` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/slots/:slotId/complete` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,VENUE |
| `GET /api/slots/:slotId/conflicts` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/slots/:slotId/dissolve` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/slots/:slotId/force-confirm` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/slots/:slotId/publish` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/slots/:slotId/start` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,VENUE |
| `GET /api/slots/:slotId` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/slots` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/store/shops/:shopId/slots` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/store/slots/:slotId/assign` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/store/slots/:slotId/cancel` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/store/slots/:slotId/complete` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,VENUE |
| `GET /api/store/slots/:slotId/conflicts` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/store/slots/:slotId/dissolve` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/store/slots/:slotId/force-confirm` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/slots/:slotId/publish` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/slots/:slotId/start` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,VENUE |
| `GET /api/store/slots/:slotId` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/store/slots` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |

## 导出中心（5 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/store/exports/:id/download` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `POST /api/store/exports/:id/retry` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FINANCE |
| `GET /api/store/exports/:id` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `GET /api/store/exports` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `POST /api/store/exports` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FINANCE |

## 登录鉴权（2 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/auth/login` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/auth/me` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |

## 订单（45 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/mini/orders/:orderId/cancel` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/mini/orders/:orderId/checkin/revert` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/mini/orders/:orderId/checkin` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/mini/orders/:orderId/refund-request/cancel` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/mini/orders/:orderId/refund-request` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/mini/orders/:orderId/refund` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/mini/orders/:orderId/refund` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/mini/orders/:orderId/reschedule-candidates` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/mini/orders/:orderId/reschedule-quote` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/mini/orders/:orderId/reschedule` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/mini/orders/:orderId/reveal-phone` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,FINANCE |
| `GET /api/mini/orders/:orderId` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/mini/orders/checkin/lookup` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK |
| `GET /api/mini/orders` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/mini/orders` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/orders/:orderId/cancel` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/orders/:orderId/checkin/revert` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/orders/:orderId/checkin` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/orders/:orderId/refund-request/cancel` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/orders/:orderId/refund-request` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/orders/:orderId/refund` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/orders/:orderId/refund` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/orders/:orderId/reschedule-candidates` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/orders/:orderId/reschedule-quote` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/orders/:orderId/reschedule` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/orders/:orderId/reveal-phone` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,FINANCE |
| `GET /api/orders/:orderId` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/orders/checkin/lookup` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK |
| `GET /api/orders` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/orders` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/store/orders/:orderId/cancel` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/store/orders/:orderId/checkin/revert` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/orders/:orderId/checkin` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/store/orders/:orderId/refund-request/cancel` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/store/orders/:orderId/refund-request` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/store/orders/:orderId/refund` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/store/orders/:orderId/refund` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/store/orders/:orderId/reschedule-candidates` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/store/orders/:orderId/reschedule-quote` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/store/orders/:orderId/reschedule` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/store/orders/:orderId/reveal-phone` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,FINANCE |
| `GET /api/store/orders/:orderId` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/store/orders/checkin/lookup` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK |
| `GET /api/store/orders` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/store/orders` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |

## 订阅消息（5 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/mini/subscriptions` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `POST /api/mini/subscriptions` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `GET /api/public/subscription-templates` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `POST /api/store/notifications/subscriptions/test` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `GET /api/store/notifications/subscriptions` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,REGIONAL_OPS |

## 加购（11 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/mini/orders/:orderId/addons/:addonId/cancel` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/mini/orders/:orderId/addons` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/mini/orders/:orderId/addons` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/store/addons` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE,REGIONAL_OPS |
| `POST /api/store/addons` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/cashier/orders/:orderId/addons/:addonId/confirm` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/store/cashier/orders/:orderId/addons/:addonId/payments` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/store/cashier/orders/:orderId/addons/:addonId/reprice` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/cashier/orders/:orderId/addons/:addonId/status` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `GET /api/store/cashier/orders/:orderId/addons` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK |
| `POST /api/store/cashier/orders/:orderId/addons` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |

## 检查单（3 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/checklists/:slotId/complete` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,VENUE |
| `POST /api/checklists/:slotId/save` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/checklists/:slotId` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |

## 健康检查（2 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/health/ready` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/health` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |

## 角色（7 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/mini/me/character-intents` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/mini/orders/:orderId/character-intents` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/mini/orders/:orderId/character-intents` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/public/characters/:characterId` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/public/themes/:themeId/characters` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/store/themes/:themeId/characters` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `POST /api/store/themes/:themeId/characters` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |

## 每日特惠（8 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/public/daily-offers/:offerId/click` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/public/daily-offers/feature` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/public/daily-offers` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `POST /api/shops/:shopId/daily-offers/:offerId/notify` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/shops/:shopId/daily-offers/:offerId/offline` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `GET /api/shops/:shopId/daily-offers/candidates` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK |
| `GET /api/shops/:shopId/daily-offers/settings` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK |
| `POST /api/shops/:shopId/daily-offers` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |

## 门店与主题（21 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/ops/tenants` | 401 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | 403 | — | ops.tenant.read |
| `POST /api/ops/themes/:themeId/take-down` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 403 | ✅ | ops.theme.force_offline |
| `POST /api/ops/themes/reviews/:reviewId/decide` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 403 | ✅ | ops.theme.review |
| `GET /api/ops/themes/reviews/:reviewId` | 401 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | 403 | — | ops.theme.review |
| `GET /api/ops/themes/reviews` | 401 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | 403 | — | ops.theme.review |
| `GET /api/shops/:shopId/config` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/shops/:shopId/config` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/shops/:shopId/rooms` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/shops/:shopId/staff` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/shops/:shopId/themes` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/shops/:shopId` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/shops` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/store/rooms/:roomId/update` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/store/rooms/meta` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK |
| `POST /api/store/rooms` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/store/themes/:themeId/asset-pack` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `GET /api/store/themes/:themeId/edit` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `POST /api/store/themes/:themeId/precheck` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/themes/:themeId/submit-review` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/themes/:themeId/update` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/themes` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |

## 平台登录（4 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/ops/auth/login` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `POST /api/ops/auth/logout` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 204 | 204 | 204 | — | 登录即可 |
| `GET /api/ops/auth/me` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/ops/me` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | — | 登录即可 |

## 平台运营（25 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/ops/accounts/:id/disable` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 403 | 403 | ✅ | ops.user.manage |
| `GET /api/ops/accounts` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | — | ops.user.manage,ops.ticket.handle |
| `POST /api/ops/accounts` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 403 | 403 | ✅ | ops.user.manage |
| `GET /api/ops/audit-logs` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | — | ops.audit.view |
| `POST /api/ops/banners/:id/publish` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 403 | ✅ | ops.banner.manage |
| `GET /api/ops/banners` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 403 | — | ops.banner.manage |
| `POST /api/ops/banners` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 403 | ✅ | ops.banner.manage |
| `GET /api/ops/inspections/:inspectionId` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 403 | — | ops.shop.inspect |
| `GET /api/ops/inspections/template` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 403 | — | ops.shop.inspect |
| `GET /api/ops/inspections` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 403 | — | ops.shop.inspect |
| `POST /api/ops/inspections` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 403 | ✅ | ops.shop.inspect |
| `GET /api/ops/reports/summary` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | — | ops.data.view |
| `POST /api/ops/shops/:shopId/approve` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 403 | ✅ | ops.tenant.manage |
| `POST /api/ops/shops/:shopId/submit` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 403 | ✅ | ops.tenant.manage |
| `GET /api/ops/shops/:shopId` | 401 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | 200 | — | ops.shop.read |
| `GET /api/ops/shops` | 401 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | 200 | — | ops.shop.read |
| `POST /api/ops/shops` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 403 | ✅ | ops.tenant.manage |
| `POST /api/ops/templates/:code/publish` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 403 | ✅ | ops.template.manage |
| `POST /api/ops/templates/:code/versions` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 403 | ✅ | ops.template.manage |
| `GET /api/ops/templates` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 403 | — | ops.template.manage |
| `POST /api/ops/tickets/:ticketId/assign` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 201 | ✅ | ops.ticket.handle |
| `POST /api/ops/tickets/:ticketId/close` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 201 | ✅ | ops.ticket.handle |
| `GET /api/ops/tickets/:ticketId` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | — | ops.ticket.handle |
| `GET /api/ops/tickets` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | — | ops.ticket.handle |
| `POST /api/ops/tickets` | 401 | 403 | 403 | 403 | 403 | 403 | 403 | 201 | 201 | 201 | ✅ | ops.ticket.handle |

## 任务（12 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/store/tasks/:taskId/accept` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/store/tasks/:taskId/checkin` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/store/tasks/:taskId/decline` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/store/tasks/:taskId/hold/confirm` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/tasks/:taskId/hold/reassign` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/store/tasks` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/tasks/:taskId/accept` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/tasks/:taskId/checkin` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/tasks/:taskId/decline` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/tasks/:taskId/hold/confirm` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/tasks/:taskId/hold/reassign` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/tasks` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |

## 审计查询（3 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/store/audit-logs/:id` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `GET /api/store/audit-logs/export` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |
| `GET /api/store/audit-logs` | 401 | 403 | 403 | 200 | 403 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE,REGIONAL_OPS |

## 收银（4 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/store/cashier/orders` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `GET /api/store/cashier/slots` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK |
| `GET /api/store/orders/:orderId/payments` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,FINANCE |
| `POST /api/store/orders/:orderId/payments` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |

## 数据导入（10 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/imports/:batchNo/confirm` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/imports/:batchNo/errors.csv` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `GET /api/imports/:batchNo` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `GET /api/imports/templates` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `POST /api/imports/validate` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/imports/:batchNo/confirm` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/store/imports/:batchNo/errors.csv` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `GET /api/store/imports/:batchNo` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `GET /api/store/imports/templates` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `POST /api/store/imports/validate` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |

## 退款（20 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/refunds/:refundId/approve` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/refunds/:refundId/items/:itemId/approve` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/refunds/:refundId/items/:itemId/reject` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/refunds/:refundId/offline-settle` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FINANCE |
| `POST /api/refunds/:refundId/reject` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/refunds/:refundId/retry` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/refunds/:refundId/ticket` | 401 | 403 | 403 | 201 | 403 | 403 | 201 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,REGIONAL_OPS |
| `GET /api/refunds/:refundId` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE |
| `GET /api/refunds` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE |
| `POST /api/refunds` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/refunds/:refundId/approve` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/refunds/:refundId/items/:itemId/approve` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/refunds/:refundId/items/:itemId/reject` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/refunds/:refundId/offline-settle` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FINANCE |
| `POST /api/store/refunds/:refundId/reject` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/refunds/:refundId/retry` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/store/refunds/:refundId/ticket` | 401 | 403 | 403 | 201 | 403 | 403 | 201 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,REGIONAL_OPS |
| `GET /api/store/refunds/:refundId` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE |
| `GET /api/store/refunds` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FINANCE |
| `POST /api/store/refunds` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |

## 玩家公开接口（25 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/media/*path` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `POST /api/mini/public/events` | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | — | 登录即可 |
| `GET /api/mini/public/orders/:orderId` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/mini/public/qr-codes/resolve` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `POST /api/mini/public/share-visits` | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | — | 登录即可 |
| `POST /api/mini/public/shares/:shareNo/copy` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/mini/public/shares/:shareNo` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/mini/public/shops/:shopId/themes` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/mini/public/shops/:shopId` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/mini/public/slots/:slotId` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/mini/public/slots` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/mini/public/themes/:themeId/addons` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/mini/public/themes/:themeId` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `POST /api/public/events` | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | — | 登录即可 |
| `GET /api/public/orders/:orderId` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/public/qr-codes/resolve` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `POST /api/public/share-visits` | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | — | 登录即可 |
| `POST /api/public/shares/:shareNo/copy` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/public/shares/:shareNo` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/public/shops/:shopId/themes` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/public/shops/:shopId` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/public/slots/:slotId` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/public/slots` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/public/themes/:themeId/addons` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `GET /api/public/themes/:themeId` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |

## 消息通知（8 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/mini/messages/:messageId/read` | 401 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | PLAYER |
| `POST /api/mini/messages/read-all` | 401 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | PLAYER |
| `GET /api/mini/messages/unread-count` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `GET /api/mini/messages` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `GET /api/store/notifications/slots` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,REGIONAL_OPS |
| `GET /api/store/notifications/templates` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/store/slots/:slotId/reminders` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,REGIONAL_OPS |
| `POST /api/store/slots/:slotId/remind` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |

## 小程序（9 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/mini/account/close-preview` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `POST /api/mini/account/close` | 401 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | PLAYER |
| `POST /api/mini/auth/login` | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | 201 | — | 登录即可 |
| `GET /api/mini/client-config` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `POST /api/mini/consents` | 401 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | PLAYER |
| `POST /api/mini/favorites/toggle` | 401 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | PLAYER |
| `GET /api/mini/favorites` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `GET /api/mini/promo-banners` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `POST /api/mini/subscribe-grants` | 401 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | PLAYER |

## 选角（12 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/mini/orders/:orderId/box` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `POST /api/mini/orders/:orderId/character/change-request` | 401 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | PLAYER |
| `GET /api/mini/orders/:orderId/character` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `POST /api/store/slots/:slotId/casting/assign` | 401 | 403 | 403 | 201 | 201 | 201 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,DM |
| `POST /api/store/slots/:slotId/casting/auto-assign/undo` | 401 | 403 | 403 | 201 | 201 | 201 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,DM |
| `POST /api/store/slots/:slotId/casting/auto-assign` | 401 | 403 | 403 | 201 | 201 | 201 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,DM |
| `POST /api/store/slots/:slotId/casting/change-request/approve` | 401 | 403 | 403 | 201 | 201 | 201 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,DM |
| `POST /api/store/slots/:slotId/casting/change-request/reject` | 401 | 403 | 403 | 201 | 201 | 201 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,DM |
| `POST /api/store/slots/:slotId/casting/notify` | 401 | 403 | 403 | 201 | 201 | 201 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,DM |
| `POST /api/store/slots/:slotId/casting/reject` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `POST /api/store/slots/:slotId/casting/release` | 401 | 403 | 403 | 201 | 201 | 201 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK,DM |
| `GET /api/store/slots/:slotId/casting` | 401 | 403 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,DM,REGIONAL_OPS |

## 员工端（42 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/mini/staff/entry` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `POST /api/staff/attendance/appeals/:id/approve` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/staff/attendance/appeals/:id/reject` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/staff/attendance/appeals` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/staff/attendance/check-in` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/staff/attendance/check-out` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/staff/attendance` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/staff/auth/bind` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | PLAYER |
| `POST /api/staff/auth/session` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | — | PLAYER |
| `POST /api/staff/gap-invites/:id/respond` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/staff/gap-invites` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/staff/income` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/staff/leaves/:id/approve` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/staff/leaves/:id/cancel` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/staff/leaves/:id/reject` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/staff/leaves/pending` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `GET /api/staff/leaves` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/staff/leaves` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/staff/me` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/staff/schedule` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/staff/settlement/:taskId` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/staff/settlement` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/staff/shifts/:id/approve` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/staff/shifts/:id/cancel` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/staff/shifts/:id/reject` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/staff/shifts/:id/respond` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/staff/shifts/candidates` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/staff/shifts/inbox` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `POST /api/staff/shifts/tasks/:id` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/staff/shifts` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/staff/tasks/:id/accept` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/staff/tasks/:id/complete` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/staff/tasks/:id/hold/cancel` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/staff/tasks/:id/reject` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/staff/tasks/:id/time-logs` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |
| `GET /api/staff/tasks/:id/timeline` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/staff/tasks/:id` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `GET /api/staff/tasks` | 401 | 403 | 200 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | — | 登录即可 |
| `POST /api/store/slots/:slotId/staff-gap/invite` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `GET /api/store/slots/:slotId/staff-gap` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK |
| `GET /api/store/staff/attendance-code` | 401 | 403 | 403 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER |
| `POST /api/store/tasks/:taskId/attendance` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |

## 支付（3 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/payments/callback` | 401 | 401 | 401 | 401 | 401 | 401 | 401 | 401 | 401 | 401 | — | 登录即可 |
| `POST /api/payments/mock/settle` | 401 | 200 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | PLAYER |
| `POST /api/payments/prepay` | 401 | 200 | 403 | 200 | 200 | 200 | 200 | 403 | 403 | 403 | ✅ | 登录即可 |

## AI 能力（10 条）

| 端点 | 未登录 | 玩家 | 员工（员工令牌） | 店长 | 前台 | DM | 区域运营 | 平台超管 | 平台运营 | 平台财务 | 422 | @Roles / 权限码 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /api/ai/compliance-check` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `GET /api/ai/compliance-records` | 401 | 403 | 403 | 200 | 200 | 403 | 200 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,REGIONAL_OPS |
| `GET /api/ai/feature-flags` | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | 200 | — | 登录即可 |
| `POST /api/ai/materials/:assetNo/review` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `GET /api/ai/materials/latest` | 401 | 403 | 403 | 200 | 200 | 200 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK,DM |
| `POST /api/ai/materials` | 401 | 403 | 403 | 201 | 201 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER,FRONT_DESK |
| `GET /api/ai/settings` | 401 | 403 | 403 | 200 | 200 | 403 | 403 | 403 | 403 | 403 | — | SHOP_MANAGER,FRONT_DESK |
| `POST /api/ai/settings` | 401 | 403 | 403 | 201 | 403 | 403 | 403 | 403 | 403 | 403 | ✅ | SHOP_MANAGER |
| `POST /api/ai/share-cards` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |
| `POST /api/ai/tryon-tasks` | 401 | 201 | 403 | 201 | 201 | 201 | 201 | 403 | 403 | 403 | ✅ | 登录即可 |

## 三、机器可读产物

- `packages/contracts/generated/permission-matrix.json`：供测试与门禁读取（每格状态码 + 原因）。
- `npm run permissions:verify`：矩阵与源码漂移、缺行、抽样探针覆盖不足都会失败。

