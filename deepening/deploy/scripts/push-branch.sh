#!/usr/bin/env bash
# =============================================================================
# 分支推送（凭据只引用路径，脚本不读取/不复制/不回显 token 内容）
#
# 用法：
#   scripts/push-branch.sh feature/v1.2-b3
#   scripts/push-branch.sh main --dry-run
#   GIT_TOKEN_FILE=/trae/shared/<agent>/storyhouse-booking/secrets/github_pat \
#     scripts/push-branch.sh feature/v1.2-b3
#
# 凭据处理：
#   - 默认 GIT_TOKEN_FILE=/trae/shared/agv2_7044e720f4cf61f03a1cf726c39319fad0b07451/storyhouse-booking/secrets/github_pat
#   - 通过临时 GIT_ASKPASS 帮助程序在 git 需要认证时读取该文件；
#     脚本本身不 cat、不 cp、不 echo、不写日志，token 不出现在命令行参数/进程列表。
#   - 临时 askpass 文件用 mktemp 创建，退出时删除，权限 700。
#   - 任何日志只打印文件路径与该文件是否可读，不打印内容。
#
# 安全边界：
#   - 只推送到 https 远端（SSH 远端请先改 remote 或手动处理）；
#   - 默认禁止直推 main（需 --allow-main）；
#   - --dry-run 只做连通性与权限验证，不改远端。
# =============================================================================
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "${SCRIPT_DIR}/lib.sh"

BRANCH="${1:-}"
shift || true
DRY_RUN=0
ALLOW_MAIN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --allow-main) ALLOW_MAIN=1 ;;
    *) die "未知参数：$arg" ;;
  esac
done
[ -n "$BRANCH" ] || die "用法：push-branch.sh <branch> [--dry-run] [--allow-main]"

GIT_TOKEN_FILE="${GIT_TOKEN_FILE:-/trae/shared/agv2_7044e720f4cf61f03a1cf726c39319fad0b07451/storyhouse-booking/secrets/github_pat}"
[ -f "$GIT_TOKEN_FILE" ] || die "凭据文件不存在：${GIT_TOKEN_FILE}"
[ -r "$GIT_TOKEN_FILE" ] || die "凭据文件不可读：${GIT_TOKEN_FILE}"
[ "$(stat -c '%a' "$GIT_TOKEN_FILE")" = "600" ] || warn "凭据文件权限不是 600，建议收紧"

if [ "$BRANCH" = "main" ] && [ "$ALLOW_MAIN" -eq 0 ]; then
  die "禁止直推 main：请推 feature/release 分支后走 PR（确需直推加 --allow-main）"
fi

REMOTE_URL="$(git remote get-url origin 2>/dev/null || true)"
case "$REMOTE_URL" in
  https://*) : ;;
  *) die "origin 不是 https 远端（当前：${REMOTE_URL:-无}），本脚本只处理 https 凭据" ;;
esac

ASKPASS="$(mktemp /tmp/storyhouse-askpass.XXXXXX)"
chmod 700 "$ASKPASS"
cat > "$ASKPASS" <<'ASKPASS_EOF'
#!/bin/sh
# git 调用时按提示读取凭据文件；内容只交给 git，不落日志
case "$1" in
  *Username*) printf '%s\n' "x-access-token" ;;
  *Password*) exec cat "$GIT_TOKEN_FILE" ;;
  *) exit 1 ;;
esac
ASKPASS_EOF
cleanup() { rm -f "$ASKPASS"; }
trap cleanup EXIT

export GIT_ASKPASS="$ASKPASS"
export GIT_TERMINAL_PROMPT=0
export GIT_TOKEN_FILE

log "推送分支 ${BRANCH} → ${REMOTE_URL}"
log "凭据：仅引用路径 ${GIT_TOKEN_FILE}（内容不读取、不回显）"

PUSH_ARGS=(--porcelain)
if [ "$DRY_RUN" -eq 1 ]; then
  PUSH_ARGS+=(--dry-run)
fi
if git push "${PUSH_ARGS[@]}" -u origin "$BRANCH"; then
  if [ "$DRY_RUN" -eq 1 ]; then ok "推送连通性验证通过（dry-run，未改远端）"; else ok "推送完成"; fi
else
  die "推送失败：检查分支是否已提交、远端权限与 token 是否过期"
fi
