# 备份 → 恢复演练记录

> 执行时间：2026-12-16 11:17–11:18（Asia/Shanghai）
> 环境：MySQL 8.0.28 本地实例，库 `storyhouse`（82 个对象：75 表 + 7 视图）
> 脚本：`scripts/db-backup.sh`、`scripts/db-restore-verify.sh`（本次交付，已实测）
> 边界：只在演练库执行；未触碰任何生产实例。

---

## 1. 结论

| 项 | 结果 |
|---|---|
| 备份可用性 | **PASS**：sha256、gzip、对象数、逐表行数指纹全部一致 |
| 全备（973 行） | 60KB，耗时 **1s** |
| 恢复（973 行） | **3s**；端到端（含校验）**7s** |
| 全备（200,973 行） | 1.2MB，耗时 **1s** |
| 恢复（200,973 行） | **8s**；端到端（含校验）**12s** |
| 校验方式 | sha256 + gzip + 对象数 + 逐表行数指纹（sha256）+ 关键表行数 |
| RTO 下限估计 | 当前数据量 < 15s；达到 8 万对象/千万行级别需重新压测 |

---

## 2. 数据集

| 阶段 | 行数 | 说明 |
|---|---|---|
| 初始（演示种子） | 973 | schema + V2 迁移 + DBA seed + 演示 seed 后的真实规模 |
| 扩容后 | 200,973 | 向 `audit_log` 追加 200,000 行（模拟一年审计流水），用于验证恢复耗时随数据量变化 |

```sql
-- 扩容方式（仅演练库）
SET SESSION cte_max_recursion_depth=300000;
INSERT INTO audit_log (shop_id, actor_id, actor_role, app_source, action, object_type, object_id, reason, created_at)
WITH RECURSIVE seq AS (SELECT 1 n UNION ALL SELECT n+1 FROM seq WHERE n<200000)
SELECT 1,1,'SHOP_MANAGER','STORE','DRILL_BACKUP','slot',n,'backup drill',NOW() FROM seq;
-- 3.8s 完成
```

---

## 3. 执行过程

### 3.1 全量备份

```bash
DB_HOST=127.0.0.1 DB_PORT=3306 DB_USERNAME=root DB_PASSWORD=*** \
DB_DATABASE=storyhouse BACKUP_DIR=/srv/backup/mysql \
  scripts/db-backup.sh
```

实测输出（200k 行）：

```text
[11:17:55] 开始备份（full）→ /srv/backup/mysql/storyhouse_full_20261216_111755.sql.gz
[11:17:56] [OK] 备份完成：storyhouse_full_20261216_111755.sql.gz 1.2M 耗时 1s sha256=2e666c8ac9bbdeb4…
```

生成的元数据：

```json
{
  "database": "storyhouse",
  "mode": "full",
  "file": "storyhouse_full_20261216_111755.sql.gz",
  "bytes": 1258291,
  "sha256": "2e666c8ac9bbdeb4…",
  "create_table_statements": 75,
  "started_at": "2026-12-16 11:17:55",
  "duration_seconds": 1,
  "host": "127.0.0.1",
  "mysql_version": "8.0.28"
}
```

### 3.2 恢复演练

```bash
scripts/db-restore-verify.sh /srv/backup/mysql/storyhouse_full_20261216_111755.sql.gz
```

实测输出：

```text
[OK] sha256 校验通过
[OK] gzip 完整性通过
源库对象数=82 行数=200973
[OK] 导入完成，耗时 8s
[OK] 对象数一致：82
[OK] 逐表行数指纹一致（总行数 200973）

booking_order         15
payment_record        13
refund_record          5
notification_record   43

==== 恢复演练结果 ====
备份文件   : storyhouse_full_20261216_111755.sql.gz (1.2M)
恢复耗时   : 8s
端到端耗时 : 12s（含哈希/对象数/行数校验）
对象数     : 82
总行数     : 200973
临时库     : storyhouse_verify_20261216_111756（已清理）
结论       : PASS
```

### 3.3 基线快照

```bash
scripts/db-backup.sh --baseline
# → storyhouse_baseline_20261216_111728.sql.gz（8KB，4 张财务相关表）
```

> 基线快照只含 `booking_order` / `payment_record` / `refund_record` / `settlement_record`，体积很小是正常的。校验阈值已按模式区分（基线 1KB / 全备 10KB），避免误判。

---

## 4. 校验方式（四层）

| 层 | 方法 | 失败含义 |
|---|---|---|
| 1. 文件完整性 | `.sha256` 比对 + `gzip -t` | 传输/落盘损坏 |
| 2. 内容存在性 | `CREATE TABLE` 语句数 > 0、文件大小阈值 | dump 失败/空库 |
| 3. 结构一致 | 对象数（表 + 视图）源库 vs 恢复库 | 缺表/少迁移 |
| 4. 数据一致 | 逐表 `COUNT(*)` 清单的 sha256 指纹 + 总行数 | 缺数据/串库/恢复中断 |

> 第 4 层不比对 `CHECKSUM TABLE`，因为 InnoDB 的实时校验和受页组织影响，逻辑备份恢复后可能不同；逐表行数指纹对本场景更稳定。若需更强一致性，可在停写窗口加做关键表 `CHECKSUM TABLE` 对比。

---

## 5. 演练中修复的脚本缺陷（真实踩坑）

| 现象 | 根因 | 修复 |
|---|---|---|
| 全备明明有 75 个 `CREATE TABLE`，却报「缺少 CREATE TABLE」 | `gunzip -c file \| head -200 \| grep -q` 在 `pipefail` 下，`head` 提前退出让 `gunzip` 收到 SIGPIPE，管道整体非 0 | 改为 `gunzip -c \| grep -c` 读完整个流，再判断计数 |
| 基线快照 5KB 被判「过小」 | 全备/基线共用 10KB 阈值 | 按模式区分阈值（基线 1KB） |
| 旧脚本期望 36 个对象 | V2 迁移后实际 82，写死常量必失败 | 改为与源库动态比对，支持 `EXPECTED_OBJECTS` 覆盖 |
| 恢复后无法确认数据完整 | 旧脚本只校验对象数 | 增加逐表行数指纹（sha256）与总行数 |

---

## 6. 生产恢复流程（演练验证的操作序列）

```text
1. 停写：systemctl stop storyhouse-api
2. 记录当前状态：关键表行数、金额汇总（留档比对）
3. 恢复演练：db-restore-verify.sh <backup>  → 必须 PASS
4. 生产恢复：恢复到 storyhouse_restore，校验通过后由 DBA 切库/重命名
5. 启 API → healthcheck --wait 90
6. 一致性巡检：PENDING_PAY 超时残留、PAID 无 payment_record、金额对账
7. 记录：备份文件、sha256、恢复耗时、差异、执行人
```

---

## 7. 局限与后续

1. **数据量偏小**：20 万行 / 1.2MB 不能代表生产（订单 + 审计一年可能到千万行）。建议上线后用生产备份在 staging 做一次真实规模演练，重测 RTO。
2. **未演练 PITR**：binlog 已开启（ROW，保留 7 天），但本次未做 `mysqlbinlog` 时间点恢复。建议下季度补一次「误删单表 → 全备 + binlog 恢复到故障前」。
3. **未演练异地恢复**：备份当前在本机 `/srv/backup/mysql`，与数据盘同机。生产必须启用 `BACKUP_UPLOAD_CMD` 做异地复制，并演练从异地拉取恢复。
4. **备份账号**：本次用 root。生产应建 `sh_backup` 专用账号（SELECT/LOCK TABLES/SHOW VIEW/TRIGGER/EVENT/PROCESS/RELOAD），避免用高权限账号跑日常备份。
5. **加密**：备份含手机号等个人信息，落盘必须加密（LUKS/对象存储 SSE），桶保持私有。
