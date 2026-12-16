#!/usr/bin/env bash
# ============================================================
# 备份可恢复性验证：恢复到临时库 → 校验对象数 → 清理
# 用法：DB_HOST=... DB_USER=... DB_PASSWORD=... DB_NAME=storyhouse \
#        bash db-restore-verify.sh /srv/backup/mysql/storyhouse_full_xxx.sql.gz [--keep]
# 期望：information_schema 中对象数 = 36（33 表 + 3 视图，见 db-design §13）
# 安全：只在 _verify_ 前缀库操作，不触碰原库
# ============================================================
set -euo pipefail
umask 077

FILE="${1:?用法: db-restore-verify.sh <backup.sql.gz> [--keep]}"
KEEP="${2:-}"
: "${DB_HOST:?缺少 DB_HOST}"
: "${DB_USER:?缺少 DB_USER}"
: "${DB_PASSWORD:?缺少 DB_PASSWORD}"
DB_PORT="${DB_PORT:-3306}"
DB_NAME="${DB_NAME:-storyhouse}"
EXPECTED_OBJECTS="${EXPECTED_OBJECTS:-36}"

SCRATCH="${DB_NAME}_verify_$(date +%Y%m%d%H%M%S)"
export MYSQL_PWD="$DB_PASSWORD"
MYSQL=(mysql --host="$DB_HOST" --port="$DB_PORT" --user="$DB_USER" --default-character-set=utf8mb4)

[ -f "$FILE" ] || { echo "备份文件不存在: $FILE"; exit 1; }
gzip -t "$FILE"

echo "[1/5] 创建临时库 $SCRATCH"
"${MYSQL[@]}" -e "CREATE DATABASE \`$SCRATCH\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"

cleanup() {
  if [ "$KEEP" = "--keep" ]; then
    echo "保留临时库 $SCRATCH（--keep）"
  else
    echo "[5/5] 清理临时库 $SCRATCH"
    "${MYSQL[@]}" -e "DROP DATABASE IF EXISTS \`$SCRATCH\`" || true
  fi
}
trap cleanup EXIT

echo "[2/5] 恢复数据"
gunzip -c "$FILE" | "${MYSQL[@]}" "$SCRATCH"

echo "[3/5] 校验对象数（期望 $EXPECTED_OBJECTS）"
ACTUAL=$("${MYSQL[@]}" -N -B -e \
  "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$SCRATCH'")
echo "实际: $ACTUAL"
if [ "$ACTUAL" -ne "$EXPECTED_OBJECTS" ]; then
  echo "对象数不符，恢复可能不完整（允许差异时用 EXPECTED_OBJECTS 覆盖）" >&2
  exit 1
fi

echo "[4/5] 关键表行数"
"${MYSQL[@]}" -e "
SELECT 'booking_order' AS t, COUNT(*) AS rows_cnt FROM \`$SCRATCH\`.booking_order
UNION ALL SELECT 'payment_record', COUNT(*) FROM \`$SCRATCH\`.payment_record
UNION ALL SELECT 'refund_record',  COUNT(*) FROM \`$SCRATCH\`.refund_record
UNION ALL SELECT 'slot',          COUNT(*) FROM \`$SCRATCH\`.slot;"

echo "验证通过：备份可用于恢复。"
