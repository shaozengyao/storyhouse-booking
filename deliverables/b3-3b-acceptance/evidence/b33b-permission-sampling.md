# B3-3b 权限矩阵实跑抽样报告

- 生成时间：2026-12-16T23:58:10.793Z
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
| player | `GET /api/store/audit-logs` | 403 | 403 | edfb3d93-40cc-4383-874a-4d0adc836e8f | AUDIT_LOG_ACCESS_DENIED |
| player | `GET /api/ops/shops` | 403 | 403 | e06553fe-7279-4a27-9367-53f0aefd2dba | ACCESS_DENIED |
| staff | `GET /api/store/orders` | 403 | 403 | abbe7a53-9e0e-4221-80df-046b098a78aa | ACCESS_DENIED |
| staff | `GET /api/mini/favorites` | 403 | 403 | 76917aff-f79b-4693-8d4f-402b8a99f9f3 | ACCESS_DENIED |
| shopManager | `GET /api/ops/tickets` | 403 | 403 | 1f6c963a-846f-437f-9cd5-e407178de354 | ACCESS_DENIED |
| regionalOps | `POST /api/ops/shops/1/submit` | 403 | 403 | 0ee676c6-6f9a-4830-9341-f50657b8981b | ACCESS_DENIED |
| platformAdmin | `GET /api/store/orders` | 403 | 403 | 068e732a-fefc-4ec9-8e0e-bfb5310959d5 | ACCESS_DENIED |
| platformAdmin | `GET /api/staff/me` | 403 | 403 | 5b48651f-ef56-4ffa-bd44-fc823ad1e296 | ACCESS_DENIED |
| anonymous | `GET /api/store/orders` | 401 | 401 | 9690d132-83b2-4566-8ae5-e91431572953 | AUTH_REQUIRED |
| anonymous | `GET /api/staff/me` | 401 | 401 | d60707cc-000d-481b-9f3b-39810196933f | AUTH_REQUIRED |

## 三、令牌不串号

| 检查 | 结论 | 详情 |
| --- | --- | --- |
| 玩家令牌 scope=player | 通过 | scope=player roles=["PLAYER"] |
| 员工令牌 scope=staff 且带 staffId | 通过 | scope=staff staffId=3 |
| 两枚令牌主体不同（不串号） | 通过 | player.sub=7 staff.sub=4 |
| 员工身份取员工档案，玩家身份取玩家账号 | 通过 | player.userId=7 staff.staffId=3 |
| 员工令牌访问玩家订单被拒（403） | 通过 | GET /api/mini/orders -> 403 |
| 玩家令牌订单列表仅本人数据 | 通过 | 共 8 条，他人 0 条 |

