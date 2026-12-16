#!/usr/bin/env bash
# =============================================================================
# 全新库校验：在干净的 MySQL 8 库上跑两遍 db-v2/bootstrap.sh，断言与预览一致
#
# 用法（DBA/owner 账号；会 DROP 目标库，目标库必须是专用验证库）：
#   DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse_verify \
#   DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD='***' \
#   APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD='<强口令>' \
#   LOG_DIR=/tmp/storyhouse-verify \
#   db-v2/verify-fresh-db.sh [--recreate] [--skip-demo-seed] [--runs 2]
#
# 行为：
#   1. --recreate 时先 DROP 目标库（默认 storyhouse_verify，拒绝 storyhouse/mysql/sys/
#      performance_schema/information_schema），未加 --recreate 且库非空则直接失败；
#   2. 第 1 次：空库跑完整 bootstrap，逐步骤记录 exit code / 表数 / 视图数 / 耗时；
#   3. 第 2 次：同一库再跑 bootstrap，验证增量迁移幂等且对象数不漂移；
#   4. 断言最终对象数 = 95 表 + 9 视图 = 104，且关键表/视图/列/枚举/授权齐全；
#   5. 输出可复制的复核命令与期望值，退出码 0 表示通过。
#
# 退出码：0 通过；1 环境/执行失败；2 断言失败。
# =============================================================================
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

RECREATE=0
DEMO_SEED_FLAG=""
RUNS=2
while [ $# -gt 0 ]; do
  case "$1" in
    --recreate) RECREATE=1; shift ;;
    --skip-demo-seed) DEMO_SEED_FLAG="--skip-demo-seed"; shift ;;
    --runs) RUNS="${2:-2}"; shift 2 ;;
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    *) printf '未知参数：%s\n' "$1" >&2; exit 1 ;;
  esac
done
case "$RUNS" in
  1|2) ;;
  *) printf -- '--runs 只支持 1 或 2\n' >&2; exit 1 ;;
esac

DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-3306}"
DB_DATABASE="${DB_DATABASE:-storyhouse_verify}"
LOG_DIR="${LOG_DIR:-/tmp/storyhouse-verify}"

EXPECTED_TABLES=95
EXPECTED_VIEWS=9
EXPECTED_TOTAL=104
# 基线阶段对象数（来自 release/deploy-hardening-20261216 @ c5b5472 与 v1.2 增量）
EXPECTED_SCHEMA_TABLES=33
EXPECTED_SCHEMA_VIEWS=3
EXPECTED_MIGRATION_TABLES=75
EXPECTED_MIGRATION_VIEWS=7

log()  { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
ok()   { printf '[%s] [OK]   %s\n' "$(date '+%F %T')" "$*"; }
fail() { printf '[%s] [FAIL] %s\n' "$(date '+%F %T')" "$*" >&2; exit 2; }
die()  { printf '[%s] [ERROR] %s\n' "$(date '+%F %T')" "$*" >&2; exit 1; }

: "${DB_ADMIN_USERNAME:?必须提供 DB_ADMIN_USERNAME（DBA/owner 账号）}"
: "${DB_ADMIN_PASSWORD:?必须提供 DB_ADMIN_PASSWORD（DBA/owner 账号）}"
: "${APP_DB_HOST:?必须提供 APP_DB_HOST（应用账号来源，如 127.0.0.1）}"
: "${APP_DB_PASSWORD:?必须提供 APP_DB_PASSWORD（应用账号强口令）}"

case "$DB_DATABASE" in
  storyhouse|mysql|sys|performance_schema|information_schema)
    die "拒绝在 ${DB_DATABASE} 上做破坏性校验；请使用专用验证库（默认 storyhouse_verify）" ;;
esac
[[ "$DB_DATABASE" =~ ^[A-Za-z0-9_]+$ ]] || die "DB_DATABASE 只允许字母/数字/下划线：${DB_DATABASE}"

command -v mysql >/dev/null 2>&1 || die "缺少 mysql 客户端"
[ -x "${SCRIPT_DIR}/bootstrap.sh" ] || die "缺少可执行文件：db-v2/bootstrap.sh"

mkdir -p "$LOG_DIR"
RUN1_LOG="${LOG_DIR}/bootstrap-run1-$(date '+%Y%m%d-%H%M%S').log"
RUN2_LOG="${LOG_DIR}/bootstrap-run2-$(date '+%Y%m%d-%H%M%S').log"

db() {
  MYSQL_PWD="$DB_ADMIN_PASSWORD" mysql \
    --host="$DB_HOST" --port="$DB_PORT" --user="$DB_ADMIN_USERNAME" \
    --default-character-set=utf8mb4 --connect-timeout=10 "$@"
}
scalar() { db -N -B -e "$1"; }

table_count() {
  scalar "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DB_DATABASE}' AND table_type='BASE TABLE'"
}
view_count() {
  scalar "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DB_DATABASE}' AND table_type='VIEW'"
}
object_count() {
  table_count | tr -d '\n'; printf '/'; view_count | tr -d '\n'
}

run_bootstrap() { # $1=日志文件
  local log_file="$1"
  log "执行 bootstrap.sh（日志：${log_file}）"
  set +e
  DB_HOST="$DB_HOST" DB_PORT="$DB_PORT" DB_DATABASE="$DB_DATABASE" \
  DB_ADMIN_USERNAME="$DB_ADMIN_USERNAME" DB_ADMIN_PASSWORD="$DB_ADMIN_PASSWORD" \
  APP_DB_HOST="$APP_DB_HOST" APP_DB_PASSWORD="$APP_DB_PASSWORD" \
  "${SCRIPT_DIR}/bootstrap.sh" $DEMO_SEED_FLAG 2>&1 | tee "$log_file"
  local rc=${PIPESTATUS[0]}
  set -e
  return "$rc"
}

log "校验目标：${DB_DATABASE}@${DB_HOST}:${DB_PORT}；期望 ${EXPECTED_TABLES} 表 + ${EXPECTED_VIEWS} 视图 = ${EXPECTED_TOTAL} 对象"

# ---------- 0. 清理并确认空库 ----------
if [ "$RECREATE" -eq 1 ]; then
  log "0/5 --recreate：DROP DATABASE \`${DB_DATABASE}\`"
  db -e "DROP DATABASE IF EXISTS \`${DB_DATABASE}\`" || die "DROP DATABASE 失败"
else
  log "0/5 未加 --recreate，检查目标库是否为空"
fi
db -e "CREATE DATABASE IF NOT EXISTS \`${DB_DATABASE}\` DEFAULT CHARACTER SET utf8mb4 DEFAULT COLLATE utf8mb4_0900_ai_ci"
EXISTING=$(table_count)
[ "$EXISTING" -eq 0 ] || die "目标库 ${DB_DATABASE} 已有 ${EXISTING} 张表，非空；请加 --recreate 或换验证库"
ok "目标库为空"

# ---------- 1. 第一次：空库完整初始化 ----------
FIRST_START=$SECONDS
run_bootstrap "$RUN1_LOG" || die "第 1 次 bootstrap 失败（退出码非 0），详见 ${RUN1_LOG}"
FIRST_SECONDS=$((SECONDS - FIRST_START))
ok "第 1 次 bootstrap 完成，耗时 ${FIRST_SECONDS}s；对象数 $(object_count)"

# 基线阶段 checkpoint（bootstrap 每步都会打印对象数）
grep -q "schema.sql 已执行 表=${EXPECTED_SCHEMA_TABLES} 视图=${EXPECTED_SCHEMA_VIEWS}" "$RUN1_LOG" \
  || fail "schema.sql 后对象数不是 ${EXPECTED_SCHEMA_TABLES} 表 / ${EXPECTED_SCHEMA_VIEWS} 视图"
grep -q "migration.sql 表=${EXPECTED_MIGRATION_TABLES} 视图=${EXPECTED_MIGRATION_VIEWS}" "$RUN1_LOG" \
  || fail "migration.sql 后对象数不是 ${EXPECTED_MIGRATION_TABLES} 表 / ${EXPECTED_MIGRATION_VIEWS} 视图"
ok "基线 checkpoint 通过：schema ${EXPECTED_SCHEMA_TABLES}/${EXPECTED_SCHEMA_VIEWS} → migration ${EXPECTED_MIGRATION_TABLES}/${EXPECTED_MIGRATION_VIEWS}"

# ---------- 2. 第二次：幂等 ----------
if [ "$RUNS" -eq 2 ]; then
  SECOND_START=$SECONDS
  run_bootstrap "$RUN2_LOG" || die "第 2 次 bootstrap 失败（幂等性不成立），详见 ${RUN2_LOG}"
  SECOND_SECONDS=$((SECONDS - SECOND_START))
  ok "第 2 次 bootstrap 完成，耗时 ${SECOND_SECONDS}s；对象数 $(object_count)"
fi

# ---------- 3. 对象数断言 ----------
ACTUAL_TABLES=$(table_count)
ACTUAL_VIEWS=$(view_count)
ACTUAL_TOTAL=$((ACTUAL_TABLES + ACTUAL_VIEWS))
[ "$ACTUAL_TABLES" -eq "$EXPECTED_TABLES" ] || fail "表数不符：实际 ${ACTUAL_TABLES}，期望 ${EXPECTED_TABLES}"
[ "$ACTUAL_VIEWS" -eq "$EXPECTED_VIEWS" ] || fail "视图数不符：实际 ${ACTUAL_VIEWS}，期望 ${EXPECTED_VIEWS}"
[ "$ACTUAL_TOTAL" -eq "$EXPECTED_TOTAL" ] || fail "对象总数不符：实际 ${ACTUAL_TOTAL}，期望 ${EXPECTED_TOTAL}"
ok "对象数断言通过：${ACTUAL_TABLES} 表 + ${ACTUAL_VIEWS} 视图 = ${ACTUAL_TOTAL}"

# ---------- 4. 关键对象断言 ----------
KEY_OBJECTS_SQL="
SELECT m.name AS missing_object
  FROM (SELECT 'v_finance_daily' AS name
        UNION ALL SELECT 'v_staff_income'
        UNION ALL SELECT 'refund_item'
        UNION ALL SELECT 'order_addon'
        UNION ALL SELECT 'addon_payment'
        UNION ALL SELECT 'addon_sku'
        UNION ALL SELECT 'addon_resource'
        UNION ALL SELECT 'addon_slot_capacity'
        UNION ALL SELECT 'addon_resource_capacity'
        UNION ALL SELECT 'slot_character_cast'
        UNION ALL SELECT 'theme_character'
        UNION ALL SELECT 'theme_costume'
        UNION ALL SELECT 'theme_character_intent'
        UNION ALL SELECT 'staff_credit'
        UNION ALL SELECT 'staff_credit_log'
        UNION ALL SELECT 'gap_invite'
        UNION ALL SELECT 'task_time_log'
        UNION ALL SELECT 'staff_shift_request'
        UNION ALL SELECT 'customer_favorite') m
 WHERE NOT EXISTS (
   SELECT 1 FROM information_schema.tables t
    WHERE t.table_schema='${DB_DATABASE}' AND t.table_name=m.name)"
MISSING_OBJECTS=$(scalar "$KEY_OBJECTS_SQL")
[ -z "$MISSING_OBJECTS" ] || fail "缺少关键对象：$(echo "$MISSING_OBJECTS" | tr '\n' ' ')"
ok "关键对象断言通过（19 个表/视图）"

KEY_COLUMNS_SQL="
SELECT CONCAT(m.tbl, '.', m.col) AS missing_column
  FROM (SELECT 'booking_order' AS tbl, 'addon_amount' AS col
        UNION ALL SELECT 'refund_record', 'item_mode'
        UNION ALL SELECT 'refund_record', 'refunded_amount'
        UNION ALL SELECT 'slot_character_cast', 'notified_at'
        UNION ALL SELECT 'slot_character_cast', 'change_reject_reason'
        UNION ALL SELECT 'shop_rule_config', 'costume_included'
        UNION ALL SELECT 'shop_rule_config', 'addon_online_enabled'
        UNION ALL SELECT 'theme_asset', 'deleted_at'
        UNION ALL SELECT 'room_theme', 'deleted_at') m
 WHERE NOT EXISTS (
   SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema='${DB_DATABASE}' AND c.table_name=m.tbl AND c.column_name=m.col)"
MISSING_COLUMNS=$(scalar "$KEY_COLUMNS_SQL")
[ -z "$MISSING_COLUMNS" ] || fail "缺少关键列：$(echo "$MISSING_COLUMNS" | tr '\n' ' ')"
ok "关键列断言通过（9 列）"

ORDER_ADDON_STATUS=$(scalar "
SELECT column_type FROM information_schema.columns
 WHERE table_schema='${DB_DATABASE}' AND table_name='order_addon' AND column_name='status'")
printf '%s' "$ORDER_ADDON_STATUS" | grep -q 'RESERVED' \
  || fail "order_addon.status 缺 RESERVED 枚举：${ORDER_ADDON_STATUS}"
ok "order_addon.status 含 RESERVED"

DUP_VIEWS=$(scalar "
SELECT GROUP_CONCAT(table_name ORDER BY table_name) FROM information_schema.views
 WHERE table_schema='${DB_DATABASE}' AND table_name IN ('v_finance_daily','v_staff_income')")
[ "$DUP_VIEWS" = "v_finance_daily,v_staff_income" ] || fail "视图定义异常：${DUP_VIEWS:-<空>}"
ok "关键视图存在且唯一"

# ---------- 5. 最小权限断言 ----------
GRANTEE="CONCAT(QUOTE('sh_app'), '@', QUOTE('${APP_DB_HOST}'))"
FIN_GRANTS=$(scalar "
SELECT COUNT(*) FROM information_schema.table_privileges
 WHERE table_schema='${DB_DATABASE}' AND table_name='v_finance_daily'
   AND grantee=${GRANTEE} AND privilege_type='SELECT'")
[ "$FIN_GRANTS" -ge 1 ] || fail "sh_app@${APP_DB_HOST} 缺少 v_finance_daily SELECT 授权"
DELETE_GRANTS=$(scalar "
SELECT COUNT(*) FROM information_schema.table_privileges
 WHERE table_schema='${DB_DATABASE}' AND grantee=${GRANTEE}
   AND privilege_type='DELETE'
   AND table_name IN ('theme_character','theme_costume','theme_character_intent',
                      'slot_character_cast','refund_item','order_addon')")
[ "$DELETE_GRANTS" -eq 0 ] || fail "sh_app 被误授 DELETE（${DELETE_GRANTS} 条）"
GRANT_TOTAL=$(scalar "
SELECT COUNT(*) FROM information_schema.table_privileges
 WHERE table_schema='${DB_DATABASE}' AND grantee=${GRANTEE}")
[ "$GRANT_TOTAL" -ge 80 ] || fail "sh_app 授权条数异常：${GRANT_TOTAL}"
ok "最小权限断言通过：sh_app@${APP_DB_HOST} 共 ${GRANT_TOTAL} 条表级授权，无 DELETE"

# ---------- 汇总 ----------
echo
echo "==================== 校验通过 ===================="
echo "库：${DB_DATABASE}@${DB_HOST}:${DB_PORT}"
echo "对象：${ACTUAL_TABLES} 表 + ${ACTUAL_VIEWS} 视图 = ${ACTUAL_TOTAL}"
echo "第 1 次耗时：${FIRST_SECONDS}s"
if [ "$RUNS" -eq 2 ]; then
  echo "第 2 次耗时：${SECOND_SECONDS}s（幂等）"
fi
echo "日志：${RUN1_LOG}"
if [ "$RUNS" -eq 2 ]; then
  echo "      ${RUN2_LOG}"
fi
echo
echo "可复制的复核命令与期望值："
cat <<EOF
# 1) 对象数（期望 95 / 9 / 104）
MYSQL_PWD='***' mysql -h${DB_HOST} -P${DB_PORT} -u${DB_ADMIN_USERNAME} -N -B -e \\
  "SELECT SUM(table_type='BASE TABLE') AS tables, SUM(table_type='VIEW') AS views, COUNT(*) AS total \\
     FROM information_schema.tables WHERE table_schema='${DB_DATABASE}'"

# 2) 关键对象缺失清单（期望输出为空）
MYSQL_PWD='***' mysql -h${DB_HOST} -P${DB_PORT} -u${DB_ADMIN_USERNAME} -N -B -e \\
  "$KEY_OBJECTS_SQL"

# 3) 重跑幂等（对象数应保持 95 / 9 / 104）
DB_HOST=${DB_HOST} DB_PORT=${DB_PORT} DB_DATABASE=${DB_DATABASE} \\
DB_ADMIN_USERNAME=${DB_ADMIN_USERNAME} DB_ADMIN_PASSWORD='***' \\
APP_DB_HOST=${APP_DB_HOST} APP_DB_PASSWORD='***' \\
db-v2/bootstrap.sh
EOF
exit 0
