# storyhouse-booking

让每一场戏都排得明白 —— 沉浸式场馆的档期预约与协作平台。

当前为 **V1 MVP**：门店端（工作台 / 排期 / 订单与拼场 / 派单 / 现场检查 / 数据看板 / 配置）+ 玩家 H5（主题 / 选场 / 拼场与包场下单 / 订单与核销码 / 我的订单），后端按 DBA 的 `schema.sql` 落库，支付与退款为模拟流程。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | Vue 3 + TypeScript + Element Plus + Vite + Pinia + Vue Router |
| 后端 | Node.js + NestJS 11 + TypeScript + TypeORM |
| 数据库 | MySQL 8（`utf8mb4`，时区 `+08:00`） |
| 测试 | Jest + Supertest（后端）/ Vitest（前端） |

接口仅使用 `GET` / `POST`，统一响应 `{ code, message, data, traceId }`；金额统一为整数分。

## 目录结构

```text
storyhouse-booking/
├── apps/
│   ├── server/                     # NestJS API
│   │   ├── src/
│   │   │   ├── auth/               # 验证码登录占位、JWT、当前用户
│   │   │   ├── common/             # 响应/异常/traceId/守卫/审计/门店数据范围
│   │   │   ├── config/             # 配置加载与环境变量校验
│   │   │   ├── database/           # TypeORM 连接 + 参数化 SQL 访问层
│   │   │   ├── health/             # 健康检查
│   │   │   ├── modules/
│   │   │   │   ├── shops/          # 门店、主题、场地、人员、规则配置
│   │   │   │   ├── slots/          # 场次、发布、开场、复位、派单、放行/解散
│   │   │   │   ├── orders/         # 订单、改签、核销、退款
│   │   │   │   ├── payments/       # 模拟支付（prepay + callback）
│   │   │   │   ├── tasks/          # NPC / DM 任务接单、拒单、签到
│   │   │   │   ├── checklists/     # 开场 / 复位检查清单
│   │   │   │   ├── reports/        # 工作台与数据看板
│   │   │   │   ├── public/         # 玩家公开接口与埋点
│   │   │   │   └── ai/             # AI 入口占位（501）
│   │   │   └── scripts/seed.ts     # 最小种子数据
│   │   └── test/                   # e2e（依赖本地 MySQL + 种子数据）
│   └── web/                        # Vue 3：门店端 + 玩家 H5（/m）
│       └── src/
│           ├── api/                # HTTP 封装与按域拆分的接口模块
│           ├── layouts/            # StoreLayout（门店端）/ MobileLayout（玩家端）
│           ├── router/             # 路由与登录/玩家守卫
│           ├── stores/             # Pinia（auth、shop）
│           ├── styles/             # 设计令牌与 Element Plus 主题
│           ├── types/              # 接口类型与领域模型
│           ├── utils/              # 金额、时间、状态字典
│           └── views/              # 门店端页面 + views/mobile 玩家页面
├── docs/tech-architecture.md       # 技术架构文档
├── deploy/nginx.conf
├── Dockerfile.server / Dockerfile.web / docker-compose.yml
└── package.json（npm workspaces + 统一脚本）
```

## 快速开始

要求 Node.js >= 20.11（推荐 22）、npm >= 10、本地 MySQL 8。

```bash
# 1. 安装依赖
npm install

# 2. 初始化数据库（schema.sql 由 DBA 维护）
mysql -uroot -p < /path/to/schema.sql

# 3. 创建应用账号
mysql -uroot -p -e "
CREATE USER IF NOT EXISTS 'storyhouse'@'%' IDENTIFIED BY 'storyhouse';
GRANT ALL PRIVILEGES ON storyhouse.* TO 'storyhouse'@'%';
FLUSH PRIVILEGES;"

# 4. 后端环境变量
cp apps/server/.env.example apps/server/.env
#    默认 DB_ENABLED=true、DB_USERNAME=storyhouse、DB_PASSWORD=storyhouse

# 5. 写入最小种子数据（可重复执行，会重置演示场次）
npm run seed -w @storyhouse/server

# 6. 启动前后端
npm run dev
# 门店端  http://localhost:5173
# 玩家端  http://localhost:5173/m
# 后端    http://localhost:3000/api
```

### 演示账号

验证码固定为 `123456`（`AUTH_MOCK_CODE`）。

| 账号 | 手机号 | 角色 | 说明 |
| --- | --- | --- | --- |
| 演示店长 | 13800000000 | SHOP_MANAGER | 全部门店端权限，可改规则、放行、退款 |
| 前台小周 | 13800000002 | FRONT_DESK | 订单核销、派单、取消 |
| DM 阿杰 | 13800000003 | DM | 任务接单 / 拒单 / 签到 |
| NPC 小雨 | 13800000004 | NPC | 任务接单 / 签到 |
| 玩家 | 13900000001 | PLAYER | 玩家 H5，手机号首次登录自动建档 |

登录页可切换「门店员工 / 玩家」，并一键填入演示手机号。

### V1 功能范围

**门店端**

- 工作台：今日场次、订单、上座率、营收、待处理事项、AI 入口占位。
- 排期看板：房间 × 时间轴、新建 / 发布场次、场次抽屉（订单 / 人员 / 检查 / 日志）。
- 订单与拼场：订单池、核销、取消、改签、退款、差 1 人放行、解散退款。
- NPC 派单：人员需求覆盖、候选人与冲突校验、接单 / 拒单 / 签到。
- 现场检查：开场与复位清单、必检项守卫开场、进度留痕。
- 数据看板：上座率、空场率、拼场成功率、主题排行、渠道占比。
- 基础配置：主题 / 场地 / 人员只读，规则参数可改（仅店长）。

**玩家 H5（/m）**

- 主题列表与详情（时长、人数、适龄提示、角色配置、备案状态）。
- 按日期选场，拼场 / 包场二选一；实时余位与成局进度。
- 提交订单 → 模拟支付定金 → 订单详情（核销码、拼场进度、取消、改签）。
- 我的订单。

**支付 / 退款 / AI**

- 支付为模拟：`POST /api/payments/prepay` 返回模拟参数，`POST /api/payments/callback` 模拟回调并流转订单与场次状态。
- 超时与流局：`PENDING_PAY` 超过 `pay_expire_at` 自动关单并释放名额（回调同样校验，超时不再成局）；拼场到 `group_deadline` 仍未成局自动流局，已付订单转 `REFUNDING` 并生成退款单。查询与支付会惰性触发清理，服务端另有 30 秒定时兜底。
- 退款为线下流程模拟：取消后生成 `refund_record`，店长 / 财务点击退款即标记成功。
- AI 仅提供入口与埋点：`GET /api/ai/feature-flags` 返回关闭状态，`POST /api/ai/tryon-tasks` 返回 `50100`。

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 同时启动 API 与 Web |
| `npm run dev:server` / `npm run dev:web` | 单独启动 |
| `npm run build` | 构建后端与前端 |
| `npm run typecheck` | 前后端 TypeScript 检查 |
| `npm test` | 后端单测 + 前端单测 |
| `npm run test:e2e` | 后端 e2e（需本地 MySQL 已执行 schema.sql 与种子数据） |
| `npm run seed -w @storyhouse/server` | 写入 / 重置演示数据 |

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
| `DB_ENABLED` | `true` | `false` 时跳过数据库连接（仅健康检查可用的降级模式） |
| `DB_*` | 见示例 | MySQL 连接信息 |
| `VITE_API_BASE_URL` | `/api` | 前端接口基地址 |

## 数据库约定

- 表结构、索引、视图与字段约束以数据库管理员提供的 `schema.sql` 为准，应用侧 `synchronize` 恒为 `false`。
- 数据访问通过 `DatabaseService` 使用参数化 SQL；事务用于「扣减名额 + 建订单」「退款 + 释放名额」等组合操作。
- 金额字段为整数分；时间字段为 `Asia/Shanghai` 本地时间，接口输出 `+08:00` 的 ISO 8601。
- 幂等：创建订单支持 `Idempotency-Key` 请求头（同时兼容 body 的 `idempotencyKey`）；支付回调按 `out_trade_no` 幂等。

## 测试与验证

```bash
npm run typecheck
npm test
npm run test:e2e        # 需先执行 seed
npm run build
```

e2e 覆盖：登录 / 越权 / 员工账号冲突 / 非法 ID → 建场 → 发布 → 派单 → 接单 → 支付超时回调拒绝 → 玩家下单（含合规勾选与幂等）→ 模拟支付 → 拼场到期自动流局退款 → DM 订单范围与金额脱敏 → 检查守卫 → 开场时间守卫 → 开场 → 核销 → 看板。

## 部署

```bash
docker compose up -d --build
# Web  http://localhost:8080
# API  http://localhost:3000/api
```

生产需覆盖 `JWT_SECRET`、数据库账号密码与 `CORS_ORIGINS`，并在网关启用 HTTPS。详见 [docs/tech-architecture.md](docs/tech-architecture.md)。

## V1 已知边界

- 登录为占位实现（固定验证码 + 数据库账号），未接入短信 / 微信授权；替换点集中在 `AuthService.login`。
- 支付、退款为模拟流程，未对接微信支付与真实退款通道。
- AI 试装 / 剧本推荐仅占位与埋点（埋点落结构化日志）。
- 主题、场地、人员的在线新增 / 编辑未开放，V1 通过种子数据维护；规则参数可在线修改。
- 定时任务为单实例进程内 30 秒兜底 + 查询/支付惰性回收；扩容前需外置为独立调度任务。
- 开场时间为「开场前 30 分钟」硬校验；确需提前开场仅店长可手动放行，且必须填写原因并写入审计日志。
- DM / NPC 的订单可见范围收敛为本人任务相关场次，且不返回订单金额（`amountVisible=false`）；手机号按角色脱敏。
