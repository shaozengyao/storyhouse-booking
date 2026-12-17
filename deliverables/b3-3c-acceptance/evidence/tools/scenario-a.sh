#!/usr/bin/env bash
set -uo pipefail
BASE=http://127.0.0.1:3100/api
REPO=/workspace/b33c-verify/repo
JWT_SECRET=test-only-storyhouse-jwt-secret-0123456789

login() { # $1=phone $2=accountType(optional)
  local body
  if [ -n "${2:-}" ]; then
    body="{\"phone\":\"$1\",\"code\":\"123456\",\"accountType\":\"$2\"}"
  else
    body="{\"phone\":\"$1\",\"code\":\"123456\"}"
  fi
  curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' -d "$body" \
    | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).data.accessToken)}catch{console.log('')}})"
}
craft() { # $1=json payload
  node -e "const jwt=require('$REPO/node_modules/jsonwebtoken');console.log(jwt.sign(JSON.parse(process.argv[1]),'$JWT_SECRET',{expiresIn:'2h'}))" "$1"
}

PLAYER=$(login 13900000001 PLAYER)
STORE=$(login 13800000003)
STAFF=$(craft '{"sub":"3","name":"DM阿杰","phone":"13800000003","roles":["DM"],"shopIds":["1"],"scope":"staff","staffId":"1","staffShopId":"1"}')
INTERNAL_PLAYER=$(craft '{"sub":"7","name":"内部玩家","phone":"13800000003","roles":["PLAYER"],"shopIds":["1"],"scope":"player"}')

req() { # $1=label $2=method $3=path $4=token-or-EMPTY $5=version-or-EMPTY $6=platform header optional $7=body optional
  local label=$1 method=$2 path=$3 token=$4 version=$5 platform=${6:-} body=${7:-}
  local args=(-s -X "$method" "$BASE$path" -H 'Content-Type: application/json')
  [ -n "$token" ] && args+=(-H "Authorization: Bearer $token")
  [ -n "$version" ] && args+=(-H "x-client-version: $version")
  [ -n "$platform" ] && args+=(-H "x-client-platform: $platform")
  [ -n "$body" ] && args+=(-d "$body")
  local out status
  out=$(curl "${args[@]}" -w $'\n__STATUS__%{http_code}')
  status=$(printf '%s' "$out" | sed -n 's/.*__STATUS__//p')
  local payload
  payload=$(printf '%s' "$out" | sed 's/__STATUS__[0-9]*$//')
  printf '%s\tHTTP=%s\t%s\n' "$label" "$status" "$(printf '%s' "$payload" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);console.log(JSON.stringify({code:j.code,message:j.message,data:j.data}))}catch{console.log(d.slice(0,200))}})")"
}

echo "### 场景A：最低版本 1.3.0 / 只读关闭 / 无白名单"
req "A1 probe mini 1.2.9" GET /mini/client-config "" 1.2.9 mini
req "A2 probe staff 1.2.9" GET /mini/client-config "" 1.2.9 staff
req "A3 player GET favorites 1.2.9" GET /mini/favorites "$PLAYER" 1.2.9 mini
req "A4 player GET orders 1.2.9" GET /orders "$PLAYER" 1.2.9 mini
BEFORE=$(/workspace/b33c-verify/mysql/bin/mysql --no-defaults -uroot -proot -h127.0.0.1 storyhouse -N -B -e "SELECT COUNT(*) FROM booking_order" 2>/dev/null)
req "A5 player POST orders 1.2.9" POST /orders "$PLAYER" 1.2.9 mini '{}'
AFTER=$(/workspace/b33c-verify/mysql/bin/mysql --no-defaults -uroot -proot -h127.0.0.1 storyhouse -N -B -e "SELECT COUNT(*) FROM booking_order" 2>/dev/null)
echo "A5 order_count before=$BEFORE after=$AFTER"
req "A6 staff GET staff/tasks 1.2.9" GET /staff/tasks "$STAFF" 1.2.9 staff
req "A7 store token GET order 1 (no version)" GET /orders/1 "$STORE" "" ""
req "A8 player GET favorites 1.3.0" GET /mini/favorites "$PLAYER" 1.3.0 mini
req "A9 player GET favorites no version" GET /mini/favorites "$PLAYER" "" mini
req "A10 login exempt 1.2.9" POST /mini/auth/login "" 1.2.9 mini '{"code":"demo"}'
req "A11 payment callback exempt 1.2.9" POST /payments/callback "" 1.2.9 mini '{}'
req "A12 internal player GET orders 1.2.9 (whitelist empty)" GET /orders "$INTERNAL_PLAYER" 1.2.9 mini
