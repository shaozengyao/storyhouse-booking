# 从零部署实测报告（storyhouse-booking @ 49782e0）

> 执行时间：2026-12-16 10:50–11:25（Asia/Shanghai）
> 目标：在干净环境按仓库 README 与共享盘 `deploy/` 文档从零部署一遍，记录卡点、缺失环境变量与初始化顺序问题。
> 边界：未改业务代码、未提交、未推送；所有写操作仅发生在本地演练环境与交付目录。

---

## 1. 结论先行

| 项 | 结论 |
|---|---|
| 能否按现有文档完成部署 | **能，但不是「照着复制命令」就能完成**：仓库缺 4 个被文档引用的关键文件，需要从共享盘补齐或手工绕过 |
| 实测部署结果 | **成功**：MySQL 8 + API + 门店端静态站 + Nginx 反代全部跑通；`/api/health`、`/api/health/ready`、登录、排期列表冒烟通过 |
| 阻断级问题 | 3 个：`schema.sql` 不在仓库、`db-v2/migration.sql|seed.sql` 不在仓库、`apps/api/Dockerfile` 不存在（现有 compose 直接引用） |
| 高危问题 | 2 个：最小权限脚本 host 写死 `10.20.%` 且漏授 22 张 V2 表；e2e 需要未文档化的 `DB_ADMIN_*` 且不加 `--forceExit` 会挂住 |
| 生产可用性 | **当前代码无法生产登录**：生产禁止 mock 验证码/微信登录，真实微信登录通道未接入（返回 `50100`）。生产部署只能验证「进程与健康检查」，不能完成业务闭环 |
| 备份恢复 | 已实测通过：全备 1s / 恢复 8s（20 万行规模），对象数 82、逐表行数指纹一致 |

---

## 2. 演练环境

| 组件 | 版本/方式 | 说明 |
|---|---|---|
| OS | Debian GNU/Linux 13 (trixie) | 干净沙箱 |
| Node / npm | v22.23.4 / 10.9.9 | 满足 `.nvmrc=22`、`engines>=20.11` |
| MySQL | 8.0.28（官方 minimal tarball，本地实例） | 字符集 `utf8mb4` / 排序 `utf8mb4_0900_ai_ci` / 时区 `+08:00` / binlog ROW |
| Nginx | 1.26.3（apt） | 静态站 + `/api` 反代，监听 8080 |
| Docker | **不可用**（无 docker 命令、无 daemon） | 因此走「宿主进程」路径，Compose 模板只能做静态审查 |
| 数据库账号 | `root`（DBA/初始化）、`sh_app`（应用） | 应用账号按最小权限脚本创建（host 改为 127.0.0.1） |

---

## 3. 实际执行步骤与耗时

| # | 步骤 | 命令（要点） | 耗时 | 结果 |
|---|---|---|---|---|
| 1 | 安装依赖 | `npm install` | 17s | 1304 包，成功 |
| 2 | 建库 + V1 结构 | `mysql < schema.sql`（取自共享盘） | 0.9s | 36 个对象（33 表 + 3 视图） |
| 3 | V2 增量迁移 | `mysql < db-v2/migration.sql`（共享盘） | 4.4s | 对象增至 82（75 表 + 7 视图），98 外键 / 279 索引 |
| 4 | V2 基础数据 | `mysql < db-v2/seed.sql`（共享盘） | 0.1s | 字典、权限、通知模板等就绪 |
| 5 | B0 增量补丁 | `mysql < db-v2/migration-b0-notification.sql` | <1s | `notification_record` 增加 `provider` / `MOCK_SENT` |
| 6 | 最小权限账号 | `least-privilege-grants.sql`（改 host 与口令后） | <1s | `sh_app` 创建成功，但 22 张 V2 表无授权 |
| 7 | 构建 API | `npm run build -w @storyhouse/api` | 6.8s | `apps/api/dist/main.js` |
| 8 | 构建门店端 | `npm run build -w @storyhouse/store` | 13.3s | `apps/store/dist`（1.9MB，主 chunk 1.15MB 告警） |
| 9 | 启动 API | `node dist/main.js`（env 注入） | 1s 就绪 | `/api/health` 200，`version=2.0.0-drill.1` |
| 10 | 种子数据 | `ALLOW_DEMO_SEED=1 npm run seed`（owner 账号） | 2s | 15 场次 / 2 订单 / 3 任务 / 1 检查表 |
| 11 | 静态发布 | 复制 `dist` 到 `/srv/store/releases/<ver>` + `current` 软链 | <1s | 原子切换可用 |
| 12 | Nginx | `nginx -t` + 启动 | 1s | `/` 200、`/login` 200（SPA 回退）、`/api/health` 200 |
| 13 | 业务冒烟 | 登录 + `/api/auth/me` + 场次列表 | <1s | 均 200 |

关键健康检查响应（实测）：

```json
{"code":0,"message":"ok","data":{"status":"ok","service":"storyhouse-booking-api","version":"2.0.0-drill.1","env":"development","uptimeSec":3,"time":"2026-12-16T03:04:10.410Z","db":{"status":"up","latencyMs":1}},"traceId":"..."}
```

生产模式（`NODE_ENV=production`）同样可启动并通过健康检查，但登录被正确拦截：

```json
{"code":50100,"message":"验证码登录尚未接入生产通道，请联系管理员"}
```

---

## 4. 卡点清单（按严重度）

### P0 阻断：仓库缺少文档引用的关键文件

| # | 问题 | 证据 | 影响 | 建议 |
|---|---|---|---|---|
| P0-1 | 仓库根目录没有 `schema.sql` | `ls schema.sql` → 不存在，但 README「快速开始 2」要求 `mysql < schema.sql` | 新环境无法建库；现有 `docker-compose.dev.yml` 还挂载了 `../../schema.sql`，容器启动即失败 | 由 DBA 把 `schema.sql` 纳入仓库（或发布制品包），并在 compose 中改为可配置路径 |
| P0-2 | `db-v2/migration.sql`、`db-v2/seed.sql`、`rollback.sql` 只在共享盘 | 仓库 `db-v2/` 仅 `migration-b0-notification.sql`、`rollback-b0-notification.sql` | 无法复现 V2 结构（82 对象），`db-restore-verify` 的期望对象数也会对不上 | 迁移包随版本入库或随发布制品分发，并在 README 标注来源与版本 |
| P0-3 | `apps/api/Dockerfile` 不存在 | 共享盘 `deploy/compose/docker-compose.dev.yml` 用 `dockerfile: apps/api/Dockerfile`；实际是根目录 `Dockerfile.server` | `docker compose up` 直接失败 | 统一为根目录 `Dockerfile.server`/`Dockerfile.web`，或补 `apps/api/Dockerfile` |
| P0-4 | 生产登录通道未实现 | `POST /api/auth/login` 在生产返回 `50100`（mock 被禁） | 生产部署无法登录，业务不可用 | 上线前完成微信 code2session 或明确「生产灰度仅内部账号」 |

### P1 高危：会导致权限错误或 CI 挂死

| # | 问题 | 证据 | 影响 | 建议 |
|---|---|---|---|---|
| P1-1 | 最小权限脚本 host 写死 `10.20.%` | `CREATE USER ... 'sh_app'@'10.20.%'` | 本机/容器网络（127.0.0.1、172.x）下应用连不上；换网段即失效 | host 参数化（`__APP_DB_HOST_PATTERN__`），部署时按实际网段渲染 |
| P1-2 | 授权清单落后于 V2 迁移，漏授 22 张表 | 实测未授权表：`settlement_record`、`payment_reconcile`、`staff_availability`、`staff_leave`、`schema_migration` 等 22 张 | 当前代码未访问这些表所以未爆 1142；一旦启用对账/排班即 500 | 用 `information_schema` 生成授权清单，或按「库级 SELECT + 表级写权限」重建 |
| P1-3 | e2e 依赖未文档化的 `DB_ADMIN_USERNAME/DB_ADMIN_PASSWORD` | 不设置时 e2e 报 `Access denied for user 'storyhouse'@'localhost'`，4 个 suite 失败 | CI/本地误判为代码坏了 | 写入 `.env.example`/CI 变量，并在 preflight 中显式传入 |
| P1-4 | e2e 不加 `--forceExit` 会挂住 | 实测 `jest --runInBand` 运行 12 分钟不退出（测试 20s 内已跑完） | CI job 超时、发布卡死 | 固定 `--forceExit` + CI 超时；根因（定时器/连接未关闭）反馈开发 |
| P1-5 | 存在与日期/种子耦合的失败用例 | `b0-ui.e2e-spec.ts:122` 创建当天 14:00 场次，与 seed 生成的当天 14:00 场次冲突（409） | e2e 门禁不稳定，换一天可能变绿/变红 | 用例改用「未来随机日期/独立房间」，或 seed 与用例使用不同门店 |
| P1-6 | e2e 基线缺少「schema 内置数据 + DBA 基础 seed」时无法运行 | 仅克隆结构库时 `npm run seed` 报 `fk_slot_room`/`fk_rp_role` 外键失败；必须 schema.sql → 迁移 → db-v2/seed.sql → 演示 seed | e2e 无法在干净环境复现 | preflight 已支持 `SCHEMA_SQL`/`DB_BASE_SEED_SQL` 并自动重放迁移；迁移文件需按 `10-`/`20-` 前缀排序 |

### P2 中危：文档与代码漂移，配了不生效

| # | 问题 | 证据 | 影响 | 建议 |
|---|---|---|---|---|
| P2-1 | 变量名漂移 | 共享盘 `02` 文档用 `WX_MINI_APPID`、`PAY_MOCK_ALLOWED`、`RELEASE_VERSION`、`LOG_FORMAT`、`TRUST_PROXY`、`DB_SSL`、`OSS_*`、`SMS_*`；代码 Joi 用 `WECHAT_APPID`、`APP_VERSION`，其余不存在 | Joi `allowUnknown: true` 静默忽略 → 以为配了，实际不生效 | 以 `env.validation.ts` 为唯一契约；本次交付的 `check-env.sh` 会打印「未被 Joi 消费」的变量 |
| P2-2 | 健康检查版本号变量缺失 | `.env.example` 无 `APP_VERSION`，`configuration.ts` 默认 `0.1.0` | 线上无法通过 `/api/health` 核对版本 | 模板已补 `APP_VERSION=<semver>-<sha7>` |
| P2-3 | 门店端不生成 `version.json` | `grep -r version.json apps` 无结果，但 runbook 要求 `curl /version.json` 核对 | 发布后版本核对 404 | 在构建或发布脚本生成（本次 `release.sh` 已生成） |
| P2-4 | 旧 `db-restore-verify.sh` 写死 36 个对象 | 脚本 `EXPECTED_OBJECTS=36`，V2 后实际 82 | 恢复校验必然失败 | 改为与源库对比（本次脚本已改为动态比对） |
| P2-5 | `healthcheck.sh` 的 `HTTP=000000` 取值 bug | 共享盘脚本 `code=$(curl ... || echo 000)`，curl 已输出 000 再追加 | 日志误导排障 | 本次已修正 |
| P2-6 | `deploy/nginx.conf` 上游写死 `api:3000` | 仅适用于 compose 网络 | 宿主部署必须改 `127.0.0.1:3000` | 改为环境变量模板渲染 |

### P3 低危：体验与容量

| # | 问题 | 证据 | 建议 |
|---|---|---|---|
| P3-1 | 门店端主 chunk 1.15MB | 构建告警 `Some chunks are larger than 500 kB` | 路由级 code-split（`manualChunks`） |
| P3-2 | 生产允许 `AI_PROVIDER=mock` | Joi 对生产未禁止 mock AI | 明确「AI 仅为装饰能力」，或生产强制真实 provider |
| P3-3 | 缺少指标端点 | 文档有 `METRICS_ENABLED`，代码无 `/metrics` | 先以健康探针 + 日志告警兜底，后续接 Prometheus |
| P3-4 | 无 Docker 环境无法验证 Compose | 本机无 docker/daemon | 迁入有 Docker 的机器后第一件事跑 `docker compose config && up` |

---

## 5. 初始化顺序（实测有效的顺序）

```text
1. MySQL 实例就绪（utf8mb4 / utf8mb4_0900_ai_ci / +08:00 / binlog ROW）
2. schema.sql                         → V1 36 个对象
3. db-v2/migration.sql                → 82 个对象（幂等，可重复执行）
4. db-v2/seed.sql                     → 字典/权限/通知模板等基础数据
5. db-v2/migration-b0-notification.sql→ notification_record 增量
6. least-privilege-grants.sql         → sh_app（host 需按环境渲染）
7. npm run seed（ALLOW_DEMO_SEED=1，owner 账号）→ 演示门店/账号/场次
8. 启动 API → /api/health/ready 200
9. 发布门店端静态资源 → 切 current 软链
10. Nginx reload → 冒烟
```

顺序陷阱（实测踩到）：

1. **先启动 API 再 seed 会导致登录 401**：登录返回「该手机号未开通门店账号」，因为 `user_account` 由第 7 步生成。必须 seed 后再做登录冒烟。
2. **seed 不能用 `sh_app`**：seed 会 `DELETE` 演示行，`sh_app` 无 DELETE 权限，必须 owner/DBA 账号。
3. **迁移必须在 seed 之前**：V2 迁移会给 `booking_order` 等表加列，先 seed 会因缺列失败。
4. **B0 补丁必须在 V2 迁移之后**：它依赖 V2 的 `notification_record` 结构（幂等，可重复跑）。
5. **`db-v2/seed.sql` 与 `npm run seed` 不是一回事**：前者是 DBA 基础数据，后者是演示业务数据（门店/账号/场次）。

---

## 6. 缺失/易漏环境变量（实测）

| 变量 | 现状 | 后果 |
|---|---|---|
| `APP_VERSION` | `.env.example` 未提供 | 健康检查版本恒为 `0.1.0`，无法核对发布版本 |
| `PAYMENT_CALLBACK_SECRET` | 必填（Joi `required`），示例有值 | 缺失直接启动失败（好消息：fail fast） |
| `JWT_SECRET` | 必填 >=32，示例是弱值 | 生产用示例值会被拒绝启动（已实测 4 类门禁全部生效） |
| `DB_ADMIN_USERNAME` / `DB_ADMIN_PASSWORD` | e2e 代码使用，文档/示例均无 | e2e 默认用 `storyhouse/storyhouse` → Access denied |
| `ALLOW_DEMO_SEED` | README 提到，`.env.example` 未列 | 不带该变量 seed 直接拒绝执行 |
| `BACKUP_DIR` / `BACKUP_RETENTION_DAYS` | 仅脚本使用 | 未设置时备份落到默认路径，容易磁盘写满 |
| `ALERT_WEBHOOK_URL` | 文档提到，代码未消费 | 健康检查失败无告警出口 |

生产门禁实测（全部按预期拒绝启动）：

```text
缺 JWT_SECRET                     → 环境变量校验失败: JWT_SECRET 必须显式配置（长度 >= 32）
PAYMENT_PROVIDER=mock             → 生产环境禁止使用 PAYMENT_PROVIDER=mock
AUTH_MOCK_CODE=123456             → 生产环境禁止配置 AUTH_MOCK_CODE
JWT_SECRET=dev-only-...           → 生产环境 JWT_SECRET 不能使用示例或弱密钥
```

---

## 7. 测试与构建实测

| 项 | 命令 | 结果 | 耗时 |
|---|---|---|---|
| typecheck | `npm run typecheck` | 3 个应用全部通过 | 14.9s |
| 单测（API） | `npm run test -w @storyhouse/api` | 14 suites / 83 tests 通过 | 10.0s |
| 单测（门店端） | `npm run test -w @storyhouse/store` | 5 files / 14 tests 通过 | 7.7s |
| e2e（临时库） | `jest --runInBand --forceExit` | 59 tests：58 通过 / 1 失败（`b0-ui` 场次冲突） | 15s |
| 构建 | `npm run build` | API + 门店端成功 | 20s |

> e2e 的 1 个失败为用例与种子数据日期耦合（见 P1-5），不是本次改动引入；已反馈开发，不在运维侧改代码。

---

## 8. 部署结论

1. **部署路径可行**：宿主进程方案（MySQL + Node + Nginx）在干净环境一次跑通，启动顺序与健康检查可复现。
2. **「一键部署」尚不成立**：4 个 P0 缺口必须由 DBA/开发补齐，否则换台机器会卡在同一个地方。
3. **发布门禁可以建立**：typecheck / 单测 / 迁移 dry-run / e2e / 构建 / 备份新鲜度均已脚本化并实测（preflight 含 e2e 50s；除 `b0-ui` 日期耦合用例外全绿）。
4. **可回滚**：静态站软链 + API 进程重启的回滚已实测（含健康检查失败自动回滚）。
5. **可观测**：健康探针 + 备份元数据 + 失败发布日志已就位；指标端点仍缺失（P3-3）。
