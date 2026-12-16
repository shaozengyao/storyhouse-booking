# storyhouse-booking 部署加固交付包

> 版本：v1.0（2026-12-16）
> 输入：仓库 `storyhouse-booking`（main @ `49782e0`）、共享盘 `deploy/` 既有资料
> 目标：在干净环境完成一次从零部署，并把部署/发布/备份恢复流程固化为**可重复、可回滚、可观测**的脚本与手册
> 边界：**未改业务代码、未提交、未推送**；凭据只引用路径，不读取、不复制、不回显

---

## 1. 一句话结论

现有文档**能部署，但需要先补齐 4 个 P0 缺口**（缺 `schema.sql`、缺 `db-v2/migration.sql|seed.sql`、Dockerfile 路径错误、生产登录未接入）。本次已在干净环境用「MySQL 8 + Node + Nginx 宿主进程」完整跑通，并交付了发布门禁、发布/回滚、备份/恢复演练脚本与加固手册。

---

## 2. 交付物

| 文件 | 内容 |
|---|---|
| [`00-deploy-drill-report.md`](00-deploy-drill-report.md) | 从零部署实测：环境、步骤耗时、P0/P1/P2 卡点、缺失变量、初始化顺序陷阱 |
| [`01-deployment-manual.md`](01-deployment-manual.md) | 加固版部署手册：拓扑、环境准备、变量（mock/真实）、初始化、启动顺序、健康检查、日志监控、备份恢复、回滚、上线清单 |
| [`02-release-process.md`](02-release-process.md) | 发布流程：分支/版本/CHANGELOG、8 项门禁、发布步骤、失败回滚矩阵、发布记录模板、token 处理 |
| [`03-backup-restore-drill.md`](03-backup-restore-drill.md) | 备份→恢复演练：耗时、四层校验、踩坑修复、生产恢复序列、局限 |
| [`env/api.mock.env.example`](env/api.mock.env.example) | mock 环境变量模板（与 Joi 同源） |
| [`env/api.real.env.example`](env/api.real.env.example) | 真实通道变量模板（含生产门禁说明） |
| [`env/store.env.example`](env/store.env.example) / [`env/mini.env.example`](env/mini.env.example) | 前端/小程序构建期变量 |
| [`scripts/check-env.sh`](scripts/check-env.sh) | 变量体检（权限/必填/生产门禁/未消费变量/格式），不打印值 |
| [`scripts/preflight.sh`](scripts/preflight.sh) | 发布前 8 项门禁（typecheck/单测/迁移 dry-run/e2e/构建/备份新鲜度） |
| [`scripts/release.sh`](scripts/release.sh) | 发布：原子切链 + 重启 + 健康检查 + 失败自动回滚 |
| [`scripts/rollback.sh`](scripts/rollback.sh) | 回滚静态站 + API |
| [`scripts/db-backup.sh`](scripts/db-backup.sh) | 全备/基线，sha256 + meta + 保留策略 |
| [`scripts/db-restore-verify.sh`](scripts/db-restore-verify.sh) | 恢复演练（临时库 + 对象数 + 逐表行数指纹） |
| [`scripts/healthcheck.sh`](scripts/healthcheck.sh) | 存活/就绪/版本/TLS 探针，可接监控 |
| [`scripts/push-branch.sh`](scripts/push-branch.sh) | 分支推送：token 仅引用路径，GIT_ASKPASS 注入 |
| [`systemd/storyhouse-api.service`](systemd/storyhouse-api.service) | API 进程托管模板 |
| [`monitor/storyhouse-monitor.cron`](monitor/storyhouse-monitor.cron) | 每分钟健康探针 + 每日备份 + 每周恢复校验 |
| [`monitor/logrotate-storyhouse.conf`](monitor/logrotate-storyhouse.conf) | 日志轮转 |
| [`templates/CHANGELOG.md`](templates/CHANGELOG.md) | 变更记录模板 |

---

## 3. 快速开始

```bash
# 0) 变量体检
scripts/check-env.sh /etc/storyhouse/api.env

# 1) 发布前门禁（DBA 账号只用于临时库/迁移）
ENV_FILE=/etc/storyhouse/api.env DB_ADMIN_USERNAME=<dba> DB_ADMIN_PASSWORD=*** \
BACKUP_DIR=/srv/backup/mysql \
SCHEMA_SQL=/opt/storyhouse/schema.sql \
DB_BASE_SEED_SQL=/opt/storyhouse/db-v2/seed.sql \
MIGRATIONS_DIR=/opt/storyhouse/db-v2 \
scripts/preflight.sh

# 2) 发布（失败自动回滚）
RELEASE_VERSION=2.1.0-a1b2c3d ENV_FILE=/etc/storyhouse/api.env \
API_RESTART_CMD="sudo systemctl restart storyhouse-api" \
API_HEALTH_BASE=https://api.<域名> STORE_URL=https://store.<域名> \
scripts/release.sh

# 3) 回滚
SKIP_API_RESTART=0 API_RESTART_CMD="sudo systemctl restart storyhouse-api" \
API_HEALTH_BASE=https://api.<域名> scripts/rollback.sh <prev-version>

# 4) 备份 + 恢复演练
DB_HOST=<host> DB_USERNAME=<backup> DB_PASSWORD=*** DB_DATABASE=storyhouse \
BACKUP_DIR=/srv/backup/mysql scripts/db-backup.sh
DB_HOST=<host> DB_USERNAME=<dba> DB_PASSWORD=*** DB_DATABASE=storyhouse \
scripts/db-restore-verify.sh /srv/backup/mysql/<file>.sql.gz
```

---

## 4. 实测结论（摘要）

| 项 | 结果 |
|---|---|
| 从零部署 | 成功（MySQL 8.0.28 + Node 22 + Nginx 1.26，宿主进程） |
| 健康检查 | `/api/health`、`/api/health/ready`、`/version.json` 均 200 |
| 业务冒烟 | 登录、`/api/auth/me`、场次列表 200（seed 之后） |
| 生产门禁 | 缺 JWT / mock 支付 / mock 验证码 / 弱密钥 4 类均正确拒绝启动 |
| 发布门禁 | 含 e2e 50s、跳过 e2e 47s；因 1 条日期耦合用例失败，e2e 门禁当前按设计拦发布 |
| 发布/回滚 | 正常发布、指定版本回滚、健康失败自动回滚 均实测通过 |
| 备份恢复 | 20 万行：全备 1s / 恢复 8s / 端到端 12s，校验全 PASS |
| 推送脚本 | `--dry-run` 实测连通 GitHub，未泄漏 token、未改远端 |

---

## 5. 剩余风险（按优先级）

| 级别 | 风险 | 处置建议 |
|---|---|---|
| P0 | `schema.sql`、`db-v2/migration.sql`、`db-v2/seed.sql` 不在仓库 | DBA 纳入版本或随制品分发，并修正 compose 挂载路径 |
| P0 | `apps/api/Dockerfile` 不存在，compose 引用错误 | 统一到根目录 `Dockerfile.server`/`Dockerfile.web` |
| P0 | 生产登录通道未实现（mock 被禁） | 上线前完成微信 code2session，或明确灰度范围 |
| P1 | 最小权限脚本 host 写死、漏授 22 张 V2 表 | 按环境渲染 host，按 `information_schema` 补授权 |
| P1 | e2e 存在日期耦合失败用例 + 不加 `--forceExit` 会挂住 | 开发修用例；CI 固定 `--forceExit` + 超时 |
| P1 | e2e 依赖未文档化的 `DB_ADMIN_*` | 写入 `.env.example` 与 CI 变量 |
| P2 | 文档变量名与代码漂移（`WX_*`/`RELEASE_VERSION` 等） | 以 `env.validation.ts` 为唯一契约；用 `check-env.sh` 发现 |
| P2 | 门店端不生成 `version.json`、无 `/metrics` | 发布脚本已补 `version.json`；指标端点待开发排期 |
| P2 | Compose 未实测（本环境无 Docker） | 迁入 Docker 环境后先跑 `docker compose config && up` |

---

## 6. 使用注意

- 脚本默认使用 `set -Eeuo pipefail`，失败即停；生产发布禁止 `SKIP_*` 参数。
- 所有脚本只从环境变量/ env 文件读凭据，不把口令写进命令行历史（备份/恢复用 `MYSQL_PWD`）。
- 共享盘凭据文件路径：`/trae/shared/<agent>/storyhouse-booking/secrets/github_pat`；脚本只引用路径，通过 `GIT_ASKPASS` 交给 git。
- 部署脚本位于本目录，建议整体同步到服务器 `/opt/storyhouse/deepening/deploy/`，与 §7.2 的 cron/systemd 路径一致。
