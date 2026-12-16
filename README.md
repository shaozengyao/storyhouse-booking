# StoryHouse Booking · 多应用 V2

让每一场戏都排得明白 —— 沉浸式场馆的档期预约与协作平台。

当前为 **多应用 V2 MVP**：门店协作端（PC Web · 暗夜主题）+ 玩家端（微信小程序 · uni-app）+ API 业务中台。
门店七页（今日/排期/订单/派单/现场/数据/设置）与小程序全流程（主题/选场/下单支付 mock/订单详情/核销/分享卡/AI 定妆照/我的）已可走通。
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

# 2. 初始化数据库（V1 schema 由 DBA 维护）
mysql -uroot -p < /path/to/schema.sql

# 2.1 应用 DBA V2.0 增量迁移（可重复执行，含回滚脚本）
#     db-v2 全量脚本由 DBA 提供；本仓库仅带 B0 通知增量补丁
mysql -uroot -p < /path/to/db-v2/migration.sql
mysql -uroot -p < /path/to/db-v2/seed.sql
# 需要回滚时：mysql -uroot -p < /path/to/db-v2/rollback.sql

# 2.2 应用 B0 增量：通知 MOCK_SENT/provider（可重复执行）
mysql -uroot -p storyhouse < db-v2/migration-b0-notification.sql
# 回滚：mysql -uroot -p storyhouse < db-v2/rollback-b0-notification.sql
#
# 2.3 应用 B2-1 增量：员工自助 3 表 + 补列 + 收入视图 + 冲突挂起/缺卡/平台工单（可重复执行）
mysql -uroot -p storyhouse < db-v2/migration-b2-1-staff.sql
mysql -uroot -p storyhouse < db-v2/migration-b2-1-fix.sql
# 回滚（先 fix 后 staff；存在 STAFF 门店成员时脚本会先中止并提示，不会半回滚）
# mysql -uroot -p storyhouse < db-v2/rollback-b2-1-fix.sql
# mysql -uroot -p storyhouse < db-v2/rollback-b2-1-staff.sql
#
# 2.4 应用 B2.5 块③增量：玩家增长、口碑与上架合规（可重复执行）
mysql -uroot -p storyhouse < db-v2/migration-b25-block3.sql
# 回滚：mysql -uroot -p storyhouse < db-v2/rollback-b25-block3.sql
#
# 2.5 应用 B2.5 块④增量：主题审核人 + 素材/场地主题软删（可重复执行）
mysql -uroot -p storyhouse < db-v2/migration-b25-block4.sql
mysql -uroot -p storyhouse < db-v2/migration-b25-block4-soft-delete.sql
# 回滚（逆序）：rollback-b25-block4-soft-delete.sql → rollback-b25-block4.sql
#
# 2.6 应用 NPC 工作台 P0 增量：call time/妆造/收工/费用快照 + task_time_log + staff_shift_request（可重复执行）
mysql -uroot -p storyhouse < db-v2/migration-npc-p0.sql
# 回滚：mysql -uroot -p storyhouse < db-v2/rollback-npc-p0.sql
#
# 2.7 应用 B2.7-1 加购增量：加购 SKU/资源位/容量计数/订单加购项/加购收款关联 + booking_order.addon_amount
mysql -uroot -p storyhouse < db-v2/migration-b27-addon.sql
# 回滚：mysql -uroot -p storyhouse < db-v2/rollback-b27-addon.sql
#      （回滚会先把 v_finance_daily 还原为「应收只算票款」口径，再删列与表）
#
# 说明：完成 2 → 2.1 → 2.2 → 2.3 → 2.4 → 2.5 → 2.6 → 2.7 → 5（npm run seed）即为完整初始化顺序。
#      步骤 3 的授权脚本必须在 2.3 / 2.7 之后执行：缺表时它会先中止（不做任何授权），
#      避免 MySQL 因 1146 中断而只授了一半表（历史上出现过 B2-1 五表零授权 → 1142）。
#      授权脚本末尾自带自检 SQL（含 B2.7-1 六表 SELECT/INSERT/UPDATE 齐全、无 DELETE），返回 0 行才表示权限齐全。
#      seed 会把演示主题直接写为 主题 1/2 = APPROVED、主题 3 = PENDING（未审核拦截用）。

# 3. 创建应用账号（最小权限；替换 __APP_DB_PASSWORD__ 为强口令后执行）
#    ├─ 生产网段：脚本内 host 为 '10.20.%'，按实际网段调整后再执行
#    ├─ 仅为 SELECT/INSERT/UPDATE，无 DELETE/DDL；登录需要 user_account 的 UPDATE（last_login_at）
#    └─ 执行后把 apps/api/.env 配成 DB_USERNAME=sh_app / DB_PASSWORD=<同一强口令>
mysql -uroot -p < deploy/sql/least-privilege-grants.sql

# 4. 环境变量
cp apps/api/.env.example apps/api/.env
cp apps/store/.env.example apps/store/.env
cp apps/mini/.env.example apps/mini/.env

# 5. 种子数据（双门禁：非生产 + 显式 ALLOW_DEMO_SEED=1；存量真实库拒绝执行）
#    必须用 DBA/owner 账号执行：seed 会 DELETE 旧演示行，sh_app 无 DELETE 权限
ALLOW_DEMO_SEED=1 DB_USERNAME=storyhouse DB_PASSWORD=storyhouse npm run seed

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

### 门店 / 主题级 AI 开关（D-25）

- 门店开关存 `shop_app_config`（`app_code='STORE'`）的 `config.aiEnabled`，缺省视为开启；
- 主题开关存 `theme.ai_enabled`，缺省视为开启；
- 门店端「设置 · 主题」可读写，`GET/POST /api/ai/settings`（店长写、前台只读）；
- 关闭后：小程序主题页/下单页不展示 AI 入口、AI 页直接返回无空态；`POST /api/ai/*` 一律 422。

### 配额与通知

- 配额缺失时首次调用自动开户：`AI_QUOTA_TEXT_LIMIT`（默认 200）/ `AI_QUOTA_IMAGE_LIMIT`（默认 60）。
- 通知落 `notification_record`，`scene_code` 使用 PRD 场景码：N-02 拼场差人、N-03 拼场截止、N-04 成局、N-05 开场提醒、N-06 流局退款、N-07 退款结果、N-11 派单；成局/流局/提醒/退款结果补站内 + 短信兜底。
- mock 通道只写 `status=MOCK_SENT` + `provider=MOCK`，绝不写 `SENT`；真实渠道有回执后才允许 `SENT`。
- 退款 worker 默认关闭（`REFUND_WORKER_ENABLED=false`），审批角色由 `REFUND_APPROVER_ROLE` 配置（默认 `SHOP_MANAGER`）；关闭时靠 `refundBacklog` 日志监控滞留 `REFUNDING` 人工兜底。

### 命名空间（V1 约定）

- V1 只暴露 `/api/tasks`、`/api/store/tasks`；`/api/staff/tasks` 默认 404（`40400`）。
- 员工助手联调时设置 `V1_STAFF_NAMESPACE_ENABLED=true` 再启动。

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
| `ALLOW_DEMO_SEED=1 npm run seed` | 写入 / 重置演示数据（必须 owner 账号，存量真实库会拒绝） |

e2e 建议直接用最小权限账号验证运行时，清理数据走 owner 连接：

```bash
DB_USERNAME=sh_app DB_PASSWORD='<强口令>' \
DB_ADMIN_USERNAME=storyhouse DB_ADMIN_PASSWORD=storyhouse \
npm run test:e2e
```

- 运行时账号缺任一权限会直接报 1142，勿用 owner 账号跑 e2e 掩盖。
- `DB_ADMIN_*` 仅供测试清理/造数，不写入应用运行配置。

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

- 表结构、索引、视图与字段约束以 DBA 的 `schema.sql` 与 `db-v2/migration.sql` 为准，应用 `synchronize=false`。
- 数据访问通过 `DatabaseService` 参数化 SQL；金额整数分；时间 `Asia/Shanghai`。
- 幂等：创建订单支持 `Idempotency-Key`；支付回调按 `out_trade_no` 幂等；迁移脚本重复执行与回滚已本地验证。
- V2.0 已接入的增量表/字段：`wx_user`、`booking_order.wx_user_id/channel=MINI/source_channel/share_link_id`、`slot.mini_visible`、`checkin_code`/`checkin_record`、`share_link`、`ai_request_log`/`ai_asset`。其余租户、平台、巡检、导入等表只建表不开放功能。
- **MySQL 8 认证**：应用账号默认 `caching_sha2_password`，API 连接已开启 `allowPublicKeyRetrieval=true`（`database.module.ts`），避免首连 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`。若改用 `mysql_native_password`，直接在 `deploy/sql/least-privilege-grants.sql` 的 `CREATE USER` 上加 `IDENTIFIED WITH mysql_native_password BY ...`，二选一，不要同时依赖两边。
- **无 DELETE 的写路径**：`theme_asset`、`room_theme` 的替换式写入使用 `deleted_at` 软删（`db-v2/migration-b25-block4-soft-delete.sql`），读取统一过滤 `deleted_at IS NULL`；因此 `sh_app` 对这两张表仍只授予 `SELECT, INSERT, UPDATE`。新增替换逻辑时不要引入 `DELETE`，`apps/api/src/config/least-privilege.spec.ts` 会拦截运行时代码中的 `DELETE FROM`。

## 测试

```bash
npm run typecheck
npm test
npm run test:e2e     # 需先执行 migration-b0-notification.sql、migration-b25-block4*.sql 与 ALLOW_DEMO_SEED=1 npm run seed
npm run build
npm run build:mini
```

e2e 覆盖：登录 / 越权 / 账号冲突 / 非法 ID → 建场发布 → 派单接单 → 支付超时拒绝 → 下单与合规勾选 → 模拟支付 → 拼场流局退款 → DM 范围与金额脱敏 → 检查与开场时间守卫 → 核销 → 看板 → AI mock 定妆照/分享卡。

## 已知边界

- 微信登录、微信支付、订阅消息、短信、真实 AI 均未接入；密钥与开关只走 env。
- 门店端暗夜已覆盖今日/排期/订单/派单/现场/数据/设置七页与抽屉、弹窗、状态标签；`/m` 旧玩家页为 V1 兜底，未纳入暗夜走查。
- 玩家 `/m` 为 V1 迁移期兜底，V2 以小程序为准。
- 小程序「保存海报 / 分享到微信 / 真实核销扫码」均为演示占位；核销码为真实落库的 6 位码。
- 小程序发布需在微信开发者工具导入 `apps/mini/dist/build/mp-weixin` 并配置真实 appid 与合法域名。
- 调度为单实例进程内 30 秒兜底，扩容前需外置任务队列。
