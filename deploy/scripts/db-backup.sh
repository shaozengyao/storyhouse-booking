#!/usr/bin/env bash
# ============================================================
# MySQL 备份（每日全备 + 可选发布前基线快照）
# 用法：
#   DB_HOST=... DB_USER=sh_backup DB_PASSWORD=... DB_NAME=storyhouse \
#   BACKUP_DIR=/srv/backup/mysql bash db-backup.sh
#   基线快照（发布前）：
#   ... bash db-backup.sh --baseline
# 建议 crontab（服务器时区 Asia/Shanghai）：
#   30 2 * * * /opt/storyhouse/scripts/db-backup.sh >> /var/log/storyhouse/backup.log 2>&1
# ============================================================
set -euo pipefail
umask 077

: "${DB_HOST:?缺少 DB_HOST}"
: "${DB_USER:?缺少 DB_USER}"
: "${DB_PASSWORD:?缺少 DB_PASSWORD}"
DB_PORT="${DB_PORT:-3306}"
DB_NAME="${DB_NAME:-storyhouse}"
BACKUP_DIR="${BACKUP_DIR:-/srv/backup/mysql}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"
MODE="${1:-full}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d_%H%M%S)"

COMMON_OPTS=(
  --host="$DB_HOST" --port="$DB_PORT" --user="$DB_USER"
  --single-transaction --quick --skip-lock-tables
  --routines --triggers --events
  --set-gtid-purged=OFF
  --default-character-set=utf8mb4
  --no-tablespaces
)
export MYSQL_PWD="$DB_PASSWORD"

if [ "$MODE" = "--baseline" ]; then
  FILE="$BACKUP_DIR/${DB_NAME}_baseline_${STAMP}.sql.gz"
  echo "[$(date '+%F %T')] 基线快照（下单/支付/退款）→ $FILE"
  # 财务凭据相关表单独快照，便于发布出问题时快速比对
  mysqldump "${COMMON_OPTS[@]}" "$DB_NAME" \
    booking_order payment_record refund_record settlement_record \
    | gzip -9 > "$FILE"
else
  FILE="$BACKUP_DIR/${DB_NAME}_full_${STAMP}.sql.gz"
  echo "[$(date '+%F %T')] 全量备份 → $FILE"
  mysqldump "${COMMON_OPTS[@]}" "$DB_NAME" | gzip -9 > "$FILE"
fi

# ---- 校验：非空、可解压、含建表语句 ----
SIZE_KB=$(du -k "$FILE" | awk '{print $1}')
if [ "$SIZE_KB" -lt 100 ]; then
  echo "备份文件异常（${SIZE_KB}KB），请检查 mysqldump 输出" >&2
  exit 1
fi
gzip -t "$FILE"
gunzip -c "$FILE" | head -50 | grep -q "CREATE TABLE" \
  || echo "警告：备份前 50 行未见 CREATE TABLE，若是基线快照可忽略" >&2

sha256sum "$FILE" > "${FILE}.sha256"
echo "[$(date '+%F %T')] 完成：${SIZE_KB}KB  $(basename "$FILE")"

# ---- 可选：上传异地（对象存储）----
if [ -n "${OSS_BACKUP_BUCKET:-}" ]; then
  if command -v ossutil >/dev/null 2>&1; then
    ossutil cp -f "$FILE" "oss://${OSS_BACKUP_BUCKET}/mysql/$(basename "$FILE")"
    echo "[$(date '+%F %T')] 已上传异地：${OSS_BACKUP_BUCKET}"
  else
    echo "警告：配置了 OSS_BACKUP_BUCKET 但未安装 ossutil，跳过异地上传" >&2
  fi
fi

# ---- 保留策略 ----
find "$BACKUP_DIR" -name "${DB_NAME}_full_*.sql.gz" -mtime "+${RETENTION_DAYS}" -delete
find "$BACKUP_DIR" -name "${DB_NAME}_baseline_*.sql.gz" -mtime "+30" -delete
echo "[$(date '+%F %T')] 清理完成（全备保留 ${RETENTION_DAYS} 天 / 基线保留 30 天）"
