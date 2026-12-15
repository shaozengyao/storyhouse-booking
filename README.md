# StoryHouse Booking · 多应用 V2

让每一场戏都排得明白 —— 沉浸式场馆的档期预约与协作平台。

当前为 **多应用 V2 骨架**：门店协作端（PC Web · 暗夜主题）+ 玩家端（微信小程序 · uni-app）+ API 业务中台。
V1 MVP 基线保留在 `feature/v1-baseline`（commit `98d6bd4`）。

## 应用与共享包

| 应用/包 | 目录 | 说明 |
| --- | --- | --- |
| API | `apps/api` | NestJS 11 + TypeScript + MySQL 8；认证、场次、订单、支付、AI、通知、调度 |
| 门店协作端 | `apps/store` | Vue 3 + Element Plus + Vite；暗夜主题，PC 端 |
| 玩家小程序 | `apps/mini` | uni-app + Vue 3 + TS（按 PRD §2.8，未选 Taro） |
| 共享类型 | `packages/types` | 领域类型、API 信封、AI 契约 |
| 共享 API client | `packages/api-client` | transport 可注入（axios / uni.request） |
| 设计令牌 | `packages/design-tokens` | 暗夜色板、动效、圆角、玩家订单 7 态 |

详细方案见 [docs/v2-multi-app-plan.md](docs/v2-multi-app-plan.md)。

## 快速开始

要求 Node.js >= 20.11、npm >= 10、本地 MySQL 8。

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

# 4. 环境变量
cp apps/api/.env.example apps/api/.env
cp apps/store/.env.example apps/store/.env
cp apps/mini/.env.example apps/mini/.env

# 5. 种子数据（可重复执行，会重置演示场次）
npm run seed

# 6. 启动（API + 门店端 + 小程序 H5）
npm run dev:all
```

| 端 | 地址 |
| --- | --- |
| 门店端 | http://localhost:5173/login |
| 小程序 H5 预览 | http://localhost:5174 |
| API | http://localhost:3000/api/health |

只启动部分：

```bash
npm run dev:api
npm run dev:store
npm run dev:mini
```

## 演示账号

验证码固定 `123456`（`AUTH_MOCK_CODE`）。

| 账号 | 手机号 | 角色 | 说明 |
| --- | --- | --- | --- |
| 演示店长 | 13800000000 | SHOP_MANAGER | 全部门店端权限 |
| 前台小周 | 13800000002 | FRONT_DESK | 订单核销、派单、取消 |
| DM 阿杰 | 13800000003 | DM | 任务接单 / 签到，仅看本人任务订单 |
| NPC 小雨 | 13800000004 | NPC | 任务接单 / 签到 |
| 玩家小满 | 13900000001 | PLAYER | 小程序 / 玩家 H5，首次登录自动建档 |

小程序登录为微信占位：`POST /api/mini/auth/login` 默认复用 `13900000001`，后续替换 code2session。

## AI 配置（V2 默认 mock）

```bash
AI_PROVIDER=mock
AI_FEATURE_FLAGS=AI-01,AI-03,AI-07,AI-08
AI_MOCK_DELAY_MS=120
AI_MOCK_FAIL_RATE=0
AI_MODEL=gpt-4o-mini
AI_BASE_URL=
AI_API_KEY=
```

- `AI-01` 定妆照、`AI-03` 分享卡、`AI-07` 物料、`AI-08` 合规检查。
- mock 返回内联 SVG 占位图与结构化结果，不产生外呼与费用。
- 切真实模型只改 `AI_PROVIDER` / `AI_BASE_URL` / `AI_API_KEY`；适配器未配置时接口返回 `50100`，不误调用。
- 关闭能力后 `feature-flags.entries` 为 false，前端隐藏入口；AI 失败不影响下单与履约。

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev:all` | 同时启动 API / 门店端 / 小程序 H5 |
| `npm run dev` | 只启动 API + 门店端 |
| `npm run build` | 构建 API + 门店端 |
| `npm run build:mini` | 构建微信小程序（`apps/mini/dist/build/mp-weixin`） |
| `npm run typecheck` | 三端类型检查 |
| `npm test` | API 单测 + 门店端单测 |
| `npm run test:e2e` | API e2e（需 MySQL + seed） |
| `npm run seed` | 写入 / 重置演示数据 |

## 目录

```text
storyhouse-booking/
├── apps/
│   ├── api/                  # NestJS API
│   │   └── src/modules/
│   │       ├── ai/           # AI mock + provider 切换
│   │       ├── mini/         # 微信登录占位
│   │       ├── notifications # 通知边界（日志 mock）
│   │       ├── scheduler/    # 支付超时 / 拼场流局调度
│   │       └── ...           # shops/slots/orders/payments/tasks/checklists/reports/public
│   ├── store/                # 门店端（暗夜）
│   └── mini/                 # 微信小程序（uni-app）
├── packages/
│   ├── types/
│   ├── api-client/
│   └── design-tokens/
├── docs/
├── deploy/
└── package.json
```

## 数据库约定

- 表结构、索引、视图与字段约束以 DBA 的 `schema.sql` 为准，应用 `synchronize=false`。
- 数据访问通过 `DatabaseService` 参数化 SQL；金额整数分；时间 `Asia/Shanghai`。
- 幂等：创建订单支持 `Idempotency-Key`；支付回调按 `out_trade_no` 幂等。
- V2 新增 AI/分享/通知/微信字段与表的需求已列在方案文档，**未自行改库**，等 DBA 迁移。

## 测试

```bash
npm run typecheck
npm test
npm run test:e2e     # 需先 npm run seed
npm run build
npm run build:mini
```

e2e 覆盖：登录 / 越权 / 账号冲突 / 非法 ID → 建场发布 → 派单接单 → 支付超时拒绝 → 下单与合规勾选 → 模拟支付 → 拼场流局退款 → DM 范围与金额脱敏 → 检查与开场时间守卫 → 核销 → 看板 → AI mock 定妆照/分享卡。

## 已知边界

- 微信登录、微信支付、订阅消息、短信、真实 AI 均未接入；密钥与开关只走 env。
- 门店端暗夜迁移先覆盖设计令牌、布局导航与今日/排期/订单代表页，其余页面复用全局暗色补丁，仍需逐页走查。
- 玩家 `/m` 为 V1 迁移期兜底，V2 以小程序为准。
- 小程序发布需在微信开发者工具导入 `apps/mini/dist/build/mp-weixin` 并配置真实 appid 与合法域名。
- 调度为单实例进程内 30 秒兜底，扩容前需外置任务队列。
