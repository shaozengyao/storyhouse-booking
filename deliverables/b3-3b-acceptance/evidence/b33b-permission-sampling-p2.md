# B3-3b 权限矩阵实跑抽样报告

- 生成时间：2026-12-17T00:22:15.983Z
- 矩阵：端点 356 / 身份 10 / 模块 27
- 抽样：89 条，通过 89 条，失败 0 条

## 一、按模块抽样

| 模块 | 抽样端点 | 抽样次数 | 通过 |
| --- | --- | --- | --- |
| AI 能力 | 4 | 4 | 4 |
| 登录鉴权 | 2 | 3 | 3 |
| 检查单 | 3 | 3 | 3 |
| 财务对账 | 3 | 3 | 3 |
| 健康检查 | 2 | 2 | 2 |
| 数据导入 | 3 | 3 | 3 |
| 小程序 | 3 | 3 | 3 |
| 角色 | 3 | 3 | 3 |
| 消息通知 | 4 | 4 | 4 |
| 加购 | 3 | 3 | 3 |
| 订单 | 3 | 3 | 3 |
| 选角 | 3 | 3 | 3 |
| 玩家公开接口 | 3 | 3 | 3 |
| 员工端 | 5 | 5 | 5 |
| 订阅消息 | 3 | 3 | 3 |
| 平台运营 | 4 | 5 | 5 |
| 平台登录 | 3 | 4 | 4 |
| 门店与主题 | 3 | 3 | 3 |
| 报表 | 3 | 3 | 3 |
| 支付 | 3 | 3 | 3 |
| 每日特惠 | 3 | 3 | 3 |
| 退款 | 4 | 4 | 4 |
| 场次 | 4 | 4 | 4 |
| 审计查询 | 3 | 3 | 3 |
| 收银 | 3 | 3 | 3 |
| 导出中心 | 3 | 3 | 3 |
| 任务 | 3 | 3 | 3 |

## 二、身份交叉调用（401/403 + 审计留痕）

| 调用方 | 端点 | 期望 | 实际 | traceId | 审计动作 |
| --- | --- | --- | --- | --- | --- |
| player | `GET /api/store/audit-logs` | 403 | 403 | 8b4afc14-8939-4dca-b673-a347b4acc26a | AUDIT_LOG_ACCESS_DENIED |
| player | `GET /api/ops/shops` | 403 | 403 | f77b46ce-c06b-4122-91d4-61e4a4421714 | ACCESS_DENIED |
| staff | `GET /api/store/orders` | 403 | 403 | 757f89e1-3168-4398-a172-d34dd3420a5e | ACCESS_DENIED |
| staff | `GET /api/mini/favorites` | 403 | 403 | 87e922a5-a988-4bfb-8db0-354218921f69 | ACCESS_DENIED |
| shopManager | `GET /api/ops/tickets` | 403 | 403 | 17bf4d06-894d-4884-ad98-f23871a95615 | OPS_SCOPE_DENIED |
| regionalOps | `POST /api/ops/shops/1/submit` | 403 | 403 | 76ba9578-68e8-499f-8252-e568b87e7f70 | OPS_SCOPE_DENIED |
| platformAdmin | `GET /api/store/orders` | 403 | 403 | d7bbb1eb-63fe-4b78-a9a9-db620f1f5fb0 | OPS_SCOPE_DENIED |
| platformAdmin | `GET /api/staff/me` | 403 | 403 | 8ccb0895-5bec-47ea-bca7-302a58057c6b | OPS_SCOPE_DENIED |
| anonymous | `GET /api/store/orders` | 401 | 401 | fcee6fe5-8fd5-4cfd-9053-38b2327b085c | AUTH_REQUIRED |
| anonymous | `GET /api/staff/me` | 401 | 401 | e0fb8fde-72c3-4049-8e2e-13bdc8d1bbd8 | AUTH_REQUIRED |

## 三、令牌不串号

| 检查 | 结论 | 详情 |
| --- | --- | --- |
| 玩家令牌 scope=player | 通过 | scope=player roles=["PLAYER"] |
| 员工令牌 scope=staff 且带 staffId | 通过 | scope=staff staffId=3 |
| 两枚令牌主体不同（不串号） | 通过 | player.sub=7 staff.sub=4 |
| 员工身份取员工档案，玩家身份取玩家账号 | 通过 | player.userId=7 staff.staffId=3 |
| 员工令牌访问玩家订单被拒（403） | 通过 | GET /api/mini/orders -> 403 |
| 玩家令牌订单列表仅本人数据 | 通过 | 共 3 条，他人 0 条 |

