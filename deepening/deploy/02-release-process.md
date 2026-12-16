# 发布流程设计

> 目标：**可重复、可回滚、可观测**。所有门禁与动作都有脚本，命令可直接执行；脚本不内嵌任何 token。
> 配套：`scripts/preflight.sh`、`release.sh`、`rollback.sh`、`push-branch.sh`、`db-backup.sh`、`healthcheck.sh`。

---

## 1. 分支与版本模型

```text
feature/<ver>-<batch>  ──PR──▶  main  ──tag──▶  v<semver>
        │                        │
        │                        └── release/<semver>（可选，用于发布冻结）
        └── 小批次可多层 PR（B2-1 修 → B2 主线）
```

| 规则 | 说明 |
|---|---|
| 分支命名 | `feature/v1.2-b3`、`fix/v1.2-b3-hotfix1` |
| 合入方式 | PR + 1 人 review；`main` 保护，禁止直推（`push-branch.sh` 默认拦截） |
| 版本号 | 语义化：MAJOR.MINOR.PATCH；每个发布批次至少 PATCH +1 |
| 产物标识 | `APP_VERSION=<semver>-<sha7>`，同时写入镜像 tag、`version.json`、`/api/health` |
| Tag | 发布后在 `main` 打 `v<semver>`，tag 指向的 commit 必须与产物 `gitSha` 一致 |
| 数据库迁移 | 只增不改（加表/加列/加索引），向前兼容；禁止在发布脚本里 DROP |

**版本一致性校验**（发布后 1 分钟内可核对）：

```bash
curl -s https://api.<域名>/api/health | grep -o '"version":"[^"]*"'
curl -s https://store.<域名>/version.json
git rev-parse --short HEAD
```

三者必须一致；不一致视为发布失败。

---

## 2. CHANGELOG 规范

模板：`templates/CHANGELOG.md`（Keep a Changelog）。

- 每个版本必须有 `## [<semver>] - YYYY-MM-DD` 小节；
- 必写：变更内容、影响范围、回滚方式；
- `release.sh` 默认强校验（缺失即拒绝发布），演练可用 `ALLOW_MISSING_CHANGELOG=1` 跳过。

---

## 3. 发布前门禁（preflight）

```bash
ENV_FILE=/etc/storyhouse/api.env \
DB_ADMIN_USERNAME=<dba> DB_ADMIN_PASSWORD=<pwd> \
BACKUP_DIR=/srv/backup/mysql \
SCHEMA_SQL=/opt/storyhouse/db-v2/schema.sql \
DB_BASE_SEED_SQL=/opt/storyhouse/db-v2/seed.sql \
MIGRATIONS_DIR=/opt/storyhouse/db-v2 \
scripts/preflight.sh
```

> **迁移顺序由脚本固定**（`migration_files()`）：`migration.sql` → `migration-b0-notification.sql` → 其余新增量按名称排序。
> 不能按 `sort -V` 直接排目录：`migration-b0-notification.sql` 会排在 `migration.sql` 之前（`-` < `.`），
> 而 B0 补丁依赖 V2 迁移建的表，顺序颠倒必失败；`schema.sql`/`seed.sql` 是基线，不参与增量 dry-run。
> e2e 的基线需要 `db-v2/schema.sql`（内含基础角色/权限数据）；缺失时退化为结构克隆，seed 会因外键失败。

| # | 步骤 | 判定 | 实测耗时 |
|---|---|---|---|
| 1 | 工具链 | Node >= 20.11、npm、mysql/mysqldump 可用 | <1s |
| 2 | 环境变量 | `check-env.sh` 通过（权限/必填/生产门禁/未知变量/格式） | <1s |
| 3 | typecheck | api + store + mini 全通过 | 15s |
| 4 | 单测 | api 83 + store 14 全通过 | 18s |
| 5 | 迁移 dry-run | 克隆目标库结构到临时库 → 执行 `db-v2/migration*.sql` → 对象数符合预期 | 3s |
| 6 | e2e | 临时库 + 演示种子 + `--forceExit`；59 条用例 | 15s |
| 7 | 构建 | `apps/api/dist/main.js`、`apps/store/dist/index.html` 存在 | 20s |
| 8 | **sh_app 冒烟** | 用最小权限账号跑 5 条：公开主题详情 / 登录 / 排期 / 核销查码 / 员工任务；任一条 5xx 或 403 即失败 | 6s |
| 9 | 备份新鲜度 | 最近全备 < 26h | <1s |

**设计要点**

1. **临时库隔离**：迁移、e2e、冒烟都在 `<db>_preflight_*` 临时库执行，迁移脚本里的 `CREATE DATABASE`/`USE` 会被改写，绝不触碰目标库。
2. **e2e 必须 `--forceExit`**：实测不加会在跑完后挂住（>12 分钟不退出），CI 会超时。
3. **DBA 账号与运行账号分离**：`DB_ADMIN_*` 只用于门禁与迁移，不进 `api.env`。
4. **冒烟用最小权限账号**：`deploy/sql/apply-grants.sh` 按模板渲染出 `sh_smoke`（权限与 `sh_app` 完全一致，
   但不改线上账号口令）→ 用 `dist/main.js` 起临时 API（`NODE_ENV=test`）→ `deploy/smoke/smoke-app.sh` 跑 5 条。
   缺表返回 500、缺授权返回 500/1142，脚本判定为 FAIL；生产登录未接入（50100）判定为 BLOCKED（退出码 3）。
5. **门禁全绿耗时**：本轮实测跳过 e2e 为 61s（typecheck 15s + 单测 18s + 迁移 dry-run 2s + 构建 20s + 冒烟 6s）。

> 当前 e2e 有 1 条日期耦合用例失败（`b0-ui` 创建当天 14:00 场次与 seed 冲突）。**在开发修复前，e2e 门禁会拦住发布**——这是预期行为，不允许用 `--skip-e2e` 绕过生产发布。

---

## 4. 发布步骤

### 4.1 代码推送（凭据只引用路径）

```bash
# 推送 feature 分支（脚本内部用 GIT_ASKPASS 在 git 需要时读取凭据文件）
GIT_TOKEN_FILE=/trae/shared/<agent>/storyhouse-booking/secrets/github_pat \
  scripts/push-branch.sh feature/v1.2-b3

# 只验证连通性与权限，不改远端
scripts/push-branch.sh feature/v1.2-b3 --dry-run
```

安全约定（脚本已实现）：

| 要求 | 实现 |
|---|---|
| 只引用路径 | `GIT_TOKEN_FILE` 指向凭据文件，脚本不 `cat`/不 `cp`/不 `echo` |
| 不回显 | token 只通过临时 `GIT_ASKPASS` 交给 git，不出现在命令行/进程列表/日志 |
| 不落盘 | askpass 临时文件用 `mktemp`，退出即删，权限 700 |
| 防误推 | 默认拒绝直推 `main`；只支持 https 远端；`GIT_TERMINAL_PROMPT=0` 防交互卡住 |

### 4.2 发布执行（宿主部署）

```bash
# 0) 发布前 1 小时：全备 + 基线快照
DB_HOST=<host> DB_USERNAME=<backup> DB_PASSWORD=<pwd> DB_DATABASE=storyhouse \
  scripts/db-backup.sh
DB_HOST=<host> DB_USERNAME=<backup> DB_PASSWORD=<pwd> DB_DATABASE=storyhouse \
  scripts/db-backup.sh --baseline

# 1) 数据库迁移（DBA 执行；只增不改）——首次建库用 bootstrap.sh，升级只跑增量
DB_HOST=<host> DB_DATABASE=storyhouse DB_ADMIN_USERNAME=<dba> DB_ADMIN_PASSWORD=<pwd> \
  db-v2/bootstrap.sh          # 首装：schema → migration → seed → B0 补丁
mysql -h <host> -u <dba> -p storyhouse < db-v2/migration.sql
mysql -h <host> -u <dba> -p storyhouse < db-v2/migration-b0-notification.sql

# 2) 发布（内含 preflight + 构建 + 原子切链 + 重启 + 健康检查 + 失败自动回滚）
RELEASE_VERSION=2.1.0-a1b2c3d \
ENV_FILE=/etc/storyhouse/api.env \
API_RESTART_CMD="sudo systemctl restart storyhouse-api" \
API_HEALTH_BASE=https://api.<域名> \
STORE_URL=https://store.<域名> \
scripts/release.sh
```

`release.sh` 的行为：

```text
校验版本号/CHANGELOG → preflight → npm run build
→ 生成 /srv/store/releases/<ver>/（含 version.json、release.json）
→ 原子切换 current 软链（ln -sfn + mv -Tf）
→ 重启 API → healthcheck --wait 90
   ├─ 成功：清理超过 KEEP_RELEASES=3 的旧目录，输出发布摘要
   └─ 失败：软链切回上一版本 → 重启 → 复检 → 写 release-failures.log → 退出 1
```

### 4.3 容器部署（变体）

```bash
# API 镜像必须使用不可变 tag：<semver>-<sha7>，禁止 latest
docker build -f Dockerfile.server -t registry/storyhouse-api:2.1.0-a1b2c3d .
docker push registry/storyhouse-api:2.1.0-a1b2c3d

RELEASE_VERSION=2.1.0-a1b2c3d \
API_RESTART_CMD="docker compose -f /opt/storyhouse/docker-compose.yml up -d --no-deps api" \
API_HEALTH_BASE=https://api.<域名> scripts/release.sh
```

回滚锚点 = 上一镜像 tag（`docker inspect` 记录 `PREV_ID` 作为 registry 不可用时的兜底）。

### 4.4 小程序

1. `npm run build:mp-weixin -w @storyhouse/mini -- --mode production`
2. `miniprogram-ci upload`（私钥路径由 CI 机密注入，脚本只引用路径）
3. 体验版 → 试点门店验收 → 提审 → 发布
4. 发布后 1 小时盯：启动失败率、`/api/mini/**` 5xx、支付回调失败数

> 小程序审核制不可快速回退，**接口只增字段**，破坏性变更至少保留一个版本周期。

---

## 5. 发布后验证（15 分钟内）

```bash
STORE_URL=https://store.<域名> EXPECTED_VERSION=<ver> \
  scripts/healthcheck.sh https://api.<域名> --wait 90
```

| # | 项 | 期望 |
|---|---|---|
| 1 | `/api/health` | 200，`status=ok`，`version` 与发布版本一致 |
| 2 | `/api/health/ready` | 200 |
| 3 | `/version.json` | 与 `APP_VERSION` 一致 |
| 4 | 门店端登录 | 成功进入工作台 |
| 5 | 排期加载 | 周视图可用 |
| 6 | 下单/核销（mock 环境） | 主链路走通 |
| 7 | 支付回调（真实环境） | 测试单状态流转 |
| 8 | 日志 | 有本次版本启动日志，`traceId` 可串 |
| 9 | 错误率 | 5xx 无异常上升（Nginx/日志） |

---

## 6. 失败判定与回滚

| 症状 | 判定 | 动作 | 目标时长 |
|---|---|---|---|
| 健康检查连续失败 / 进程 CrashLoop | 阻断 | `release.sh` 自动回滚；人工确认 | ≤ 5 分钟 |
| 5xx > 5% 或登录/下单不可用 | 阻断 | `scripts/rollback.sh <prev>` | ≤ 10 分钟 |
| 静态白屏/路由 404 | 高 | `rollback.sh` 切回上一 release | ≤ 2 分钟 |
| 个别页面报错/样式错乱 | 中 | 先关功能开关，不急于回滚 | ≤ 30 分钟 |
| 迁移后老代码报错 | 高 | 停止后续步骤；回滚 API；数据按备份恢复 | ≤ 20 分钟 |
| 小程序新版本问题 | 高 | 服务端开关降级 + 最低版本提示 | 立即 |
| AI 报错/超预算 | 低 | 关 `AI_FEATURE_FLAGS`，模板兜底 | — |

**手工回滚命令**

```bash
SKIP_API_RESTART=0 API_RESTART_CMD="sudo systemctl restart storyhouse-api" \
API_HEALTH_BASE=https://api.<域名> STORE_URL=https://store.<域名> \
  scripts/rollback.sh 2.1.0-<prev-sha7>

# 仅回滚静态站（API 不动）
SKIP_API_RESTART=1 API_HEALTH_BASE=https://api.<域名> \
  scripts/rollback.sh 2.1.0-<prev-sha7>
```

**回滚边界**：脚本只回滚静态站与 API 进程；数据库不自动回滚（迁移只增不改）。需要回退数据时走 `db-restore-verify.sh` 验证 → DBA 按 `01 §8.4` 恢复。

---

## 7. 发布记录模板

```text
发布时间/窗口：
RELEASE_VERSION：
commit（gitSha）：
变更内容（API / 静态 / 小程序 / DB）：
影响范围（门店、功能、预计中断）：
发布前门禁：preflight（PASS/FAIL，失败项）
备份锚点：全备文件名 + sha256 前 16 位 + 基线快照文件名
回滚锚点：上一静态版本 / 上一 API 产物或镜像 tag
发布结果：成功 / 回滚（原因、耗时）
冒烟结果（§5 九项）：
遗留问题与下一步：
执行人 / 复核人：
```

---

## 8. 脚本清单

| 脚本 | 用途 | 关键参数 |
|---|---|---|
| `scripts/check-env.sh` | 环境变量体检（不打印值） | `<env-file>` |
| `scripts/preflight.sh` | 发布前 8 项门禁（临时库隔离） | `ENV_FILE`、`DB_ADMIN_*`、`--skip-e2e`（仅演练） |
| `scripts/release.sh` | 构建→切链→重启→健康检查→失败自动回滚 | `RELEASE_VERSION`、`API_RESTART_CMD`、`API_HEALTH_BASE`、`STORE_URL` |
| `scripts/rollback.sh` | 回滚静态站 + API | `<version>`、`API_RESTART_CMD` |
| `scripts/db-backup.sh` | 全备/基线（sha256 + meta） | `DB_*`、`BACKUP_DIR`、`--baseline` |
| `scripts/db-restore-verify.sh` | 恢复演练（临时库 + 指纹比对） | `<backup.sql.gz>`、`--keep` |
| `scripts/healthcheck.sh` | 健康/版本/TLS 探针 | `<base-url>`、`--wait N`、`STORE_URL`、`EXPECTED_VERSION` |
| `scripts/push-branch.sh` | 分支推送（token 只引用路径） | `<branch>`、`--dry-run`、`GIT_TOKEN_FILE` |
| `systemd/storyhouse-api.service` | API 进程托管 | — |
| `monitor/*` | 健康探针 cron + 日志轮转 | — |

---

## 9. 演练模式（仅限非生产）

`release.sh` 支持 `SKIP_PREFLIGHT=1 SKIP_BUILD=1 ALLOW_MISSING_CHANGELOG=1 SKIP_API_RESTART=1`，用于验证切链与回滚逻辑；**生产发布禁止使用任何 SKIP**。本次演练用该模式验证了：正常发布、指定版本回滚、健康检查失败自动回滚（软链已回退、失败记录已落盘）。
