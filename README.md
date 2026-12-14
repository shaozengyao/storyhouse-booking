# storyhouse-booking

让每一场戏都排得明白 —— 沉浸式场馆的档期预约与协作平台。

当前处于 **V1 技术搭建阶段**：已完成前后端工程骨架、统一接口规范、登录占位与健康检查；业务功能与数据库表结构尚未实现（DDL 由数据库管理员维护）。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | Vue 3 + TypeScript + Element Plus + Vite + Pinia + Vue Router |
| 后端 | Node.js + NestJS 11 + TypeScript + TypeORM |
| 数据库 | MySQL 8（`utf8mb4`，时区 `+08:00`） |
| 测试 | Jest + Supertest（后端）/ Vitest（前端） |

接口仅使用 `GET` / `POST`，统一响应 `{ code, message, data, traceId }`。

## 目录结构

```text
storyhouse-booking/
├── apps/
│   ├── server/                 # NestJS API
│   │   ├── src/
│   │   │   ├── auth/           # 登录占位、JWT、当前用户
│   │   │   ├── common/         # 响应/异常/traceId/守卫/装饰器
│   │   │   ├── config/         # 配置加载与环境变量校验
│   │   │   ├── database/       # TypeORM 连接（不建业务表）
│   │   │   ├── health/         # 健康检查
│   │   │   ├── app.module.ts
│   │   │   └── main.ts
│   │   └── test/               # e2e 测试
│   └── web/                    # Vue 3 门店端 + 玩家 H5（路由预留 /m）
│       └── src/
│           ├── api/            # HTTP 封装与接口模块
│           ├── layouts/        # 门店端布局
│           ├── router/         # 路由与登录守卫
│           ├── stores/         # Pinia（auth）
│           ├── styles/         # 设计令牌与 Element Plus 主题
│           ├── types/          # 接口类型
│           └── views/          # 登录、工作台、占位页
├── deploy/nginx.conf           # Web 镜像用 Nginx 配置
├── docs/tech-architecture.md   # 技术架构文档
├── Dockerfile.server
├── Dockerfile.web
└── docker-compose.yml
```

## 快速开始

要求 Node.js >= 20.11（推荐 22），npm >= 10。

```bash
# 1. 安装依赖（npm workspaces）
npm install

# 2. 配置后端环境变量
cp apps/server/.env.example apps/server/.env
#    本地没有 MySQL 时，将 apps/server/.env 中 DB_ENABLED 改为 false

# 3. 同时启动前后端
npm run dev
# 前端 http://localhost:5173
# 后端 http://localhost:3000/api
```

也可以分别启动：

```bash
npm run dev:server   # 后端（watch）
npm run dev:web      # 前端
```

### 登录（占位）

- 手机号：任意合法 11 位手机号（默认预填 `13800000000`）
- 验证码：`123456`（由 `AUTH_MOCK_CODE` 配置）
- 登录后签发 JWT，返回演示店长账号；正式短信/微信登录在业务阶段接入

### 验证接口

```bash
# 健康检查
curl http://127.0.0.1:3000/api/health

# 登录
curl -X POST http://127.0.0.1:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"phone":"13800000000","code":"123456"}'

# 当前用户（替换 <token>）
curl http://127.0.0.1:3000/api/auth/me -H 'Authorization: Bearer <token>'
```

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 同时启动 API 与 Web |
| `npm run dev:server` / `npm run dev:web` | 单独启动 |
| `npm run build` | 构建后端与前端 |
| `npm run typecheck` | 前后端 TypeScript 检查 |
| `npm test` | 后端单测 + 前端单测 |
| `npm run test:e2e` | 后端 e2e（自动关闭数据库连接） |

## 环境变量

后端变量见 [apps/server/.env.example](apps/server/.env.example)，前端见 [apps/web/.env.example](apps/web/.env.example)。关键项：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | API 端口 |
| `API_PREFIX` | `api` | 全局路由前缀 |
| `CORS_ORIGINS` | `http://localhost:5173` | 允许来源，逗号分隔 |
| `JWT_SECRET` | 开发默认值 | **生产必须替换**，长度 >= 32 |
| `JWT_EXPIRES_IN` | `7200` | Token 有效期（秒） |
| `AUTH_MOCK_CODE` | `123456` | 登录占位验证码 |
| `DB_ENABLED` | `true` | `false` 时跳过数据库连接（本地联调/CI） |
| `DB_*` | 见示例 | MySQL 连接信息 |
| `VITE_API_BASE_URL` | `/api` | 前端接口基地址 |

## 数据库约定

- 连接层使用 TypeORM，`synchronize` 恒为 `false`，禁止自动改表。
- 本仓库不包含业务实体与 DDL；表结构、索引、迁移脚本由数据库管理员提供。
- 业务模块通过 `TypeOrmModule.forFeature` 注册实体，仓库层只做数据访问。

## 部署

```bash
# MySQL + API + Web（Nginx）
docker compose up -d --build

# Web     http://localhost:8080
# API     http://localhost:3000/api
```

生产环境需覆盖 `JWT_SECRET`、数据库账号密码与 `CORS_ORIGINS`，并在网关层启用 HTTPS。详见 `docs/tech-architecture.md`。

## 当前边界

- 不包含业务功能实现（排期、订单、派单、检查、报表）。
- 不提交任何数据库表结构或种子数据。
- 登录为占位实现，未接入短信/微信与真实账号体系。
