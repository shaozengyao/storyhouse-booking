#!/usr/bin/env bash
# =============================================================================
# 发布脚本（可重复、可回滚、带健康门禁）
#
# 用法：
#   RELEASE_VERSION=2.0.0-a1b2c3d \
#   ENV_FILE=/etc/storyhouse/api.env \
#   API_RESTART_CMD="sudo systemctl restart storyhouse-api" \
#   API_HEALTH_BASE=https://api.example.com \
#   STORE_URL=https://store.example.com \
#   scripts/release.sh
#
# 关键环境变量：
#   RELEASE_VERSION       必填，格式 <semver>[-<标识>]，如 2.0.0-a1b2c3d
#   ENV_FILE              目标环境 env 文件（传给 preflight 体检）
#   RELEASE_ROOT          静态站 release 根目录，默认 /srv/store/releases
#   STORE_CURRENT         当前软链，默认 /srv/store/current
#   API_RESTART_CMD       必填（或 SKIP_API_RESTART=1），重启 API 的命令
#   API_HEALTH_BASE       健康检查基址（含 /api），必填
#   STORE_URL             门店端地址（用于 version.json 核对）
#   SKIP_PREFLIGHT=1      跳过 preflight（仅限演练；生产禁止）
#   SKIP_BUILD=1          复用已有构建产物（仅限演练）
#   ALLOW_MISSING_CHANGELOG=1  跳过 CHANGELOG 校验（仅限演练）
#   KEEP_RELEASES         保留历史 release 数，默认 3
#
# 失败处理：健康检查不通过时自动把 current 软链切回上一版本并重启 API，
#          同时在 ${RELEASE_ROOT}/release-failures.log 追加记录，退出码非 0。
# =============================================================================
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "${SCRIPT_DIR}/lib.sh"

REPO_ROOT="${REPO_ROOT:-$(cd "${SCRIPT_DIR}/../../.." && pwd)}"
RELEASE_ROOT="${RELEASE_ROOT:-/srv/store/releases}"
STORE_CURRENT="${STORE_CURRENT:-/srv/store/current}"
KEEP_RELEASES="${KEEP_RELEASES:-3}"
SKIP_PREFLIGHT="${SKIP_PREFLIGHT:-0}"
SKIP_BUILD="${SKIP_BUILD:-0}"
SKIP_API_RESTART="${SKIP_API_RESTART:-0}"

require_env RELEASE_VERSION API_HEALTH_BASE
[[ "$RELEASE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9._-]+)?$ ]] \
  || die "RELEASE_VERSION 不符合 <semver>[-标识]：$RELEASE_VERSION"
[ "$SKIP_API_RESTART" = "1" ] || require_env API_RESTART_CMD
[ -f "${REPO_ROOT}/package.json" ] || die "REPO_ROOT 不是仓库根：${REPO_ROOT}"

cd "$REPO_ROOT"
GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo nogit)"
if ! git diff --quiet 2>/dev/null || ! git diff --cached --quiet 2>/dev/null; then
  warn "工作区存在未提交改动，产物与 commit ${GIT_SHA} 不完全一致"
fi

# ---------- CHANGELOG ----------
if [ "${ALLOW_MISSING_CHANGELOG:-0}" = "1" ]; then
  warn "跳过 CHANGELOG 校验（演练模式）"
elif grep -q "^## \[${RELEASE_VERSION}\]" CHANGELOG.md 2>/dev/null; then
  ok "CHANGELOG 包含 ${RELEASE_VERSION}"
else
  die "CHANGELOG.md 缺少「## [${RELEASE_VERSION}]」小节（先补变更记录再发布）"
fi

# ---------- 门禁 ----------
if [ "$SKIP_PREFLIGHT" = "1" ]; then
  warn "跳过 preflight（仅限演练，生产发布禁止）"
else
  bash "${SCRIPT_DIR}/preflight.sh"
fi

# ---------- 构建 ----------
if [ "$SKIP_BUILD" = "1" ]; then
  warn "复用已有构建产物（仅限演练）"
else
  log "构建 API 与门店端"
  npm run build
fi
[ -f apps/api/dist/main.js ] || die "缺少 apps/api/dist/main.js"
[ -f apps/store/dist/index.html ] || die "缺少 apps/store/dist/index.html"

# ---------- 准备 release ----------
mkdir -p "$RELEASE_ROOT"
TARGET="${RELEASE_ROOT}/${RELEASE_VERSION}"
STAGE="${RELEASE_ROOT}/.${RELEASE_VERSION}.staging.$$"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -a apps/store/dist/. "$STAGE/"
BUILT_AT="$(date -Iseconds)"
cat > "${STAGE}/version.json" <<EOF
{"version":"${RELEASE_VERSION}","gitSha":"${GIT_SHA}","builtAt":"${BUILT_AT}"}
EOF
STORE_SHA=$(sha256_of "${STAGE}/index.html")
API_SHA=$(find apps/api/dist -type f -name '*.js' -print0 | sort -z | xargs -0 cat | sha256sum | awk '{print $1}')

PREV=""
if [ -L "$STORE_CURRENT" ]; then PREV="$(readlink -f "$STORE_CURRENT")"; fi

# 已存在同版本目录时先留档，避免覆盖后无法回滚
if [ -d "$TARGET" ]; then
  mv "$TARGET" "${TARGET}.bak.$(stamp)"
  warn "已存在同名 release，旧目录留档为 $(basename "$TARGET").bak.*"
fi
mv "$STAGE" "$TARGET"

cat > "${TARGET}/release.json" <<EOF
{
  "version": "${RELEASE_VERSION}",
  "gitSha": "${GIT_SHA}",
  "builtAt": "${BUILT_AT}",
  "storeIndexSha256": "${STORE_SHA}",
  "apiDistSha256": "${API_SHA}",
  "previousRelease": "$(basename "${PREV:-none}")",
  "deployedAt": "$(date -Iseconds)",
  "operator": "${USER:-unknown}"
}
EOF

switch_link() { # $1=target
  ln -sfn "$1" "${STORE_CURRENT}.tmp"
  mv -Tf "${STORE_CURRENT}.tmp" "$STORE_CURRENT"
}

restart_api() {
  if [ "$SKIP_API_RESTART" = "1" ]; then warn "跳过 API 重启（SKIP_API_RESTART=1）"; return 0; fi
  log "重启 API：${API_RESTART_CMD}"
  bash -c "$API_RESTART_CMD"
}

health() {
  local expect="${EXPECTED_VERSION_OVERRIDE:-$RELEASE_VERSION}"
  local args=("$API_HEALTH_BASE" --wait "${HEALTH_WAIT:-90}")
  if [ -n "${STORE_URL:-}" ]; then
    STORE_URL="$STORE_URL" EXPECTED_VERSION="$expect" bash "${SCRIPT_DIR}/healthcheck.sh" "${args[@]}"
  else
    bash "${SCRIPT_DIR}/healthcheck.sh" "${args[@]}"
  fi
}

rollback_local() {
  warn "发布失败，回滚到上一版本：${PREV:-无}"
  if [ -n "$PREV" ] && [ -d "$PREV" ]; then
    switch_link "$PREV"
    restart_api || warn "回滚时重启 API 失败，需要人工介入"
    if EXPECTED_VERSION_OVERRIDE="$(basename "$PREV")" health; then
      warn "已回滚并恢复健康：$(basename "$PREV")"
    else
      warn "回滚后仍不健康，立即人工介入"
    fi
  else
    warn "没有可回滚的上一版本，保持当前状态并人工介入"
  fi
  printf '%s version=%s prev=%s sha=%s\n' "$(date -Iseconds)" "$RELEASE_VERSION" "$(basename "${PREV:-none}")" "$GIT_SHA" \
    >> "${RELEASE_ROOT}/release-failures.log"
}

# ---------- 切换 + 校验 ----------
log "切换 ${STORE_CURRENT} → ${TARGET}"
switch_link "$TARGET"
if ! restart_api; then rollback_local; die "API 重启失败"; fi
if ! health; then rollback_local; die "健康检查未通过，已回滚"; fi

# ---------- 清理旧 release ----------
mapfile -t OLD < <(find "$RELEASE_ROOT" -maxdepth 1 -mindepth 1 -type d -name '[0-9]*' -printf '%T@ %p\n' \
  | sort -nr | awk 'NR>'"${KEEP_RELEASES}"' {print $2}')
for d in "${OLD[@]:-}"; do
  [ -n "$d" ] || continue
  [ "$(readlink -f "$STORE_CURRENT")" = "$(readlink -f "$d")" ] && continue
  rm -rf "$d"
  log "清理旧 release：$(basename "$d")"
done

cat <<EOF

==== 发布完成 ====
版本        : ${RELEASE_VERSION}
commit      : ${GIT_SHA}
静态目录    : ${TARGET}
current     : $(readlink -f "$STORE_CURRENT")
API 产物哈希: ${API_SHA:0:16}…
index 哈希  : ${STORE_SHA:0:16}…
上一版本    : $(basename "${PREV:-none}")
健康检查    : PASS
==================
EOF
