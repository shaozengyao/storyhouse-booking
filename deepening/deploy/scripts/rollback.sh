#!/usr/bin/env bash
# =============================================================================
# 回滚脚本
#
# 用法：
#   API_RESTART_CMD="sudo systemctl restart storyhouse-api" \
#   API_HEALTH_BASE=https://api.example.com \
#   scripts/rollback.sh                 # 回滚到 current 之前的版本
#   scripts/rollback.sh 2.0.0-a1b2c3d   # 回滚到指定版本目录
#
# 说明：
#   - 只回滚「静态站 + API 进程」；数据库不做自动回滚（迁移只增不改，
#     需要回退数据时走备份恢复，见 db-restore-verify.sh）。
#   - 回滚后同样跑健康检查，失败则退出非 0 并要求人工介入。
# =============================================================================
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "${SCRIPT_DIR}/lib.sh"

RELEASE_ROOT="${RELEASE_ROOT:-/srv/store/releases}"
STORE_CURRENT="${STORE_CURRENT:-/srv/store/current}"
SKIP_API_RESTART="${SKIP_API_RESTART:-0}"
require_env API_HEALTH_BASE
[ "$SKIP_API_RESTART" = "1" ] || require_env API_RESTART_CMD

TARGET_VERSION="${1:-}"
if [ -n "$TARGET_VERSION" ]; then
  TARGET="${RELEASE_ROOT}/${TARGET_VERSION}"
  [ -d "$TARGET" ] || die "release 目录不存在：${TARGET}"
else
  CURRENT="$(readlink -f "$STORE_CURRENT" 2>/dev/null || true)"
  TARGET="$(find "$RELEASE_ROOT" -maxdepth 1 -mindepth 1 -type d -name '[0-9]*' -printf '%T@ %p\n' \
            | sort -nr | awk -v cur="$CURRENT" '$2 != cur {print $2; exit}')"
  [ -n "$TARGET" ] || die "找不到上一版本可回滚"
fi

log "回滚 ${STORE_CURRENT}：$(readlink -f "$STORE_CURRENT" 2>/dev/null || echo none) → ${TARGET}"
ln -sfn "$TARGET" "${STORE_CURRENT}.tmp"
mv -Tf "${STORE_CURRENT}.tmp" "$STORE_CURRENT"

if [ "$SKIP_API_RESTART" = "1" ]; then
  warn "跳过 API 重启（SKIP_API_RESTART=1）"
else
  log "重启 API：${API_RESTART_CMD}"
  bash -c "$API_RESTART_CMD"
fi

if STORE_URL="${STORE_URL:-}" EXPECTED_VERSION="$(basename "$TARGET")" \
     bash "${SCRIPT_DIR}/healthcheck.sh" "$API_HEALTH_BASE" --wait "${HEALTH_WAIT:-90}"; then
  ok "回滚完成：$(basename "$TARGET")"
else
  printf '%s rollback-failed target=%s\n' "$(date -Iseconds)" "$(basename "$TARGET")" >> "${RELEASE_ROOT}/release-failures.log"
  die "回滚后健康检查失败，立即人工介入"
fi
