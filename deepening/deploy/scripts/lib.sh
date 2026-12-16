#!/usr/bin/env bash
# =============================================================================
# storyhouse-booking 部署脚本公共库
# 用法：在脚本中 `source "$(dirname "$0")/lib.sh"`
# 约定：所有脚本 set -Eeuo pipefail；日志不打印任何密钥值。
# =============================================================================

# ---------- 输出 ----------
log()  { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
ok()   { printf '[%s] [OK]   %s\n' "$(date '+%F %T')" "$*"; }
warn() { printf '[%s] [WARN] %s\n' "$(date '+%F %T')" "$*" >&2; }
die()  { printf '[%s] [FAIL] %s\n' "$(date '+%F %T')" "$*" >&2; exit 1; }

# ---------- 依赖 ----------
require_cmd() {
  local missing=0 c
  for c in "$@"; do
    command -v "$c" >/dev/null 2>&1 || { warn "缺少命令：$c"; missing=1; }
  done
  [ "$missing" -eq 0 ] || die "请先安装缺失命令后重试"
}

# ---------- 配置 ----------
# 读取 KEY=VALUE 形式的 env 文件，只导出，不回显内容。
load_env_file() {
  local file="$1"
  [ -f "$file" ] || die "env 文件不存在：$file"
  set -a
  # shellcheck disable=SC1090
  . "$file"
  set +a
}

# 必填变量检查；只报变量名，不报值。
require_env() {
  local missing=() name
  for name in "$@"; do
    if [ -z "${!name:-}" ]; then missing+=("$name"); fi
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    die "缺少必填环境变量：${missing[*]}"
  fi
}

# 生产环境安全门禁：与 apps/api/src/config/env.validation.ts 保持同源。
assert_prod_safe_env() {
  local failures=()
  local jwt="${JWT_SECRET:-}" cb="${PAYMENT_CALLBACK_SECRET:-}"
  [ "${NODE_ENV:-}" = "production" ] || { warn "NODE_ENV!=production，跳过生产门禁"; return 0; }
  [ -n "${AUTH_MOCK_CODE:-}" ] && failures+=("AUTH_MOCK_CODE 必须为空")
  [ "${WECHAT_MOCK_ENABLED:-true}" = "false" ] || failures+=("WECHAT_MOCK_ENABLED 必须为 false")
  [ "${PAYMENT_PROVIDER:-mock}" != "mock" ] || failures+=("PAYMENT_PROVIDER 不能为 mock")
  [ "${#jwt}" -ge 32 ] || failures+=("JWT_SECRET 长度必须 >= 32")
  [ "${#cb}" -ge 32 ] || failures+=("PAYMENT_CALLBACK_SECRET 长度必须 >= 32")
  [ "${DB_PASSWORD:-}" != "storyhouse" ] || failures+=("DB_PASSWORD 不能使用默认弱口令")
  case "$jwt" in
    dev-only-*|change-me|storyhouse) failures+=("JWT_SECRET 命中示例弱密钥") ;;
  esac
  case "$cb" in
    dev-only-*|change-me|storyhouse) failures+=("PAYMENT_CALLBACK_SECRET 命中示例弱密钥") ;;
  esac
  if [ "${#failures[@]}" -gt 0 ]; then
    printf '  - %s\n' "${failures[@]}" >&2
    die "生产环境变量未通过门禁"
  fi
  ok "生产环境变量门禁通过"
}

# ---------- 时间/文件 ----------
now_epoch() { date +%s; }
elapsed()   { echo "$(( $(now_epoch) - $1 ))"; }
stamp()     { date '+%Y%m%d_%H%M%S'; }
sha256_of() { sha256sum "$1" | awk '{print $1}'; }
human_size(){ du -h "$1" | awk '{print $1}'; }

# ---------- MySQL 客户端封装 ----------
# 通过 MYSQL_PWD 传递口令，避免出现在 ps/命令行历史。
mysql_client() {
  require_env DB_HOST DB_USERNAME DB_PASSWORD
  MYSQL_PWD="${DB_PASSWORD}" mysql \
    --host="${DB_HOST}" --port="${DB_PORT:-3306}" --user="${DB_USERNAME}" \
    --default-character-set=utf8mb4 --connect-timeout=10 "$@"
}

mysql_admin() {
  require_env DB_HOST DB_USERNAME DB_PASSWORD
  MYSQL_PWD="${DB_PASSWORD}" mysql \
    --host="${DB_HOST}" --port="${DB_PORT:-3306}" --user="${DB_USERNAME}" \
    --default-character-set=utf8mb4 --connect-timeout=10 "$@"
}

# 对象数（表 + 视图），用于备份/恢复一致性校验
db_object_count() {
  local db="$1"
  mysql_admin -N -B -e \
    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${db}'"
}

# 逐表行数清单的指纹（不含视图，避免视图行数随统计口径漂移）
db_row_fingerprint() {
  local db="$1" tmp rows
  tmp="$(mktemp)"
  mysql_admin -N -B -e "
    SELECT table_name FROM information_schema.tables
     WHERE table_schema='${db}' AND table_type='BASE TABLE' ORDER BY table_name" > "$tmp.tables"
  : > "$tmp"
  while IFS= read -r t; do
    [ -n "$t" ] || continue
    rows=$(mysql_admin -N -B -e "SELECT COUNT(*) FROM \`${db}\`.\`${t}\`")
    printf '%s\t%s\n' "$t" "$rows" >> "$tmp"
  done < "$tmp.tables"
  # 只输出指纹与总行数，明细留在临时文件由调用方决定是否展示
  local fingerprint total
  fingerprint=$(sha256sum "$tmp" | awk '{print $1}')
  total=$(awk -F'\t' '{s+=$2} END {print s+0}' "$tmp")
  rm -f "$tmp" "$tmp.tables"
  printf '%s %s\n' "$fingerprint" "$total"
}

# 把 SQL 脚本重写到指定库：删除 CREATE DATABASE 语句（可能跨多行）、改写 USE。
# 用于迁移 dry-run / e2e 临时库，防止脚本打到真实库。
sql_rewrite_for_db() { # $1=target-db
  awk -v target="$1" '
    /^[[:space:]]*CREATE[[:space:]]+DATABASE/ { skip=1 }
    skip { if (/;/) skip=0; next }
    /^[[:space:]]*USE[[:space:]]+`[^`]*`[[:space:]]*;/ { print "USE `" target "`;"; next }
    { print }
  '
}

# ---------- HTTP ----------
http_code() { # url [timeout]
  local code
  # curl 失败时 -w 仍会输出 000；不要再用 `|| echo 000` 追加，否则得到 000000
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time "${2:-10}" "$1" 2>/dev/null)" || true
  case "${code:-}" in ''|*[!0-9]*) code=000 ;; esac
  printf '%s' "$code"
}

json_field() { # file key（仅用于扁平的 data.* 字段，不依赖 jq）
  sed -nE "s/.*\"${2}\"[[:space:]]*:[[:space:]]*\"?([^\",}]*)\"?.*/\1/p" "$1" | head -1
}

# ---------- 锁 ----------
acquire_lock() { # lockfile
  local lock="$1"
  mkdir -p "$(dirname "$lock")"
  exec 9>"$lock"
  if ! flock -n 9; then die "已有同类任务在执行（锁：$lock）"; fi
}
