#!/usr/bin/env bash
set -uo pipefail
BASE=http://127.0.0.1:3100/api
REPO=/workspace/b33c-verify/repo
JWT_SECRET=test-only-storyhouse-jwt-secret-0123456789
MYSQL="/workspace/b33c-verify/mysql/bin/mysql --no-defaults -uroot -proot -h127.0.0.1 storyhouse -N -B"

login() {
  local body="{\"phone\":\"$1\",\"code\":\"123456\"}"
  [ -n "${2:-}" ] && body="{\"phone\":\"$1\",\"code\":\"123456\",\"accountType\":\"$2\"}"
  curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' -d "$body" \
    | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).data.accessToken)}catch{console.log('')}})"
}
craft() {
  node -e "const jwt=require('$REPO/node_modules/jsonwebtoken');console.log(jwt.sign(JSON.parse(process.argv[1]),'$JWT_SECRET',{expiresIn:'2h'}))" "$1"
}
audit_count() { $MYSQL -e "SELECT COUNT(*) FROM audit_log WHERE action='CLIENT_VERSION_WHITELIST'" 2>/dev/null; }
orders_count() { $MYSQL -e "SELECT COUNT(*) FROM booking_order" 2>/dev/null; }

PLAYER=$(login 13900000001 PLAYER)
STORE=$(login 13800000003)
STAFF=$(craft '{"sub":"3","name":"DM阿杰","phone":"13800000003","roles":["DM"],"shopIds":["1"],"scope":"staff","staffId":"1","staffShopId":"1"}')
INTERNAL=$(craft '{"sub":"7","name":"内部玩家","phone":"13800000003","roles":["PLAYER"],"shopIds":["1"],"scope":"player"}')

req() {
  local label=$1 method=$2 path=$3 token=$4 version=$5 platform=${6:-} body=${7:-}
  local args=(-s -X "$method" "$BASE$path" -H 'Content-Type: application/json')
  [ -n "$token" ] && args+=(-H "Authorization: Bearer $token")
  [ -n "$version" ] && args+=(-H "x-client-version: $version")
  [ -n "$platform" ] && args+=(-H "x-client-platform: $platform")
  [ -n "$body" ] && args+=(-d "$body")
  local out status payload
  out=$(curl "${args[@]}" -w $'\n__STATUS__%{http_code}')
  status=$(printf '%s' "$out" | sed -n 's/.*__STATUS__//p')
  payload=$(printf '%s' "$out" | sed 's/__STATUS__[0-9]*$//')
  printf '%s\tHTTP=%s\t%s\n' "$label" "$status" "$(printf '%s' "$payload" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);console.log(JSON.stringify({code:j.code,message:j.message,data:j.data}))}catch{console.log(d.slice(0,220))}})")"
}

echo "### 场景B：最低版本 1.3.0 / 只读开启 / 白名单=13800000003,13900000001"
req "B1 probe player 1.2.9" GET /mini/client-config "" 1.2.9 mini
req "B2 player GET orders 1.2.9" GET /orders "$PLAYER" 1.2.9 mini
req "B3 player GET order detail 1 1.2.9" GET /orders/1 "$PLAYER" 1.2.9 mini
BEFORE=$(orders_count)
req "B4 player POST orders 1.2.9" POST /orders "$PLAYER" 1.2.9 mini '{}'
AFTER=$(orders_count)
echo "B4 order_count before=$BEFORE after=$AFTER"
req "B5 player POST checkin 1.2.9" POST /orders/1/checkin "$PLAYER" 1.2.9 mini '{}'
req "B6 player POST prepay 1.2.9" POST /payments/prepay "$PLAYER" 1.2.9 mini '{}'
req "B7 staff GET staff/tasks 1.2.9 (只读下仍拦截)" GET /staff/tasks "$STAFF" 1.2.9 staff

A0=$(audit_count)
req "B8 内部账号(玩家令牌/在职员工手机号) POST orders 1.2.9" POST /orders "$INTERNAL" 1.2.9 mini '{}'
A1=$(audit_count)
req "B9 内部账号第二次 POST orders 1.2.9" POST /orders "$INTERNAL" 1.2.9 mini '{}'
A2=$(audit_count)
req "B10 白名单手机号但非内部账号 POST orders 1.2.9" POST /orders "$PLAYER" 1.2.9 mini '{}'
A3=$(audit_count)
req "B11 probe 带内部账号令牌 1.2.9" GET /mini/client-config "$INTERNAL" 1.2.9 mini
A4=$(audit_count)
echo "B8-B11 审计行数 初始=$A0 第一次=$A1 第二次=$A2 非内部后=$A3 probe后=$A4"
echo "--- 审计明细(最近8条) ---"
$MYSQL -e "SELECT id,actor_id,actor_role,app_source,action,object_type,object_id,LEFT(reason,60) reason FROM audit_log WHERE action='CLIENT_VERSION_WHITELIST' ORDER BY id DESC LIMIT 8" 2>/dev/null

echo "--- B12 审计失败 fail-closed 演练 ---"
$MYSQL -e "REVOKE INSERT ON storyhouse.audit_log FROM 'sh_app'@'127.0.0.1'" 2>/dev/null
BEFORE2=$(orders_count)
req "B12 内部账号 POST orders（审计写失败）" POST /orders "$INTERNAL" 1.2.9 mini '{}'
AFTER2=$(orders_count)
echo "B12 order_count before=$BEFORE2 after=$AFTER2"
$MYSQL -e "GRANT SELECT, INSERT ON storyhouse.audit_log TO 'sh_app'@'127.0.0.1'" 2>/dev/null
$MYSQL -e "SHOW GRANTS FOR 'sh_app'@'127.0.0.1'" 2>/dev/null | grep audit_log
req "B13 恢复授权后内部账号 GET orders 1.2.9" GET /orders "$INTERNAL" 1.2.9 mini
