# 数据库备份与恢复 Runbook

> 目标：RPO ≤ 15 分钟（binlog）、RTO ≤ 60 分钟（全备恢复）；财务凭据相关表可单独快照比对。
> 依据：`db-design.md` §12（每日全备 7 天 / binlog 30 天）、`tech-architecture.md` §11.4（季度恢复演练）。
> 边界：**备份与恢复由 DBA 主导执行**，运维负责脚本、调度、存储与告警；未在真实库上执行过本文件中的命令。

---

## 1. 策略

| 类型 | 频率 | 保留 | 位置 | 执行者 |
|---|---|---|---|---|
| 全量逻辑备份 | 每日 02:30 | 7 天 | 本机 `/srv/backup/mysql` + 异地对象存储 | cron（`scripts/db-backup.sh`） |
| binlog 增量 | 持续 | 30 天 | MySQL 数据盘 / 云备份 | MySQL 参数（`binlog_expire_logs_seconds=2592000`） |
| 发布前基线快照 | 每次发布 | 30 天 | 同上 | 运维（`db-backup.sh --baseline`） |
| 云盘快照（建议） | 每日 03:00 | 7–14 天 | 云厂商快照 | 云平台策略 |
| 恢复演练 | 每季度 1 次 | 记录归档 | staging 实例 | DBA + 运维 |

> 备份文件含全部订单与手机号（`booking_order.contact_phone`），**必须加密存储**、桶为私有、访问仅限 DBA/运维账号。

---

## 2. 备份执行

### 2.1 手工

```bash
DB_HOST=<host> DB_PORT=3306 DB_USER=sh_backup DB_PASSWORD=<pwd> \
DB_NAME=storyhouse BACKUP_DIR=/srv/backup/mysql \
bash deploy/scripts/db-backup.sh

# 发布前基线（只快照 booking_order / payment_record / refund_record / settlement_record）
DB_HOST=<host> DB_USER=sh_backup DB_PASSWORD=<pwd> \
bash deploy/scripts/db-backup.sh --baseline
```

脚本行为：`mysqldump --single-transaction --quick --routines --triggers --events --set-gtid-purged=OFF` → gzip → 校验非空与可解压 → 生成 `.sha256` → 清理超期文件 → 可选上传异地。

### 2.2 定时

```cron
# /etc/cron.d/storyhouse-backup
30 2 * * * root . /etc/storyhouse/backup.env && /opt/storyhouse/deploy/scripts/db-backup.sh >> /var/log/storyhouse/backup.log 2>&1
```

`/etc/storyhouse/backup.env` 权限 `0600`，内容为 `DB_HOST/DB_USER/DB_PASSWORD/DB_NAME/BACKUP_DIR/OSS_BACKUP_BUCKET`。

### 2.3 备份成功判定

| 检查 | 阈值 | 告警 |
|---|---|---|
| 最近成功备份时间 | > 26 小时 | P1 |
| 文件大小 | 环比骤降 > 40% | P1（可能空库或 dump 失败） |
| `gzip -t` 与 `CREATE TABLE` 存在 | 失败 | P1 |
| 异地上传成功 | 缺失 | P2 |

---

## 3. 恢复

### 3.1 常规整库恢复（误删/数据损坏）

```bash
# 1) 先停写：停 API，避免恢复期间写入被覆盖
docker compose -f /opt/storyhouse/deploy/compose/docker-compose.prod.yml stop api

# 2) 记录当前状态（供比对）
mysql -h <host> -u sh_ro -p -e "SELECT COUNT(*) FROM storyhouse.booking_order"

# 3) 恢复到一个新库，校验后再切（不要直接覆盖生产库）
mysql -h <host> -u sh_dba -p -e "CREATE DATABASE storyhouse_restore CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
gunzip -c /srv/backup/mysql/storyhouse_full_YYYYMMDD_HHMMSS.sql.gz | mysql -h <host> -u sh_dba -p storyhouse_restore

# 4) 校验（对象数 36、关键表行数、金额汇总）
# 5) 应用切换库名（DB_DATABASE）或由 DBA 重命名库，再启 API
docker compose -f ... up -d api
bash deploy/scripts/healthcheck.sh https://api.example.com 60
```

### 3.2 时间点恢复（PITR，误更新/误删行）

前提：binlog 已开启（`ROW`）且备份为全备。

```bash
# 1) 恢复最近全备到临时实例
# 2) 用 binlog 重放到故障前一刻
mysqlbinlog --start-datetime="2026-12-15 02:30:00" \
            --stop-datetime="2026-12-15 10:14:00" \
            /var/lib/mysql/mysql-bin.000123 | mysql -h <临时实例> -u sh_dba -p storyhouse_restore

# 3) 导出受影响表 → 在主库按审批执行定向恢复（禁止整库覆盖）
```

### 3.3 单表恢复

```bash
gunzip -c backup.sql.gz | sed -n '/CREATE TABLE `booking_order`/,/UNLOCK TABLES/p' > /tmp/booking_order.sql
# 人工核对后，导入到临时表 *_bak_YYYYMMDD，再按主键 MERGE
```

### 3.4 恢复后必查

| 项 | 期望 |
|---|---|
| `/api/health/ready` | 200 |
| 对象数 | 36（33 表 + 3 视图） |
| 订单状态巡检 | 无 `PENDING_PAY` 超 20 分钟残留；无 `PAID` 但无 `payment_record` |
| 金额一致性 | `SUM(payment_record.amount) − SUM(refund_record.amount)` 与报表口径一致 |
| 定时任务 | 启动日志无异常，关单/流局任务正常触发 |
| 审计 | 恢复操作本身写入变更记录（时间、备份文件、执行人） |

---

## 4. 季度恢复演练（必须做）

1. 取最近一次全备，复制到 staging 实例。
2. 执行 `scripts/db-restore-verify.sh <file>`：恢复到 `storyhouse_verify_*` 临时库，校验对象数 = 36，打印关键表行数，结束自动清理。
3. 记录：备份文件时间、恢复耗时（RTO 实测）、行数差异、遇到的问题。
4. 若 RTO > 60 分钟或对象数不符 → 修正脚本/流程并重跑。
5. 演练记录归档，保留 1 年。

```bash
DB_HOST=<staging-host> DB_USER=sh_dba DB_PASSWORD=<pwd> DB_NAME=storyhouse \
bash deploy/scripts/db-restore-verify.sh /srv/backup/mysql/storyhouse_full_20261215_023000.sql.gz
```

---

## 5. 注意事项

- `mysqldump` 账号需 `SELECT, LOCK TABLES, SHOW VIEW, TRIGGER, EVENT, PROCESS, RELOAD`（云库可能限制，按厂商文档调整）。
- 不要在业务高峰做全备；`--single-transaction` 只保证 InnoDB 一致性快照，DDL 期间仍可能失败。
- 备份文件与库必须同字符集（`utf8mb4`）与时区（`+08:00`），否则恢复后时间/中文异常。
- 大表（`booking_order`、`audit_log`）不要用「整库恢复到生产」的方式修数据，走 §3.3 定向恢复。
- 恢复前必须确认 `schema.sql` 与备份的版本差异（迁移只增不改，旧备份恢复到新库需补迁移）。
- 备份目录不要与 MySQL 数据盘同盘；磁盘水位 > 80% 时优先清理旧镜像与旧日志，而不是删备份。
