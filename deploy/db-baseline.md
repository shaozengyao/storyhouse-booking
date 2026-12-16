# 数据库基线（B3-0 / 闸门 G1）

> 目标：全新环境 **一条命令** 建出与 `preview/v1.2-integration` 一致的库（105 个对象），
> 并把可复现的建库链路随代码一起版本化。
>
> 基线来源：`release/deploy-hardening-20261216 @ c5b5472` 的 `db-v2/{schema.sql,migration.sql,seed.sql,rollback.sql,bootstrap.sh,SHA256SUMS}`；
> 预览增量来源：`preview/v1.2-integration @ 50436f2`。

## 1. 一条命令建库

```bash
# 仓库根目录先装依赖（第 21 步 npm run seed 需要）
npm install

# DBA/owner 账号执行；应用账号口令只走环境变量，不落盘
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD='***' \
APP_DB_HOST='10.20.%' APP_DB_PASSWORD='<强口令>' \
db-v2/bootstrap.sh
```

- 生产环境禁止写演示数据：追加 `--skip-demo-seed`。
- 应用账号由别处统一管理时可加 `--skip-grants`（默认会执行授权模板）。
- `schema.sql` 只在空库执行；库内已有表时跳过，升级只重跑第 2~20 步（全部幂等）。
- `--force-schema` 仅用于排障：已有表时会因重复建表失败，不会覆盖数据。

## 2. 固定执行顺序（缺一步即失败退出）

| # | 脚本 | 期望对象（表/视图） |
| --- | --- | --- |
| 1 | `schema.sql` | 33 / 3 |
| 2 | `migration.sql` | 75 / 7 |
| 3 | `seed.sql`（DBA 基础数据，非演示数据） | 75 / 7 |
| 4 | `migration-b0-notification.sql` | 75 / 7 |
| 5 | `migration-b2-1-staff.sql` | 78 / 8 |
| 6 | `migration-b2-1-fix.sql` | 78 / 8 |
| 7 | `migration-b25-block1.sql` | 78 / 9 |
| 8 | `migration-b25-block3.sql` | 79 / 9 |
| 9 | `migration-b25-block4.sql` | 79 / 9 |
| 10 | `migration-b25-block4-soft-delete.sql` | 79 / 9 |
| 11 | `migration-b25-perf.sql` | 79 / 9 |
| 12 | `migration-npc-p0.sql` | 81 / 9 |
| 13 | `migration-npc-gap.sql` | 84 / 9 |
| 14 | `migration-b26-role.sql` | 87 / 9 |
| 15 | `migration-b26-cast.sql` | 88 / 9 |
| 16 | `migration-b26-cast-2b.sql` | 88 / 9 |
| 17 | `migration-b27-addon.sql` | 94 / 9 |
| 18 | `migration-b27-refund.sql` | 95 / 9 |
| 19 | `migration-b27-online.sql` | 95 / 9 |
| 20 | `migration-b3-2-finance.sql` | 96 / 9 |
| 21 | `deploy/sql/least-privilege-grants.sql`（模板渲染后执行） | 96 / 9 |
| 22 | `npm run seed`（`ALLOW_DEMO_SEED=1`，可用 `--skip-demo-seed` 跳过） | 96 / 9 |

> **关于 `migration-npc-gap.sql`**：它是预览库 104 个对象的必要组成。
> `staff_credit`、`staff_credit_log`、`gap_invite` 来自该脚本，且第 20 步授权模板的
> 前置守卫会检查这三张表。实测漏掉该步时：对象数停在 **92 表 + 9 视图 = 101**，
> 授权步骤报 `ERROR 1644 ... 缺 3 个表/视图` 并以 exit 1 中止。
> 顺序必须位于 `migration-npc-p0.sql` 之后、`migration-b26-role.sql` 之前。

最终基线：**96 张表 + 9 个视图 = 105 个对象**（B3-2 新增 `export_task` 1 张表）。

## 3. 全新库验证

```bash
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse_verify \
DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD='***' \
APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD='<强口令>' \
LOG_DIR=/tmp/storyhouse-verify \
db-v2/verify-fresh-db.sh --recreate
```

脚本行为：

1. `--recreate` 会 DROP 专用验证库；拒绝 `storyhouse`/`mysql`/`sys`/`performance_schema`/`information_schema`；
2. 第 1 次空库跑完整 bootstrap，逐步骤记录 exit code、表数、视图数、耗时；
3. 第 2 次在同一库重跑，验证增量迁移幂等、对象数不漂移（`--runs 1` 可只跑一次）；
4. 断言 96 表 / 9 视图 / 105 对象，以及关键表/视图/列/枚举/索引/触发器/授权；
5. 输出可复制的复核命令与期望值；退出码 0 才算通过。

### 3.1 关键对象清单

表：`refund_item`、`order_addon`、`addon_payment`、`addon_sku`、`addon_resource`、
`addon_slot_capacity`、`addon_resource_capacity`、`slot_character_cast`、`theme_character`、
`theme_costume`、`theme_character_intent`、`staff_credit`、`staff_credit_log`、`gap_invite`、
`task_time_log`、`staff_shift_request`、`customer_favorite`、`export_task`、
`payment_reconcile`、`payment_reconcile_diff`。

视图：`v_finance_daily`（B2.7-1 口径：票款 + 加购应收，B3-2 不改）、`v_staff_income`。

关键列：`booking_order.addon_amount`、`refund_record.item_mode`、`refund_record.refunded_amount`、
`slot_character_cast.notified_at`、`slot_character_cast.change_reject_reason`、
`shop_rule_config.costume_included`、`shop_rule_config.addon_online_enabled`、
`theme_asset.deleted_at`、`room_theme.deleted_at`、`refund_record.shop_id`、
`payment_reconcile.ticket_fen/addon_fen/refund_fen/ledger_fen`、
`payment_reconcile_diff.biz_type/resolution_code`、`export_task.export_type`；
`order_addon.status` 含 `RESERVED`，`payment_reconcile.status` 含 `PARTIAL`、
`payment_reconcile.provider` 含 `OFFLINE`。

索引：`booking_order(shop_id,paid_at)`、`refund_record(shop_id,finished_at)`、
`order_addon(order_id,status)`（基线已有 `idx_addon_order`，按列签名判重跳过）；
触发器：`trg_refund_record_shop_bi`（refund_record.shop_id 兜底回填）。

### 3.2 实测结果（MySQL 8.4.13 LTS，Linux x86_64，utf8mb4_0900_ai_ci；语法兼容 MySQL 8.0.12+）

| 运行 | 结果 | 对象数 | 耗时 |
| --- | --- | --- | --- |
| 第 1 次（空库） | 22/22 步 exit 0 | 96 表 + 9 视图 = 105 | 11s |
| 第 2 次（幂等） | 22/22 步 exit 0 | 96 表 + 9 视图 = 105 | 4s |

- 第 1 次最慢为 `migration.sql`（4s），其余单步 0~2s；
- 第 2 次索引步骤输出 `SKIP ... index already exists`，属预期幂等行为；
- 授权校验：`sh_app` 表级授权齐全，B2.6/B2.7 关键表无 `DELETE`。

## 4. 回滚

- 单步回滚：`db-v2/rollback-*.sql`（顺序与迁移相反）。
- 全量回滚：`db-v2/rollback.sql`（V2 全量，危险，先备份）。
- 回滚脚本不在 bootstrap 中自动执行；生产回滚前必须先做 `mysqldump` 快照。

## 5. 校验与变更边界

- `SHA256SUMS` 覆盖 8 个文件（schema/migration/seed/rollback/b0 及 b0 回滚，
  以及 B3-2 的 `migration-b3-2-finance.sql` / `rollback-b3-finance.sql`）；
  bootstrap 第 0 步会校验，任一文件被改动即失败。
- 预览增量脚本（b2-1 / b25 / npc / b26 / b27）随预览分支版本化，不覆盖、不改名。
- 本文档与 `db-v2/` 之外不改业务代码；库结构变更仍走独立迁移脚本。
