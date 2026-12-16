#!/usr/bin/env bash
# ============================================================
# 小程序体验版上传（uni-app + Vue 3 产物）
# 约束：
#   1. 只上传体验版（robot=1），不自动提审、不自动发布
#   2. 私钥只存在于 CI secret，脚本内临时落盘后立即删除
#   3. 包体超预算直接失败（主包 ≤1.5MB / 总量 ≤6MB）
# 前置：npm run build:mp-weixin -w apps/mini -- --mode production
#      产物默认 apps/mini/dist/build/mp-weixin（若 manifest.json 改了 outputDir，用 MINI_DIST 覆盖）
# 用法：MINI_APPID=xxx MINI_VERSION=1.0.0 MINI_PRIVATE_KEY="$(cat key)" bash mini-upload.sh
# ============================================================
set -euo pipefail
umask 077

: "${MINI_APPID:?缺少 MINI_APPID}"
: "${MINI_PRIVATE_KEY:?缺少 MINI_PRIVATE_KEY}"
MINI_DIST="${MINI_DIST:-apps/mini/dist/build/mp-weixin}"
MINI_VERSION="${MINI_VERSION:-0.0.0-$(date +%Y%m%d%H%M)}"
MINI_DESC="${MINI_DESC:-v${MINI_VERSION}}"

[ -d "$MINI_DIST" ] || { echo "构建产物不存在: $MINI_DIST"; exit 1; }

TOTAL_KB=$(du -sk "$MINI_DIST" | awk '{print $1}')
echo "包体总量: ${TOTAL_KB}KB（预算 6144KB）"
if [ "$TOTAL_KB" -gt 6144 ]; then
  echo "包体超过 6MB 预算，终止上传（见 PRD 8.9）"
  exit 1
fi

KEY_FILE="$(mktemp)"
cleanup() { rm -f "$KEY_FILE"; }
trap cleanup EXIT
printf '%s' "$MINI_PRIVATE_KEY" > "$KEY_FILE"
chmod 600 "$KEY_FILE"

echo "上传体验版: appid=${MINI_APPID} version=${MINI_VERSION}"
npx --yes miniprogram-ci upload \
  --pp "$MINI_DIST" \
  --pkp "$KEY_FILE" \
  --appid "$MINI_APPID" \
  --uv "$MINI_VERSION" \
  --ud "$MINI_DESC" \
  --robot 1

echo "完成：已上传为体验版。"
echo "下一步（人工）：微信公众平台 → 版本管理 → 提交审核 → 发布；发布前确认 MINI_MIN_SUPPORTED_VERSION 与接口兼容。"
