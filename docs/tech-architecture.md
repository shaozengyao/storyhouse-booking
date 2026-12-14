# storyhouse-booking V1 技术架构

> 版本：v1.0
> 日期：2026-12-14
> 状态：V1 MVP 已实现（骨架 + 门店端 / 玩家端业务闭环）
> 上游文档：`prd-v1.md`、`prototype.html`
> 配套代码：本仓库 `apps/server`、`apps/web`

---

## 0. 摘要

1. 技术栈按默认方案执行，**无偏离**：Vue 3 + TypeScript + Element Plus + Vite / NestJS + TypeScript / MySQL 8。
2. 采用 **npm workspaces 单仓双应用**：`apps/server`（API）与 `apps/web`（门店 Web + 玩家 H5）。
3. V1 为**模块化单体**，不引入微服务、消息队列、缓存中间件；部署形态为「Nginx + 静态前端 + 单实例 API + MySQL」。
4. 接口仅 `GET` / `POST`，统一响应 `{ code, message, data, traceId }`，所有写接口支持 `Idempotency-Key`。
5. 认证采用 JWT Bearer；权限按「全局登录守卫 + 角色守卫 + service 层门店数据范围校验」三层落实。
6. V1 MVP 已按 DBA 的 `schema.sql` 落库并实现业务闭环：认证与权限、门店端（工作台 / 排期 / 订单与拼场 / 派单 / 检查 / 报表 / 配置）、玩家 H5（主题 / 选场 / 下单 / 订单核销）；支付与退款为模拟流程，AI 仅入口占位。数据访问采用参数化 SQL（见 9.2），不建 TypeORM 业务实体。

---

## 1. 技术选型与理由

| 层 | 选型 | 理由 |
| --- | --- | --- |
| 前端框架 | Vue 3.5 + TypeScript（SFC + `<script setup>`） | 团队既有技术栈；组合式 API 便于按业务域沉淀组合函数 |
| UI 组件 | Element Plus 2.9 | 团队熟悉；表单、表格、抽屉、日期选择覆盖 V1 页面；通过 CSS 变量对齐原型设计令牌 |
| 构建 | Vite 6 | 启动与热更新快；开发代理解决跨域；构建产物为纯静态文件 |
| 前端状态 | Pinia + Vue Router 4 | 仅保留 `auth` 全局状态，其余页面状态用 `ref` 局部管理，避免过度设计 |
| HTTP 客户端 | Axios | 拦截器统一注入 Token、拆包响应、处理 401 与错误提示 |
| 后端框架 | NestJS 11 + TypeScript | 模块化、依赖注入、守卫/拦截器/过滤器体系适合权限与统一响应；团队可维护 |
| ORM | TypeORM 0.3 + mysql2 | Nest 官方集成度高；实体按 feature 模块注册；迁移脚本由 DBA 主导 |
| 认证 | @nestjs/passport + passport-jwt + @nestjs/jwt | 标准 Bearer Token 流程，后续接入短信/微信只需替换登录实现 |
| 参数校验 | class-validator + class-transformer | 与 DTO 声明式校验结合，错误信息可直接面向用户 |
| 配置 | @nestjs/config + Joi | 环境变量集中校验，缺失即启动失败，避免运行期才发现 |
| 后端测试 | Jest + Supertest | 单测业务规则，e2e 覆盖接口契约 |
| 前端测试 | Vitest + jsdom | 与 Vite 同源，启动快；组件与 store 均可测 |
| 包管理 | npm workspaces | 无需额外工具链；两个应用共享根级脚本与依赖提升 |
| 部署 | Docker 多阶段构建 + Nginx + docker compose | 环境一致；前端静态托管与 `/api` 反向代理在同一入口 |

**评估后未采用（V1 不需要）**

| 方案 | 不采用原因 |
| --- | --- |
| pnpm / Turborepo | 两个应用规模小，npm workspaces 已足够；增加工具链收益有限 |
| Prisma | 表结构与迁移由 DBA 维护，TypeORM 更贴合「实体映射已有表」的分工；Nest 生态更成熟 |
| GraphQL / tRPC | PRD 已冻结 REST 接口清单，且需支持微信回调等非前端调用方 |
| 微服务 / 消息队列 | V1 单城 1-3 店，单体足够；拼场到期、支付超时用数据库轮询任务即可 |
| Redis | V1 单实例，无缓存与分布式锁刚需；V1.5 引入时用于幂等、限流、会话与会话锁 |
| Nuxt / SSR | 门店端为登录后控制台，玩家 H5 无 SEO 强需求；SPA 更简单 |
| Swagger | 接口契约以本文档 + PRD 第 7 节为准；后续接口规模扩大再引入，避免骨架阶段增加维护面 |

---

## 2. 总体架构

```text
┌─────────────────────────── 浏览器 ───────────────────────────┐
│  门店 Web（/dashboard、/schedule…）   玩家 H5（/m/*，V1 预留） │
│  Vue 3 + Element Plus + Pinia + Vue Router + Axios            │
└──────────────────────────────┬───────────────────────────────┘
                               │ HTTPS / JSON，Bearer Token
┌──────────────────────────────▼───────────────────────────────┐
│ Nginx：静态资源 + /api 反向代理 + gzip + 缓存                   │
└──────────────────────────────┬───────────────────────────────┘
                               │
┌──────────────────────────────▼───────────────────────────────┐
│ NestJS API（模块化单体）                                       │
│  TraceId → JwtAuthGuard → RolesGuard → ValidationPipe          │
│  Controller → Service（业务规则/事务）→ Repository/TypeORM      │
│  ResponseInterceptor / AllExceptionsFilter / LoggingInterceptor│
└──────────────────────────────┬───────────────────────────────┘
                               │
┌──────────────────────────────▼───────────────────────────────┐
│ MySQL 8（utf8mb4，+08:00）                                     │
└──────────────────────────────────────────────────────────────┘

外部依赖（业务阶段接入）：微信支付、微信公众号、短信服务、对象存储
```

**架构原则**

- 业务规则（容量、冲突、状态机、金额）只写在 service 层，controller 只做协议转换。
- 前端不做权限与容量判断的最终裁决，所有校验后端复核。
- 单体应用内按业务域分模块，模块之间通过 service 调用，不跨模块直接使用 Repository。
- V1 不追求横向扩展；定时任务按单实例设计，扩容前必须先外置任务调度。

---

## 3. 工程结构

```text
storyhouse-booking/
├── apps/
│   ├── server/
│   │   ├── src/
│   │   │   ├── main.ts                 # 启动入口
│   │   │   ├── app.module.ts           # 模块装配 + 全局守卫/拦截器/过滤器
│   │   │   ├── app.setup.ts            # 前缀、CORS、校验管道、traceId（main 与 e2e 共用）
│   │   │   ├── config/
│   │   │   │   ├── bootstrap-env.ts    # 模块求值前加载 .env
│   │   │   │   ├── configuration.ts    # 类型化配置对象
│   │   │   │   └── env.validation.ts   # Joi 校验
│   │   │   ├── common/
│   │   │   │   ├── decorators/         # @Public / @Roles / @CurrentUser
│   │   │   │   ├── enums/              # Role、ErrorCode
│   │   │   │   ├── filters/            # 全局异常过滤器
│   │   │   │   ├── guards/             # JWT、角色守卫
│   │   │   │   ├── interceptors/       # 响应封装、访问日志
│   │   │   │   ├── interfaces/         # ApiResponse
│   │   │   │   ├── middleware/         # traceId
│   │   │   │   └── trace/              # AsyncLocalStorage
│   │   │   ├── database/               # TypeORM 连接（不含业务实体）
│   │   │   ├── health/                 # /health、/health/ready
│   │   │   ├── auth/                   # 登录占位、JWT 策略、/auth/me
│   │   │   └── modules/                # 业务模块（本轮为空，按域新增）
│   │   ├── test/                       # e2e
│   │   └── .env.example
│   └── web/
│       ├── src/
│       │   ├── api/                    # http.ts + 按域拆分的接口模块
│       │   ├── layouts/                # StoreLayout（门店端）
│       │   ├── router/                 # 路由表 + 登录守卫
│       │   ├── stores/                 # auth
│       │   ├── styles/                 # tokens.css（设计令牌）、index.css（全局与主题）
│       │   ├── types/                  # 接口类型
│       │   ├── views/                  # Login / Dashboard / 占位页 / 404
│       │   └── main.ts
│       └── .env.example
├── docs/tech-architecture.md
├── deploy/nginx.conf
├── Dockerfile.server / Dockerfile.web / docker-compose.yml
└── package.json（workspaces + 统一脚本）
```

**后续业务模块落位约定**（以场次为例）：

```text
apps/server/src/modules/slot/
├── slot.module.ts
├── slot.controller.ts        # 路由与 DTO 绑定，不写业务规则
├── slot.service.ts           # 冲突校验、状态机、事务
├── dto/                      # 请求 DTO（class-validator）
├── entities/                 # TypeORM 实体（映射 DBA 已有表）
└── slot.service.spec.ts
```

- 文件名 kebab-case，类名 PascalCase，DTO 以 `Dto` 结尾，实体以 `Entity` 结尾。
- 前端接口模块 `src/api/<domain>.ts`，页面放 `src/views/<domain>/`，跨页面组件放 `src/components/`。
- 玩家 H5 使用独立移动布局与 `/m/*` 路由，V1 迭代时新增 `src/layouts/MobileLayout.vue` 与 `src/views/mobile/`，与门店端共用 API 层与类型。

---

## 4. 接口规范

### 4.1 基本约定

| 项 | 约定 |
| --- | --- |
| 基础路径 | `/api`（`API_PREFIX` 可配） |
| 方法 | 仅 `GET`、`POST`；查询用 GET + query，状态变更用 POST 子资源动作（如 `/slots/{id}/publish`） |
| 编码 | `Content-Type: application/json; charset=utf-8` |
| 命名 | 资源用复数小写（`/shops`、`/slots`、`/orders`），动作用动词子资源（`/cancel`、`/checkin`） |
| 时间 | ISO 8601 含时区，如 `2026-12-18T18:30:00+08:00`；日期参数 `YYYY-MM-DD` |
| 金额 | **整数，单位分**（`33600` = 336.00 元）；前端展示除以 100 |
| ID | 统一按字符串传输（`shop_001`、`slot_20261218_1830`） |
| 分页 | GET query `page`（默认 1）、`pageSize`（默认 20，上限 100）；`data: { list, total, page, pageSize }` |
| 幂等 | 写接口携带 `Idempotency-Key` 请求头；创建订单同时兼容 PRD 中的 body `idempotencyKey`，两者以请求头优先 |
| 追踪 | 请求可带 `X-Trace-Id`，未带则服务端生成；响应头与响应体 `traceId` 一致 |

### 4.2 统一响应

成功：

```json
{
  "code": 0,
  "message": "ok",
  "data": { "status": "ok" },
  "traceId": "0f3d9c1e-6a4b-4f8e-9d21-7b2c5a1e8f30"
}
```

失败：

```json
{
  "code": 40000,
  "message": "手机号格式不正确",
  "data": { "errors": ["手机号格式不正确"] },
  "traceId": "0f3d9c1e-6a4b-4f8e-9d21-7b2c5a1e8f30"
}
```

约束：

- HTTP 状态码表达传输结果（200/400/401/403/404/409/422/429/500/503），`code` 表达业务语义，两者同时具备。
- 前端不按业务 `code` 做分支（`40100` 除外，用于跳登录），只展示 `message`；`message` 必须说明「原因 + 下一步」。
- 成功响应 `data` 为 `null` 时不省略字段；列表统一返回分页对象。

### 4.3 错误码

| code | HTTP | 含义 |
| --- | --- | --- |
| `0` | 200 | 成功 |
| `40000` | 400 | 参数校验失败 |
| `40100` | 401 | 未登录、Token 失效、验证码错误 |
| `40300` | 403 | 无权限或超出数据范围 |
| `40400` | 404 | 资源不存在 |
| `40500` | 405 | 方法不允许 |
| `40900` | 409 | 资源冲突（房间重叠、名额被占） |
| `42200` | 422 | 业务规则不满足（状态机不允许、未达开场条件） |
| `42900` | 429 | 请求过于频繁 |
| `50000` | 500 | 服务内部错误 |
| `50100` | 501 | 功能未启用（AI 占位接口） |
| `50300` | 503 | 依赖未就绪（数据库不可用） |

业务阶段在 `4xxxx` 区间细分（如 `40901` 房间时段冲突、`42201` 名额不足、`42202` 状态不允许），新增码需同步本文档。

### 4.4 接口清单

V1 接口以 **PRD 第 7 节**为唯一契约来源，骨架阶段已实现：

| 方法 | 路径 | 说明 | 鉴权 |
| --- | --- | --- | --- |
| GET | `/api/health` | 服务与数据库状态（不抛错） | 公开 |
| GET | `/api/health/ready` | 就绪探针，数据库不可用返回 503 | 公开 |
| POST | `/api/auth/login` | 登录占位（手机号 + 验证码） | 公开 |
| GET | `/api/auth/me` | 当前用户与可见门店 | 需登录 |

后续按 PRD 7.1–7.6 逐模块实现；`/api/ai/*` 在 V1 返回 `50100`（功能未启用）。

### 4.5 请求示例

登录：

```bash
curl -X POST http://127.0.0.1:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"phone":"13800000000","code":"123456"}'
```

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "accessToken": "<jwt>",
    "tokenType": "Bearer",
    "expiresIn": 7200,
    "user": {
      "userId": "user_demo_manager",
      "name": "演示店长",
      "phone": "13800000000",
      "roles": ["SHOP_MANAGER"],
      "shopIds": ["shop_001"]
    }
  },
  "traceId": "..."
}
```

新建场次、创建订单、派单、核销的请求体沿用 PRD 7.7，不做字段改动；实现时补充 DTO 校验与错误码。

---

## 5. 认证与权限

### 5.1 登录与 Token

| 项 | V1 约定 |
| --- | --- |
| 方式 | JWT Bearer（`Authorization: Bearer <token>`） |
| 算法 | HS256，密钥 `JWT_SECRET` |
| 有效期 | `JWT_EXPIRES_IN`，默认 7200 秒 |
| 刷新 | V1 不做 refresh token，过期后重新登录；V1.5 再评估 |
| 载荷 | `sub`（userId）、`name`、`phone`、`roles[]`、`shopIds[]` |
| 前端存储 | `localStorage`（键 `storyhouse_access_token`）；401 时清除并跳登录 |
| 登录占位 | `POST /api/auth/login` 校验固定验证码 `AUTH_MOCK_CODE`，返回演示店长；正式短信 / 微信授权接入后替换 `AuthService.login` |

> 正式登录需补：短信验证码发送与频控、微信网页授权/公众号 JSAPI、账号与门店绑定、登录审计。接口形状保持不变。

### 5.2 权限模型

三层校验：

1. **登录校验**：全局 `JwtAuthGuard`，未标记 `@Public()` 的接口必须携带有效 Token。
2. **角色校验**：`@Roles(Role.SHOP_MANAGER, ...)` + `RolesGuard`，命中任意角色即通过。
3. **数据范围校验**：service 层校验门店与归属，不依赖前端隐藏：
   - 非区域运营：请求中的 `shopId` 必须属于 `user.shopIds`，否则 403。
   - 玩家：只能访问 `order.userId === user.userId` 的订单。
   - DM/NPC：只能访问指派给自己的任务与场次；默认不返回玩家手机号与营收字段。
   - 财务：可读金额与退款，不可改排期。
   - 区域运营：V1 只读授权门店汇总，不可改单店配置。

角色枚举与 PRD 3.1 一致：`PLAYER`、`SHOP_MANAGER`、`FRONT_DESK`、`DM`、`NPC`、`VENUE`、`FINANCE`、`REGIONAL_OPS`、`WRITER`。

### 5.3 实现约定

- 角色暂由 Token 携带，V1 不建 RBAC 表；账号体系落地后改为登录时查库并写入 Token。
- 门店数据范围统一封装为 `assertShopAccess(user, shopId)`（业务阶段加在 `common/auth` 或 `common/access`），所有带 `shopId` 的 service 入口必须调用。
- 手机号默认脱敏（`138****0000`），仅店长/前台/财务可见完整号码；日志与埋点禁止记录手机号。
- 审计日志（`AuditLog`）由业务 service 在改价、取消、退款、改签、手动放行、派单变更时写入，V1 不提供删除接口。
- 登录接口在业务阶段增加频控（同手机号/IP 每分钟上限）；V1 骨架未实现限流。

---

## 6. 错误处理

### 6.1 后端

- 全局 `AllExceptionsFilter` 捕获所有异常，统一输出 `{ code, message, data, traceId }`。
- 4xx 记 `warn`，5xx 记 `error` 并附堆栈；响应中**不返回**堆栈、SQL、内部路径。
- 未预期异常统一为 `50000` / `服务器开小差了，请稍后重试`，真实原因只进日志。
- DTO 校验失败：`message` 取首条错误，`data.errors` 返回全部错误，便于前端定位。
- 业务异常使用 `BadRequestException` / `ConflictException` / `UnprocessableEntityException` 等，并携带 `{ code, message }`，不要抛裸 `Error` 表达可预期业务失败。
- 数据库唯一键冲突（如幂等键、订单号）在 service 内转换为 `40900` 或返回已存在结果，不把 SQL 错误透出。

### 6.2 前端

- Axios 响应拦截器统一处理：网络异常、HTTP 错误、`code !== 0`。
- `401`：清除 Token，跳转 `/login?redirect=<当前路径>`；登录页不重复跳转。
- 错误提示带 `traceId`，便于用户报障时定位日志。
- 所有提交类按钮必须有 `loading` 与防重复点击（PRD R19）；表单校验前置，减少无效请求。

---

## 7. 配置与环境变量

配置遵循 12-Factor：业务代码只通过 `ConfigService` 读取，不直接读 `process.env`；缺失或非法配置在启动时失败。

### 7.1 后端（`apps/server/.env`）

| 变量 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- |
| `NODE_ENV` | 否 | `development` | `development` / `test` / `production` |
| `PORT` | 否 | `3000` | API 端口 |
| `API_PREFIX` | 否 | `api` | 全局路由前缀 |
| `CORS_ORIGINS` | 否 | `http://localhost:5173` | 允许来源，逗号分隔；生产必须显式配置 |
| `LOG_LEVEL` | 否 | `log` | `error` / `warn` / `log` / `debug` / `verbose` |
| `JWT_SECRET` | **生产必填** | 开发默认值 | 长度 >= 16，生产建议 >= 32 并定期轮换 |
| `JWT_EXPIRES_IN` | 否 | `7200` | 秒 |
| `AUTH_MOCK_CODE` | 否 | `123456` | 登录占位验证码，正式登录后删除 |
| `DB_ENABLED` | 否 | `true` | `false` 时跳过数据库连接（本地联调 / CI） |
| `DB_HOST` | 否 | `127.0.0.1` | MySQL 地址 |
| `DB_PORT` | 否 | `3306` | MySQL 端口 |
| `DB_USERNAME` | 否 | `storyhouse` | 账号 |
| `DB_PASSWORD` | 否 | `storyhouse` | 密码 |
| `DB_DATABASE` | 否 | `storyhouse` | 库名 |
| `DB_LOGGING` | 否 | `false` | 是否打印 SQL |
| `DB_TIMEZONE` | 否 | `+08:00` | 连接时区 |

### 7.2 前端（`apps/web/.env`，仅 `VITE_` 前缀）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `/api` | 接口基地址；开发环境走 Vite 代理 |
| `VITE_APP_TITLE` | `StoryHouse` | 页面标题 |

开发代理目标通过 `VITE_PROXY_TARGET`（默认 `http://127.0.0.1:3000`）控制，仅构建期使用，不进入前端包。

**规则**

- `.env` 不提交，仅提交 `.env.example`；生产密钥通过环境变量或密钥管理服务注入。
- 前端环境变量会打包进产物，**禁止**放任何密钥。
- 新增配置必须同步 `.env.example` 与本文档表格。

---

## 8. 日志与可观测性

### 8.1 运行日志

- 使用 Nest `Logger`，按 `LOG_LEVEL` 控制级别；开发 `debug`，生产 `log`。
- 每个请求一条访问日志：`METHOD /path status duration traceId`。
- 错误日志由全局过滤器输出：状态码、错误码、`traceId`、堆栈（仅 5xx）。
- 禁止记录：请求体、响应体、`Authorization`、手机号、支付单号明文；确需记录时脱敏。
- 时区：服务器与数据库统一 `Asia/Shanghai`，日志时间戳带时区。

`traceId` 流程：`AppModule` 启动 → `main.ts`/`configureApp` 注入中间件 → 读取 `X-Trace-Id` 或生成 UUID → 写入 `AsyncLocalStorage` 与响应头 → 日志、错误响应统一读取。前端报错提示中带 `traceId`，可与后端日志直接关联。

### 8.2 指标与探针

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 存活探针 | 已实现 | `GET /api/health`，数据库异常时 `status=degraded` |
| 就绪探针 | 已实现 | `GET /api/health/ready`，数据库不可用返回 503 |
| 慢查询 | 可配 | `DB_LOGGING=true` 打印 SQL，仅限排障环境 |
| 业务埋点 | 待实现 | 按 PRD 9.2 事件表，前端统一 `track(event, props)`；禁止带手机号 |
| 指标采集 | V1.5 | Prometheus 指标（QPS、P95、错误率、DB 连接池）与日志聚合 |

---

## 9. 数据库访问层约定

> 表结构、索引、字符集、迁移脚本由**数据库管理员**负责（共享目录 `db-design.md`、`schema.sql`）；本节只约束代码侧如何访问，关键决策已与 DBA 设计对齐。业务表未创建前，代码中不出现业务实体。

### 9.1 连接

- TypeORM 0.3 + mysql2；连接参数全部来自配置，`synchronize: false`（禁止自动改表）。
- 连接池上限默认 10，按实例规格调整；查询超时与慢查询阈值由 DBA 与运维设定。
- `DB_ENABLED=false` 时不注册 TypeORM 模块，健康检查返回 `skipped`。

### 9.2 数据访问方式（V1 实现口径）

- 表结构以 DBA `schema.sql` 为准，代码不生成 DDL；`synchronize: false`。
- V1 不维护 30+ 张表的实体映射，统一通过全局 `DatabaseService` 执行**参数化 SQL**：
  - `query` / `queryOne` 用于读取，列别名直接使用 camelCase，避免逐层字段转换；
  - `transaction(work)` 传入 `QueryRunner`，跨表写操作（扣名额 + 建订单、退款 + 释放名额）在同一事务内完成。
- 业务规则（容量、冲突、状态机、金额）只写在 service；controller 不直接访问数据库。
- 模块之间不共享 SQL 片段，跨域数据通过对方 service 的公开方法或只读查询获取。
- 若后续实体关系复杂到需要 ORM 关系加载，可在单个 feature 模块内引入 `TypeOrmModule.forFeature`，不强制全量迁移。

### 9.3 字段与类型约定（待 DBA 确认）

| 项 | 约定（对齐 DBA 设计） |
| --- | --- |
| 主键 | `BIGINT UNSIGNED AUTO_INCREMENT`；接口层序列化为字符串，前端不得当数字运算；订单另有 `order_no` 对外单号 |
| 金额 | `INT UNSIGNED`，单位分；禁止浮点。上限约 4294 万元/单，满足 V1 |
| 比例 | `DECIMAL(5,4)`（如定金 0.3000） |
| 时间 | `DATETIME` 存 `Asia/Shanghai` 本地时间（无时区语义），报表按本地日切分；接口输出 ISO 8601 带 `+08:00` |
| 枚举 | `VARCHAR` + 数据库 `CHECK` 约束 + 应用层校验，不使用 MySQL `ENUM` |
| 布尔 | `TINYINT(1)` |
| 停用 | 统一用 `status`（ACTIVE/INACTIVE 等），不设 `deleted_at`；订单、场次等财务凭据不物理删除 |
| 审计字段 | 所有业务表含 `created_at`、`updated_at` |
| 乐观锁 | 场次、订单含 `version`，更新时 `WHERE version = ?` 并自增 |
| 幂等 | 订单用 `booking_order.uk_order_idem` 唯一键兜底；其余写接口用 `idempotency_record`（按 `expire_at` 清理） |
| 字符集 | `utf8mb4` / `utf8mb4_0900_ai_ci`（MySQL 8 默认），连接层保持一致 |

### 9.4 事务与并发

- 订单创建、成局/流局、核销、派单、开场/复位等跨表操作必须使用 `dataSource.transaction`。
- 名额扣减以 `slot.sold_seats` 条件更新为准（DBA 方案）：`UPDATE slot SET sold_seats = sold_seats + :seats, version = version + 1 WHERE id = :id AND sold_seats + :seats <= max_players AND status IN (...)`；受影响行数为 0 即名额不足或状态不允许，回滚事务并返回 `40900` / `42200`。数据库 `CHECK (sold_seats <= max_players)` 是最后一道闸，代码不依赖「先查后写」。
- 幂等键冲突视为重复提交，返回首次结果或 `40900`，不重复扣减。
- 列表查询避免 N+1：列表 SQL 使用聚合子查询或批量查询后在内存组装；分页必须走数据库分页。

### 9.5 定时任务与异步

| 任务 | 触发 | V1 方案 |
| --- | --- | --- |
| 支付超时取消（15 分钟） | 每分钟轮询 | `@nestjs/schedule` + 数据库条件更新（`status=PENDING_PAY AND pay_expire_at < now()`） |
| 拼场到期流局退款 | 每分钟轮询 | 同上，按 `group_deadline` 扫描 |
| 退款失败重试 | 每 5 分钟 | 记录 `retry_count`，超过 3 次转人工队列（PRD R10） |

- 任务以数据库状态为准，可重复执行（幂等），不依赖内存队列。
- 单实例部署；若扩容，必须先引入分布式锁或独立任务服务，否则会重复执行。

---

## 10. 测试策略

### 10.1 分层

| 层 | 工具 | 范围 |
| --- | --- | --- |
| 后端单测 | Jest | service 业务规则：容量、冲突、金额/定金、状态机、权限判定、幂等 |
| 后端 e2e | Jest + Supertest | 路由前缀、统一响应、异常码、鉴权、DTO 校验；数据库用例连测试库 |
| 前端单测 | Vitest + jsdom | store、工具函数、关键组件交互 |
| 前端端到端 | Playwright（后续） | 玩家「主题→选场→下单→核销」与门店「建场→派单→开场」P0 主链路、375px 适配 |

### 10.2 当前骨架用例

- `apps/server/src/auth/auth.service.spec.ts`：登录成功签发 Token、验证码错误返回 401。
- `apps/server/test/app.e2e-spec.ts`：健康检查统一响应与 `traceId`、登录成功/失败、`/auth/me` 鉴权。
- `apps/web/src/stores/auth.spec.ts`：登录写入 Token、退出清理状态。
- e2e 通过 `setup-env.ts` 关闭数据库连接，CI 无需 MySQL 即可运行。

### 10.3 业务阶段要求

- 覆盖红线：状态机迁移、余量扣减、定金计算、手动放行审计、核销窗口、权限隔离、幂等（对应 AC-01 ~ AC-20）。
- service 层行覆盖率目标 ≥ 70%；金额与状态机相关分支要求 100% 覆盖。
- 数据库相关 e2e 使用独立测试库（`storyhouse_test`），每个用例事务回滚或按命名空间清理，禁止连生产库。
- 提交前本地执行：`npm run typecheck && npm test && npm run test:e2e`。

---

## 11. 部署方式

### 11.1 环境

| 环境 | 前端 | API | 数据库 |
| --- | --- | --- | --- |
| 本地开发 | `vite` 5173，代理 `/api` | `nest start --watch` 3000 | docker MySQL 8（或 `DB_ENABLED=false`） |
| 测试 | Nginx 静态 | 单实例容器 | 独立 MySQL 实例 |
| 生产 | Nginx 静态 + CDN（可选） | 单实例容器（V1） | MySQL 8 主从/云托管，每日备份 + binlog |

### 11.2 镜像与编排

- `Dockerfile.server`：多阶段构建，运行阶段仅装生产依赖，`node dist/main.js`。
- `Dockerfile.web`：Vite 构建后由 Nginx 托管，`/api` 反向代理到 `api:3000`，SPA 路由回退 `index.html`。
- `docker-compose.yml`：MySQL 8 + API + Web，含 MySQL 健康检查与依赖顺序。
- 构建上下文为仓库根目录：`docker build -f Dockerfile.server .`。

### 11.3 发布流程

1. CI：安装依赖 → `typecheck` → 单测 → e2e → 构建镜像并打版本标签。
2. 数据库变更由 DBA 在发布窗口执行迁移脚本（代码不自动建表/改表）。
3. 部署 API 新镜像 → 等待 `/api/health/ready` 通过 → 部署前端静态资源。
4. 验证：健康检查、登录、核心链路冒烟。
5. 回滚：回退镜像标签；数据库迁移必须向后兼容（先加列后切流量，删列延后一个版本）。

### 11.4 生产注意事项

- 必须覆盖：`JWT_SECRET`、数据库账号密码、`CORS_ORIGINS`、`NODE_ENV=production`。
- HTTPS 在网关/负载均衡终止；容器内只暴露 HTTP。
- MySQL 与应用同时区（`Asia/Shanghai`）；开启慢查询日志。
- 备份：每日全量 + binlog；恢复演练每季度一次。
- V1 单实例：定时任务与 API 同进程；扩容前先拆分任务执行者。

---

## 12. 前端约定

- **路由**：`/login` 公开；`/dashboard`、`/schedule`、`/orders`、`/dispatch`、`/checklist`、`/reports`、`/settings` 需登录；玩家 H5 预留 `/m/*`。
- **守卫**：未登录跳 `/login?redirect=...`；已登录但无用户信息时先 `GET /auth/me`，失败则清理并跳登录。
- **状态**：只有 `auth` 进 Pinia；页面数据与筛选条件用局部 `ref/reactive`，跨页共享需求出现后再抽 store。
- **请求**：所有接口调用集中在 `src/api/<domain>.ts`，返回已拆包的业务数据；页面不直接使用 axios。
- **类型**：接口出入参定义在 `src/types/api.ts`（业务阶段按域拆分），与后端 DTO 字段同名；金额字段注明「分」。
- **样式**：设计令牌来自 `src/styles/tokens.css`（主色 `#0f766e`、13px 基线、8px 圆角、紧凑间距）；Element Plus 主题在 `src/styles/index.css` 通过 CSS 变量映射；页面样式使用 `<style scoped>`，不写全局选择器。
- **布局**：沿用原型的顶栏 52px + 侧栏 200px；900px 以下侧栏转为横向导航；玩家 H5 按 375px 优先适配。
- **交互**：提交按钮 loading + 防重复；错误提示说明原因与下一步；空态给出可执行动作。
- **埋点**：业务阶段统一 `src/utils/track.ts`，按 PRD 9.2 上报；不采集手机号等个人信息。

---

## 13. 安全与合规

| 项 | V1 措施 |
| --- | --- |
| 传输 | 生产强制 HTTPS；HSTS 由网关配置 |
| 认证 | JWT 短有效期；密钥不入库不入仓；生产密钥定期轮换 |
| 授权 | 三层校验；门店与本人数据范围在 service 兜底 |
| 输入 | DTO 白名单校验（`whitelist: true`），未知字段丢弃；SQL 由 ORM 参数化 |
| 输出 | 手机号脱敏；错误不暴露堆栈与 SQL |
| 审计 | 改价、取消、退款、改签、手动放行、派单变更写 `AuditLog` |
| 合规 | 适龄提示、未成年人日期规则提示需勾选并留痕（PRD R17）；不做身份证/人脸核验 |
| 支付 | 回调验签、金额二次校验、幂等处理（业务阶段实现） |
| 上传 | 对象存储预签名直传，限制类型/大小；图片 URL 记录，服务端不落二进制 |
| 日志 | 禁止写入个人信息、Token、支付凭据 |

**已知取舍**：V1 Token 存 `localStorage`，存在 XSS 读取风险；当前为登录后内部 SaaS，配合严格 CSP 与依赖审计可接受。若后续开放更多第三方脚本，迁移到 HttpOnly Cookie + CSRF Token。

---

## 14. 本轮交付与后续依赖

### 14.1 已交付骨架

| 项 | 位置 | 状态 |
| --- | --- | --- |
| Monorepo 与统一脚本 | 根 `package.json` | 完成 |
| 环境变量模板与校验 | `apps/server/.env.example`、`config/env.validation.ts` | 完成 |
| 统一响应 / 异常 / traceId | `apps/server/src/common/**` | 完成 |
| JWT 登录占位与 `/auth/me` | `apps/server/src/auth/**` | 完成 |
| 角色守卫与 `@Public`/`@Roles` | `apps/server/src/common/guards/**` | 完成 |
| 健康检查 | `/api/health`、`/api/health/ready` | 完成 |
| MySQL 连接配置（无业务表） | `apps/server/src/database/**` | 完成 |
| 前端登录、布局、路由守卫、HTTP 封装 | `apps/web/src/**` | 完成 |
| 设计令牌与 Element Plus 主题 | `apps/web/src/styles/**` | 完成 |
| 测试与构建 | Jest / Supertest / Vitest / Vite build | 完成 |
| 容器化与 Nginx | `Dockerfile.*`、`deploy/nginx.conf`、`docker-compose.yml` | 完成（未在本机验证，环境无 Docker） |

### 14.2 后续实现所需运行时依赖

| 依赖 | 用途 | 时点 |
| --- | --- | --- |
| Node.js 22 LTS、npm 10 | 运行与构建 | 现在 |
| MySQL 8.0（`utf8mb4`，`Asia/Shanghai`） | 业务数据 | 现在 |
| Docker 24+ / Compose v2 | 本地数据库与部署（可选） | 现在 |
| Nginx 1.27 | 静态托管与反向代理 | 部署 |
| 微信支付商户号 + API v3 证书 | 定金支付、原路退款 | 订单阶段 |
| 微信公众号 AppID/Secret | H5 授权登录、模板消息 | 登录阶段 |
| 短信服务商账号 | 验证码登录 | 登录阶段 |
| 对象存储（OSS/COS/S3）+ CDN | 主题封面、检查项照片 | 配置/检查阶段 |
| Redis 6+（V1.5） | 登录限流、幂等、分布式锁 | V1.5 |

**业务阶段计划新增的 npm 依赖**：`@nestjs/schedule`（定时任务）、`@nestjs/throttler`（限流）、`qrcode`（核销码）、`dayjs`（时区处理）、`exceljs`（Excel 导入模板）、微信支付官方 SDK（或自封装 v3 签名）。引入前需评审体积与维护状态。

---

## 15. 风险与待确认

| 风险 / 待确认 | 影响 | 处理 |
| --- | --- | --- |
| DBA 表结构与本文约定不一致（主键、金额单位、枚举） | 返工实体与接口 | 业务开发前对齐一版字段清单；以 DBA DDL 为准，接口层保持字符串 ID 与「分」 |
| 支付资质、退款时效未落定 | 订单闭环阻塞 | 先做线下支付/模拟支付开关，支付渠道并行推进 |
| 定时任务单实例假设 | 扩容后重复执行 | 扩容前引入分布式锁或独立任务进程 |
| 登录方式未定（短信 / 微信） | 账号体系与权限来源 | 保持 JWT 契约，替换 `AuthService.login` 即可 |
| Token 存 localStorage | XSS 风险 | 启用 CSP、依赖审计；必要时迁移 HttpOnly Cookie |
| 排期看板 560 块性能 | 首屏超 2s | 按天懒加载 + 虚拟滚动 + 周视图聚合接口 |
| Element Plus 主题覆盖不完整 | 视觉不一致 | 以设计令牌为准，逐页验收；必要时补组件级样式 |
| 多店隔离仅靠 service 校验 | 越权风险 | 统一 `assertShopAccess`，e2e 增加越权用例 |

---

## 16. 变更记录

| 版本 | 日期 | 变更 |
| --- | --- | --- |
| v1.0 | 2026-12-14 | 首版：选型、工程结构、接口规范、认证权限、错误处理、配置、日志、数据库访问、测试、部署与安全约定；落地前后端骨架 |
