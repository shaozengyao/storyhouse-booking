#!/usr/bin/env bash
# =============================================================================
# 环境变量体检（部署前 / 发布前）
#
# 用法：
#   scripts/check-env.sh /etc/storyhouse/api.env
#
# 检查项：
#   1) 文件存在与权限（建议 600）
#   2) 必填变量（按 NODE_ENV 区分 mock / 生产）
#   3) 生产安全门禁（与 env.validation.ts 同源）
#   4) 未被 API 消费的变量（防止「配了但不生效」的假象）
#   5) 值格式（端口、URL、时区、布尔）
# 注意：只输出变量名与结论，绝不输出变量值。
# =============================================================================
set -Eeuo pipefail
source "$(dirname "$0")/lib.sh"

ENV_FILE="${1:-}"
[ -n "$ENV_FILE" ] || die "用法：check-env.sh <env-file>"
[ -f "$ENV_FILE" ] || die "env 文件不存在：$ENV_FILE"

# 与 apps/api/src/config/env.validation.ts 对齐的已知变量
KNOWN_VARS=" NODE_ENV PORT API_PREFIX CORS_ORIGINS LOG_LEVEL APP_VERSION JWT_SECRET JWT_EXPIRES_IN
AUTH_MOCK_CODE DB_ENABLED DB_HOST DB_PORT DB_USERNAME DB_PASSWORD DB_DATABASE DB_LOGGING DB_TIMEZONE
AI_PROVIDER AI_BASE_URL AI_API_KEY AI_MODEL AI_IMAGE_MODEL AI_TIMEOUT_MS AI_MONTHLY_BUDGET_CNY
AI_FEATURE_FLAGS AI_MOCK_DELAY_MS AI_MOCK_FAIL_RATE
PAYMENT_PROVIDER PAYMENT_CALLBACK_SECRET PAYMENT_CALLBACK_TOLERANCE_SECONDS
WECHAT_MOCK_ENABLED WECHAT_MOCK_PHONE_MAP WECHAT_APPID WECHAT_SECRET
REFUND_WORKER_ENABLED REFUND_APPROVER_ROLE REFUND_RETRY_LIMIT REFUND_MOCK_FAIL_TIMES
ALERT_WEBHOOK_URL BACKUP_DIR BACKUP_RETENTION_DAYS BACKUP_UPLOAD_CMD"
# 多行字符串转成单行空格分隔，便于 case 精确匹配
KNOWN_VARS=" $(printf '%s' "$KNOWN_VARS" | tr '\n' ' ' | tr -s ' ') "

# 运维脚本读取、API 不消费的变量（不告警）
OPS_VARS="ALERT_WEBHOOK_URL BACKUP_DIR BACKUP_RETENTION_DAYS BACKUP_UPLOAD_CMD"

perms=$(stat -c '%a' "$ENV_FILE")
if [ "$perms" != "600" ] && [ "$perms" != "400" ]; then
  warn "env 文件权限为 ${perms}，建议 chmod 600（当前可能对同组/其他用户可读）"
else
  ok "env 文件权限 ${perms}"
fi

load_env_file "$ENV_FILE"
require_env NODE_ENV JWT_SECRET PAYMENT_CALLBACK_SECRET DB_HOST DB_PORT DB_USERNAME DB_PASSWORD DB_DATABASE

if [ "${NODE_ENV}" = "production" ]; then
  require_env APP_VERSION CORS_ORIGINS
  assert_prod_safe_env
else
  require_env AUTH_MOCK_CODE
  ok "非生产环境：允许 mock 验证码/支付/微信（AUTH_MOCK_CODE 已配置）"
fi

# ---------- 未知变量 ----------
unknown=()
while IFS= read -r line; do
  key="${line%%=*}"
  key="$(printf '%s' "$key" | tr -d '[:space:]')"
  case "$key" in ''|\#*) continue ;; esac
  case " $KNOWN_VARS " in
    *" $key "*) ;;
    *) unknown+=("$key") ;;
  esac
done < "$ENV_FILE"
if [ "${#unknown[@]}" -gt 0 ]; then
  warn "以下变量不在 API 的 Joi schema 中，配置后不会生效：${unknown[*]}"
fi

# ---------- 格式 ----------
case "${PORT:-}" in ''|*[!0-9]*) die "PORT 必须是数字" ;; esac
case "${DB_PORT:-}" in ''|*[!0-9]*) die "DB_PORT 必须是数字" ;; esac
[ "${DB_TIMEZONE:-+08:00}" = "+08:00" ] || warn "DB_TIMEZONE=${DB_TIMEZONE}，与服务器/MySQL 默认 +08:00 不一致，时间字段可能偏移"
case "${CORS_ORIGINS:-}" in *'*'*) warn "CORS_ORIGINS 含通配符 *，生产不建议" ;; esac
case "${DB_LOGGING:-false}" in true|false) ;; *) die "DB_LOGGING 只能是 true/false" ;; esac
case "${DB_ENABLED:-true}" in true|false) ;; *) die "DB_ENABLED 只能是 true/false" ;; esac
case "${WECHAT_MOCK_ENABLED:-true}" in true|false) ;; *) die "WECHAT_MOCK_ENABLED 只能是 true/false" ;; esac
case "${REFUND_WORKER_ENABLED:-false}" in true|false) ;; *) die "REFUND_WORKER_ENABLED 只能是 true/false" ;; esac

[ "${APP_VERSION:-}" = "0.0.0-local" ] && warn "APP_VERSION 仍为 local，健康检查无法核对线上版本"

ok "环境变量体检通过：${ENV_FILE}"
