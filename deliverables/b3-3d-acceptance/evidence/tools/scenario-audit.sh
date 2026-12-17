#!/usr/bin/env bash
# B3-3d 定向复测：审计写失败 50001（不泄露原始异常 / 含动作名 / 不放行）+ 越权审计 IP 口径
# 用法：bash scenario-audit.sh
set -uo pipefail
BASE=${BASE:-http://127.0.0.1:3100/api}
MYSQL=/workspace/b33c-verify/mysql/bin/mysql
MYSQL_ENV="LD_LIBRARY_PATH=/workspace/b33c-verify/lib"
out() { printf '\n=== %s ===\n' "$*"; }
JAIL='--silent --show-error'

sql() { env LD_LIBRARY_PATH=/workspace/b33c-verify/lib "$MYSQL" -uroot -proot -h127.0.0.1 -N -B -e "$1" storyhouse; }

out '0) 登录'
STAFF=$(curl $JAIL -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d '{"phone":"13800000003","code":"123456"}' | jq -r '.data.accessToken')
FRONT=$(curl $JAIL -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d '{"phone":"13800000002","code":"123456"}' | jq -r '.data.accessToken')
echo "staff token: ${STAFF:0:18}...  front token: ${FRONT:0:18}..."
[ -n "$STAFF" ] && [ "$STAFF" != null ] || { echo 'FAIL: 登录失败'; exit 1; }

out '1) 基线：白名单放行写审计成功（50001 之前）'
BASE_CNT=$(sql "SELECT COUNT(*) FROM audit_log WHERE action='CLIENT_VERSION_WHITELIST'")
ORDER_BEFORE=$(sql "SELECT COUNT(*) FROM booking_order")
echo "whitelist 审计行=$BASE_CNT  booking_order=$ORDER_BEFORE"
curl $JAIL -o /tmp/w1.json -w 'GET client-config -> %{http_code}\n' "$BASE/mini/client-config" \
  -H "Authorization: Bearer $STAFF" -H 'x-client-platform: mini' -H 'x-client-version: 1.2.9'
jq -c '{code,message,data:{whitelisted:.data.whitelisted,gateEnabled:.data.gateEnabled}}' /tmp/w1.json
AFTER_OK=$(sql "SELECT COUNT(*) FROM audit_log WHERE action='CLIENT_VERSION_WHITELIST'")
echo "whitelist 审计行=$AFTER_OK（应 +1）"

out '2) 撤销 sh_app 对 audit_log 的 INSERT 后，白名单请求必须 fail-closed 且返回 50001'
env LD_LIBRARY_PATH=/workspace/b33c-verify/lib "$MYSQL" -uroot -proot -h127.0.0.1 -e \
  "REVOKE INSERT ON storyhouse.audit_log FROM 'sh_app'@'127.0.0.1';" 2>&1 | tail -1
curl $JAIL -o /tmp/w2.json -w 'POST /api/orders -> %{http_code}\n' -X POST "$BASE/orders" \
  -H "Authorization: Bearer $STAFF" -H 'x-client-platform: mini' -H 'x-client-version: 1.2.9' \
  -H 'Content-Type: application/json' -d '{"slotId":1,"seats":2}'
cat /tmp/w2.json | jq -c '{code,message,data,traceId}'
ORDER_AFTER=$(sql "SELECT COUNT(*) FROM booking_order")
echo "booking_order：$ORDER_BEFORE -> $ORDER_AFTER（应不变）"

out '3) 恢复授权后同一请求恢复可写（对照）'
env LD_LIBRARY_PATH=/workspace/b33c-verify/lib "$MYSQL" -uroot -proot -h127.0.0.1 -e \
  "GRANT INSERT ON storyhouse.audit_log TO 'sh_app'@'127.0.0.1';" 2>&1 | tail -1
curl $JAIL -o /tmp/w3.json -w 'POST /api/orders -> %{http_code}\n' -X POST "$BASE/orders" \
  -H "Authorization: Bearer $STAFF" -H 'x-client-platform: mini' -H 'x-client-version: 1.2.9' \
  -H 'Content-Type: application/json' -d '{"slotId":1,"seats":2}'
jq -c '{code,message}' /tmp/w3.json

out '4) 越权审计 IP：门店域 403 应取 X-Forwarded-For 首跳（clientIp 口径）'
IP_TEST=203.0.113.77
curl $JAIL -o /tmp/e1.json -w 'GET /api/store/exports -> %{http_code}\n' "$BASE/store/exports" \
  -H "Authorization: Bearer $FRONT" -H "X-Forwarded-For: $IP_TEST, 10.0.0.1"
jq -c '{code,message}' /tmp/e1.json
sql "SELECT action, ip, shop_id FROM audit_log WHERE action IN ('EXPORT_ACCESS_DENIED','AUDIT_LOG_ACCESS_DENIED') ORDER BY id DESC LIMIT 1"

out '5) 无 XFF 时回落 request.ip（对照，证明差异来自转发头）'
curl $JAIL -o /tmp/e2.json -w 'GET /api/store/exports -> %{http_code}\n' "$BASE/store/exports" \
  -H "Authorization: Bearer $FRONT"
sql "SELECT action, ip FROM audit_log WHERE action='EXPORT_ACCESS_DENIED' ORDER BY id DESC LIMIT 1"

out '6) 原始异常不外泄检查'
if grep -Eq 'ER_|SQL|INSERT INTO|audit_log|stack|at .*\.ts' /tmp/w2.json; then
  echo 'FAIL: 响应体疑似泄露底层异常/堆栈'
  cat /tmp/w2.json
else
  echo 'PASS: 响应体无 SQL / 堆栈 / 表名痕迹'
fi
