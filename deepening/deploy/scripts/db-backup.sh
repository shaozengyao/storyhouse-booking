#!/usr/bin/env bash
# =============================================================================
# MySQL 逻辑备份（全备 / 发布前基线快照）
#
# 用法：
#   DB_HOST=... DB_USERNAME=sh_backup DB_PASSWORD=... DB_DATABASE=storyhouse \
#   BACKUP_DIR=/srv/backup/mysql scripts/db-backup.sh            # 全备
#   ... scripts/db-backup.sh --baseline                          # 基线（订单/支付/退款/结算）
#
# 设计要点：
#   - 口令经 MYSQL_PWD 传入，不出现在 ps/历史；
#   - --single-transaction 保证 InnoDB 一致性快照，不锁表；
#   - 产物 .sql.gz + .sha256 + .meta.json，便于校验与追溯；
#   - 文件异常（过小/不可解压/无 CREATE TABLE）直接失败，避免「假成功」；
#   - 保留策略：全备 N 天（BACKUP_RETENTION_DAYS，默认 7），基线 30 天；
#   - 异地复制只通过 BACKUP_UPLOAD_CMD 指定的可执行文件，脚本内不出现任何凭据。
# =============================================================================
set -Eeuo pipefail
source "$(dirname "$0")/lib.sh"

MODE="${1:-full}"
case "$MODE" in
  full|--baseline) ;;
  *) die "用法：db-backup.sh [--baseline]" ;;
esac

require_cmd mysqldump gzip sha256sum
require_env DB_HOST DB_USERNAME DB_PASSWORD DB_DATABASE
DB_PORT="${DB_PORT:-3306}"
BACKUP_DIR="${BACKUP_DIR:-/srv/backup/mysql}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-7}"

mkdir -p "$BACKUP_DIR"
umask 077
acquire_lock "${BACKUP_DIR}/.db-backup.lock"

STAMP="$(stamp)"
if [ "$MODE" = "--baseline" ]; then
  FILE="${BACKUP_DIR}/${DB_DATABASE}_baseline_${STAMP}.sql.gz"
  TABLES=(booking_order payment_record refund_record settlement_record)
  # settlement_record 在 V2 迁移后才有；不存在时自动退回全量基线
  if ! mysql_admin -N -B -e "SELECT 1 FROM information_schema.tables WHERE table_schema='${DB_DATABASE}' AND table_name='settlement_record'" | grep -q 1; then
    warn "未找到 settlement_record，基线改为整库快照"
    TABLES=()
  fi
else
  FILE="${BACKUP_DIR}/${DB_DATABASE}_full_${STAMP}.sql.gz"
  TABLES=()
fi

COMMON_OPTS=(
  --host="$DB_HOST" --port="$DB_PORT" --user="$DB_USERNAME"
  --single-transaction --quick --skip-lock-tables
  --routines --triggers --events
  --set-gtid-purged=OFF --no-tablespaces
  --default-character-set=utf8mb4
)
export MYSQL_PWD="$DB_PASSWORD"

start=$(now_epoch)
log "开始备份（${MODE}）→ ${FILE}"
if [ "${#TABLES[@]}" -gt 0 ]; then
  mysqldump "${COMMON_OPTS[@]}" "$DB_DATABASE" "${TABLES[@]}" | gzip -9 > "$FILE"
else
  mysqldump "${COMMON_OPTS[@]}" "$DB_DATABASE" | gzip -9 > "$FILE"
fi
DURATION=$(elapsed "$start")

# ---------- 校验 ----------
[ -s "$FILE" ] || die "备份文件为空：$FILE"
gzip -t "$FILE" || die "备份文件不可解压：$FILE"
SIZE_BYTES=$(stat -c %s "$FILE")
# 注意：不要用 `gunzip | head | grep`，pipefail 下 head 提前退出会让 gunzip 收到 SIGPIPE 而误判失败
OBJECTS=$(gunzip -c "$FILE" | grep -c '^CREATE TABLE' || true)
if [ "$MODE" = "--baseline" ]; then
  [ "$SIZE_BYTES" -ge 1024 ] || die "基线备份过小（${SIZE_BYTES}B），疑似 dump 失败"
else
  [ "$SIZE_BYTES" -ge 10240 ] || die "全备文件过小（${SIZE_BYTES}B），疑似 dump 失败"
fi
[ "${OBJECTS:-0}" -gt 0 ] || die "备份内容缺少 CREATE TABLE"
SHA=$(sha256_of "$FILE")
printf '%s  %s\n' "$SHA" "$(basename "$FILE")" > "${FILE}.sha256"
cat > "${FILE}.meta.json" <<EOF
{
  "database": "${DB_DATABASE}",
  "mode": "${MODE}",
  "file": "$(basename "$FILE")",
  "bytes": ${SIZE_BYTES},
  "sha256": "${SHA}",
  "create_table_statements": ${OBJECTS},
  "started_at": "$(date -d "@${start}" '+%F %T')",
  "duration_seconds": ${DURATION},
  "host": "${DB_HOST}",
  "mysql_version": "$(mysql_admin -N -B -e 'SELECT VERSION()')"
}
EOF

# ---------- 可选异地复制（凭据由外部可执行文件自管理） ----------
if [ -n "${BACKUP_UPLOAD_CMD:-}" ]; then
  if command -v "$BACKUP_UPLOAD_CMD" >/dev/null 2>&1; then
    "$BACKUP_UPLOAD_CMD" "$FILE" && ok "异地复制完成：$BACKUP_UPLOAD_CMD"
  else
    warn "BACKUP_UPLOAD_CMD 不存在：$BACKUP_UPLOAD_CMD（跳过异地复制）"
  fi
fi

# ---------- 保留策略 ----------
find "$BACKUP_DIR" -name "${DB_DATABASE}_full_*.sql.gz" -mtime "+${RETENTION_DAYS}" -delete
find "$BACKUP_DIR" -name "${DB_DATABASE}_full_*.sql.gz.sha256" -mtime "+${RETENTION_DAYS}" -delete
find "$BACKUP_DIR" -name "${DB_DATABASE}_full_*.sql.gz.meta.json" -mtime "+${RETENTION_DAYS}" -delete
find "$BACKUP_DIR" -name "${DB_DATABASE}_baseline_*.sql.gz*" -mtime "+30" -delete

ok "备份完成：$(basename "$FILE") $(human_size "$FILE") 耗时 ${DURATION}s sha256=${SHA:0:16}…"
