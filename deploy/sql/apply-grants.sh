#!/usr/bin/env bash
# =============================================================================
# 渲染并执行最小权限授权脚本
#
# 用法：
#   DB_HOST=127.0.0.1 DB_PORT=3306 DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD='***' \
#   APP_DB_USER=sh_app APP_DB_HOST=10.20.% APP_DB_PASSWORD='***' DB_DATABASE=storyhouse \
#   deploy/sql/apply-grants.sh [--dry-run] [--rotate-password]
#
# 说明：
#   - 模板 deploy/sql/least-privilege-grants.sql 只放占位符，口令不入库；
#     本脚本渲染到临时文件（umask 077）执行，退出即删除。
#   - APP_DB_HOST 是 MySQL 账号的 host 白名单，不是连接地址：
#       生产：应用网段（如 10.20.%）
#       本机/容器：127.0.0.1 或 localhost（禁止用 % 放开全部来源）
#   - APP_DB_USER 默认 sh_app；preflight 用独立账号名 sh_smoke，避免改动线上运行账号。
#   - 只用 SELECT/INSERT/UPDATE，无 DELETE/DDL；应用账号不可执行迁移与 seed。
#   - 默认 CREATE USER IF NOT EXISTS：账号已存在时不改口令（避免影响运行中的服务）。
#     --rotate-password 会 ALTER USER 覆盖口令，仅用于临时/一次性账号。
# =============================================================================
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TEMPLATE="${SCRIPT_DIR}/least-privilege-grants.sql"

log()  { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
ok()   { printf '[%s] [OK]   %s\n' "$(date '+%F %T')" "$*"; }
warn() { printf '[%s] [WARN] %s\n' "$(date '+%F %T')" "$*" >&2; }
die()  { printf '[%s] [FAIL] %s\n' "$(date '+%F %T')" "$*" >&2; exit 1; }

DRY_RUN=0
ROTATE_PASSWORD=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --rotate-password) ROTATE_PASSWORD=1 ;;
    *) die "未知参数：$arg" ;;
  esac
done

APP_DB_USER="${APP_DB_USER:-sh_app}"

: "${DB_ADMIN_USERNAME:?必须提供 DB_ADMIN_USERNAME（DBA/owner）}"
: "${DB_ADMIN_PASSWORD:?必须提供 DB_ADMIN_PASSWORD（DBA/owner）}"
: "${APP_DB_HOST:?必须提供 APP_DB_HOST（MySQL 账号 host 白名单，如 10.20.% 或 127.0.0.1）}"
: "${APP_DB_PASSWORD:?必须提供 APP_DB_PASSWORD（应用账号口令）}"
DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-3306}"
DB_DATABASE="${DB_DATABASE:-storyhouse}"

[ -f "$TEMPLATE" ] || die "缺少模板：$TEMPLATE"
command -v mysql >/dev/null 2>&1 || die "缺少 mysql 客户端"

case "$APP_DB_HOST" in
  %|'%') warn "APP_DB_HOST=% 允许任意来源连接，违反最小权限原则，请改为具体网段/IP" ;;
esac

RENDERED="$(umask 077; mktemp)"
trap 'rm -f "$RENDERED"' EXIT

# 模板里的库名固定写 storyhouse（应用单测按此断言），这里按 DB_DATABASE 重写；
# host/账号/口令只存在于占位符中，不落盘、不回显。
sed -e "s/'__APP_DB_USER__'@'__APP_DB_HOST__'/'${APP_DB_USER}'@'${APP_DB_HOST}'/g" \
    -e "s/ON storyhouse\./ON \`${DB_DATABASE}\`./g" \
    -e "s/__APP_DB_PASSWORD__/${APP_DB_PASSWORD}/g" \
    "$TEMPLATE" > "$RENDERED"

if grep -q '__APP_DB_' "$RENDERED"; then
  die "渲染后仍有未替换占位符，请检查模板"
fi

if [ "$ROTATE_PASSWORD" -eq 1 ]; then
  # 仅临时/一次性账号使用：CREATE USER IF NOT EXISTS 不会更新已存在账号的口令
  printf "ALTER USER '%s'@'%s' IDENTIFIED BY '%s';\n" \
    "$APP_DB_USER" "$APP_DB_HOST" "$APP_DB_PASSWORD" >> "$RENDERED"
fi

log "授权目标：${APP_DB_USER}@${APP_DB_HOST} → ${DB_DATABASE}@${DB_HOST}:${DB_PORT}$([ "$ROTATE_PASSWORD" -eq 1 ] && echo '（含口令轮换）')"
if [ "$DRY_RUN" -eq 1 ]; then
  # 双重脱敏：IDENTIFIED BY 后的口令 + 正文中任何残留口令都不输出
  sed -e 's/IDENTIFIED BY .*/IDENTIFIED BY <已隐去>/' -e "s/${APP_DB_PASSWORD}/<已隐去>/g" "$RENDERED" \
    | grep -vE '^[[:space:]]*$' | awk 'NR<=20'
  ok "dry-run：模板渲染正常（未执行）"
  exit 0
fi

MYSQL_PWD="$DB_ADMIN_PASSWORD" mysql \
  --host="$DB_HOST" --port="$DB_PORT" --user="$DB_ADMIN_USERNAME" \
  --default-character-set=utf8mb4 --connect-timeout=10 < "$RENDERED" \
  || die "授权执行失败"

GRANTS=$(MYSQL_PWD="$DB_ADMIN_PASSWORD" mysql --host="$DB_HOST" --port="$DB_PORT" \
  --user="$DB_ADMIN_USERNAME" -N -B -e \
  "SELECT COUNT(*) FROM information_schema.table_privileges
    WHERE table_schema='${DB_DATABASE}'
      AND grantee=CONCAT(QUOTE('${APP_DB_USER}'), '@', QUOTE('${APP_DB_HOST}'))" 2>/dev/null || echo 0)
ok "授权完成：${APP_DB_USER}@${APP_DB_HOST} 在 ${DB_DATABASE} 上共 ${GRANTS} 条表级授权"
warn "验证：DB_USERNAME=${APP_DB_USER} DB_PASSWORD=<同上> bash deploy/smoke/smoke-app.sh（必须 PASS/BLOCKED，不得 FAIL）"
