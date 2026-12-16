#!/usr/bin/env bash
# ============================================================
# 健康检查 / 发布后冒烟用的最小探针
# 用法：
#   bash healthcheck.sh https://api.example.com          # 单次检查
#   bash healthcheck.sh https://api.example.com 90       # 最多等 90 秒（发布后等就绪）
#   CHECK_SITES=0 bash healthcheck.sh ...                # 只查 API
# 退出码：0 全部通过；1 有失败（可直接用于 CI 门禁与监控探针）
# ============================================================
set -uo pipefail

BASE="${1:-https://api.example.com}"
WAIT="${2:-0}"
CHECK_SITES="${CHECK_SITES:-1}"
BODY_FILE="$(mktemp)"
trap 'rm -f "$BODY_FILE"' EXIT

host_of() { printf '%s' "$1" | sed -E 's#^https?://##; s#/.*$##'; }

# 把 api.xxx 换成 store. 得到门店端站点地址
site_url() { printf '%s' "$BASE" | sed -E "s#//api\.#//$1.#"; }

http_code() {
  local code
  code="$(curl -sS -o "$BODY_FILE" -w '%{http_code}' --max-time 10 "$1" 2>/dev/null)" || code="000"
  printf '%s' "${code:-000}"
}

check_api_health() {
  local url="${BASE%/}/api/health" code
  code="$(http_code "$url")"
  if [ "$code" = "200" ] && grep -q '"code"' "$BODY_FILE"; then
    local status
    status="$(sed -nE 's/.*"status"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' "$BODY_FILE" | head -1)"
    echo "  [OK]   /api/health 200 status=${status:-unknown}"
    [ "${status:-ok}" = "ok" ]
    return
  fi
  echo "  [FAIL] /api/health HTTP=$code"
  return 1
}

check_api_ready() {
  local url="${BASE%/}/api/health/ready" code
  code="$(http_code "$url")"
  if [ "$code" = "200" ]; then
    echo "  [OK]   /api/health/ready 200"
    return 0
  fi
  if [ "$code" = "503" ]; then
    echo "  [FAIL] /api/health/ready 503：数据库不可用"
  else
    echo "  [FAIL] /api/health/ready HTTP=$code"
  fi
  return 1
}

check_site() {
  local name="$1" url="$2" code
  code="$(http_code "$url")"
  case "$code" in
    200) echo "  [OK]   $name 200" ; return 0 ;;
    401|403) echo "  [WARN] $name HTTP=$code（需登录/受限，属预期）" ; return 0 ;;
    *) echo "  [FAIL] $name HTTP=$code" ; return 1 ;;
  esac
}

check_tls() {
  local url="$1" host end days
  case "$url" in https://*) ;; *) return 0 ;; esac
  host="$(host_of "$url")"
  command -v openssl >/dev/null 2>&1 || return 0
  end="$(echo | openssl s_client -servername "$host" -connect "${host}:443" 2>/dev/null \
        | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)"
  [ -n "${end:-}" ] || { echo "  [WARN] 无法读取 $host 证书到期时间"; return 0; }
  days=$(( ( $(date -d "$end" +%s) - $(date +%s) ) / 86400 ))
  if [ "$days" -lt 14 ]; then
    echo "  [FAIL] TLS 证书 $host 剩余 ${days} 天"
    return 1
  fi
  echo "  [OK]   TLS 证书 $host 剩余 ${days} 天"
  return 0
}

run_once() {
  local fail=0
  echo "== $(date '+%F %T') 检查 $BASE =="
  check_tls "$BASE" || fail=1
  check_api_health || fail=1
  check_api_ready || fail=1
  if [ "$CHECK_SITES" = "1" ]; then
    check_site "store" "$(site_url store)/version.json" || fail=1
  fi
  return "$fail"
}

if [ "$WAIT" -le 0 ]; then
  run_once; exit $?
fi

DEADLINE=$(( $(date +%s) + WAIT ))
while :; do
  if run_once; then
    echo "== 通过（等待 $(( WAIT - (DEADLINE - $(date +%s)) ))s）=="
    exit 0
  fi
  [ "$(date +%s)" -ge "$DEADLINE" ] && { echo "== 超时未通过（${WAIT}s）=="; exit 1; }
  echo "   … 5 秒后重试"
  sleep 5
done
