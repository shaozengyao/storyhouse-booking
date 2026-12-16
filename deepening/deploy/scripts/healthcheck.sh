#!/usr/bin/env bash
# =============================================================================
# 健康检查 / 发布后冒烟探针
#
# 用法：
#   scripts/healthcheck.sh https://api.example.com
#   scripts/healthcheck.sh https://api.example.com --wait 90
#   EXPECTED_VERSION=2.0.0-a1b2c3d STORE_URL=https://store.example.com \
#     scripts/healthcheck.sh https://api.example.com
#
# 退出码：0 全部通过；1 存在失败（可直接作为 CI 门禁 / 监控探针）
#
# 覆盖：
#   1) /api/health        存活 + 依赖状态（status=degraded 视为失败）
#   2) /api/health/ready  就绪（DB 不可用返回 503）
#   3) STORE_URL/version.json  静态版本核对（可选，EXPECTED_VERSION 存在时才比对）
#   4) TLS 证书剩余天数（https 时，<14 天失败）
# =============================================================================
set -Eeuo pipefail
source "$(dirname "$0")/lib.sh"

BASE="${1:-}"
shift || true
WAIT_SECONDS="${WAIT_SECONDS:-0}"
[ -n "$BASE" ] || die "用法：healthcheck.sh <base-url> [--wait N]"
while [ $# -gt 0 ]; do
  case "$1" in
    --wait) WAIT_SECONDS="${2:?--wait 需要秒数}"; shift 2 ;;
    *) die "未知参数：$1" ;;
  esac
done
BASE="${BASE%/}"

run_once() {
  local fail=0 body code status

  body="$(mktemp)"
  code="$(curl -sS -o "$body" -w '%{http_code}' --max-time 10 "${BASE}/api/health" 2>/dev/null)" || true
  case "${code:-}" in ''|*[!0-9]*) code=000 ;; esac
  if [ "$code" = "200" ]; then
    # 取响应中第一个 status（data.status），不要贪心匹配到 db.status
    status="$(grep -o '"status":"[^"]*"' "$body" | head -1 | cut -d'"' -f4)"
    if [ "$status" = "ok" ]; then
      ok "GET /api/health 200 status=ok"
    else
      warn "GET /api/health 200 status=${status:-unknown}（依赖异常）"
      fail=1
    fi
  else
    warn "GET /api/health HTTP=${code}"
    fail=1
  fi
  rm -f "$body"

  code="$(http_code "${BASE}/api/health/ready")"
  if [ "$code" = "200" ]; then ok "GET /api/health/ready 200"; else warn "GET /api/health/ready HTTP=${code}"; fail=1; fi

  if [ -n "${STORE_URL:-}" ]; then
    local vbody vcode
    vbody="$(mktemp)"
    vcode="$(curl -sS -o "$vbody" -w '%{http_code}' --max-time 10 "${STORE_URL%/}/version.json" 2>/dev/null || echo 000)"
    if [ "$vcode" = "200" ]; then
      if [ -n "${EXPECTED_VERSION:-}" ]; then
        if grep -q "\"${EXPECTED_VERSION}\"" "$vbody"; then
          ok "GET /version.json 200 版本一致（${EXPECTED_VERSION}）"
        else
          warn "GET /version.json 版本不一致：期望 ${EXPECTED_VERSION}，实际 $(tr -d '\n' < "$vbody")"
          fail=1
        fi
      else
        ok "GET /version.json 200"
      fi
    else
      warn "GET /version.json HTTP=${vcode}（静态站未生成版本文件？）"
      fail=1
    fi
    rm -f "$vbody"
  fi

  case "$BASE" in
    https://*)
      local host end days
      host="$(printf '%s' "$BASE" | sed -E 's#^https?://##; s#/.*$##')"
      if command -v openssl >/dev/null 2>&1; then
        end="$(echo | openssl s_client -servername "$host" -connect "${host}:443" 2>/dev/null \
              | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2 || true)"
        if [ -n "${end:-}" ]; then
          days=$(( ( $(date -d "$end" +%s) - $(date +%s) ) / 86400 ))
          if [ "$days" -lt 14 ]; then warn "TLS 证书剩余 ${days} 天"; fail=1; else ok "TLS 证书剩余 ${days} 天"; fi
        else
          warn "无法读取 TLS 证书到期时间（跳过）"
        fi
      fi
      ;;
  esac

  return "$fail"
}

alert() {
  [ -n "${ALERT_WEBHOOK_URL:-}" ] || return 0
  command -v curl >/dev/null 2>&1 || return 0
  curl -sS -X POST -H 'Content-Type: application/json' \
    -d "{\"msgtype\":\"text\",\"text\":{\"content\":\"[storyhouse] 健康检查失败：${BASE} $(date '+%F %T')\"}}" \
    "$ALERT_WEBHOOK_URL" >/dev/null 2>&1 || warn "告警发送失败"
}

if [ "$WAIT_SECONDS" -le 0 ]; then
  start=$(now_epoch)
  if run_once; then ok "检查通过（耗时 $(elapsed "$start")s）"; exit 0; fi
  alert
  die "健康检查失败（耗时 $(elapsed "$start")s）"
fi

deadline=$(( $(now_epoch) + WAIT_SECONDS ))
while :; do
  if run_once; then ok "等待 $(elapsed "$(( deadline - WAIT_SECONDS ))")s 后就绪"; exit 0; fi
  if [ "$(now_epoch)" -ge "$deadline" ]; then alert; die "等待 ${WAIT_SECONDS}s 仍未就绪"; fi
  sleep 5
done
