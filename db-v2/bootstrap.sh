#!/usr/bin/env bash
# =============================================================================
# 数据库从零初始化（可重复执行）
#
# 用法（DBA/owner 账号执行，禁止用应用账号 sh_app）：
#   DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
#   DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD='***' \
#   db-v2/bootstrap.sh [--with-demo-seed] [--skip-seed] [--force-schema]
#
# 执行顺序（与 README「快速开始」一致，不可调换）：
#   0. SHA256SUMS 校验基线脚本未被改动
#   1. schema.sql                        V1 基线：33 表 + 3 视图（仅空库执行）
#   2. migration.sql                     V2.0 增量（幂等，可重复执行）
#   3. seed.sql                          DBA 基础数据/字典/权限（幂等）
#   4. migration-b0-notification.sql     B0 通知增量补丁（幂等）
#   5. --with-demo-seed                  ALLOW_DEMO_SEED=1 npm run seed（演示数据）
#
# 说明：
#   - schema.sql 是首次建库脚本（CREATE TABLE 无 IF NOT EXISTS），只在空库执行；
#     库内已有表时默认跳过，避免覆盖线上结构与数据（--force-schema 可强制，且仍会失败于已存在表）。
#   - 之后的脚本全部幂等，可安全重复执行（升级时只跑 2→4）。
#   - 本脚本不改库名以外的内容；库名通过 USE 重写注入，不修改基线文件。
# =============================================================================
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

log()  { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
ok()   { printf '[%s] [OK]   %s\n' "$(date '+%F %T')" "$*"; }
warn() { printf '[%s] [WARN] %s\n' "$(date '+%F %T')" "$*" >&2; }
die()  { printf '[%s] [FAIL] %s\n' "$(date '+%F %T')" "$*" >&2; exit 1; }

WITH_DEMO_SEED=0
SKIP_SEED=0
FORCE_SCHEMA=0
for arg in "$@"; do
  case "$arg" in
    --with-demo-seed) WITH_DEMO_SEED=1 ;;
    --skip-seed) SKIP_SEED=1 ;;
    --force-schema) FORCE_SCHEMA=1 ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) die "未知参数：$arg" ;;
  esac
done

DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-3306}"
DB_DATABASE="${DB_DATABASE:-storyhouse}"
: "${DB_ADMIN_USERNAME:?必须提供 DB_ADMIN_USERNAME（DBA/owner 账号）}"
: "${DB_ADMIN_PASSWORD:?必须提供 DB_ADMIN_PASSWORD（DBA/owner 账号）}"

command -v mysql >/dev/null 2>&1 || die "缺少 mysql 客户端"

# 口令走 MYSQL_PWD，不出现在命令行/进程列表
db() {
  MYSQL_PWD="$DB_ADMIN_PASSWORD" mysql \
    --host="$DB_HOST" --port="$DB_PORT" --user="$DB_ADMIN_USERNAME" \
    --default-character-set=utf8mb4 --connect-timeout=10 "$@"
}

# 把脚本里的 storyhouse 库名重写到 DB_DATABASE，避免初始化到错误库。
# 同时把 DB_DATABASE 作为默认库传给客户端：B0 增量补丁没有 USE 语句，依赖命令行选库。
apply_sql() { # $1=file
  local file="$1"
  awk -v target="$DB_DATABASE" '
    /^[[:space:]]*CREATE[[:space:]]+DATABASE/ { print "CREATE DATABASE IF NOT EXISTS `" target "` DEFAULT CHARACTER SET utf8mb4 DEFAULT COLLATE utf8mb4_0900_ai_ci;"; skip=1 }
    skip { if (/;/) skip=0; next }
    /^[[:space:]]*USE[[:space:]]+`[^`]*`[[:space:]]*;/ { print "USE `" target "`;"; next }
    { print }
  ' "$file" | db "$DB_DATABASE"
}

table_count() {
  db -N -B -e \
    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DB_DATABASE}' AND table_type='BASE TABLE'"
}

# ---------- 0. 校验基线文件 ----------
log "0/5 校验基线脚本"
if [ -f "${SCRIPT_DIR}/SHA256SUMS" ]; then
  ( cd "$SCRIPT_DIR" && sha256sum -c --quiet SHA256SUMS ) || die "基线 SQL 校验失败（文件被改动或不完整）"
  ok "SHA256SUMS 校验通过"
else
  warn "缺少 SHA256SUMS，跳过完整性校验"
fi

for f in schema.sql migration.sql seed.sql migration-b0-notification.sql; do
  [ -f "${SCRIPT_DIR}/${f}" ] || die "缺少基线脚本：db-v2/${f}"
done

# ---------- 1. schema.sql ----------
log "1/5 V1 基线 schema.sql（库：${DB_DATABASE}）"
# 先建空库：schema.sql 里的 CREATE DATABASE 会被重写，且客户端需要默认库才能执行无 USE 的语句
db -e "CREATE DATABASE IF NOT EXISTS \`${DB_DATABASE}\` DEFAULT CHARACTER SET utf8mb4 DEFAULT COLLATE utf8mb4_0900_ai_ci"
EXISTING=$(table_count)
if [ "$EXISTING" -gt 0 ] && [ "$FORCE_SCHEMA" -ne 1 ]; then
  warn "库 ${DB_DATABASE} 已有 ${EXISTING} 张表，跳过 schema.sql（仅空库执行）；如需重建请先备份并手工确认"
elif [ "$FORCE_SCHEMA" -eq 1 ]; then
  warn "--force-schema：强制执行 schema.sql（已有表会因重复建表报错，仅用于排障）"
  apply_sql "${SCRIPT_DIR}/schema.sql"
  ok "schema.sql 已执行"
else
  apply_sql "${SCRIPT_DIR}/schema.sql"
  ok "schema.sql 已执行（表数 $(table_count)）"
fi

# ---------- 2/3/4. 增量与基础数据（幂等） ----------
if [ "$SKIP_SEED" -eq 0 ]; then
  log "2/5 V2.0 增量 migration.sql"
  apply_sql "${SCRIPT_DIR}/migration.sql"
  ok "migration.sql 已执行（表数 $(table_count)）"

  log "3/5 DBA 基础数据 seed.sql"
  apply_sql "${SCRIPT_DIR}/seed.sql"
  ok "seed.sql 已执行"
else
  log "2-3/5 按 --skip-seed 跳过 migration.sql / seed.sql"
fi

log "4/5 B0 通知增量补丁"
apply_sql "${SCRIPT_DIR}/migration-b0-notification.sql"
ok "migration-b0-notification.sql 已执行"

# ---------- 5. 演示数据（可选） ----------
if [ "$WITH_DEMO_SEED" -eq 1 ]; then
  log "5/5 演示数据（npm run seed）"
  [ -f "${REPO_ROOT}/package.json" ] || die "REPO_ROOT 不是仓库根目录：${REPO_ROOT}"
  ( cd "$REPO_ROOT" && \
    ALLOW_DEMO_SEED=1 NODE_ENV=development \
    DB_HOST="$DB_HOST" DB_PORT="$DB_PORT" DB_DATABASE="$DB_DATABASE" \
    DB_USERNAME="$DB_ADMIN_USERNAME" DB_PASSWORD="$DB_ADMIN_PASSWORD" \
    npm run seed ) || die "演示数据写入失败（需要 owner 账号：seed 会 DELETE 旧演示行）"
  ok "演示数据已写入"
else
  log "5/5 跳过演示数据（需要时加 --with-demo-seed）"
fi

# ---------- 汇总 ----------
db -N -B -e "
  SELECT CONCAT('base_table=', SUM(table_type='BASE TABLE'), ' view=', SUM(table_type='VIEW'))
    FROM information_schema.tables WHERE table_schema='${DB_DATABASE}'" \
  | while read -r line; do ok "库 ${DB_DATABASE} 对象统计：${line}"; done

ok "数据库初始化完成：${DB_DATABASE}@${DB_HOST}:${DB_PORT}"
warn "下一步：按 deploy/sql/least-privilege-grants.sql 创建最小权限账号 sh_app，并把运行时指向它"
