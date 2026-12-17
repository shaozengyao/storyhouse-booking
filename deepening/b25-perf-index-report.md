# B2.5 性能索引复核与迁移报告

> 执行人：数据库管理员（DBA）
> 执行日期：2026-12-16
> 代码基线：`preview/v1.2-integration` @ `2fb87e9`（已拉取到本地 `feature/v1.2-perf-index`）
> 脚本基线：`schema.sql` + `db-v2/migration.sql` + `db-v2/seed.sql` + B0 / B2-1 / B2-1-fix / B2.5-block3 / B2.5-block4 / B2.5-block4-soft-delete / B2.6-role
> 数据库：**MySQL 8.0.43 Community**（InnoDB，`utf8mb4_0900_ai_ci`，`default-time-zone=+08:00`，buffer pool 512MB），本地隔离实例 `127.0.0.1:3307`
> 对象规模：**82 张表 + 8 个视图**（与任务描述的 82 对象库一致；`migration-npc-p0.sql` 未在该库应用，不影响本补丁）
> 操作边界：未连接生产库、未改业务查询、未改状态机、未 push / merge

---

## 0. 结论速览

| # | 索引 | 结论 | 实测收益（同库同数据） |
|---|---|---|---|
| 1 | `checkin_code (shop_id, code6)` → `idx_checkin_shop_code6` | **加** | 25.6ms → **0.059ms**；扫描 20,004 行 → **1 行** |
| 2 | `notification_record (slot_id, audience, channel, id)` → `idx_notify_slot_aud` | **加** | 单场 56.3ms → **0.030ms**；100 场批量 87.3ms → **0.763ms** |
| 3 | `slot (start_at)` → `idx_slot_start` | **加**（原需求写的是 `slot(shop_id)`，复核后替换） | 派单列表 26.2ms → **0.771ms**；slot 扫描 40,015 行 → **60 行** |
| 4 | `slot (shop_id)` | **不加** | 与既有 `idx_slot_shop_start(shop_id,start_at)` 前缀重复，优化器不选；强制从 task 驱动反而 63ms |
| 5 | `booking_order (shop_id, created_at, id)` | **不加** | 既有 `idx_order_shop_created` 已覆盖 keyset；加显式 `id` 后计划与耗时不变（0.079ms → 0.062ms，噪声内） |
| 6 | `notification_record (receiver_type, receiver_id, channel, id)` | **不加** | 现有 `idx_notify_inbox` 已让小程序收件箱稳定在 1.2ms；新增索引写放大不划算 |

**最终交付**：`db-v2/migration-b25-perf.sql`、`db-v2/rollback-b25-perf.sql`，一对幂等脚本；迁移实测 **0.79s**，3 个索引合计约 **8.5MB**（本压测数据量），全部 `ALGORITHM=INPLACE, LOCK=NONE`。

---

## 1. 复核环境与数据量

### 1.1 环境

| 项 | 值 |
|---|---|
| 版本 | `8.0.43` Community（InnoDB） |
| 字符集 / 排序 | `utf8mb4` / `utf8mb4_0900_ai_ci` |
| 时区 | `+08:00` |
| 实例 | 本地隔离实例，端口 3307，未接生产 |
| 表 / 视图 | 82 / 8 |

### 1.2 压测数据量（合成数据，非生产）

| 表 | 行数 | 表 | 行数 |
|---|---|---|---|
| shop | 5 | booking_order | 100,002 |
| room / theme | 20 / 30 | checkin_code | 100,000 |
| slot | 40,015 | payment_record | 75,000 |
| task | 100,003 | refund_record | 20,000 |
| user_account / staff | 300 / 205 | notification_record | 100,000 |

> 口径说明：下文耗时全部来自 `EXPLAIN ANALYZE` 的 actual time，取 3 次运行的中间值；用于同机“改前/改后”横向对比，绝对值不代表生产 SLA。

### 1.3 复核对象

代码中的真实 SQL：

- 核销台查 6 位码：`apps/api/src/modules/orders/orders.service.ts:1136-1155`
- 小程序单场消息流：`apps/api/src/modules/notifications/notifications.service.ts:406-412`
- 小程序多场提醒状态：`apps/api/src/modules/notifications/notifications.service.ts:354-362`
- 派单列表：`apps/api/src/modules/tasks/tasks.service.ts:84-104`
- 订单列表 / keyset 边界：`apps/api/src/modules/orders/orders.service.ts:191-201`
- 小程序收件箱：`apps/api/src/modules/notifications/notifications.service.ts:290-297`

---

## 2. 加索引前后对比

### 2.1 核销码：`checkin_code (shop_id, code6)`

**现状**：唯一键 `uk_checkin_active(shop_id, active_code6)` 的第二列是“仅 ACTIVE 才有值”的生成列，`WHERE cc.code6=? AND cc.shop_id=?` 用不上它，只能按 `shop_id` 前缀扫全店核销码。

```sql
ALTER TABLE checkin_code
  ADD INDEX idx_checkin_shop_code6 (shop_id, code6),
  ALGORITHM=INPLACE, LOCK=NONE;
```

| | 执行计划 | 扫描 | 耗时 |
|---|---|---|---|
| 改前 | `Index lookup on cc using uk_checkin_active (shop_id=1)` + filter `code6` | 20,004 行 | **25.6ms** |
| 改后 | `Index lookup on cc using idx_checkin_shop_code6 (shop_id=1, code6='016002')` | 1 行 | **0.059ms** |

关键计划原文：

```text
-- 改前
-> Filter: (cc.code6 = '016002')  (actual time=36.2..36.2 rows=1)
    -> Index lookup on cc using uk_checkin_active (shop_id=1)
       (actual time=2.39..34.8 rows=20004)

-- 改后
-> Index lookup on cc using idx_checkin_shop_code6 (shop_id=1, code6='016002'),
   with index condition: (cc.code6 = '016002')
   (actual time=0.0369..0.0384 rows=1)
```

**收益成立**：核销是门店前台高频操作，且扫描量与单店历史核销码总量线性相关；索引体积 +3.5MB，`checkin_code` 写量低（每单一条），可接受。

### 2.2 小程序消息流：`notification_record (slot_id, audience, channel, id)`

**现状**：8 个索引中没有一个以 `slot_id` 打头；`channel='INBOX' AND audience='PLAYER' AND slot_id IN (...)` 只能倒序全表扫。

```sql
ALTER TABLE notification_record
  ADD INDEX idx_notify_slot_aud (slot_id, audience, channel, id),
  ALGORITHM=INPLACE, LOCK=NONE;
```

| 查询 | 改前 | 改后 |
|---|---|---|
| 单场消息 `slot_id=?` + `ORDER BY id DESC LIMIT 20` | 扫 100,000 行 / **56.3ms** | 扫 3 行 / **0.030ms** |
| 100 场提醒状态 `slot_id IN (1..100)` | 扫 100,000 行 / **87.3ms** | 扫 300 行 / **0.763ms** |

关键计划原文：

```text
-- 改前（单场）
-> Filter: (slot_id=1 and audience='PLAYER' and channel='INBOX')
    -> Index scan on notification_record using PRIMARY (reverse)
       (actual time=0.0286..50.6 rows=100000)

-- 改后（单场）
-> Index lookup on notification_record using idx_notify_slot_aud
   (slot_id=1, audience='PLAYER', channel='INBOX') (reverse)
   (actual time=0.0402..0.0434 rows=3)

-- 改后（100 场）
-> Index range scan on notification_record using idx_notify_slot_aud
   over (slot_id=1 ... ) OR ... (98 more)
   (actual time=0.0416..0.882 rows=300)
```

**收益成立**：单场/多场两条路径同时受益；索引体积 +3.5MB，`notification_record` 是纯追加表，写放大可接受。

### 2.3 派单列表：`slot (start_at)`（替代原需求的 `slot(shop_id)`）

**现状**：`tasks.service.ts` 只传 `k.shop_id` 与 `s.start_at` 范围，没有 `s.shop_id`。`slot` 上以 `start_at` 打头的索引不存在，优化器只能 `Table scan on s (40,015 行)`。

```sql
ALTER TABLE slot
  ADD INDEX idx_slot_start (start_at),
  ALGORITHM=INPLACE, LOCK=NONE;
```

| | 执行计划 | 扫描 | 耗时 |
|---|---|---|---|
| 改前 | `Table scan on s` | 40,015 行 | **26.2ms** |
| 改后 | `Index range scan on s using idx_slot_start` | 60 行 | **0.771ms** |

关键计划原文：

```text
-- 改前
-> Filter: (s.start_at >= '2026-12-16' and s.start_at < '2026-12-17')
    -> Table scan on s  (actual time=0.596..21.6 rows=40015)

-- 改后
-> Index range scan on s using idx_slot_start
   over ('2026-12-16 00:00:00' <= start_at < '2026-12-17 00:00:00')
   (actual time=0.121..0.148 rows=60)
```

**为什么不是 `slot(shop_id)`**：

1. `slot` 已有 `idx_slot_shop_start(shop_id, start_at)`，`slot(shop_id)` 只是它的最左前缀，属于重复索引；
2. 实测新增 `slot(shop_id)` 后，Q9 的执行计划仍选 `idx_slot_start`，耗时无变化；
3. 若强制从 `task` 侧驱动（`idx_task_shop_status(shop_id)`），要扫 20,004 条 task 再逐条回表 slot，实测 **63ms**，比改前更差。

因此**不加** `slot(shop_id)`，改为补真正缺失的 `start_at` 维度。该索引同时让“只按日期跨店查场次”的报表类查询具备可用范围扫描。

---

## 3. 明确不成立 / 不加的索引

### 3.1 `booking_order` keyset 分页索引：不加

订单 keyset 查询：

```sql
WHERE o.shop_id = 1
  AND (o.created_at < ? OR (o.created_at = ? AND o.id < ?))
ORDER BY o.created_at DESC, o.id DESC
LIMIT 20
```

| 方案 | 计划 | 耗时 |
|---|---|---|
| 既有 `idx_order_shop_created(shop_id, created_at)` | `Index range scan ... (reverse)` | **0.079ms** |
| 再加 `(shop_id, created_at, id)` | 仍选 `idx_order_shop_created`，计划不变 | 0.062ms（噪声内） |

原因：InnoDB 二级索引叶子节点隐式带主键 `id`，`(shop_id, created_at)` 已能同时满足 `shop_id` 过滤与 `(created_at, id)` 的排序/边界。显式加 `id` 不产生新能力，只增加索引体积与写放大。**不加**。

> 订单深分页 `LIMIT 20 OFFSET 20000` 改前 166ms、改后 165ms，不是索引问题：优化器必须先物化 20,004 行再丢弃前 20,000 行。需要开发侧改 keyset（`dba-health.md` P1-5），本补丁不动查询。

### 3.2 `slot(shop_id)`：不加

见 §2.3：前缀重复 + 优化器不选 + 强制计划更差。

### 3.3 `notification_record (receiver_type, receiver_id, channel, id)`：不加

小程序收件箱 `receiver_type='WX_USER' AND receiver_id=? AND channel='INBOX' ORDER BY id DESC LIMIT 20`：

| | 计划 | 扫描 | 耗时 |
|---|---|---|---|
| 现状 | `idx_notify_inbox(receiver_type, receiver_id, read_at, created_at)` | 334 行 + 排序 | **1.16ms** |

1.2ms 已在可接受范围；新增四列索引会让 10 万级纯追加表再多一棵索引树，收益不足以抵消写放大。**不加**，后续若单用户消息量到万级再用慢查询数据评估。

### 3.4 报表 `DATE(col)=?` / 订单 COUNT：本轮不加索引

- `reports.service.ts` 的 `DATE(s.start_at)=?`、`DATE(o.paid_at)=?` 属于非 sargable，索引无法生效；正确做法是开发改成半开区间（`dba-health.md` P1-3）。
- 订单 COUNT 走 `idx_order_shop_status_created`，60~76ms 主要花在 20,004 次 `slot` 回表；这是“COUNT 与明细不同源 + 无谓 JOIN”，不是缺索引。
- 本轮严格只做索引，不用函数索引去兜 `DATE()`：函数索引会与 `idx_slot_start` 功能重叠，且 `refund_record` 的 `DATE(COALESCE(...))` 仍覆盖不到，属于代码层问题。

---

## 4. 迁移与回滚脚本

### 4.1 文件

| 文件 | 作用 |
|---|---|
| `db-v2/migration-b25-perf.sql` | 新增 3 个索引；幂等、自动判重、表不存在即中止 |
| `db-v2/rollback-b25-perf.sql` | 只删这 3 个索引；幂等、列签名不符即拒绝删除 |

### 4.2 幂等设计

- 每个索引先查 `information_schema.statistics`：同名存在 → `SKIP`；
- 再按 `GROUP_CONCAT(column_name ORDER BY seq_in_index)` 做“列顺序签名”判重：同列同序但不同名 → `SKIP`，绝不重复建；
- 表不存在 → `SIGNAL SQLSTATE '45000'` 中止，避免在错误库执行；
- 回滚时索引存在但列签名不符 → `SIGNAL` 拒绝删除，避免误删同名他人索引；
- 全部 DDL 带 `ALGORITHM=INPLACE, LOCK=NONE`，并设 `lock_wait_timeout=30`，拿不到 MDL 快速失败而不是阻塞业务。

### 4.3 实测结果

| 步骤 | 结果 |
|---|---|
| 空索引状态执行迁移 1 次 | `ADDED` ×3，exit 0，**0.79s** |
| 连续执行第 2 次 | `SKIP` ×3，exit 0 |
| 回滚 1 次 | `DROPPED` ×3，exit 0 |
| 连续回滚第 2 次 | `SKIP` ×3，exit 0 |
| 回滚后重放迁移 1 次 | `ADDED` ×3，exit 0 |
| 重放后第 2 次 | `SKIP` ×3，exit 0 |
| 构造“同名但列不同”的索引后回滚 | `ERROR 1644 ... column signature mismatch, refuse to drop`，未误删 |

### 4.4 影响范围与成本

| 表 | 索引数（前→后） | 新增索引体积 | 说明 |
|---|---|---|---|
| `checkin_code` | 4 → 5 | 3.5MB | 每单一条码，写量低 |
| `notification_record` | 8 → 9 | 3.5MB | 纯追加表；已有 8 个索引，新增 1 个 |
| `slot` | 9 → 10 | 1.5MB | 排期创建/状态更新时维护；写频次中等 |

- 在线 DDL：`ADD INDEX` 为 INPLACE，不重建表，不阻塞 DML；仍需短暂 MDL，建议避开排期批量导入与营业高峰。
- 磁盘：按本数据量新增约 8.5MB；生产按行数线性放大，执行前确认 `innodb` 数据盘余量 ≥ 新增索引预估的 3 倍。
- 回滚：`DROP INDEX` 同为 INPLACE；回滚后查询会退回改前计划，属预期。
- 兼容性：目标 MySQL 8.0.12+ 均支持；若生产小版本低于 8.0.12，需先在预发验证 `ALGORITHM=INPLACE`（本环境 8.0.43 全绿）。

---

## 5. 复现步骤

```bash
# 1) 本地 MySQL 8.0.43，端口 3307
# 2) 建 82 表库（与 preview/v1.2-integration 对应，未应用 npc-p0）
mysql < schema.sql
mysql < db-v2/migration.sql
mysql < db-v2/seed.sql
mysql storyhouse < db-v2/migration-b0-notification.sql
mysql storyhouse < db-v2/migration-b2-1-staff.sql
mysql storyhouse < db-v2/migration-b2-1-fix.sql
mysql storyhouse < db-v2/migration-b25-block3.sql
mysql storyhouse < db-v2/migration-b25-block4.sql
mysql storyhouse < db-v2/migration-b25-block4-soft-delete.sql
mysql storyhouse < db-v2/migration-b26-role.sql
# 3) 造压测数据：5 店 / 2 万房间级 slot / 4 万场次 / 10 万订单 / 10 万码 / 10 万任务 / 10 万消息
# 4) 逐条执行 EXPLAIN ANALYZE（见 deliverables/b25-perf/explain-evidence.txt）
mysql storyhouse < db-v2/migration-b25-perf.sql
mysql storyhouse < db-v2/rollback-b25-perf.sql
```

---

## 6. 风险、边界与待确认

1. **数据为合成压测数据**：本环境无生产访问权，数据分布按 5 店 / 18 个月 / 10 万订单构造；绝对值不代表生产 SLA，但“扫描行数下降”的结论与数据分布无关。
2. **82 表口径**：按 `schema.sql + migration.sql + B0 + B2-1 + B2-1-fix + B2.5-block3/block4/soft-delete + B2.6-role` 构建，共 82 表 + 8 视图；`migration-npc-p0.sql` 未应用。若目标库已应用 npc-p0（84 表），本补丁仍可直接执行，索引目标表不受影响。
3. **未改业务代码**：`DATE()` 非 sargable、订单深分页、归因/派单缺 `s.shop_id` 等仍需开发按 `dba-health.md` P1-3/P1-4/P1-5 修改；本轮不越界。
4. **未执行生产变更**：脚本只在本机隔离实例验证；上线前需在预发同版本实例重跑一次迁移 + 回滚，并确认磁盘、MDL 窗口与备份。
5. **未 push / merge**：变更仅提交在本地 `feature/v1.2-perf-index` 分支，bundle 见共享盘。
6. **迁移台账**：本补丁只做 DDL，未写 `schema_migration`（与 B0 / B2-1 补丁现状一致）；如需审计登记，建议另加 `v1.2.0-b25-perf` 一行，避免脚本把“索引迁移”和“台账写入”耦合成一个失败点。
