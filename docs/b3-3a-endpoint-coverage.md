# B3-3a 端点覆盖清单（契约登记）

> 本文件由 `npm run coverage -w @storyhouse/contracts` 生成，随契约登记同步更新；请勿手改。

## 一、总览

| 项 | 数值 |
| --- | --- |
| 登记端点（处理函数） | 266 |
| 展开路由（方法 + 路径） | 362 |
| 请求体已登记 | 108 |
| 请求体 DTO schema 覆盖 | 98 / 98（见 packages/contracts/src/schemas/bodies.ts） |
| 响应已结构化（非 JSON 对象占位） | 21 / 266 |
| 响应仍为 JSON 对象占位 | 245 / 266 |

### 按鉴权口径

| 口径 | 端点数 |
| --- | --- |
| store | 152 |
| public | 26 |
| player | 17 |
| platform | 33 |
| staff | 38 |

### 按命名空间（路由数）

| 命名空间 | 路由数 |
| --- | --- |
| 平台运营 | 34 |
| 门店端 | 119 |
| 小程序 | 52 |
| 员工端 | 37 |

## 二、登记明细

错误码列格式为 `HTTP状态码/业务码`（业务码来源：apps/api ErrorCode 枚举，契约侧同源校验）。

### 报表（14）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/overview/pending-counts<br>/api/store/overview/pending-counts | pendingCounts | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 2 | GET | /api/overview/shops<br>/api/store/overview/shops | shops | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/reports/attribution<br>/api/store/reports/attribution | attribution | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/reports/attribution/csv<br>/api/store/reports/attribution/csv | async | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 5 | GET | /api/reports/attribution/matrix<br>/api/store/reports/attribution/matrix | attributionMatrix | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 6 | GET | /api/reports/attribution/orders<br>/api/store/reports/attribution/orders | attributionOrders | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 7 | GET | /api/reports/channels<br>/api/store/reports/channels | channels | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 8 | GET | /api/reports/groups<br>/api/store/reports/groups | groups | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 9 | GET | /api/reports/occupancy<br>/api/store/reports/occupancy | occupancy | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 10 | GET | /api/reports/overview<br>/api/store/reports/overview | overview | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 11 | GET | /api/reports/share-funnel<br>/api/store/reports/share-funnel | shareFunnel | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 12 | GET | /api/reports/themes<br>/api/store/reports/themes | themes | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 13 | GET | /api/reports/weekly<br>/api/store/reports/weekly | get | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 14 | POST | /api/reports/weekly/push<br>/api/store/reports/weekly/push | push | store | 有 | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 财务对账（8）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/finance/reconcile-runs<br>/api/store/finance/reconcile-runs | listReconcileRuns | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/finance/reconcile-runs<br>/api/store/finance/reconcile-runs | createReconcileRun | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/finance/reconcile-runs/diffs<br>/api/store/finance/reconcile-runs/diffs | listReconcileDiffs | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 4 | POST | /api/finance/reconcile-runs/diffs/:id/resolve<br>/api/store/finance/reconcile-runs/diffs/:id/resolve | resolveReconcileDiff | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 5 | GET | /api/finance/reconciliation<br>/api/store/finance/reconciliation | reconciliation | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 6 | GET | /api/finance/reconciliation/orders<br>/api/store/finance/reconciliation/orders | reconciliationOrders | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 7 | POST | /api/finance/reconciliation/orders/:orderId/repair<br>/api/store/finance/reconciliation/orders/:orderId/repair | repair | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 8 | GET | /api/finance/transactions<br>/api/store/finance/transactions | transactions | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |

### 场次（11）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/shops/:shopId/slots<br>/api/store/shops/:shopId/slots | list | store | — | 结构化 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/slots<br>/api/store/slots | create | store | 有 | 结构化 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/slots/:slotId<br>/api/store/slots/:slotId | detail | store | — | 结构化 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 4 | POST | /api/slots/:slotId/assign<br>/api/store/slots/:slotId/assign | assign | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/slots/:slotId/cancel<br>/api/store/slots/:slotId/cancel | cancel | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | POST | /api/slots/:slotId/complete<br>/api/store/slots/:slotId/complete | complete | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 7 | GET | /api/slots/:slotId/conflicts<br>/api/store/slots/:slotId/conflicts | conflicts | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 8 | POST | /api/slots/:slotId/dissolve<br>/api/store/slots/:slotId/dissolve | dissolve | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 9 | POST | /api/slots/:slotId/force-confirm<br>/api/store/slots/:slotId/force-confirm | forceConfirm | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 10 | POST | /api/slots/:slotId/publish<br>/api/store/slots/:slotId/publish | publish | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 11 | POST | /api/slots/:slotId/start<br>/api/store/slots/:slotId/start | start | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 导出中心（5）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/store/exports | list | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/store/exports | create | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/store/exports/:id | detail | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/store/exports/:id/download | async | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/store/exports/:id/retry | retry | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 登录鉴权（2）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | POST | /api/auth/login | login | public | 有 | 结构化 | 400/BAD_REQUEST、409/CONFLICT、500/INTERNAL_SERVER_ERROR |
| 2 | GET | /api/auth/me | me | store | — | 对象 | 401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |

### 订单（15）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/mini/orders<br>/api/orders<br>/api/store/orders | list | store | — | 结构化 | 400/BAD_REQUEST、401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/mini/orders<br>/api/orders<br>/api/store/orders | create | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/mini/orders/:orderId<br>/api/orders/:orderId<br>/api/store/orders/:orderId | detail | store | — | 结构化 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 4 | POST | /api/mini/orders/:orderId/cancel<br>/api/orders/:orderId/cancel<br>/api/store/orders/:orderId/cancel | cancel | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/mini/orders/:orderId/checkin<br>/api/orders/:orderId/checkin<br>/api/store/orders/:orderId/checkin | checkin | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | POST | /api/mini/orders/:orderId/checkin/revert<br>/api/orders/:orderId/checkin/revert<br>/api/store/orders/:orderId/checkin/revert | revertCheckin | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 7 | GET | /api/mini/orders/:orderId/refund<br>/api/orders/:orderId/refund<br>/api/store/orders/:orderId/refund | refundProgress | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 8 | POST | /api/mini/orders/:orderId/refund<br>/api/orders/:orderId/refund<br>/api/store/orders/:orderId/refund | refund | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 9 | POST | /api/mini/orders/:orderId/refund-request<br>/api/orders/:orderId/refund-request<br>/api/store/orders/:orderId/refund-request | requestRefund | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 10 | POST | /api/mini/orders/:orderId/refund-request/cancel<br>/api/orders/:orderId/refund-request/cancel<br>/api/store/orders/:orderId/refund-request/cancel | withdrawRefund | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 11 | POST | /api/mini/orders/:orderId/reschedule<br>/api/orders/:orderId/reschedule<br>/api/store/orders/:orderId/reschedule | reschedule | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 12 | GET | /api/mini/orders/:orderId/reschedule-candidates<br>/api/orders/:orderId/reschedule-candidates<br>/api/store/orders/:orderId/reschedule-candidates | rescheduleCandidates | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 13 | GET | /api/mini/orders/:orderId/reschedule-quote<br>/api/orders/:orderId/reschedule-quote<br>/api/store/orders/:orderId/reschedule-quote | rescheduleQuote | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 14 | POST | /api/mini/orders/:orderId/reveal-phone<br>/api/orders/:orderId/reveal-phone<br>/api/store/orders/:orderId/reveal-phone | revealPhone | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 15 | GET | /api/mini/orders/checkin/lookup<br>/api/orders/checkin/lookup<br>/api/store/orders/checkin/lookup | lookupCheckin | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |

### 订阅消息（5）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/mini/subscriptions | list | player | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/mini/subscriptions | grant | player | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/public/subscription-templates | templates | public | — | 对象 | 500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/store/notifications/subscriptions | summary | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/store/notifications/subscriptions/test | test | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |

### 加购（11）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/mini/orders/:orderId/addons | list | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/mini/orders/:orderId/addons | reserve | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | POST | /api/mini/orders/:orderId/addons/:addonId/cancel | cancel | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/store/addons | config | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/store/addons | save | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | GET | /api/store/cashier/orders/:orderId/addons | detail | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 7 | POST | /api/store/cashier/orders/:orderId/addons | create | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 8 | POST | /api/store/cashier/orders/:orderId/addons/:addonId/confirm | confirm | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 9 | POST | /api/store/cashier/orders/:orderId/addons/:addonId/payments | collect | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 10 | POST | /api/store/cashier/orders/:orderId/addons/:addonId/reprice | reprice | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 11 | POST | /api/store/cashier/orders/:orderId/addons/:addonId/status | status | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 检查单（3）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/checklists/:slotId | get | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/checklists/:slotId/complete | complete | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | POST | /api/checklists/:slotId/save | save | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 健康检查（2）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/health | check | public | — | 结构化 | 500/INTERNAL_SERVER_ERROR |
| 2 | GET | /api/health/ready | async | public | — | 结构化 | 500/INTERNAL_SERVER_ERROR |

### 角色（7）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/mini/me/character-intents | myIntents | store | — | 对象 | 401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 2 | GET | /api/mini/orders/:orderId/character-intents | orderIntents | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 3 | POST | /api/mini/orders/:orderId/character-intents | saveIntents | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/public/characters/:characterId | detail | public | — | 对象 | 404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 5 | GET | /api/public/themes/:themeId/characters | listByTheme | public | — | 对象 | 404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 6 | GET | /api/store/themes/:themeId/characters | list | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 7 | POST | /api/store/themes/:themeId/characters | save | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 每日特惠（8）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/public/daily-offers | publicList | public | — | 结构化 | 400/BAD_REQUEST、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/public/daily-offers/:offerId/click | click | public | — | 对象 | 404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/public/daily-offers/feature | feature | public | — | 结构化 | 400/BAD_REQUEST、500/INTERNAL_SERVER_ERROR |
| 4 | POST | /api/shops/:shopId/daily-offers | publish | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/shops/:shopId/daily-offers/:offerId/notify | notify | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | POST | /api/shops/:shopId/daily-offers/:offerId/offline | offline | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 7 | GET | /api/shops/:shopId/daily-offers/candidates | candidates | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 8 | GET | /api/shops/:shopId/daily-offers/settings | settings | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |

### 门店与主题（21）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/ops/tenants | async | platform | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/ops/themes/:themeId/take-down | takeDown | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/ops/themes/reviews | list | platform | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/ops/themes/reviews/:reviewId | detail | platform | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/ops/themes/reviews/:reviewId/decide | decide | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | GET | /api/shops | list | store | — | 结构化 | 401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 7 | GET | /api/shops/:shopId | detail | store | — | 结构化 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 8 | GET | /api/shops/:shopId/config | config | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 9 | POST | /api/shops/:shopId/config | updateConfig | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 10 | GET | /api/shops/:shopId/rooms | rooms | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 11 | GET | /api/shops/:shopId/staff | staff | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 12 | GET | /api/shops/:shopId/themes | themes | store | — | 结构化 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 13 | POST | /api/store/rooms | create | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 14 | POST | /api/store/rooms/:roomId/update | update | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 15 | GET | /api/store/rooms/meta | meta | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 16 | POST | /api/store/themes | create | store | 有 | 结构化 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 17 | GET | /api/store/themes/:themeId/asset-pack | assetPack | store | — | 结构化 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 18 | GET | /api/store/themes/:themeId/edit | edit | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 19 | POST | /api/store/themes/:themeId/precheck | precheck | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 20 | POST | /api/store/themes/:themeId/submit-review | submitReview | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 21 | POST | /api/store/themes/:themeId/update | update | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 平台登录（4）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | POST | /api/ops/auth/login | login | public | 有 | 对象 | 400/BAD_REQUEST、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/ops/auth/logout | logout | platform | — | 对象 | 401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/ops/auth/me | me | platform | — | 对象 | 401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/ops/me | me | platform | — | 对象 | 401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |

### 平台运营（25）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/ops/accounts | listAccounts | platform | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/ops/accounts | createAccount | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | POST | /api/ops/accounts/:id/disable | disableAccount | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/ops/audit-logs | listAuditLogs | platform | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 5 | GET | /api/ops/banners | listBanners | platform | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 6 | POST | /api/ops/banners | createBanner | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 7 | POST | /api/ops/banners/:id/publish | publishBanner | platform | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 8 | GET | /api/ops/inspections | list | platform | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 9 | POST | /api/ops/inspections | create | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 10 | GET | /api/ops/inspections/:inspectionId | detail | platform | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 11 | GET | /api/ops/inspections/template | template | platform | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 12 | GET | /api/ops/reports/summary | summary | platform | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 13 | GET | /api/ops/shops | listShops | platform | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 14 | POST | /api/ops/shops | create | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 15 | GET | /api/ops/shops/:shopId | getShop | platform | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 16 | POST | /api/ops/shops/:shopId/approve | approve | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 17 | POST | /api/ops/shops/:shopId/submit | submit | platform | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 18 | GET | /api/ops/templates | listTemplates | platform | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 19 | POST | /api/ops/templates/:code/publish | publishTemplate | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 20 | POST | /api/ops/templates/:code/versions | createVersion | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 21 | GET | /api/ops/tickets | list | platform | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 22 | POST | /api/ops/tickets | create | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 23 | GET | /api/ops/tickets/:ticketId | detail | platform | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 24 | POST | /api/ops/tickets/:ticketId/assign | assign | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 25 | POST | /api/ops/tickets/:ticketId/close | close | platform | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 任务（6）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/store/tasks<br>/api/tasks | list | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/store/tasks/:taskId/accept<br>/api/tasks/:taskId/accept | accept | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | POST | /api/store/tasks/:taskId/checkin<br>/api/tasks/:taskId/checkin | checkin | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 4 | POST | /api/store/tasks/:taskId/decline<br>/api/tasks/:taskId/decline | decline | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/store/tasks/:taskId/hold/confirm<br>/api/tasks/:taskId/hold/confirm | confirmHold | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | POST | /api/store/tasks/:taskId/hold/reassign<br>/api/tasks/:taskId/hold/reassign | reassignHold | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 审计查询（3）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/store/audit-logs | list | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 2 | GET | /api/store/audit-logs/:id | detail | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/store/audit-logs/export | async | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |

### 收银（4）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | POST | /api/store/cashier/orders | createOrder | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 2 | GET | /api/store/cashier/slots | slots | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/store/orders/:orderId/payments | list | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 4 | POST | /api/store/orders/:orderId/payments | register | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 数据导入（5）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/imports/:batchNo<br>/api/store/imports/:batchNo | detail | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/imports/:batchNo/confirm<br>/api/store/imports/:batchNo/confirm | confirm | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/imports/:batchNo/errors.csv<br>/api/store/imports/:batchNo/errors.csv | async | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/imports/templates<br>/api/store/imports/templates | template | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/imports/validate<br>/api/store/imports/validate | validate | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 退款（10）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/refunds<br>/api/store/refunds | list | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/refunds<br>/api/store/refunds | create | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/refunds/:refundId<br>/api/store/refunds/:refundId | detail | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 4 | POST | /api/refunds/:refundId/approve<br>/api/store/refunds/:refundId/approve | approve | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/refunds/:refundId/items/:itemId/approve<br>/api/store/refunds/:refundId/items/:itemId/approve | approveItem | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | POST | /api/refunds/:refundId/items/:itemId/reject<br>/api/store/refunds/:refundId/items/:itemId/reject | rejectItem | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 7 | POST | /api/refunds/:refundId/offline-settle<br>/api/store/refunds/:refundId/offline-settle | offlineSettle | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 8 | POST | /api/refunds/:refundId/reject<br>/api/store/refunds/:refundId/reject | reject | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 9 | POST | /api/refunds/:refundId/retry<br>/api/store/refunds/:refundId/retry | retry | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 10 | POST | /api/refunds/:refundId/ticket<br>/api/store/refunds/:refundId/ticket | ticket | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 玩家公开接口（13）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/media/*path | serve | public | — | 对象 | 404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/mini/public/events<br>/api/public/events | track | public | 有 | 对象 | 400/BAD_REQUEST、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/mini/public/orders/:orderId<br>/api/public/orders/:orderId | order | store | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 4 | POST | /api/mini/public/qr-codes/resolve<br>/api/public/qr-codes/resolve | qrResolve | public | 有 | 对象 | 400/BAD_REQUEST、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/mini/public/share-visits<br>/api/public/share-visits | shareVisit | public | 有 | 对象 | 400/BAD_REQUEST、500/INTERNAL_SERVER_ERROR |
| 6 | GET | /api/mini/public/shares/:shareNo<br>/api/public/shares/:shareNo | shareLanding | public | — | 对象 | 404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 7 | POST | /api/mini/public/shares/:shareNo/copy<br>/api/public/shares/:shareNo/copy | updateShareCopy | public | 有 | 对象 | 400/BAD_REQUEST、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 8 | GET | /api/mini/public/shops/:shopId<br>/api/public/shops/:shopId | shop | public | — | 结构化 | 404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 9 | GET | /api/mini/public/shops/:shopId/themes<br>/api/public/shops/:shopId/themes | themes | public | — | 对象 | 404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 10 | GET | /api/mini/public/slots<br>/api/public/slots | slots | public | — | 结构化 | 400/BAD_REQUEST、500/INTERNAL_SERVER_ERROR |
| 11 | GET | /api/mini/public/slots/:slotId<br>/api/public/slots/:slotId | slot | public | — | 结构化 | 404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 12 | GET | /api/mini/public/themes/:themeId<br>/api/public/themes/:themeId | theme | public | — | 结构化 | 404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 13 | GET | /api/mini/public/themes/:themeId/addons<br>/api/public/themes/:themeId/addons | themeAddons | public | — | 对象 | 400/BAD_REQUEST、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |

### 消息通知（8）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/mini/messages | list | player | — | 结构化 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/mini/messages/:messageId/read | read | player | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | POST | /api/mini/messages/read-all | readAll | player | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/mini/messages/unread-count | unreadCount | player | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 5 | GET | /api/store/notifications/slots | slotReminderStates | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 6 | GET | /api/store/notifications/templates | templates | store | — | 对象 | 401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 7 | POST | /api/store/slots/:slotId/remind | remind | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 8 | GET | /api/store/slots/:slotId/reminders | logs | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |

### 小程序（9）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | POST | /api/mini/account/close | closeAccount | player | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 2 | GET | /api/mini/account/close-preview | closePreview | player | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 3 | POST | /api/mini/auth/login | login | public | 有 | 对象 | 400/BAD_REQUEST、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/mini/client-config | clientConfig | public | — | 对象 | 500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/mini/consents | consent | player | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | GET | /api/mini/favorites | favorites | player | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 7 | POST | /api/mini/favorites/toggle | toggleFavorite | player | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 8 | GET | /api/mini/promo-banners | promoBanners | player | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 9 | POST | /api/mini/subscribe-grants | subscribeGrant | player | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 选角（12）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/mini/orders/:orderId/box | box | player | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 2 | GET | /api/mini/orders/:orderId/character | state | player | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 3 | POST | /api/mini/orders/:orderId/character/change-request | requestChange | player | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 4 | GET | /api/store/slots/:slotId/casting | board | store | — | 结构化 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/store/slots/:slotId/casting/assign | assign | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | POST | /api/store/slots/:slotId/casting/auto-assign | autoAssign | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 7 | POST | /api/store/slots/:slotId/casting/auto-assign/undo | undoAutoAssign | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 8 | POST | /api/store/slots/:slotId/casting/change-request/approve | approveChange | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 9 | POST | /api/store/slots/:slotId/casting/change-request/reject | rejectChange | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 10 | POST | /api/store/slots/:slotId/casting/notify | notifyCharacters | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 11 | POST | /api/store/slots/:slotId/casting/reject | reject | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 12 | POST | /api/store/slots/:slotId/casting/release | release | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 员工端（42）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | /api/mini/staff/entry | async | staff | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 2 | GET | /api/staff/attendance | month | staff | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 3 | POST | /api/staff/attendance/appeals | appeal | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 4 | POST | /api/staff/attendance/appeals/:id/approve | approve | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/staff/attendance/appeals/:id/reject | reject | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | POST | /api/staff/attendance/check-in | checkIn | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 7 | POST | /api/staff/attendance/check-out | checkOut | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 8 | POST | /api/staff/auth/bind | bind | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 9 | POST | /api/staff/auth/session | session | staff | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 10 | GET | /api/staff/gap-invites | list | staff | — | 对象 | 401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 11 | POST | /api/staff/gap-invites/:id/respond | respond | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 12 | GET | /api/staff/income | month | staff | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 13 | GET | /api/staff/leaves | list | staff | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 14 | POST | /api/staff/leaves | create | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 15 | POST | /api/staff/leaves/:id/approve | approve | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 16 | POST | /api/staff/leaves/:id/cancel | cancel | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 17 | POST | /api/staff/leaves/:id/reject | reject | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 18 | GET | /api/staff/leaves/pending | pending | staff | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 19 | GET | /api/staff/me | me | staff | — | 对象 | 401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 20 | GET | /api/staff/schedule | list | staff | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 21 | GET | /api/staff/settlement | statement | staff | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 22 | GET | /api/staff/settlement/:taskId | statementDetail | staff | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 23 | GET | /api/staff/shifts | list | staff | — | 对象 | 401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 24 | POST | /api/staff/shifts/:id/approve | approve | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 25 | POST | /api/staff/shifts/:id/cancel | cancel | staff | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 26 | POST | /api/staff/shifts/:id/reject | reject | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 27 | POST | /api/staff/shifts/:id/respond | respond | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 28 | GET | /api/staff/shifts/candidates | candidates | staff | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 29 | GET | /api/staff/shifts/inbox | inbox | staff | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 30 | POST | /api/staff/shifts/tasks/:id | create | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 31 | GET | /api/staff/tasks | list | staff | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、500/INTERNAL_SERVER_ERROR |
| 32 | GET | /api/staff/tasks/:id | detail | staff | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 33 | POST | /api/staff/tasks/:id/accept | accept | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 34 | POST | /api/staff/tasks/:id/complete | complete | staff | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 35 | POST | /api/staff/tasks/:id/hold/cancel | cancelHold | staff | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 36 | POST | /api/staff/tasks/:id/reject | reject | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 37 | POST | /api/staff/tasks/:id/time-logs | append | staff | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 38 | GET | /api/staff/tasks/:id/timeline | timeline | staff | — | 对象 | 401/UNAUTHORIZED、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 39 | GET | /api/store/slots/:slotId/staff-gap | board | store | — | 对象 | 401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、500/INTERNAL_SERVER_ERROR |
| 40 | POST | /api/store/slots/:slotId/staff-gap/invite | invite | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 41 | GET | /api/store/staff/attendance-code | attendanceCode | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 42 | POST | /api/store/tasks/:taskId/attendance | record | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### 支付（3）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | POST | /api/payments/callback | callback | public | 有 | 对象 | 400/BAD_REQUEST、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 2 | POST | /api/payments/mock/settle | mockSettle | player | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 3 | POST | /api/payments/prepay | prepay | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、409/CONFLICT、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |

### AI 能力（10）

| # | 方法 | 路径 | 处理函数 | 鉴权 | 请求体 | 响应 | 错误码 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | POST | /api/ai/compliance-check | compliance | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 2 | GET | /api/ai/compliance-records | complianceRecords | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 3 | GET | /api/ai/feature-flags | flags | public | — | 对象 | 400/BAD_REQUEST、500/INTERNAL_SERVER_ERROR |
| 4 | POST | /api/ai/materials | materials | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 5 | POST | /api/ai/materials/:assetNo/review | reviewMaterials | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、404/NOT_FOUND、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 6 | GET | /api/ai/materials/latest | latestMaterials | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 7 | GET | /api/ai/settings | settings | store | — | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、500/INTERNAL_SERVER_ERROR |
| 8 | POST | /api/ai/settings | updateSettings | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、403/FORBIDDEN、422/UNPROCESSABLE_ENTITY、500/INTERNAL_SERVER_ERROR |
| 9 | POST | /api/ai/share-cards | shareCard | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、422/UNPROCESSABLE_ENTITY、429/TOO_MANY_REQUESTS、500/INTERNAL_SERVER_ERROR |
| 10 | POST | /api/ai/tryon-tasks | tryon | store | 有 | 对象 | 400/BAD_REQUEST、401/UNAUTHORIZED、422/UNPROCESSABLE_ENTITY、429/TOO_MANY_REQUESTS、500/INTERNAL_SERVER_ERROR |

## 三、响应占位说明

第一刀只登记不改：响应结构尚未收敛的端点按统一信封 + JSON 对象登记（上表「对象」），
字段级收敛在第二刀迁移 `packages/api-client` 时按模块补齐，不改变现网行为。

## 四、本地复现

| 命令（仓库根目录） | 作用 |
| --- | --- |
| `npm run contracts:generate` | 由 zod 登记生成 `packages/contracts/generated/openapi.json` 与 `types.ts` |
| `npm run contracts:verify` | 校验：未登记端点、过期登记、请求体/查询参数不一致、生成物漂移，均失败并列出差异 |
| `npm run contracts:lint` | Redocly 校验 OpenAPI 结构（路径参数模板、`$ref`、`nullable` 等） |
| `npm run contracts:test` | 契约包单测（登记完整性 + 生成物一致 + 校验器负向能力） |
| `npm run contracts:coverage` | 重新生成本文件 |
| `npm run contracts:check` | verify + test，一键门禁 |

