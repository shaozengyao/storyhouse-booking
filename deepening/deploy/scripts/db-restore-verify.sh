#!/usr/bin/env bash
# =============================================================================
# 备份可恢复性验证（恢复演练）
#
# 用法：
#   DB_HOST=... DB_USERNAME=sh_dba DB_PASSWORD=... DB_DATABASE=storyhouse \
#   scripts/db-restore-verify.sh /srv/backup/mysql/storyhouse_full_xxx.sql.gz [--keep]
#
# 行为：
#   1) 校验 .sha256（存在时）与 gzip 完整性；
#   2) 创建 ${DB_DATABASE}_verify_<时间戳> 临时库并导入，全程不触碰原库；
#   3) 比对对象数（表+视图）与逐表行数指纹；
#   4) 输出耗时（恢复时长 ≈ RTO 下限）与关键表行数；
#   5) 默认清理临时库（--keep 保留用于排查）。
#
# 退出码：0 校验通过；1 任一校验失败。
# =============================================================================
set -Eeuo pipefail
source "$(dirname "$0")/lib.sh"

FILE="${1:-}"
KEEP="${2:-}"
[ -n "$FILE" ] || die "用法：db-restore-verify.sh <backup.sql.gz> [--keep]"
[ -f "$FILE" ] || die "备份文件不存在：$FILE"
require_cmd gzip sha256sum
require_env DB_HOST DB_USERNAME DB_PASSWORD DB_DATABASE

SCRATCH="${DB_DATABASE}_verify_$(stamp)"
START_ALL=$(now_epoch)

# ---------- 1. 完整性 ----------
if [ -f "${FILE}.sha256" ]; then
  EXPECT=$(awk '{print $1}' "${FILE}.sha256")
  ACTUAL=$(sha256_of "$FILE")
  [ "$EXPECT" = "$ACTUAL" ] || die "sha256 不匹配：期望 ${EXPECT:0:16}… 实际 ${ACTUAL:0:16}…"
  ok "sha256 校验通过"
else
  warn "未找到 ${FILE}.sha256，跳过哈希校验"
fi
gzip -t "$FILE" || die "备份文件损坏（gzip -t 失败）"
ok "gzip 完整性通过"

# ---------- 2. 恢复 ----------
SOURCE_OBJECTS=$(db_object_count "$DB_DATABASE")
read -r SOURCE_FP SOURCE_ROWS <<< "$(db_row_fingerprint "$DB_DATABASE")"
log "源库对象数=${SOURCE_OBJECTS} 行数=${SOURCE_ROWS}"

mysql_admin -e "DROP DATABASE IF EXISTS \`${SCRATCH}\`"
mysql_admin -e "CREATE DATABASE \`${SCRATCH}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"

cleanup() {
  if [ "$KEEP" = "--keep" ]; then
    warn "保留临时库 ${SCRATCH}（--keep）"
  else
    mysql_admin -e "DROP DATABASE IF EXISTS \`${SCRATCH}\`" || warn "临时库清理失败：${SCRATCH}"
  fi
}
trap cleanup EXIT

RESTORE_START=$(now_epoch)
gunzip -c "$FILE" | mysql_admin "$SCRATCH"
RESTORE_SECONDS=$(elapsed "$RESTORE_START")
ok "导入完成，耗时 ${RESTORE_SECONDS}s"

# ---------- 3. 一致性比对 ----------
RESTORED_OBJECTS=$(db_object_count "$SCRATCH")
[ "$RESTORED_OBJECTS" -eq "$SOURCE_OBJECTS" ] \
  || die "对象数不一致：源 ${SOURCE_OBJECTS} / 恢复 ${RESTORED_OBJECTS}"
ok "对象数一致：${RESTORED_OBJECTS}"

read -r RESTORED_FP RESTORED_ROWS <<< "$(db_row_fingerprint "$SCRATCH")"
if [ "$RESTORED_FP" != "$SOURCE_FP" ]; then
  warn "逐表行数指纹不一致（备份时间点与源库当前数据有差异，或恢复缺表）"
  warn "源指纹=${SOURCE_FP:0:16}… 恢复指纹=${RESTORED_FP:0:16}…"
  [ "$KEEP" = "--keep" ] || warn "可加 --keep 保留临时库排查"
  exit 1
fi
ok "逐表行数指纹一致（总行数 ${RESTORED_ROWS}）"

# ---------- 4. 关键表概览 ----------
mysql_admin -e "
SELECT 'booking_order' t, COUNT(*) rows_cnt FROM \`${SCRATCH}\`.booking_order
UNION ALL SELECT 'payment_record', COUNT(*) FROM \`${SCRATCH}\`.payment_record
UNION ALL SELECT 'refund_record', COUNT(*) FROM \`${SCRATCH}\`.refund_record
UNION ALL SELECT 'notification_record', COUNT(*) FROM \`${SCRATCH}\`.notification_record;"

TOTAL=$(elapsed "$START_ALL")
cat <<EOF

==== 恢复演练结果 ====
备份文件      : $(basename "$FILE") ($(human_size "$FILE"))
恢复耗时      : ${RESTORE_SECONDS}s
端到端耗时    : ${TOTAL}s（含哈希/对象数/行数校验）
对象数        : ${RESTORED_OBJECTS}
总行数        : ${RESTORED_ROWS}
临时库        : ${SCRATCH}$([ "$KEEP" = "--keep" ] && echo "（已保留）" || echo "（已清理）")
结论          : PASS
======================
EOF
