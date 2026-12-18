#!/usr/bin/env bash
# =============================================================================
# 数据库从零初始化（可重复执行）
#
# 用法（DBA/owner 账号执行，禁止用应用账号 sh_app）：
#   DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
#   DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD='***' \
#   APP_DB_HOST='10.20.%' APP_DB_PASSWORD='<强口令>' \
#   db-v2/bootstrap.sh [--skip-demo-seed] [--force-schema]
#
# 执行顺序（与真实预览环境一致，不可调换；任一步失败立即退出）：
#   0.  SHA256SUMS 校验基线脚本未被改动
#   1.  schema.sql                      V1 基线：33 表 + 3 视图（仅空库执行）
#   2.  migration.sql                   V2.0 增量 → 75 表 + 7 视图
#   3.  seed.sql                        DBA 基础数据/字典/权限（非演示数据）
#   4.  migration-b0-notification.sql   B0 通知
#   5.  migration-b2-1-staff.sql        B2-1 员工自助
#   6.  migration-b2-1-fix.sql          B2-1 修复（工单/缺卡）
#   7.  migration-b25-block1.sql        B2.5① 成交与退款底座 + v_finance_daily
#   8.  migration-b25-block3.sql        B2.5③ 玩家增长/口碑
#   9.  migration-b25-block4.sql        B2.5④ 主题审核人
#   10. migration-b25-block4-soft-delete.sql  B2.5④ 软删
#   11. migration-b25-perf.sql          B2.5 性能索引
#   12. migration-npc-p0.sql            NPC 工作台 P0
#   13. migration-npc-gap.sql           NPC 缺口/信用（staff_credit_log、gap_invite）
#   14. migration-b26-role.sql          B2.6 角色/服装/选角意愿
#   15. migration-b26-cast.sql          B2.6 场次角色分配
#   16. migration-b26-cast-2b.sql       B2.6 T-24h 角色确认
#   17. migration-b27-addon.sql         B2.7-1 加购
#   18. migration-b27-refund.sql        B2.7-2 分项退款
#   19. migration-b27-online.sql        B2.7-3 线上预订到店付
#   20. migration-b3-2-finance.sql      B3-2 账实一致（导出任务 / 日终对账 / 对账索引）
#   21. migration-p1-role-card.sql      P1 玩家角色卡发放记录（道具箱）
#   22. deploy/sql/least-privilege-grants.sql  应用账号最小权限（占位符渲染后执行）
#   23. npm run seed                    演示数据（ALLOW_DEMO_SEED=1；--skip-demo-seed 可跳过）
#
# 说明：
#   - schema.sql 是首次建库脚本（CREATE TABLE 无 IF NOT EXISTS），只在空库执行；
#     库内已有表时默认跳过，避免覆盖线上结构与数据（--force-schema 可强制，且仍会失败于已存在表）。
#   - 第 2~21 步全部幂等，可安全重复执行（升级时只跑 2→21）。
#   - 授权脚本以模板方式渲染：库名、应用账号 host、口令由环境变量注入，不修改模板文件。
#   - 演示数据会 DELETE 旧演示行，必须用 DBA/owner 账号执行；生产环境请加 --skip-demo-seed。
# =============================================================================
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

log()  { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
ok()   { printf '[%s] [OK]   %s\n' "$(date '+%F %T')" "$*"; }
warn() { printf '[%s] [WARN] %s\n' "$(date '+%F %T')" "$*" >&2; }
die()  { printf '[%s] [FAIL] %s\n' "$(date '+%F %T')" "$*" >&2; exit 1; }

WITH_DEMO_SEED=1
SKIP_GRANTS=0
FORCE_SCHEMA=0
for arg in "$@"; do
  case "$arg" in
    --with-demo-seed) WITH_DEMO_SEED=1 ;; # 兼容旧参数：现为默认行为
    --skip-demo-seed) WITH_DEMO_SEED=0 ;;
    --skip-grants) SKIP_GRANTS=1 ;;
    --force-schema) FORCE_SCHEMA=1 ;;
    -h|--help) sed -n '2,40p' "$0"; exit 0 ;;
    *) die "未知参数：$arg" ;;
  esac
done

DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-3306}"
DB_DATABASE="${DB_DATABASE:-storyhouse}"
[[ "$DB_DATABASE" =~ ^[A-Za-z0-9_]+$ ]] || die "DB_DATABASE 只允许字母/数字/下划线：${DB_DATABASE}"
: "${DB_ADMIN_USERNAME:?必须提供 DB_ADMIN_USERNAME（DBA/owner 账号）}"
: "${DB_ADMIN_PASSWORD:?必须提供 DB_ADMIN_PASSWORD（DBA/owner 账号）}"

if [ "$SKIP_GRANTS" -eq 0 ]; then
  : "${APP_DB_HOST:?必须提供 APP_DB_HOST（应用账号来源，如 10.20.% 或本机 127.0.0.1）}"
  : "${APP_DB_PASSWORD:?必须提供 APP_DB_PASSWORD（应用账号强口令，禁止入库）}"
fi

command -v mysql >/dev/null 2>&1 || die "缺少 mysql 客户端"

# 口令走 MYSQL_PWD，不出现在命令行/进程列表
db() {
  MYSQL_PWD="$DB_ADMIN_PASSWORD" mysql \
    --host="$DB_HOST" --port="$DB_PORT" --user="$DB_ADMIN_USERNAME" \
    --default-character-set=utf8mb4 --connect-timeout=10 "$@"
}

# 把脚本里的 storyhouse 库名重写到 DB_DATABASE，避免初始化到错误库。
# 同时把 DB_DATABASE 作为默认库传给客户端：部分增量补丁没有 USE 语句，依赖命令行选库。
apply_sql() { # $1=file
  local file="$1"
  awk -v target="$DB_DATABASE" '
    /^[[:space:]]*CREATE[[:space:]]+DATABASE/ { print "CREATE DATABASE IF NOT EXISTS `" target "` DEFAULT CHARACTER SET utf8mb4 DEFAULT COLLATE utf8mb4_0900_ai_ci;"; skip=1 }
    skip { if (/;/) skip=0; next }
    /^[[:space:]]*USE[[:space:]]+`[^`]*`[[:space:]]*;/ { print "USE `" target "`;"; next }
    { print }
  ' "$file" | db "$DB_DATABASE"
}

# 授权模板渲染：替换库名、应用账号 host、口令占位符；不落盘到仓库文件。
# 用字面量替换（而非 gsub）避免口令里的 & / \ 被 awk 当成替换元字符。
render_grants() { # $1=输出文件
  local out="$1"
  DB_DATABASE="$DB_DATABASE" APP_DB_HOST="$APP_DB_HOST" APP_DB_PASSWORD="$APP_DB_PASSWORD" \
  awk '
    function literal(s, from, to,   out, i) {
      out = ""
      while ((i = index(s, from)) > 0) {
        out = out substr(s, 1, i - 1) to
        s = substr(s, i + length(from))
      }
      return out s
    }
    {
      s = $0
      s = literal(s, "__APP_DB_PASSWORD__", ENVIRON["APP_DB_PASSWORD"])
      s = literal(s, "10.20.%", ENVIRON["APP_DB_HOST"])
      s = literal(s, "storyhouse", ENVIRON["DB_DATABASE"])
      print s
    }
  ' "${REPO_ROOT}/deploy/sql/least-privilege-grants.sql" > "$out"
}

table_count() {
  db -N -B -e \
    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DB_DATABASE}' AND table_type='BASE TABLE'"
}
view_count() {
  db -N -B -e \
    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DB_DATABASE}' AND table_type='VIEW'"
}

STEPS_TOTAL=23
STEP_NO=0
LAST_SECONDS=0
run_sql_step() { # $1=步骤名 $2=文件 $3=是否统计对象（1/0）
  local label="$1" file="$2" stats="${3:-1}"
  STEP_NO=$((STEP_NO + 1))
  [ -f "$file" ] || die "缺少脚本：${file}（第 ${STEP_NO}/${STEPS_TOTAL} 步 ${label}）"
  local started=$SECONDS
  log "${STEP_NO}/${STEPS_TOTAL} ${label}"
  apply_sql "$file" || die "第 ${STEP_NO}/${STEPS_TOTAL} 步失败：${label}（${file}）"
  local elapsed=$((SECONDS - started))
  if [ "$stats" -eq 1 ]; then
    ok "rc=0 ${label} 表=$(table_count) 视图=$(view_count) 耗时=${elapsed}s"
  else
    ok "rc=0 ${label} 耗时=${elapsed}s"
  fi
  LAST_SECONDS=$elapsed
}

# ---------- 0. 校验基线文件 ----------
log "0/${STEPS_TOTAL} 校验基线脚本"
if [ -f "${SCRIPT_DIR}/SHA256SUMS" ]; then
  ( cd "$SCRIPT_DIR" && sha256sum -c --quiet SHA256SUMS ) || die "基线 SQL 校验失败（文件被改动或不完整）"
  ok "SHA256SUMS 校验通过"
else
  warn "缺少 SHA256SUMS，跳过完整性校验"
fi

REQUIRED_SQL=(
  schema.sql
  migration.sql
  seed.sql
  migration-b0-notification.sql
  migration-b2-1-staff.sql
  migration-b2-1-fix.sql
  migration-b25-block1.sql
  migration-b25-block3.sql
  migration-b25-block4.sql
  migration-b25-block4-soft-delete.sql
  migration-b25-perf.sql
  migration-npc-p0.sql
  migration-npc-gap.sql
  migration-b26-role.sql
  migration-b26-cast.sql
  migration-b26-cast-2b.sql
  migration-b27-addon.sql
  migration-b27-refund.sql
  migration-b27-online.sql
  migration-b3-2-finance.sql
  migration-p1-role-card.sql
)
for f in "${REQUIRED_SQL[@]}"; do
  [ -f "${SCRIPT_DIR}/${f}" ] || die "缺少基线/增量脚本：db-v2/${f}"
done
[ -f "${REPO_ROOT}/deploy/sql/least-privilege-grants.sql" ] || die "缺少授权模板：deploy/sql/least-privilege-grants.sql"
ok "必需脚本齐全（${#REQUIRED_SQL[@]} 个 SQL + 授权模板）"

# ---------- 1. schema.sql ----------
STEP_NO=1
log "1/${STEPS_TOTAL} V1 基线 schema.sql（库：${DB_DATABASE}）"
# 先建空库：schema.sql 里的 CREATE DATABASE 会被重写，且客户端需要默认库才能执行无 USE 的语句
db -e "CREATE DATABASE IF NOT EXISTS \`${DB_DATABASE}\` DEFAULT CHARACTER SET utf8mb4 DEFAULT COLLATE utf8mb4_0900_ai_ci"
EXISTING=$(table_count)
if [ "$EXISTING" -gt 0 ] && [ "$FORCE_SCHEMA" -ne 1 ]; then
  warn "库 ${DB_DATABASE} 已有 ${EXISTING} 张表，跳过 schema.sql（仅空库执行）；如需重建请先备份并手工确认"
  ok "rc=0 schema.sql 已跳过（表=$(table_count) 视图=$(view_count) 耗时=0s）"
elif [ "$FORCE_SCHEMA" -eq 1 ]; then
  warn "--force-schema：强制执行 schema.sql（已有表会因重复建表报错，仅用于排障）"
  started=$SECONDS
  apply_sql "${SCRIPT_DIR}/schema.sql" || die "第 1/${STEPS_TOTAL} 步失败：schema.sql"
  ok "rc=0 schema.sql 已执行 表=$(table_count) 视图=$(view_count) 耗时=$((SECONDS - started))s"
else
  started=$SECONDS
  apply_sql "${SCRIPT_DIR}/schema.sql" || die "第 1/${STEPS_TOTAL} 步失败：schema.sql"
  ok "rc=0 schema.sql 已执行 表=$(table_count) 视图=$(view_count) 耗时=$((SECONDS - started))s"
fi

# ---------- 2. migration.sql ----------
run_sql_step "V2.0 增量 migration.sql" "${SCRIPT_DIR}/migration.sql"

# ---------- 3. seed.sql ----------
run_sql_step "DBA 基础数据 seed.sql" "${SCRIPT_DIR}/seed.sql"

# ---------- 4~19. 增量补丁（顺序固定，缺一步即失败） ----------
run_sql_step "B0 通知 migration-b0-notification.sql"          "${SCRIPT_DIR}/migration-b0-notification.sql"
run_sql_step "B2-1 员工自助 migration-b2-1-staff.sql"         "${SCRIPT_DIR}/migration-b2-1-staff.sql"
run_sql_step "B2-1 修复 migration-b2-1-fix.sql"               "${SCRIPT_DIR}/migration-b2-1-fix.sql"
run_sql_step "B2.5① 成交/退款底座 migration-b25-block1.sql"   "${SCRIPT_DIR}/migration-b25-block1.sql"
run_sql_step "B2.5③ 玩家增长 migration-b25-block3.sql"        "${SCRIPT_DIR}/migration-b25-block3.sql"
run_sql_step "B2.5④ 审核人 migration-b25-block4.sql"          "${SCRIPT_DIR}/migration-b25-block4.sql"
run_sql_step "B2.5④ 软删 migration-b25-block4-soft-delete.sql" "${SCRIPT_DIR}/migration-b25-block4-soft-delete.sql"
run_sql_step "B2.5 性能索引 migration-b25-perf.sql"           "${SCRIPT_DIR}/migration-b25-perf.sql"
run_sql_step "NPC P0 migration-npc-p0.sql"                    "${SCRIPT_DIR}/migration-npc-p0.sql"
run_sql_step "NPC 缺口/信用 migration-npc-gap.sql"            "${SCRIPT_DIR}/migration-npc-gap.sql"
run_sql_step "B2.6 角色/服装 migration-b26-role.sql"          "${SCRIPT_DIR}/migration-b26-role.sql"
run_sql_step "B2.6 场次角色分配 migration-b26-cast.sql"       "${SCRIPT_DIR}/migration-b26-cast.sql"
run_sql_step "B2.6 T-24h 确认 migration-b26-cast-2b.sql"      "${SCRIPT_DIR}/migration-b26-cast-2b.sql"
run_sql_step "B2.7-1 加购 migration-b27-addon.sql"            "${SCRIPT_DIR}/migration-b27-addon.sql"
run_sql_step "B2.7-2 分项退款 migration-b27-refund.sql"       "${SCRIPT_DIR}/migration-b27-refund.sql"
run_sql_step "B2.7-3 线上预订 migration-b27-online.sql"       "${SCRIPT_DIR}/migration-b27-online.sql"
run_sql_step "B3-2 账实一致 migration-b3-2-finance.sql"        "${SCRIPT_DIR}/migration-b3-2-finance.sql"
run_sql_step "P1 角色卡发放 migration-p1-role-card.sql"        "${SCRIPT_DIR}/migration-p1-role-card.sql"

# ---------- 21. 应用账号最小权限 ----------
STEP_NO=$((STEP_NO + 1))
if [ "$SKIP_GRANTS" -eq 1 ]; then
  warn "22/${STEPS_TOTAL} 按 --skip-grants 跳过应用账号授权"
else
  log "22/${STEPS_TOTAL} 应用账号最小权限 least-privilege-grants.sql（${APP_DB_HOST}）"
  GRANTS_RENDERED="$(mktemp)"
  trap 'rm -f "${GRANTS_RENDERED:-}"' EXIT
  render_grants "$GRANTS_RENDERED"
  started=$SECONDS
  db "$DB_DATABASE" < "$GRANTS_RENDERED" || die "第 22/${STEPS_TOTAL} 步失败：least-privilege-grants.sql"
  ok "rc=0 least-privilege-grants.sql 表=$(table_count) 视图=$(view_count) 耗时=$((SECONDS - started))s"
fi

# ---------- 22. 演示数据 ----------
STEP_NO=$((STEP_NO + 1))
if [ "$WITH_DEMO_SEED" -eq 1 ]; then
  log "23/${STEPS_TOTAL} 演示数据（npm run seed）"
  [ -f "${REPO_ROOT}/package.json" ] || die "REPO_ROOT 不是仓库根目录：${REPO_ROOT}"
  [ -d "${REPO_ROOT}/node_modules" ] || die "缺少 node_modules：请先在仓库根目录执行 npm install（第 23/${STEPS_TOTAL} 步 npm run seed 需要）"
  started=$SECONDS
  ( cd "$REPO_ROOT" && \
    ALLOW_DEMO_SEED=1 NODE_ENV=development \
    DB_HOST="$DB_HOST" DB_PORT="$DB_PORT" DB_DATABASE="$DB_DATABASE" \
    DB_USERNAME="$DB_ADMIN_USERNAME" DB_PASSWORD="$DB_ADMIN_PASSWORD" \
    npm run seed ) || die "第 23/${STEPS_TOTAL} 步失败：npm run seed（需要 owner 账号：seed 会 DELETE 旧演示行）"
  ok "rc=0 npm run seed 表=$(table_count) 视图=$(view_count) 耗时=$((SECONDS - started))s"
else
  warn "23/${STEPS_TOTAL} 按 --skip-demo-seed 跳过演示数据"
fi

# ---------- 汇总 ----------
db -N -B -e "
  SELECT CONCAT('base_table=', SUM(table_type='BASE TABLE'), ' view=', SUM(table_type='VIEW'), ' total=', COUNT(*))
    FROM information_schema.tables WHERE table_schema='${DB_DATABASE}'" \
  | while read -r line; do ok "库 ${DB_DATABASE} 对象统计：${line}"; done

ok "数据库初始化完成：${DB_DATABASE}@${DB_HOST}:${DB_PORT}"
if [ "$SKIP_GRANTS" -eq 0 ]; then
  warn "应用连接请使用 sh_app@${APP_DB_HOST}，并确认口令与 APP_DB_PASSWORD 一致"
fi
