# storyhouse-booking 数据层体检与 B2-1 上线准备

> 执行人：数据库管理员（DBA）
> 执行日期：2026-12-16
> 代码基线：`main` = B2（49782e0，merge PR #2）；B2-1 = 交接包 commit `02e9377`（`db-v2/migration-b2-1-staff.sql`）
> 脚本基线：`schema.sql` + `db-v2/migration.sql` + `db-v2/seed.sql` + `db-v2/migration-b0-notification.sql` + `db-v2/migration-b2-1-staff.sql`（均取自 DBA 交付包，仓库内只有 B0 补丁）
> 环境：本地真实 **MySQL 8.0.43 Community**（InnoDB，`utf8mb4_0900_ai_ci`，`default-time-zone=+08:00`，buffer pool 512MB，单实例）
> 操作边界：全部在隔离测试实例执行；**未触碰生产库，未改业务代码，未提交 commit**

---

## 0. 结论速览

| # | 结论 | 等级 | 证据位置 |
|---|---|---|---|
| 1 | **B2-1 迁移能跑通且幂等，但 `sh_app` 对 5 张 B2-1 必需表零授权**，上线后打卡/请假/微信绑定全部报 1142 | **P0** | §5.2 实测 1142 |
| 2 | B2-1 回滚脚本在**存在 STAFF 成员时直接失败**（ERROR 1451），且失败前已删掉权限行，留下半回滚状态 | **P0** | §3.3.1 |
| 3 | 核销台按 6 位码查询走 `(shop_id)` 前缀扫全部门码（100k 行扫 20,036 行 / 36.6ms），缺 `(shop_id, code6)` 索引 | **P1** | §4 Q8 / A1 |
| 4 | 小程序消息流 `slot_id + audience + channel` 无索引，**全表倒序扫 100,000 行 / 46.2ms** | **P1** | §4 Q16 / A2 |
| 5 | 报表/看板大量 `DATE(col) = ?` 非 sargable，导致按门店历史全扫；派单列表出现 **slot 全表扫描 40,015 行** | **P1** | §4 Q2/Q3/Q9/Q18/Q19 |
| 6 | 恢复校验脚本 `EXPECTED_OBJECTS=36` 是 V1 口径，V2 实测 86 → **每次恢复演练都会误报失败** | **P1** | §6.2 |
| 7 | `audit_log` / `notification_record` / `track_event` / `idempotency_record` **无任何清理或归档机制**，且审计表 7 个索引、索引体积 > 数据体积 | **P1** | §7 |
| 8 | 8 个视图全部 `SQL SECURITY DEFINER = root@localhost`，跨实例恢复或 DBA 账号变动会报 1449 | **P2** | §2.6 |
| 9 | `slot.sale_mode DEFAULT 'MIXED'` 与自身 CHECK 冲突：**任何省略 sale_mode 的 INSERT 必失败** | **P2** | §2.5 |
| 10 | 迁移台账只记 `v2.0.0`，B0 / B2-1 补丁未登记，无法审计"线上到底打了哪些补丁" | **P2** | §2.7 / §3.2 |

**上线 B2-1 前必须完成（P0）**：补 B2-1 授权 + 修回滚顺序/守卫。两项都属于脚本级改动，漏掉任意一项会导致 B2-1 验收时必然失败。

---

## 1. 实测环境与数据量

### 1.1 环境

| 项 | 值 |
|---|---|
| 版本 | `8.0.43` Community（InnoDB） |
| 字符集/排序 | `utf8mb4` / `utf8mb4_0900_ai_ci`（server + 库 + 表 + 列全一致） |
| 时区 | 全局/会话 `+08:00`，`system_time_zone=CST` |
| sql_mode | MySQL 默认严格模式（`ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,...`） |
| binlog | `log_bin=ON`，`binlog_format=ROW`，`sync_binlog=1`，保留 30 天 |
| slow log | 默认 `OFF`，`long_query_time=10`（见 P2-6） |

### 1.2 对象规模

| 阶段 | 表 | 视图 | 索引对象 |
|---|---|---|---|
| V1 `schema.sql` | 33 | 3 | — |
| V2 `migration.sql` | 75 | 7 | — |
| B2-1 `migration-b2-1-staff.sql` | **78** | **8** | — |
| 最终实测 | 78 | 8 | **294**（含验证用临时新增 2 个；外键 106，全部有前缀索引，无缺失） |

与任务描述的「75 表 + 7 视图」一致；叠加 B2-1 后为 78 + 8（新增 3 表 + `v_staff_income`）。

### 1.3 压测数据量（用于执行计划，非生产数据）

| 表 | 行数 | 表 | 行数 |
|---|---|---|---|
| shop | 5 | booking_order | 100,002 |
| room / theme | 20 / 30 | order_participant | 100,000 |
| slot | 40,015 | payment_record | 75,000 |
| task | 100,003 | refund_record | 20,000 |
| staff | 205 | checkin_code / checkin_record | 100,000 / 100,000 |
| staff_attendance | 60,000 | audit_log | 100,000 |
| notification_record | 100,000 | track_event | 100,000 |
| idempotency_record | 100,000 | | |

总量 317.8MB：**数据 106.8MB，索引 217.0MB（索引是数据的 2 倍）**。

> 口径说明：下文耗时均为本机真实执行（`EXPLAIN ANALYZE` actual time），数量级用于横向对比"改前/改后"，不代表生产 SLA。

---

## 2. 迁移链实测（B2）

### 2.1 执行结果

| 步骤 | 结果 | 耗时 | 结果对象 |
|---|---|---|---|
| `mysql < schema.sql` | ✅ 0 错误 | 0.85s | 33 表 + 3 视图 |
| `mysql < db-v2/migration.sql` | ✅ 0 错误（含自检输出：`shop_without_tenant=0 / theme_unreviewed=0 / orders_without_source=0 / fk_count=98 / index_count=279`） | 4.51s | 75 表 + 7 视图 |
| `mysql < db-v2/seed.sql` | ✅ 0 错误 | 0.07s | 权限 40 / 角色 10 / 模板 26 |
| `npm run seed`（`ALLOW_DEMO_SEED=1` + owner） | ✅ `{slots:15, orders:2, tasks:3, checklists:1}` | ~3s | 演示数据 |
| `mysql < migration-b0-notification.sql` | ✅ | <0.1s | provider 列 + `MOCK_SENT` |
| `mysql < migration-b2-1-staff.sql` | ✅ | 0.53s | 78 表 + 8 视图 |

### 2.2 幂等性

| 脚本 | 二次执行 | 结论 |
|---|---|---|
| `db-v2/migration.sql` | ✅ exit 0，表数仍 75 | 幂等（`IF NOT EXISTS` + information_schema 判重过程） |
| `db-v2/seed.sql` | ✅ exit 0，角色/权限/模板数量不变 | 幂等（`ON DUPLICATE KEY UPDATE`，无 DELETE/TRUNCATE） |
| `migration-b0-notification.sql` | ✅ 连续 2 次 exit 0 | 幂等 |
| `migration-b2-1-staff.sql` | ✅ 连续 2 次 exit 0，对象数不变 78/8 | 幂等 |
| `schema.sql` | ❌ `ERROR 1050 Table 'shop' already exists`（第 26 行） | **按设计只用于首次初始化**，但 README 未标注"不可重跑" |

**建议**：`schema.sql` 头部补一句"仅首次初始化，重复执行会 1050；升级请只跑 migration"，或改造为 `CREATE TABLE IF NOT EXISTS`（不推荐，会掩盖表结构漂移）。

### 2.3 字符集 / 排序规则

- 78 张表、全部字符列均为 `utf8mb4_0900_ai_ci`，**无一张表或一列漂移**（information_schema 全量比对，0 例外）。
- emoji 写入验证：`'🎭 沉浸式·测试🈵'` → 存 9 字符 / 26 字节，读回一致。
- ⚠️ 排序规则副作用：`ai_ci` 大小写与重音不敏感，实测 `Cafe` 与 `CAFÉ` 命中同一条唯一键（`theme` 唯一约束）。对中文无影响，但 `order_no` / `refund_no` / `out_trade_no` 建议改用 `ascii_bin` 或加前缀校验，避免 `T123abc` 与 `t123ABC` 被判重。

### 2.4 时区

- 脚本全部显式 `SET time_zone='+08:00'`；`DATETIME` 存本地时间（无 `TIMESTAMP` 列，0 例外），与 `db-design.md` D4 一致。
- ⚠️ **实测风险**：用未固定时区的连接写入，`CURRENT_TIMESTAMP` 落的是 UTC 墙钟时间，且读回不换算 → 静默 8 小时偏差。

```sql
SET time_zone='+00:00';
INSERT INTO shop (name,city,address,phone) VALUES ('时区探针',...);
-- 实测落库 created_at = 2026-12-16 03:03:34，而本地时间是 11:03:34
```

- 结论：时区正确性完全依赖"每个连接都设 +08:00"。当前 `docker-compose.yml` 只给了 `TZ: Asia/Shanghai`，**没有 `--default-time-zone`**；一旦基础镜像或宿主机 TZ 变化，默认值就会漂。建议 P2-5。

### 2.5 JSON / 生成列 / CHECK

| 项 | 实测 |
|---|---|
| JSON 列 | 24 个（`audit_log.before_data/after_data`、`shop_app_config.config`、`notification_record.payload`、`staff_leave.conflict_task_ids` 等），写入/读取正常，`JSON_SET`/`JSON_EXTRACT` 路径可用 |
| 生成列 | `slot.buffer_end_at`（STORED，配 `idx_slot_room_buffer`）、`booking_order.contact_phone_last4`（VIRTUAL，配 `idx_order_phone_last4`）、`checkin_code.active_code6`（STORED，唯一键）、`wx_user.phone_masked`、`task.active_staff_id`（STORED，唯一键）、B2-1 `staff_attendance.task_key`、`staff_makeup_request.active_flag` 全部生效 |
| CHECK | 全部 8.0.16+ 原生强制；实测违反即报 3819 |
| ⚠️ 设计瑕疵 | `slot.sale_mode DEFAULT 'MIXED'` + `ck_slot_mixed_price(sale_mode<>'MIXED' OR (package_price>0 AND seat_price>0))` 互相矛盾：**不显式传 sale_mode 的 INSERT 必然 3819**。压测首次生成数据即踩中 |
| ⚠️ B2-1 注释不一致 | `shop_attendance_site.radius_m` 注释写"门店可配 100-500"，CHECK 是 `BETWEEN 50 AND 2000`，默认 200。三者需统一 |

### 2.6 视图

| 视图 | 可查询 | 行数 | 备注 |
|---|---|---|---|
| `v_slot_occupancy` | ✅ | 40,015 | V2 覆盖 V1 定义，列向后兼容 |
| `v_slot_role_coverage` | ✅ | 30 | 看板缺口用，`sh_app` 已授权 |
| `v_order_masked` | ✅ | 100,002 | **代码中零引用**（死对象） |
| `v_wx_user_masked` | ✅ | 0 | 未授权给 `sh_app`，代码零引用 |
| `v_order_attribution` | ✅ | 100,002 | 5 处报表引用，已授权 |
| `v_revenue_ledger` | ✅ | 95,003 | 已授权 |
| `v_ai_cost_daily` | ✅ | 0 | 未授权，代码零引用 |
| `v_staff_income`（B2-1） | ✅ | 266 | **未授权**，且 `staff-income.service.ts` 直接查 `task` 而未用该视图 |

**视图级问题**：
1. **8/8 全部 `SQL SECURITY DEFINER`，DEFINER=`root@localhost`**。跨实例恢复、DBA 账号改名/删除后，视图立刻 `ERROR 1449`；且视图会以 root 权限读底层表，绕过 `sh_app` 的列级最小权限。建议改为 `SQL SECURITY INVOKER` 或专用不可登录的 `view_owner` 账号，并在恢复 runbook 里包含 DEFINER 检查。
2. `v_staff_income` 与 `staff-income.service.ts` 是**同一指标的两套口径**（一个走视图、一个走明细 SQL），存在"合计=明细之和"被打破的风险 —— 二选一，建议保留代码路径并删视图（或反过来，但必须单源）。

### 2.7 B2-1 迁移专项风险（上线前逐条确认）

| # | 风险 | 说明 | 等级 |
|---|---|---|---|
| B-1 | **字段名与任务描述不一致** | 任务说 B2-1 会新增 `conflict_hold`，实际交接包只有 `staff_leave.conflict_task_ids`（JSON）。若验收修复中新增 `conflict_hold`，则 `migration-b2-1-staff.sql` 不是最终版，**上线前必须重新取最新脚本并在本环境重跑** | P0（待确认） |
| B-2 | 授权缺失 | 5 张表 + 1 视图未授权 → 见 §5.2 | P0 |
| B-3 | 回滚不可用 | 有 STAFF 成员时 1451 失败 → 见 §3.3.2 | P0 |
| B-4 | 未登记台账 | 迁移结束未写 `schema_migration`（B0 同样缺失），只有 `v2.0.0` 一行 | P2 |
| B-5 | 新增 CHECK 与注释冲突 | 见 §2.5 | P2 |
| B-6 | 生成列唯一键语义 | `uk_att_dedup(staff_id,biz_date,type,task_key)`、`uk_makeup_active(...active_flag)` 依赖 NULL 不参与唯一性，语义正确，但 `active_flag` 为 `TINYINT`（有符号）而其余派生列为 `TINYINT(1)`，风格不统一 | P2 |
| B-7 | DDL 锁 | 5 次 `ADD COLUMN ... AFTER` 在 8.0.43 走 INSTANT（实测 0.53s 含建表），但**若目标实例是 8.0.11~8.0.28，`AFTER` 位置会退化为 COPY 重建**。需核对生产小版本 | P2 |

---

## 3. 回滚实测

### 3.1 B2-1 回滚（干净库）

| 场景 | 结果 |
|---|---|
| 无业务数据，连续执行 2 次 | ✅ exit 0；对象回到 75 表 / 7 视图；`staff_leave` 5 个新列全部移除 |

### 3.2 V2 全量回滚（克隆库，含数据）

| 项 | 实测 |
|---|---|
| 方式 | `mysqldump` 克隆到 `storyhouse_rb` → `sed` 改 `USE` → 执行 `rollback.sql` |
| 结果 | ✅ 5.97s 完成，无报错 |
| 残留 | **36 表 / 4 视图**：V1 的 33 表 + B2-1 的 `shop_attendance_site`、`staff_attendance`、`staff_makeup_request`，以及 `v_staff_income` |
| 脚本自检 | 输出 `base_tables_after_rollback=36`，而脚本注释写"期望 33" —— **只是 SELECT，不报错**，容易被当成通过 |

**结论**：回滚必须严格倒序 `rollback-b2-1-staff.sql → rollback-b0-notification.sql → rollback.sql`；`rollback.sql` 自身也需要补 B2-1 对象兜底或把自检改成断言。

### 3.3 回滚的两个真实故障

#### 3.3.1 STAFF 成员存在时，B2-1 回滚直接失败（P0）

复现：`INSERT INTO shop_member (shop_id,user_id,role_code) VALUES (2,1,'STAFF');` 后执行 `rollback-b2-1-staff.sql`：

```
ERROR 1451 (23000) at line 22: Cannot delete or update a parent row:
a foreign key constraint fails (`storyhouse`.`shop_member`, CONSTRAINT `fk_member_role`
FOREIGN KEY (`role_code`) REFERENCES `sys_role` (`code`))
```

失败点在 `DELETE FROM sys_role WHERE code='STAFF'`。由于 mysql 客户端遇错即停，**此时前面 3 条 DELETE 已执行** → 权限行没了、角色和表还在，业务处于"权限被删但表可用"的半回滚态。B2-1 一旦有人用 STAFF 身份登录过（必然发生），这条回滚路径就不可用。

修复建议（P0）：

```sql
-- 回滚脚本头部加守卫，先检查再动数据
SELECT COUNT(*) INTO @staff_members FROM shop_member WHERE role_code='STAFF';
-- >0 时 SIGNAL 中止，并提示先执行：
--   UPDATE shop_member SET role_code='FRONT_DESK' WHERE role_code='STAFF';  （需业务确认映射）
-- 或反向：先删 view/表，再删权限，最后才删角色
```

同时把删除顺序改为 **视图 → 表 → 权限 → 角色**，并给 `sys_role` 删除包一层"存在引用则跳过 + 输出告警"。

#### 3.3.2 B0 回滚会整表重建（P2）

`rollback-b0-notification.sql` 用 `ALTER TABLE ... MODIFY status ENUM(...)` **移除枚举值**，MySQL 只能 COPY 重建。生产 `notification_record` 若已到百万行，回滚会在维护窗口内长时间持写锁。建议：保留 `MOCK_SENT` 枚举值只回退代码，或先归档旧表再重建。

---

## 4. 核心查询索引覆盖审计

> 方法：从代码里摘出真实 SQL（`slots.service.ts` / `orders.service.ts` / `reports.service.ts` / `tasks.service.ts` / B2-1 `staff-*.service.ts`），在压测数据上跑 `EXPLAIN ANALYZE`，再对问题查询做"改写/加索引"对照实验。

### 4.1 总览

| 查询 | 代码位置 | 现状计划 | 实测 | 风险类型 |
|---|---|---|---|---|
| Q1 排期列表 | `slots.service.ts:101-105` | `idx_slot_shop_start` range + sort | 0.40ms / 72 行 | 正常（可消 sort） |
| Q2 看板今日场次 | `reports.service.ts:150` | `idx_slot_mini(shop_id)` + `cast(start_at as date)` | 2.05ms / **扫 15,302 索引项** | 非 sargable |
| Q3 看板当日订单聚合 | `reports.service.ts:178-185` | 同上 + `DATE(paid_at)` | 3.23ms / 扫 8,015 项 | 非 sargable |
| Q4 订单列表 COUNT | `orders.service.ts:190` | `idx_order_shop_status_created` | 25.3ms / 6,679 行 | 可接受（与明细不同源） |
| Q5 订单首页 | `orders.service.ts:194` | `idx_order_shop_created` 反向 | 0.29ms / 58 行 | 正常 |
| Q6 订单深分页 OFFSET 20000 | 同上 | 排序 6,679 行 | **28.7ms** | 大分页 |
| Q7 订单 DM 范围 EXISTS | `orders.service.ts:135` | `idx_task_staff_status` 驱动 | 0.019ms（该人无任务） | 正常，但**语义放大**：一个 DM 的任务会让订单列表按他人可见范围走 |
| Q8 核销台查 6 位码 | `orders.service.ts:1149` | `uk_checkin_active(shop_id)` + `code6` 过滤 | **36.6ms / 扫 20,036 行** | **缺索引 + 全扫** |
| Q9 派单列表（门店+当日） | `tasks.service.ts:82-97` | **Table scan on slot (40,015 行)** | **16.1ms** | **全表扫描** |
| Q10 我的收入明细 | B2-1 `staff-income.service.ts:28` | `idx_task_staff_status` range | 5.25ms / 999 行 | 正常（有 sort） |
| Q11 `v_staff_income`（带 staff 过滤） | 视图 | 物化 + 下推 | 6.25ms / 4 行 | 可用 |
| Q11' `v_staff_income`（不带 staff） | 视图 | **Table scan task 100,003 行 → 物化** | **335ms** | 全表聚合 |
| Q12 打卡本人当月 | B2-1 `staff-attendance.service.ts:197` | `uk_att_dedup` range | 0.11ms | 正常 |
| Q13 打卡门店当日 | B2-1 `staff-attendance.service.ts:407` | `idx_att_shop_date` | 0.08ms | 正常 |
| Q14 审计按对象追溯 | `slots.service.ts:155` | `idx_audit_object` | 0.015ms | 正常 |
| Q15 审计按门店+时间 | `audit` 导出 | `idx_audit_shop_time` range | 0.63ms / 288 行 | 正常 |
| Q16 小程序消息流 | `notifications.service.ts:405` | **Index scan PRIMARY 倒序 100,000 行** | **46.2ms** | **缺索引 + 全扫** |
| Q17 未读数 | `notifications.service.ts:242` | `idx_notify_inbox` | 0.015ms | 正常 |
| Q18 报表按日聚合 | `reports.service.ts:250-258` | `idx_slot_mini` + `cast(...)` | 5.54ms / 扫 15,302 项 | 非 sargable |
| Q19 报表渠道分布 | `reports.service.ts:367-371` | `idx_order_phone_last4(shop_id)` 扫 20,037 订单 + `DATE()` | **61.4ms** | 非 sargable + 索引选错 |
| Q20 支付对账 | `payments` 对账 | `idx_pay_status_created` | 0.84ms / 540 行 | 正常 |
| Q21 归因报表（视图） | `reports.service.ts:651` | **Covering index scan on slot 40,015 行** | **12.3ms** | 全表扫描 |

### 4.2 三个"必须改"的索引（含实测收益）

#### ① 核销码：`checkin_code (shop_id, code6)`（P1）

现状：唯一键是 `uk_checkin_active(shop_id, active_code6)`，而 `active_code6` 是"仅 ACTIVE 时有值"的生成列；查询条件用的是 `code6`，**用不上该唯一键的第二列**，退化为按 `shop_id` 前缀扫全店码。

```sql
ALTER TABLE checkin_code
  ADD INDEX idx_checkin_shop_code6 (shop_id, code6),
  ALGORITHM=INPLACE, LOCK=NONE;
```

| | 扫描行 | 实测 |
|---|---|---|
| 改前 | 20,036 | 36.6ms |
| 改后 | 1 | **0.02ms** |

写放大代价：`checkin_code` 现有 4 个索引 → 5 个，该表写量低（每单一条码），可接受。

#### ② 小程序消息流：`notification_record (slot_id, audience, channel, id)`（P1）

现状：`notifications.service.ts:405`（单场消息）与 `:353`（多场消息）都是 `channel='INBOX' AND audience='PLAYER' AND slot_id IN (...)`，现有 9 个索引里没有一个以 `slot_id` 打头，优化器只能倒序全表扫。

```sql
ALTER TABLE notification_record
  ADD INDEX idx_notify_slot_aud (slot_id, audience, channel, id),
  ALGORITHM=INPLACE, LOCK=NONE;
```

| | 扫描行 | 实测 |
|---|---|---|
| 改前 | 100,000 | 46.2ms |
| 改后 | 0 | **0.013ms** |

#### ③ 归因报表：给视图查询补 `s.shop_id = ?`（P1，代码层，无需 DDL）

现状：`FROM v_order_attribution a JOIN slot s ON s.id = a.slot_id WHERE a.shop_id = ? AND s.start_at >= ?` —— 只过滤了视图别名 `a.shop_id`，优化器无法把它下推到 `slot`，于是覆盖索引全扫 40,015 行。

改写（开发改一行，DBA 只提供结论）：

```sql
FROM v_order_attribution a JOIN slot s ON s.id = a.slot_id
WHERE a.shop_id = ? AND s.shop_id = ?          -- ← 新增这一条
  AND s.start_at >= ? AND s.start_at < ?
```

| | 扫描行 | 实测 |
|---|---|---|
| 改前 | 40,015 | 12.3ms |
| 改后 | 72 | **0.77ms（16×）** |

### 4.3 非 sargable 的 `DATE()` 问题（P1，代码层，影响面最大）

`reports.service.ts` 与 `weekly-report.service.ts` 共 14 处用 `DATE(col) = ?` 或 `DATE(col) BETWEEN ?`，`slot`/`booking_order`/`refund_record` 上**所有时间索引全部失效**。

| 位置 | 现状写法 | 应改为 |
|---|---|---|
| `reports.service.ts:150` | `DATE(s.start_at) = ?` | `s.start_at >= ? AND s.start_at < ?` |
| `reports.service.ts:184` | `DATE(s.start_at) = ?` | 同上 |
| `reports.service.ts:193` | `DATE(COALESCE(r.finished_at,r.created_at)) = ?` | 加 STORED 生成列 `settled_date` 并建索引，或拆成 `(finished_at IS NOT NULL AND finished_at BETWEEN ? AND ?) OR (finished_at IS NULL AND created_at BETWEEN ? AND ?)` |
| `reports.service.ts:182` | `DATE(o.paid_at) = ?` | `o.paid_at >= ? AND o.paid_at < ?` |
| `reports.service.ts:257/265/304/338/370/413-447` | `DATE(s.start_at) BETWEEN ? AND ?` | `s.start_at >= ? AND s.start_at < DATE_ADD(?, INTERVAL 1 DAY)` |
| `weekly-report.service.ts:413/420/426` | `DATE(start_at) = ?` | 同上 |

实测收益（单店单日）：

| 查询 | 改前 | 改后 |
|---|---|---|
| Q2 看板场次 | 2.05ms / 扫 15,302 项 | 0.35ms / 扫 72 项 |
| Q19 渠道分布 | 61.4ms / 扫 20,037 订单 | 21.8ms / 扫 2,088 场次 |

> 现在数据量小，差距是"毫秒 vs 毫秒"；但**扫描量与门店历史长度成正比**。18 个月后单店 slot 约 5 万行、订单约 40 万行，每次打开"今日"看板都要扫一遍，届时是"百毫秒 vs 秒级"的差别。

### 4.4 全表扫描与大分页

| 问题 | 现象 | 建议 |
|---|---|---|
| 派单列表全扫 slot（Q9） | 优化器选 `Table scan on s (40,015 行)` 后 filter `start_at`，再回 join task | 查询里补 `s.shop_id = ?`（与 `k.shop_id = ?` 并存）让 `idx_slot_shop_start` 可用；或 `STRAIGHT_JOIN` 以 slot 驱动。实测 **16.1ms → 1.16ms** |
| 订单深分页（Q6） | `LIMIT 20 OFFSET 20000` 需先排序 6,679 行，28.7ms；生产百万订单会到秒级 | ① 前端限制最大页码（如 ≤100 页）；② 导出/翻页改 keyset：`WHERE (created_at,id) < (?,?) ORDER BY created_at DESC,id DESC LIMIT 20`，实测 **28.7ms → 0.27ms** |
| 订单 COUNT 与明细不同源（Q4） | 计数走 `idx_order_shop_status_created` 25.3ms，明细走 `idx_order_shop_created` | 数据量大后建议"计数缓存/近似值"，或统一加 `(shop_id,status,created_at,id)` 覆盖索引 |
| `v_staff_income` 不帶 staff 过滤（Q11'） | 全表 task 100,003 行 + 60,000 次 slot 回表，335ms | 使用侧强制 `WHERE staff_id=?`；若要做"全店月度人力成本"，另建月度汇总表（见 §7.3），**不要**用这个视图 |
| 隐式转换 | 全量排查：未发现"数字字面量比较字符列"的写法（`code6`/`order_no`/`contact_phone` 均传字符串），`WHERE shop_id=?` 传字符串常量由 MySQL 常量折叠，索引可用 | 无需整改；但建议给 `order_no`/`out_trade_no` 字符集改 `ascii_bin`（见 §2.3） |

### 4.5 索引体积与写放大（P2）

| 表 | 索引数 | 索引 MB | 数据 MB | 倍数 |
|---|---|---|---|---|
| booking_order | 16 | 45.7 | 14.5 | 3.1× |
| notification_record | 9（含建议新增 1） | 34.2 | 14.5 | 2.4× |
| audit_log | 7 | 22.1 | 10.5 | 2.1× |
| task | 5 | 19.1 | 8.5 | 2.2× |

`booking_order` 16 个索引里，`idx_order_phone`、`idx_order_phone_last4`、`idx_order_qr_code`、`idx_order_share_link`、`idx_order_parent`、`idx_order_wx_user_created` 属于"低频查询专用"。订单是高频写表（下单/支付/核销/退款/改签都要 UPDATE），**每多一个索引就是一次随机写**。建议按"近 30 天慢查询实际命中"做一次索引瘦身：连续 2 个版本无命中的单列索引下线。

---

## 5. `sh_app` 最小权限审计

### 5.1 现状（SHOW GRANTS + 运行时验证）

- 全局权限**全部为 N**（无 FILE / PROCESS / SUPER / RELOAD / CREATE USER / GRANT OPTION）。
- 表级：业务表 `SELECT,INSERT,UPDATE`；只追加表（`audit_log`、`user_consent`、`checkin_record`、`order_change_log`、`track_event`）仅 `SELECT,INSERT`；平台表（`tenant`/`tenant_plan`/`ops_user`）仅 `SELECT`。
- **无任何 DELETE、无任何 DDL、无 `ALL PRIVILEGES`** —— 这一点是对的。
- 主机限制 `'10.20.%'`，未使用 `'%'`。

运行时实测（`sh_app` 连接）：

| 语句 | 预期 | 实测 |
|---|---|---|
| `SELECT shop` | 允许 | ✅ |
| `INSERT audit_log` | 允许 | ✅ |
| `UPDATE user_account SET last_login_at` | 允许 | ✅ |
| `DELETE FROM booking_order` | 拒绝 | ✅ `ERROR 1142` |
| `UPDATE audit_log` | 拒绝 | ✅ `ERROR 1142` |
| `CREATE TABLE` / `DROP TABLE` | 拒绝 | ✅ `ERROR 1142` |
| `SELECT v_slot_role_coverage` | 允许 | ✅ |
| `SELECT schema_migration` | 拒绝 | ✅ `ERROR 1142` |

### 5.2 缺失授权（30 个对象，其中 6 个是 B2-1 阻断项）

`deploy/sql/least-privilege-grants.sql` 覆盖 56 个对象，库里有 86 个。逐项分类：

| 对象 | 代码引用 | 结论 |
|---|---|---|
| `shop_attendance_site` | ✅ B2-1 打卡点 | **必须授权** |
| `staff_attendance` | ✅ B2-1 打卡流水 | **必须授权** |
| `staff_makeup_request` | ✅ B2-1 补卡 | **必须授权** |
| `staff_leave` | ✅ B2-1 请假 | **必须授权** |
| `staff_wechat_bind` | ✅ B2-1 绑定 | **必须授权** |
| `v_staff_income` | ⚠️ 未引用但已建 | 建议授权（或删视图） |
| `sys_role` / `sys_permission` / `sys_role_permission` | ❌ 零引用（角色来自 JWT） | 不授权；若将来做"权限读库"再补 SELECT |
| `dict_item` / `dict_type` | ❌ 零引用 | 不授权 |
| `staff_availability` | ❌ 零引用 | 不授权 |
| `theme_version` / `ai_prompt_version` / `settlement_record` / `payment_reconcile*` / `consistency_check` / `shop_inspection*` / `ops_*` / `promo_banner` / `schema_migration` | ❌ 零引用 | 不授权（平台/运营侧功能未开放） |
| `v_order_masked` / `v_wx_user_masked` / `v_slot_occupancy` / `v_ai_cost_daily` | ❌ 零引用 | 不授权；但注意 `DEFINER=root` 意味着只要授权就能绕过底层表权限 |

**B2-1 上线前追加授权（P0）**：

```sql
-- B2-1 员工自助（追加到 deploy/sql/least-privilege-grants.sql）
-- 按交接包 02e9377 的实际语句逐条核对后的最小集：
GRANT SELECT, INSERT        ON storyhouse.shop_attendance_site TO 'sh_app'@'10.20.%'; -- 当前只读列表；站点 CRUD 上线时再加 I/U
GRANT SELECT, INSERT        ON storyhouse.staff_attendance      TO 'sh_app'@'10.20.%'; -- 只有 SELECT/INSERT，无 UPDATE
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_makeup_request TO 'sh_app'@'10.20.%'; -- 审批流转与回填 attendance_id
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_leave          TO 'sh_app'@'10.20.%'; -- 撤回/审批/驳回
GRANT SELECT, INSERT        ON storyhouse.staff_wechat_bind     TO 'sh_app'@'10.20.%'; -- 绑定写入，无 UPDATE
GRANT SELECT                 ON storyhouse.v_staff_income       TO 'sh_app'@'10.20.%'; -- 若确认不用该视图可不授权
FLUSH PRIVILEGES;
```

> 逐条核对结果：`staff_attendance` 在 B2-1 代码里只有 `SELECT` + `INSERT`（撤销/纠错接口尚未实现，`status=REVOKED` 是预留值），所以**不授 UPDATE**；`staff_makeup_request`、`staff_leave` 确有 UPDATE 语句。整套仍无 DELETE、无 DDL。若 B2-1 完整性修复补上"撤销打卡/解绑微信"，这两张表再各加 UPDATE 即可。

实测未授权的后果（当前状态）：

```
ERROR 1142 (42000): SELECT command denied to user 'sh_app'@'127.0.0.1' for table 'staff_attendance'
ERROR 1142 (42000): INSERT command denied ... for table 'staff_attendance'
ERROR 1142 (42000): SELECT command denied ... for table 'staff_leave'
ERROR 1142 (42000): SELECT command denied ... for table 'v_staff_income'
```

### 5.3 其他权限建议（P2）

1. 备份账号 `sh_backup` **不在仓库任何脚本里**（runbook 提到但未给 DDL）。建议补：
   ```sql
   CREATE USER 'sh_backup'@'10.20.%' IDENTIFIED BY '<strong>';
   GRANT SELECT, LOCK TABLES, SHOW VIEW, TRIGGER, EVENT, RELOAD, PROCESS, REPLICATION CLIENT ON *.* TO 'sh_backup'@'10.20.%';
   ```
2. 恢复/DBA 账号（`sh_dba`）应为**堡垒机 + 双人审批**，不放进应用配置（当前 README 的 `DB_ADMIN_*` 仅用于测试，做法正确）。
3. `sh_app` 可加 `REQUIRE SSL`（若 API 到 MySQL 走内网明文，至少加网络 ACL）。
4. 建议开启 `validate_password` 组件，禁止弱口令复用到生产。

---

## 6. 备份 / 恢复演练

### 6.1 演练实测（用仓库自带脚本）

| 项 | 实测 |
|---|---|
| 备份命令 | `deploy/scripts/db-backup.sh`（`sh_backup` 账号） |
| 备份对象 | 86 个对象 / 数据 317.8MB |
| 备份产物 | `storyhouse_full_20261216_110422.sql.gz` **11.6MB** + `.sha256`，权限 0600 |
| 耗时 | **6.6s**（`--single-transaction --quick`，未阻塞写入） |
| 恢复校验 | `deploy/scripts/db-restore-verify.sh` |
| 恢复到临时库耗时 | **34.4s** |
| 恢复后对象数 | **86**（78 表 + 8 视图），数据抽样一致 |

结论：在本机 318MB 规模下，**RTO 实测 < 1 分钟**，远优于 runbook 的 60 分钟目标；按线性外推到 10GB 逻辑量，恢复约 18~20 分钟，仍在目标内。

### 6.2 演练暴露的 5 个缺陷

| # | 缺陷 | 影响 | 修复 |
|---|---|---|---|
| 1 | `db-restore-verify.sh` 默认 `EXPECTED_OBJECTS=36`（V1 口径），实测恢复出 86 → 脚本 exit 1 | **每次季度演练都会"失败"**，久而久之没人信告警 | 改为动态期望：`SELECT COUNT(*)` 与"备份文件中 `CREATE TABLE/VIEW` 条数"比对；或按 `schema_migration` 版本查表 |
| 2 | `mysqldump` **不含用户与授权** | 恢复到新实例后 `sh_app` 不存在 → API 启动即 `1045` | 备份流程增加 `mysql.user`/`SHOW GRANTS` 导出（`mysqlpump --users` 或 `SELECT ... FROM mysql.user`），并纳入恢复清单 |
| 3 | 备份**只 gzip 未加密**，内容含订单手机号、`audit_log.before/after` PII | 违反 runbook 自己写的"必须加密存储" | 用 `age`/`gpg` 加密后再落地；OSS 桶开 SSE-KMS + 私有 ACL |
| 4 | binlog 与数据盘同盘，无异地副本；`binlog_expire_logs_seconds` 30 天但无容量告警 | 磁盘打满 → MySQL 只读 / PITR 失效 | binlog 单独盘 + 每日 `SHOW BINARY LOGS` 容量采样告警（>70% 告警） |
| 5 | `db-backup.sh` 的 "前 50 行必须含 CREATE TABLE" 检查对 mysqldump 头部注释必然误报（实测每次都打印警告） | 噪声告警，掩盖真问题 | 改为 `gunzip -c | grep -c 'CREATE TABLE'` 与期望表数比对 |

### 6.3 建议的恢复演练剧本（每季度 1 次，DBA + 运维）

```text
T-0  取最近一次全备 + 对应 binlog 段
T+1  在隔离实例恢复全备 → 记录耗时/对象数/关键表行数
T+2  回放 binlog 到"备份后 10 分钟"的时间点（验证 PITR）
T+3  业务校验 SQL：
       SELECT COUNT(*) FROM booking_order;
       SELECT SUM(amount_fen) FROM v_revenue_ledger WHERE biz_date=?...;
       SELECT COUNT(*) FROM slot WHERE start_at>=CURDATE();
T+4  用 sh_app 连接跑 5 条只读 API（登录/排期/订单/核销/我的收入），确认授权也一并恢复
T+5  记录：实际 RTO、数据一致性结论、缺陷单
```

PITR 命令骨架：

```bash
# 1) 全备恢复
gunzip -c storyhouse_full_YYYYMMDD.sql.gz | mysql -h <host> -u sh_dba -p storyhouse_restore
# 2) 找到全备对应的 binlog 位点（dump 头部注释里有 MASTER_LOG_FILE/POS 或 GTID）
# 3) 回放
mysqlbinlog --start-position=<pos> --stop-datetime='YYYY-MM-DD HH:MM:SS' \
  mysql-bin.000123 | mysql -h <host> -u sh_dba -p storyhouse_restore
```

---

## 7. 归档 / 清理 / 审计表增长控制

### 7.1 增长模型（按实测行宽推算）

| 表 | 行宽（数据+索引均摊） | 假设日增 | 年增数据量 | 现状 |
|---|---|---|---|---|
| `audit_log` | ~344B（7 索引） | 3,000 行/日 | ~377MB | 无清理 |
| `notification_record` | ~516B（9 索引） | 2,000 行/日 | ~377MB | 无清理 |
| `track_event` | ~269B（5 索引） | 10,000 行/日 | ~980MB | 无清理 |
| `checkin_record` | ~206B | 与核销量同阶 | ~75MB | 只追加，无清理（作为凭据应长期保留） |
| `idempotency_record` | ~184B，含 `response_body` JSON | 与下单同阶 | ~70MB | 有 `expire_at` 与 `idx_idem_expire`，**但没有清理任务** |
| `import_row` | ~328B，`raw` JSON | 按导入批次 | 视运营 | 无清理 |
| `ai_request_log` | — | 按 AI 调用 | 视用量 | 无清理 |

代码层确认：全仓库只有 `seed.ts` 里有 `DELETE`，**没有任何定时清理/归档任务**（`scheduler.service.ts` 只做支付超时与拼场流局）。

### 7.2 清理策略（建议纳入运维 cron，owner 账号执行，禁止 `sh_app`）

| 表 | 热数据保留 | 处置方式 | 执行要点 |
|---|---|---|---|
| `idempotency_record` | 7 天 | `DELETE ... WHERE expire_at < NOW() - INTERVAL 1 DAY LIMIT 5000` 循环 | 有 `idx_idem_expire`，代价最低，**优先做** |
| `notification_record` | 180 天 | 先归档到 `notification_record_archive`（`CREATE TABLE ... LIKE`），再分批删；`status IN ('SENT','DELIVERED','READ','CLICKED')` 且已读 | 勿删 `PENDING/FAILED`（对账依据） |
| `track_event` | 90 天原始 | 每日/每月汇总到 `stat_event_daily(shop_id,event_code,stat_date,cnt)` 后删原始 | 埋点是最大增长项，先做汇总再删 |
| `audit_log` | 12 个月 | 按月归档表 + 冷存（OSS/Parquet），本地只留 12 个月 | 见 §7.3 分区建议 |
| `import_row` | 90 天 | 按 `batch_id` 父表状态级联清理（先子后父） | 注意 FK `import_row.batch_id → import_batch.id` |
| `ai_request_log` | 180 天 | 与 `ai_asset` 分开：日志可删，资产不可删 | 删除前确认 `ai_asset` 无引用 |

**执行纪律**：单批 ≤ 5,000 行、批间 `SELECT SLEEP(0.2)`、避开营业高峰（10:00–22:00）、每次删除前记录 `SELECT COUNT(*)` 与最大 `id` 水位，防止长事务与主从延迟。

### 7.3 `audit_log` 增长控制（重点）

现状问题：只追加 + 7 个索引 + 无清理 → 既是"最大的历史包袱"，也是"写放大最重的表"（每插一条要维护 7 棵索引树）。

推荐方案（按侵入性从低到高）：

**方案 A：归档表 + 分批搬迁（不改表结构，可立即做）**

```sql
CREATE TABLE IF NOT EXISTS audit_log_archive LIKE audit_log;

-- 循环执行（owner 账号，脚本里包 while）：
INSERT INTO audit_log_archive
SELECT * FROM audit_log
 WHERE created_at < DATE_SUB(CURDATE(), INTERVAL 12 MONTH)
 ORDER BY id LIMIT 5000;

DELETE FROM audit_log
 WHERE id <= (SELECT MAX(id) FROM audit_log_archive)
   AND created_at < DATE_SUB(CURDATE(), INTERVAL 12 MONTH)
 LIMIT 5000;
```

**方案 B：按月 RANGE 分区（需要改主键，属于重建级变更）**

MySQL 要求分区键必须包含在主键里，因此要：

```sql
ALTER TABLE audit_log DROP PRIMARY KEY,
  ADD PRIMARY KEY (id, created_at)                     -- 联合主键
  PARTITION BY RANGE COLUMNS(created_at) (
    PARTITION p202601 VALUES LESS THAN ('2026-02-01'),
    PARTITION p202602 VALUES LESS THAN ('2026-03-01'),
    ...
    PARTITION pmax    VALUES LESS THAN (MAXVALUE)
  );
```

⚠️ 这是**整表重建**，百万行级需要维护窗口；建议用"新建分区表 + `INSERT SELECT` + `RENAME TABLE`"的在线切换方式，而不是直接 `ALTER`。
分区收益：`DROP PARTITION p202501` 秒级完成，替代 `DELETE`；同时按时间范围的查询自动分区裁剪。

**方案 C：索引瘦身（与 A/B 并行做）**

`audit_log` 现有 7 个索引，`idx_audit_time(created_at)` 与 `idx_audit_shop_time(shop_id,created_at)` 存在功能重叠（无 `shop_id` 条件的按时间查询才需要前者）。建议连续两个版本无命中即下线，把写放大压下来。

### 7.4 需要配套的监控 SQL（建议接入告警）

```sql
-- 单表体积 Top10（周报）
SELECT table_name, ROUND((data_length+index_length)/1048576,0) mb
  FROM information_schema.tables
 WHERE table_schema='storyhouse' AND table_type='BASE TABLE'
 ORDER BY data_length+index_length DESC LIMIT 10;

-- 锁等待（排障）
SELECT * FROM sys.innodb_lock_waits;

-- 长事务（>60s）
SELECT trx_id, trx_started, TIMESTAMPDIFF(SECOND,trx_started,NOW()) secs, trx_query
  FROM information_schema.innodb_trx
 WHERE TIMESTAMPDIFF(SECOND,trx_started,NOW()) > 60;

-- 连接数水位
SELECT VARIABLE_VALUE FROM performance_schema.global_status WHERE VARIABLE_NAME='Threads_connected';
```

---

## 8. 优化清单（P0 / P1 / P2）

### P0 — B2-1 上线阻断（必须在上线前完成）

| # | 事项 | 类型 | 责任方 | 验收标准 |
|---|---|---|---|---|
| P0-1 | 追加 B2-1 六项授权（§5.2 SQL），并回写 `deploy/sql/least-privilege-grants.sql` | 权限 | DBA | `sh_app` 连上后对 `staff_attendance` 的 SELECT/INSERT、对 `staff_leave` 的 SELECT/INSERT/UPDATE、对 `v_staff_income` 的 SELECT 全部 0 错误；`DELETE`/DDL 仍为 1142 |
| P0-2 | 修 `rollback-b2-1-staff.sql`：加 `shop_member` 引用守卫；删除顺序改为 视图→表→权限→角色；`sys_role` 删除失败不得中断后续步骤 | 回滚 | DBA | 造 1 条 STAFF 成员后回滚：要么明确报"请先迁移成员"并**不改任何数据**，要么完整回滚成功 |
| P0-3 | 确认 B2-1 最终脚本：任务提到 `conflict_hold`，交接包只有 `conflict_task_ids`；若验收修复会改表结构，**必须重新取脚本重跑本报告的 §2/§3 验证** | 变更 | DBA + 开发 | 拿到最终 `migration-b2-1-staff.sql` 后在本环境 2 次幂等 + 1 次回滚全绿 |
| P0-4 | 生产小版本确认 ≥ 8.0.29（`ADD COLUMN ... AFTER` 才是 INSTANT）；否则 B2-1 的 5 次 ALTER 会重建 `staff_leave` | 变更 | DBA | `SELECT VERSION()` 落在 8.0.29+ |

### P1 — 上线后 2 周内（性能与可恢复性）

| # | 事项 | 类型 | 预期收益 | 责任方 |
|---|---|---|---|---|
| P1-1 | `checkin_code` 加 `(shop_id, code6)` 索引 | DDL | 核销查询 36.6ms → **0.02ms** | DBA |
| P1-2 | `notification_record` 加 `(slot_id, audience, channel, id)` 索引 | DDL | 消息流 46.2ms → **0.013ms** | DBA |
| P1-3 | 14 处 `DATE(col)=?` 改范围条件（§4.3） | 代码 | 看板/报表扫描量降 1~2 个数量级 | 开发（DBA 出 SQL） |
| P1-4 | 归因报表补 `s.shop_id=?`；派单列表补 `s.shop_id=?` | 代码 | 12.3ms → 0.77ms；16.1ms → 1.16ms | 开发 |
| P1-5 | 订单列表：最大页码限制 + 导出改 keyset 分页 | 代码 | 深分页 28.7ms → 0.27ms，且不随数据量劣化 | 开发 |
| P1-6 | 修 `db-restore-verify.sh` 的 `EXPECTED_OBJECTS`（86 或动态计算） | 运维脚本 | 恢复演练不再误报 | 运维 |
| P1-7 | 备份补"用户与授权"导出；dump 加密；binlog 容量告警 | 备份 | 恢复到新实例可直接起服务；PII 落盘合规 | 运维 + DBA |
| P1-8 | 建 4 条清理任务：`idempotency_record` / `notification_record` / `track_event` / `audit_log` 归档（§7.2） | 运维 | 冻结年增约 1.5GB 的增长曲线 | DBA |
| P1-9 | 开启慢查询：`slow_query_log=ON, long_query_time=1, log_output=FILE`；每周 `pt-query-digest` | 配置 | 有数据支撑后续索引增删 | 运维 |

### P2 — 下个迭代（设计与卫生）

| # | 事项 | 说明 |
|---|---|---|
| P2-1 | 8 个视图改 `SQL SECURITY INVOKER` 或专用 `view_owner` 账号；恢复 runbook 增加 DEFINER 检查 | 避免 1449 与越权读 |
| P2-2 | `v_staff_income` 与 `staff-income.service.ts` 双口径收敛为单源 | 合计=明细之和不能被打破 |
| P2-3 | `slot.sale_mode` 默认值与 `ck_slot_mixed_price` 矛盾：改 `DEFAULT 'PACKAGE'` 或放宽 CHECK | 否则任何"省略 sale_mode"的写入必失败 |
| P2-4 | `order_no`/`refund_no`/`out_trade_no` 改 `ascii_bin`，避免 `ai_ci` 把大小写不同编号判重 | 见 §2.3 实测 |
| P2-5 | `docker-compose.yml` 的 mysql 增加 `--default-time-zone=+08:00`；API 启动断言 `@@session.time_zone` | 见 §2.4 实测 8 小时漂移 |
| P2-6 | 迁移台账补 B0（`v2.0.1`）与 B2-1（`v2.1.0`）记录；`schema_migration` 只增不改 | 线上补丁可审计 |
| P2-7 | `booking_order` 16 索引瘦身（按慢查询命中评估） | 索引 45.7MB vs 数据 14.5MB，写放大 3× |
| P2-8 | `shop_attendance_site.radius_m` 注释（100-500）与 CHECK（50-2000）统一 | 需求口径 |
| P2-9 | 下线零引用视图：`v_order_masked`、`v_wx_user_masked`、`v_ai_cost_daily`（或明确"仅供 ops 手工取数"并写进文档） | 减少 DEFINER 暴露面 |
| P2-10 | 评估 `READ-COMMITTED`：下单对 `slot` 行 `FOR UPDATE`，RR 下间隙锁会放大同场次并发下单的锁等待 | 需压测验证后再改 |
| P2-11 | `audit_log.before_data/after_data` 含 PII，明确保留期与访问审批；归档文件加密 | 合规 |
| P2-12 | `schema.sql` 标注"仅首次初始化" | 避免误重跑 1050 |

---

## 9. 附录：证据与复现

### 9.1 关键执行计划原文（节选）

```
-- Q8 核销码（改前）
-> Sort: (cc.`status` = 'ACTIVE') DESC, cc.id DESC
    -> Filter: (cc.code6 = '000042')
        -> Index lookup on cc using uk_checkin_active (shop_id=1)  (actual time=3.6..35.2 rows=20036)

-- Q16 消息流（改前）
-> Filter: (slot_id=1 and audience='PLAYER' and channel='INBOX')
    -> Index scan on notification_record using PRIMARY (reverse)  (actual time=0.0433..41 rows=100000)

-- Q9 派单列表（改前）
-> Filter: (s.start_at >= ... and s.start_at < ...)
    -> Table scan on s  (actual time=0.57..11.3 rows=40015)

-- Q11' v_staff_income 无 staff 过滤
-> Group aggregate ... (actual time=301..335 rows=266)
    -> Table scan on t  (actual time=0.0562..43.1 rows=100003)
```

### 9.2 复现步骤

```bash
# 1) 起 MySQL 8（本次用 8.0.43 二进制包，datadir=/tmp/mysql8/data，端口 3307）
# 2) 迁移链
mysql < schema.sql
mysql < db-v2/migration.sql
mysql < db-v2/seed.sql
ALLOW_DEMO_SEED=1 DB_PORT=3307 DB_USERNAME=root npm run seed
mysql storyhouse < db-v2/migration-b0-notification.sql
mysql storyhouse < db-v2/migration-b2-1-staff.sql
# 3) 造压测数据（5 店 / 4 万场次 / 10 万订单 / 10 万任务 / 10 万审计…）
# 4) EXPLAIN ANALYZE 见 §4；权限验证：mysql -ush_app -p -h127.0.0.1 -P3307 storyhouse
```

### 9.3 未覆盖 / 待确认

1. **B2-1 代码仍在修验收缺陷**：本报告基于交接包 `02e9377`。`conflict_hold` 字段在现有脚本中不存在 —— 若最终版新增，需重跑 §2/§3。
2. 生产实例的真实数据分布、慢查询历史、`max_connections` 实际水位未取到（无生产访问权），本报告的性能结论是"访问路径级"结论，绝对值需在生产复核。
3. 锁等待/死锁现场数据未采集（无生产 `performance_schema` 数据），仅给出监控 SQL。
4. 备份异地/加密方案依赖对象存储与 KMS 选型，本报告只给方案，未落地执行。
