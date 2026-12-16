#!/usr/bin/env bash
# =============================================================================
# sh_app 最小权限冒烟（发布门禁）
#
# 目的：用**应用运行账号**（最小权限 sh_app；preflight 用同权限的 sh_smoke）跑通 5 条关键链路，
#       缺表 / 缺授权在发布前失败。
#       任何一条失败 → 退出码 1，禁止发布；生产登录通道未接入（50100）→ 退出码 3（BLOCKED）。
#
# 用法：
#   ENV_FILE=/etc/storyhouse/api.env SMOKE_BASE_URL=https://api.example.com \
#   deploy/smoke/smoke-app.sh
#
# 需要（环境变量或 ENV_FILE 中）：
#   SMOKE_BASE_URL   被测 API 根地址（如 http://127.0.0.1:3000），必填
#   API_PREFIX       路由前缀，默认 api
#   AUTH_MOCK_CODE   非生产环境的固定验证码（生产为空 → 登录预期 50100）
#   DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD/DB_DATABASE
#                    **必须是 sh_app**（运行账号），用于选取样本数据 + 验证读权限
#
# 可选：
#   SMOKE_SHOP_ID / SMOKE_THEME_ID / SMOKE_CHECKIN_CODE   指定样本，跳过自动选取
#   SMOKE_STAFF_PATH auto（默认）| /api/staff/tasks | /api/tasks
#                    auto：V1_STAFF_NAMESPACE_ENABLED=true 时用 /api/staff/tasks，否则 /api/tasks
#   SMOKE_ALLOW_LOGIN_BLOCKED=1  生产未接登录通道时降级为 WARN（默认 0 = 视为阻断）
#
# 5 条检查：
#   1. 公开主题详情   GET  /api/public/themes/:themeId        （无鉴权，玩家端首屏）
#   2. 登录           POST /api/auth/login                     （写 user_account.last_login_at）
#   3. 排期           GET  /api/store/shops/:shopId/slots      （店长）
#   4. 核销           GET  /api/store/orders/checkin/lookup    （前台，按 6 位码查单）
#   5. 员工任务       GET  /api/tasks 或 /api/staff/tasks       （DM，仅本人任务）
#
# 说明：只做只读请求，不修改业务数据；写路径授权由 preflight 的 e2e（同样用 sh_app）覆盖。
# =============================================================================
set -Eeuo pipefail

FAILED=0
BLOCKED=0
RESULTS=()
TMP_FILES=()

log()  { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
warn() { printf '[%s] [WARN] %s\n' "$(date '+%F %T')" "$*" >&2; }
ok()   { RESULTS+=("PASS    $1"); printf '[%s] [OK]   %s\n' "$(date '+%F %T')" "$*"; }
note() { RESULTS+=("NOTE    $1"); printf '[%s] [NOTE] %s\n' "$(date '+%F %T')" "$*"; }
bad()  { RESULTS+=("FAIL    $1"); printf '[%s] [FAIL] %s\n' "$(date '+%F %T')" "$*" >&2; FAILED=1; }
block() { RESULTS+=("BLOCKED $1"); printf '[%s] [BLOCK] %s\n' "$(date '+%F %T')" "$*" >&2; BLOCKED=1; }
die()  { printf '[%s] [FAIL] %s\n' "$(date '+%F %T')" "$*" >&2; exit 1; }

cleanup() { for f in "${TMP_FILES[@]:-}"; do [ -n "$f" ] && rm -f "$f"; done; }
trap cleanup EXIT

# ENV_FILE 只补缺省值：显式传入的 DB_*/SMOKE_* 优先级更高
# （preflight 会把 ENV_FILE 导出给子进程，若直接 source 会把冒烟库改回目标库）
if [ -n "${ENV_FILE:-}" ] && [ -f "$ENV_FILE" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue ;; esac
    key="$(printf '%s' "${line%%=*}" | tr -d '[:space:]')"
    [ -n "$key" ] || continue
    [ -n "${!key:-}" ] && continue
    export "${key}=${line#*=}"
  done < "$ENV_FILE"
fi

BASE_URL="${SMOKE_BASE_URL:-}"
[ -n "$BASE_URL" ] || die "缺少 SMOKE_BASE_URL（被测 API 根地址）"
API_PREFIX="${API_PREFIX:-api}"
BASE_URL="${BASE_URL%/}"
API="${BASE_URL}/${API_PREFIX}"

command -v curl >/dev/null 2>&1 || die "缺少 curl"
command -v python3 >/dev/null 2>&1 || die "缺少 python3（用于解析 JSON）"

# ---------- JSON / HTTP 辅助 ----------
HTTP_CODE=000
BODY_FILE=""

json_field() { # file dotted.path
  python3 - "$1" "$2" <<'PY'
import json, sys
try:
    d = json.load(open(sys.argv[1]))
except Exception:
    print(''); raise SystemExit(0)
for k in sys.argv[2].split('.'):
    if isinstance(d, dict):
        d = d.get(k)
    elif isinstance(d, list) and k.isdigit():
        d = d[int(k)] if int(k) < len(d) else None
    else:
        d = None
    if d is None:
        break
print('' if d is None else (json.dumps(d, ensure_ascii=False) if isinstance(d, (dict, list)) else d))
PY
}

json_len() { # file dotted.path → 数组长度
  python3 - "$1" "$2" <<'PY'
import json, sys
try:
    d = json.load(open(sys.argv[1]))
    for k in sys.argv[2].split('.'):
        d = d.get(k) if isinstance(d, dict) else None
    print(len(d) if isinstance(d, list) else -1)
except Exception:
    print(-1)
PY
}

call() { # method path [token] [json-body]
  local method="$1" path="$2" token="${3:-}" body="${4:-}"
  BODY_FILE="$(mktemp)"; TMP_FILES+=("$BODY_FILE")
  local args=(-sS --max-time 20 -o "$BODY_FILE" -w '%{http_code}' -X "$method" "${API}${path}")
  [ -n "$token" ] && args+=(-H "Authorization: Bearer ${token}")
  [ -n "$body" ] && args+=(-H 'Content-Type: application/json' -d "$body")
  HTTP_CODE="$(curl "${args[@]}" 2>/dev/null || echo 000)"
  case "$HTTP_CODE" in ''|*[!0-9]*) HTTP_CODE=000 ;; esac
}

# 500 最常见原因是缺表/缺授权（1146/1142），此处直接给出定位提示
hint_for() { # expected
  local code detail
  code="$(json_field "$BODY_FILE" code)"
  detail="$(json_field "$BODY_FILE" message)"
  printf '        HTTP=%s code=%s message=%s\n' "$HTTP_CODE" "${code:-?}" "${detail:-?}" >&2
  if [ "$HTTP_CODE" = "500" ]; then
    printf '        提示：500 优先排查 sh_app 缺表/缺授权（MySQL 1146/1142），见 api 日志与 deploy/sql/least-privilege-grants.sql\n' >&2
  fi
}

# ---------- 样本数据选取（用 sh_app 连接，同时验证读权限） ----------
dbq() {
  MYSQL_PWD="${DB_PASSWORD}" mysql \
    --host="${DB_HOST:-127.0.0.1}" --port="${DB_PORT:-3306}" --user="${DB_USERNAME}" \
    --database="${DB_DATABASE}" --default-character-set=utf8mb4 --connect-timeout=10 -N -B -e "$1"
}

SHOP_ID="${SMOKE_SHOP_ID:-}"
THEME_ID="${SMOKE_THEME_ID:-}"
CHECKIN_CODE="${SMOKE_CHECKIN_CODE:-}"
STAFF_PATH="${SMOKE_STAFF_PATH:-auto}"

# 选样本时保留错误输出：查询失败（多为缺授权）必须在报告里可见，不能伪装成「无样本」
disc() { # sql label
  local out err
  err="$(mktemp)"; TMP_FILES+=("$err")
  out="$(dbq "$1" 2>"$err" || true)"
  [ -s "$err" ] && warn "样本查询失败（$2）：$(head -1 "$err")"
  printf '%s' "$out"
}

if [ -n "${DB_USERNAME:-}" ]; then
  command -v mysql >/dev/null 2>&1 || die "缺少 mysql 客户端（用于选取样本数据）"
  dbq "SELECT 1" >/dev/null 2>&1 || die "应用账号 ${DB_USERNAME} 无法连接数据库（DB_HOST/DB_USERNAME/DB_PASSWORD/DB_DATABASE）"
  [ -n "$SHOP_ID" ] || SHOP_ID="$(disc "SELECT id FROM shop WHERE status='ACTIVE' ORDER BY id LIMIT 1" "shop")"
  [ -n "$THEME_ID" ] || THEME_ID="$(disc "SELECT id FROM theme WHERE status='ACTIVE' ORDER BY id LIMIT 1" "theme")"
  if [ -z "$CHECKIN_CODE" ] && [ -n "$SHOP_ID" ]; then
    # 只取未使用的码：已核销的码查码接口会返回 40900（业务状态），不能用来判定授权
    CHECKIN_CODE="$(dbq "SELECT code6 FROM checkin_code
                          WHERE shop_id = ${SHOP_ID} AND status = 'ACTIVE'
                          ORDER BY id DESC LIMIT 1" 2>/dev/null || true)"
  fi
else
  die "缺少 DB_USERNAME（冒烟必须用应用运行账号选样本，避免 owner 账号掩盖授权问题）"
fi

[ -n "$SHOP_ID" ] || die "库中无 ACTIVE 门店样本（先执行 db-v2/bootstrap.sh --with-demo-seed 或导入门店数据）"

if [ "$STAFF_PATH" = "auto" ]; then
  case "${V1_STAFF_NAMESPACE_ENABLED:-false}" in
    true|TRUE|True) STAFF_PATH="/api/staff/tasks" ;;
    *) STAFF_PATH="/api/tasks" ;;
  esac
fi

log "被测环境：${API}｜样本 shop=${SHOP_ID} theme=${THEME_ID:-未找到} checkin=${CHECKIN_CODE:-无} staff=${STAFF_PATH}"

# ---------- 1. 公开主题详情 ----------
log "1/5 公开主题详情"
if [ -z "$THEME_ID" ]; then
  bad "公开主题详情：库中无 ACTIVE 主题样本或 sh_app 无 theme 读权限（见上方样本查询告警）"
else
  call GET "/public/themes/${THEME_ID}"
  if [ "$HTTP_CODE" = "200" ] && [ -n "$(json_field "$BODY_FILE" data.id)" ]; then
    ok "公开主题详情 GET /public/themes/${THEME_ID} → 200"
  else
    hint_for 200; bad "公开主题详情（期望 200）"
  fi
fi

# ---------- 2. 登录 ----------
log "2/5 登录（店长 13800000000）"
STAFF_TOKEN=""
call POST "/auth/login" "" "{\"phone\":\"13800000000\",\"code\":\"${AUTH_MOCK_CODE:-}\"}"
if [ "$HTTP_CODE" = "200" ] && [ -n "$(json_field "$BODY_FILE" data.accessToken)" ]; then
  STAFF_TOKEN="$(json_field "$BODY_FILE" data.accessToken)"
  ok "登录 POST /auth/login → 200（已签发 token，user_account 可写）"
else
  LOGIN_CODE="$(json_field "$BODY_FILE" code)"
  if [ "$HTTP_CODE" = "503" ] && [ "$LOGIN_CODE" = "50100" ]; then
    if [ "${SMOKE_ALLOW_LOGIN_BLOCKED:-0}" = "1" ]; then
      note "登录未接入真实通道（50100），按 SMOKE_ALLOW_LOGIN_BLOCKED=1 降级为告警"
    else
      block "登录返回 50100（验证码/短信通道未接入生产），阻断发布"
    fi
  else
    hint_for 200; bad "登录失败（期望 200）"
  fi
fi

# ---------- 3. 排期 ----------
log "3/5 排期（店长）"
FROM_DATE="$(date -d '-7 days' '+%Y-%m-%d')"
TO_DATE="$(date -d '+30 days' '+%Y-%m-%d')"
if [ -z "$STAFF_TOKEN" ]; then
  bad "排期：登录未成功，无法带鉴权请求"
else
  call GET "/store/shops/${SHOP_ID}/slots?from=${FROM_DATE}&to=${TO_DATE}" "$STAFF_TOKEN"
  if [ "$HTTP_CODE" = "200" ] && [ "$(json_len "$BODY_FILE" data.list)" -ge 0 ]; then
    ok "排期 GET /store/shops/${SHOP_ID}/slots → 200（${FROM_DATE}~${TO_DATE}，$(json_len "$BODY_FILE" data.list) 条）"
  else
    hint_for 200; bad "排期查询失败（期望 200 且 data 为数组）"
  fi
fi

# ---------- 4. 核销 ----------
log "4/5 核销（前台 13800000002 / checkin/lookup）"
FRONT_TOKEN=""
call POST "/auth/login" "" '{"phone":"13800000002","code":"'"${AUTH_MOCK_CODE:-}"'"}'
if [ "$HTTP_CODE" = "200" ]; then FRONT_TOKEN="$(json_field "$BODY_FILE" data.accessToken)"; fi
if [ -z "$FRONT_TOKEN" ]; then
  bad "核销：前台账号登录未成功"
elif [ -n "$CHECKIN_CODE" ]; then
  call GET "/store/orders/checkin/lookup?shopId=${SHOP_ID}&code=${CHECKIN_CODE}" "$FRONT_TOKEN"
  if [ "$HTTP_CODE" = "200" ] && [ -n "$(json_field "$BODY_FILE" data.order.orderId)" ]; then
    ok "核销查码 GET /store/orders/checkin/lookup → 200（code=${CHECKIN_CODE}，orderId=$(json_field "$BODY_FILE" data.order.orderId)）"
  elif [ "$HTTP_CODE" = "409" ] && [ "$(json_field "$BODY_FILE" code)" = "40900" ]; then
    # 取码到请求之间被他人核销：说明读路径与授权正常，只是样本竞争
    note "核销查码：样本码 ${CHECKIN_CODE} 在请求前已被核销（40900），读路径正常"
  else
    hint_for 200; bad "核销查码失败（期望 200）"
  fi
else
  # 无样本码时退化为「已知不存在码」：40400 证明 SQL 已执行（表在、授权在），不是 500
  call GET "/store/orders/checkin/lookup?shopId=${SHOP_ID}&code=000000" "$FRONT_TOKEN"
  if [ "$HTTP_CODE" = "404" ] && [ "$(json_field "$BODY_FILE" code)" = "40400" ]; then
    note "核销查码：库中无 CONFIRMED 订单样本码，已用 40400 业务错误验证读路径（表/授权正常）"
  else
    hint_for 404; bad "核销查码失败（无样本码时预期 40400）"
  fi
fi

# ---------- 5. 员工任务 ----------
log "5/5 员工任务（DM 13800000003）"
DM_TOKEN=""
call POST "/auth/login" "" '{"phone":"13800000003","code":"'"${AUTH_MOCK_CODE:-}"'"}'
if [ "$HTTP_CODE" = "200" ]; then DM_TOKEN="$(json_field "$BODY_FILE" data.accessToken)"; fi
if [ -z "$DM_TOKEN" ]; then
  bad "员工任务：DM 账号登录未成功"
else
  call GET "${STAFF_PATH#/api}" "$DM_TOKEN"
  if [ "$HTTP_CODE" = "404" ]; then
    hint_for 200
    bad "员工任务 ${STAFF_PATH} → 404（命名空间未开：V1_STAFF_NAMESPACE_ENABLED 或 SMOKE_STAFF_PATH 配置不符）"
  elif [ "$HTTP_CODE" = "200" ] && [ "$(json_len "$BODY_FILE" data.list)" -ge 0 ]; then
    ok "员工任务 GET ${STAFF_PATH} → 200（$(json_len "$BODY_FILE" data.list) 条，仅本人范围）"
  else
    hint_for 200; bad "员工任务查询失败（期望 200 且 data 为数组）"
  fi
fi

# ---------- 汇总 ----------
printf '\n===== sh_app 冒烟汇总 =====\n'
for r in "${RESULTS[@]}"; do printf '  %s\n' "$r"; done
if [ "$FAILED" -ne 0 ]; then
  printf '结论：FAIL（缺表/缺授权/接口不可用，禁止发布）\n' >&2
  exit 1
fi
if [ "$BLOCKED" -ne 0 ]; then
  printf '结论：BLOCKED（存在未接入的真实通道，需业务确认后才能发布）\n' >&2
  exit 3
fi
printf '结论：PASS（5 条链路在 sh_app 最小权限下全部可用）\n'
