# 部署手册（加固版）

> 适用：`storyhouse-booking` 三应用（`apps/api` NestJS、`apps/store` Vue PC、`apps/mini` uni-app 小程序）+ MySQL 8。
> 目标：**可重复、可回滚、可观测**。所有命令均在本机实测过（详见 `00-deploy-drill-report.md`）。
> 边界：不改业务代码；涉及生产变更前先按 §11 检查清单确认。

---

## 1. 拓扑与环境边界

```text
                    ┌─────────────────────────────┐
  浏览器 ──HTTPS──▶ │ Nginx 1.26                  │
                    │  /        → /srv/store/current（静态，SPA 回退）
                    │  /api/    → 127.0.0.1:3000  │
                    │  /healthz → 200 ok          │
                    └──────────────┬──────────────┘
                                   │
                          ┌────────▼────────┐
                          │ API (NestJS)    │ :3000
                          │ 12-factor env   │
                          └────────┬────────┘
                                   │ 内网
                          ┌────────▼────────┐
                          │ MySQL 8         │ :3306
                          │ 82 对象/utf8mb4 │
                          └─────────────────┘

小程序：独立审核通道（miniprogram-ci → 体验版 → 提审），API 域名必须 HTTPS + 备案。
```

| 环境 | 用途 | 数据库 | 支付/微信 | 登录 |
|---|---|---|---|---|
| mock（本地/联调） | 开发自测、演示 | 本地 MySQL | `mock` | `AUTH_MOCK_CODE` + `WECHAT_MOCK_ENABLED=true` |
| real（staging/prod） | 验收/生产 | 独立实例 | `wechat` | 真实微信（当前未接入，见 §12） |

**硬隔离**：三套环境不共用库、JWT 密钥、微信商户号、AI Key；staging 与 prod 可用同一构建产物，但必须不同 env 文件。

---

## 2. 环境准备

### 2.1 版本基线

| 组件 | 要求 | 本次实测 |
|---|---|---|
| Node | >= 20.11（`.nvmrc` 22） | 22.23.4 |
| npm | >= 10 | 10.9.9 |
| MySQL | 8.0.36+（实测 8.0.28 可用） | 8.0.28 |
| Nginx | 1.24+ | 1.26.3 |
| Docker（可选） | 24+ + compose v2 | 本环境不可用 |

### 2.2 目录规划（宿主部署）

```text
/opt/storyhouse/                     # 代码/脚本（只读挂载或 git 部署）
├── apps/api/dist/                   # API 产物（release 时由构建产出）
└── deepening/deploy/scripts/        # 本次交付脚本
/srv/store/releases/<version>/       # 门店端每个版本的静态产物
/srv/store/current -> releases/<v>    # 原子软链（发布/回滚只切它）
/srv/backup/mysql/                   # 备份（不要与数据盘同盘）
/etc/storyhouse/
├── api.env                          # root:root 0600
├── ops.env                          # 备份/告警用（0600）
└── secrets/                         # 支付私钥等（0600，只读挂载）
/var/log/storyhouse/                 # 自建日志（配 logrotate）
```

### 2.3 账号

| 账号 | 用途 | 权限 |
|---|---|---|
| `root` / DBA | 初始化、迁移、备份 | 全量 |
| `sh_app` | API 运行时 | 业务表 SELECT/INSERT/UPDATE；审计表仅 SELECT/INSERT；无 DELETE/DDL |
| `sh_backup`（建议新增） | 备份 | SELECT, LOCK TABLES, SHOW VIEW, TRIGGER, EVENT, PROCESS, RELOAD |

> `deploy/sql/least-privilege-grants.sql` 的 host 写死 `10.20.%` 且漏授 22 张 V2 表，**必须按 §4.3 渲染后执行**。

---

## 3. 环境变量（mock / 真实）

模板：`env/api.mock.env.example`、`env/api.real.env.example`；门店端/小程序：`env/store.env.example`、`env/mini.env.example`。

### 3.1 关键变量（与 `env.validation.ts` 同源）

| 变量 | mock | real（prod） | 说明 |
|---|---|---|---|
| `NODE_ENV` | `development` | `production` | 生产会触发安全门禁 |
| `APP_VERSION` | `0.0.0-local` | `<semver>-<sha7>` | 健康检查/日志核对版本 |
| `JWT_SECRET` | 任意 >=32 | 随机 >=32，非示例值 | 泄露=可伪造登录 |
| `AUTH_MOCK_CODE` | `123456` | **必须为空** | 生产保留=任意手机号可登录 |
| `DB_PASSWORD` | 本地口令 | 随机 >=32 | 生产禁止 `storyhouse` |
| `PAYMENT_PROVIDER` | `mock` | `wechat` | 生产禁止 mock |
| `PAYMENT_CALLBACK_SECRET` | 任意 >=32 | 平台下发，>=32 | 回调验签 |
| `WECHAT_MOCK_ENABLED` | `true` | `false` | 生产必须关闭 |
| `CORS_ORIGINS` | 本地地址 | `https://store.<域名>` | 禁止 `*` |
| `LOG_LEVEL` | `debug` | `log` | 排障临时 `debug`，15 分钟内恢复 |
| `AI_PROVIDER` | `mock` | `mock`/`openai-compatible` | 未配 Key 时不要切真实 |
| `REFUND_WORKER_ENABLED` | `false` | `false` | 真实退款通道未接入前必须关闭 |

> **不要配置**文档里但代码不消费的变量（`WX_*`、`PAY_MOCK_ALLOWED`、`RELEASE_VERSION`、`TRUST_PROXY`、`LOG_FORMAT`、`DB_SSL`、`OSS_*`、`SMS_*`）。Joi 允许未知变量，配了不会生效。`scripts/check-env.sh` 会列出这些变量。

### 3.2 校验

```bash
cd /opt/storyhouse
scripts/check-env.sh /etc/storyhouse/api.env
```

输出只包含变量名与结论，不打印值；会检查权限、必填项、生产门禁、未知变量、格式。

### 3.3 门店端/小程序（构建期注入）

| 变量 | 门店端 | 小程序 |
|---|---|---|
| `VITE_API_BASE_URL` | `/api`（同域反代） | `https://api.<域名>/api`（必须 HTTPS + 备案 + 白名单） |
| `VITE_DEMO_MODE` | `false`（生产） | `false`（生产） |
| `VITE_APP_TITLE` / `VITE_ENV` | 按环境 | — |

> `VITE_*` 会打进前端产物，**禁止放任何密钥**。

---

## 4. 数据初始化

### 4.1 顺序（必须遵守）

```bash
export MYSQL_PWD='<DBA 口令>'
M="mysql -h <host> -P 3306 -u <dba> --default-character-set=utf8mb4"

# 1) V1 结构（36 对象）
$M < schema.sql

# 2) V2 增量（幂等，82 对象）
$M < db-v2/migration.sql

# 3) V2 基础数据
$M < db-v2/seed.sql

# 4) B0 通知增量（幂等）
$M storyhouse < db-v2/migration-b0-notification.sql

# 5) 最小权限账号（渲染后执行）
$M < deploy/sql/least-privilege-grants.rendered.sql

# 6) 演示业务数据（仅非生产；owner 账号）
ALLOW_DEMO_SEED=1 NODE_ENV=test \
DB_HOST=<host> DB_USERNAME=<dba> DB_PASSWORD=<pwd> DB_DATABASE=storyhouse \
npm run seed
```

**顺序陷阱**

1. 先启 API 后 seed → 登录 401「未开通门店账号」。
2. `npm run seed` 会 DELETE 演示行，`sh_app` 无 DELETE 权限，必须 owner 账号。
3. 先 seed 后迁移 → 缺列失败。
4. B0 补丁必须在 V2 迁移之后。

### 4.2 初始化校验

```sql
SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='storyhouse';  -- 期望 82
SELECT COUNT(*) FROM information_schema.views  WHERE table_schema='storyhouse';  -- 期望 7
SELECT COUNT(*) FROM information_schema.referential_constraints
 WHERE constraint_schema='storyhouse';                                          -- 实测 98
```

### 4.3 最小权限（必须按环境渲染）

```bash
# 生成渲染后脚本：替换 host 网段与口令占位符（不要把真实口令写进仓库）
sed -e "s/'10\.20\.%'/'10.20.%'/g" \
    -e "s/__APP_DB_PASSWORD__/${APP_DB_PASSWORD}/g" \
    deploy/sql/least-privilege-grants.sql > /tmp/grants.rendered.sql
mysql -h <host> -u <dba> -p < /tmp/grants.rendered.sql
rm -f /tmp/grants.rendered.sql
```

> 已知缺口：授权清单缺少 22 张 V2 表（`settlement_record`、`payment_reconcile`、`staff_availability`、`staff_leave` 等）。启用相关功能前必须补授，否则运行期 1142。可用下面的查询自查：

```sql
SELECT t.table_name FROM information_schema.tables t
 WHERE t.table_schema='storyhouse' AND t.table_type='BASE TABLE'
   AND NOT EXISTS (SELECT 1 FROM mysql.tables_priv p
                    WHERE p.db='storyhouse' AND p.table_name=t.table_name
                      AND p.user='sh_app');
```

---

## 5. 启动顺序

### 5.1 宿主进程（本次实测路径）

```bash
# 1) MySQL
systemctl start mysqld && mysqladmin ping -h 127.0.0.1

# 2) API（systemd 托管，见 systemd/storyhouse-api.service）
sudo systemctl start storyhouse-api
scripts/healthcheck.sh http://127.0.0.1:3000 --wait 60

# 3) 静态站（首次）
sudo mkdir -p /srv/store/releases/<version>
sudo cp -a apps/store/dist/. /srv/store/releases/<version>/
printf '{"version":"<version>","gitSha":"<sha7>","builtAt":"%s"}\n' "$(date -Iseconds)" \
  | sudo tee /srv/store/releases/<version>/version.json
sudo ln -sfn /srv/store/releases/<version> /srv/store/current

# 4) Nginx
sudo nginx -t && sudo systemctl reload nginx
scripts/healthcheck.sh https://api.<域名> --wait 60
```

**为什么是这个顺序**：API 依赖 MySQL 就绪；Nginx 反代依赖 API 的 3000 端口；静态站切换是原子的，可与 API 并行，但要在健康检查前完成，否则 `version.json` 不一致会导致冒烟失败。

### 5.2 容器路径（本环境无 Docker，未实测）

现有 `docker-compose.yml` 可直接构建 `Dockerfile.server`/`Dockerfile.web`，但注意：

1. `mysql` 服务没有初始化 SQL 挂载 → 首次启动是空库，必须手动导入（见 §4）。
2. `api` 的 `JWT_SECRET`/`PAYMENT_CALLBACK_SECRET`/`MYSQL_PASSWORD` 用 `:?` 强制注入，缺失会拒绝解析（这是好事）。
3. 共享盘 `deploy/compose/docker-compose.dev.yml` 引用了不存在的 `apps/api/Dockerfile` 和不存在的 `../../schema.sql`，**不可直接使用**。
4. 迁入 Docker 环境后第一件事：`docker compose config` → `docker compose up -d mysql` → 导入 SQL → `up -d api web` → 健康检查。

---

## 6. 健康检查

| 探针 | 路径 | 期望 | 说明 |
|---|---|---|---|
| 存活 | `GET /api/health` | 200，`data.status=ok` | DB 不可用时 200 + `degraded` |
| 就绪 | `GET /api/health/ready` | 200 | DB down 时 503 |
| 静态站 | `GET /version.json` | 200，版本与 `APP_VERSION` 一致 | 由发布脚本生成 |
| Nginx | `GET /healthz` | 200 `ok` | 仅本机/内网暴露 |

```bash
scripts/healthcheck.sh https://api.<域名> --wait 90
STORE_URL=https://store.<域名> EXPECTED_VERSION=<ver> \
  scripts/healthcheck.sh https://api.<域名>
```

退出码 0/1，可直接接监控或 CI。失败时若设置了 `ALERT_WEBHOOK_URL` 会推送告警。

**注意**：`/api/health` 外层是统一响应信封，`status` 在 `data` 内；不要用「取最后一个 `"status"`」的方式解析（会拿到 `db.status`）。

---

## 7. 日志与监控

### 7.1 日志

| 来源 | 位置 | 保留 |
|---|---|---|
| API（systemd） | `journalctl -u storyhouse-api` | journald 策略 |
| API（文件） | `/var/log/storyhouse/*.log` | logrotate 14 天（`monitor/logrotate-storyhouse.conf`） |
| Nginx access/error | `/var/log/nginx/` | logrotate 14 天 |
| 备份/恢复/发布 | `/var/log/storyhouse/{backup,restore-verify,health}.log`、`/srv/store/releases/release-failures.log` | 与备份同级保留 |

**请求串联**：API 返回 `traceId`，Nginx 记录 `X-Trace-Id`（`$request_id`）。排障时先用 `traceId` 定位单请求，再按时间窗看 `error` 日志。

### 7.2 最小监控闭环（无指标端点时的兜底）

| 信号 | 采集方式 | 阈值 | 级别 |
|---|---|---|---|
| API 存活/就绪 | `healthcheck.sh`（cron 每分钟） | 连续 2 次失败 | P1 |
| 静态站版本 | `/version.json` 比对 | 与发布版本不一致 | P2 |
| 备份成功 | 备份 `.meta.json` 的 mtime | > 26h 无新备份 | P1 |
| 备份体积 | 环比 | 骤降 > 40% | P1 |
| 磁盘 | `df` | > 80% | P2 |
| MySQL 连接 | `SHOW STATUS LIKE 'Threads_connected'` | > 80% max_connections | P2 |
| 慢查询 | `slow_query_log`（long_query_time=0.5） | 持续增长 | P2 |
| 证书 | healthcheck TLS 检查 | < 14 天 | P2 |

安装：`monitor/storyhouse-monitor.cron` → `/etc/cron.d/`；`monitor/logrotate-storyhouse.conf` → `/etc/logrotate.d/`。

> 代码当前没有 `/metrics`（文档里的 `METRICS_ENABLED` 未实现）。接入 Prometheus 前，用上面的探针 + 日志告警兜底。

---

## 8. 备份与恢复

### 8.1 策略

| 类型 | 频率 | 保留 | 命令 |
|---|---|---|---|
| 全量逻辑备份 | 每日 02:30 | 7 天 | `scripts/db-backup.sh` |
| 发布前基线 | 每次发布 | 30 天 | `scripts/db-backup.sh --baseline` |
| binlog 增量 | 持续（ROW） | 7–30 天 | MySQL 参数 `binlog_expire_logs_seconds` |
| 恢复演练 | 每周/每季度 | 记录归档 | `scripts/db-restore-verify.sh` |

### 8.2 执行

```bash
export DB_HOST=<host> DB_PORT=3306 DB_USERNAME=<backup> DB_PASSWORD=<pwd> \
       DB_DATABASE=storyhouse BACKUP_DIR=/srv/backup/mysql
scripts/db-backup.sh              # 全备
scripts/db-backup.sh --baseline   # 基线（订单/支付/退款/结算）
```

产物：`.sql.gz` + `.sha256` + `.meta.json`（含行数、对象数、耗时、MySQL 版本）。校验失败（过小/不可解压/无 CREATE TABLE）直接非 0 退出。

### 8.3 恢复演练（不触碰生产库）

```bash
scripts/db-restore-verify.sh /srv/backup/mysql/storyhouse_full_<ts>.sql.gz
```

脚本会：校验 sha256 → 建 `${DB_DATABASE}_verify_<ts>` 临时库 → 导入 → 比对对象数与逐表行数指纹 → 打印关键表行数 → 默认删临时库。

### 8.4 真实恢复（事故时）

1. 停 API（防写入）：`sudo systemctl stop storyhouse-api`。
2. 记录当前状态（行数/金额汇总）。
3. **恢复到新库** `storyhouse_restore`，用 §8.3 的方式校验，不要直接覆盖生产库。
4. 确认无误后由 DBA 切库名或重命名，再启 API。
5. 跑 §9 冒烟 + 订单/支付一致性巡检。
6. 记录：备份文件、恢复耗时、差异行、执行人。

> 迁移只增不改，**不要用 `.down.sql` 回退生产数据**；需要回退数据就恢复备份。

---

## 9. 回滚

| 对象 | 方式 | 目标时长 |
|---|---|---|
| 门店端静态 | `scripts/rollback.sh <prev-version>`（切 `current` 软链） | < 1 分钟 |
| API | 切回上一产物/镜像 tag，重启进程 → 健康检查 | < 5 分钟 |
| 数据库 | 不做自动回滚；按 §8.4 恢复备份 + binlog PITR | < 60 分钟 |
| 小程序 | 服务端开关降级 + `MINI_MIN_SUPPORTED_VERSION` 提示；审核制不可快速回退 | 立即降级 |

回滚后必须：健康检查 → 登录/排期/订单冒烟 → 记录原因与影响面 → 24 小时内复盘。

---

## 10. 发布

见 `02-release-process.md`。核心命令：

```bash
RELEASE_VERSION=2.1.0-a1b2c3d \
ENV_FILE=/etc/storyhouse/api.env \
API_RESTART_CMD="sudo systemctl restart storyhouse-api" \
API_HEALTH_BASE=https://api.<域名> STORE_URL=https://store.<域名> \
scripts/release.sh
```

发布前 `scripts/preflight.sh`，失败自动回滚；详见流程文档。

---

## 11. 上线前检查清单

- [ ] `schema.sql`、`db-v2/migration.sql`、`db-v2/seed.sql` 已随版本可获取（P0）
- [ ] `apps/api/Dockerfile` 引用已修正，或改用根目录 `Dockerfile.server`（P0）
- [ ] 生产登录通道已接入（当前未接入，P0）
- [ ] 最小权限脚本 host 已按实际网段渲染，22 张 V2 表已补授（P1）
- [ ] `check-env.sh` 通过，无「未被 Joi 消费」的关键变量（P2）
- [ ] `APP_VERSION` 已设置，门店端 `version.json` 已生成（P2）
- [ ] 备份任务已装 cron，最近全备 < 26h，恢复演练 PASS
- [ ] 健康探针已接告警（`ALERT_WEBHOOK_URL`）
- [ ] Nginx `nginx -t` 通过，TLS 剩余 > 14 天
- [ ] 回滚锚点已记录（上一静态版本、上一 API 产物/镜像、备份文件）
- [ ] 发布窗口已通知门店（建议营业前）

---

## 12. 已知限制与剩余风险

1. **生产登录不可用**：真实微信登录未接入，生产环境 mock 被禁，`POST /api/auth/login` 返回 `50100`。
2. **e2e 门禁当前为红**：1 个日期耦合用例失败（`b0-ui`），需开发修；其余 58 条通过。
3. **无指标端点**：只能靠探针与日志，无法做细粒度 SLO。
4. **授权清单不完整**：22 张 V2 表未授权，启用对账/排班功能会 1142。
5. **Compose 未实测**：本环境无 Docker；现有模板 4 处与仓库不一致。
6. **小程序发布链路未验证**：无 AppID/上传私钥，`miniprogram-ci` 未跑。
7. **AI 生产仍可为 mock**：属产品决策，不是故障，但需在验收口径中写明。
