#!/usr/bin/env bash
# =============================================================================
# 发布前检查（门禁）——任何一步失败即退出非 0，禁止发布
#
# 用法：
#   ENV_FILE=/etc/storyhouse/api.env \
#   DB_ADMIN_USERNAME=sh_dba DB_ADMIN_PASSWORD=... \
#   scripts/preflight.sh [--skip-e2e] [--skip-migration] [--skip-build] [--skip-smoke]
#
# 检查顺序（快失败优先）：
#   1. 工具链版本（Node >= 20.11、npm、mysql/mysqldump）
#   2. 环境变量体检（check-env.sh）
#   3. typecheck（api/store/mini）
#   4. 单测（api/store）
#   5. 迁移 dry-run：克隆目标库结构到临时库后执行迁移脚本（不触碰原库）
#   6. e2e：临时库 + 演示种子 + --forceExit
#   7. 构建产物（api dist / store dist）
#   8. sh_app 冒烟：临时库 + 临时 API 进程，用最小权限账号跑 5 条关键链路
#      （公开主题详情 / 登录 / 排期 / 核销 / 员工任务；缺表、缺授权直接失败）
#   9. 备份新鲜度（BACKUP_DIR 内最近全备 < 26 小时）
#
# 约定：
#   - DB_ADMIN_* 必须是 DBA/owner 账号（建临时库、迁移、e2e 管理操作需要）；
#     与 API 运行账号 sh_app 分离，避免把高权限口令带进运行环境。
#   - 临时库以 _preflight_ 前缀命名，结束后自动清理；--keep 可保留排查。
# =============================================================================
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "${SCRIPT_DIR}/lib.sh"

REPO_ROOT="${REPO_ROOT:-$(cd "${SCRIPT_DIR}/../../.." && pwd)}"
ENV_FILE="${ENV_FILE:-}"
SKIP_E2E=0
SKIP_MIGRATION=0
SKIP_BUILD=0
SKIP_SMOKE=0
KEEP=0
for arg in "$@"; do
  case "$arg" in
    --skip-e2e) SKIP_E2E=1 ;;
    --skip-migration) SKIP_MIGRATION=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    --skip-smoke) SKIP_SMOKE=1 ;;
    --keep) KEEP=1 ;;
    *) die "未知参数：$arg" ;;
  esac
done

[ -f "${REPO_ROOT}/package.json" ] || die "REPO_ROOT 不是仓库根目录：${REPO_ROOT}"
cd "$REPO_ROOT"

START=$(now_epoch)
FAILED=0
RESULTS=()
SCRATCH=""
E2E_DB=""

step() { printf '\n===== %s =====\n' "$*"; }
pass() { RESULTS+=("PASS  $1"); ok "$1"; }
fail() { RESULTS+=("FAIL  $1"); warn "$1"; FAILED=1; }

# 增量迁移脚本的固定顺序。
# 注意：不能直接 `sort -V` 整个目录——基线 schema.sql / DBA seed.sql 不属于增量，
# 且 sort -V 会把 migration-b0-notification.sql 排在 migration.sql 之前（'-' < '.'），
# B0 补丁依赖 V2 迁移建的表，顺序颠倒会直接失败。
migration_files() { # $1=migrations dir
  local dir="$1"
  [ -d "$dir" ] || return 0
  for f in migration.sql migration-b0-notification.sql; do
    [ -f "${dir}/${f}" ] && printf '%s\n' "${dir}/${f}"
  done
  find "$dir" -maxdepth 1 -name '*.sql' \
    ! -name 'rollback*' ! -name 'seed*' ! -name 'schema*' \
    ! -name 'migration.sql' ! -name 'migration-b0*' \
    | sort -V
}

# DBA 连接（与 API 运行账号隔离）
admin_sql() {
  require_env DB_HOST DB_ADMIN_USERNAME DB_ADMIN_PASSWORD
  MYSQL_PWD="$DB_ADMIN_PASSWORD" mysql \
    --host="$DB_HOST" --port="${DB_PORT:-3306}" --user="$DB_ADMIN_USERNAME" \
    --default-character-set=utf8mb4 --connect-timeout=10 "$@"
}
admin_dump_schema() { # $1=database
  require_env DB_HOST DB_ADMIN_USERNAME DB_ADMIN_PASSWORD
  MYSQL_PWD="$DB_ADMIN_PASSWORD" mysqldump \
    --host="$DB_HOST" --port="${DB_PORT:-3306}" --user="$DB_ADMIN_USERNAME" \
    --single-transaction --no-data --routines --triggers --skip-add-drop-table \
    --set-gtid-purged=OFF --no-tablespaces --default-character-set=utf8mb4 "$1"
}
admin_object_count() {
  admin_sql -N -B -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$1'"
}

SMOKE_PID=""
SMOKE_DB=""
cleanup() {
  if [ -n "${SMOKE_PID}" ]; then kill "$SMOKE_PID" 2>/dev/null || true; wait "$SMOKE_PID" 2>/dev/null || true; fi
  for db in "$SMOKE_DB" "$E2E_DB" "$SCRATCH"; do
    [ -n "$db" ] || continue
    if [ "$KEEP" -eq 1 ]; then warn "保留临时库 ${db}（--keep）"; else admin_sql -e "DROP DATABASE IF EXISTS \`${db}\`" 2>/dev/null || true; fi
  done
}
trap cleanup EXIT

# ---------- 1. 工具链 ----------
step "1/9 工具链"
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
  NODE_MINOR=$(node -p 'process.versions.node.split(".")[1]')
  if [ "$NODE_MAJOR" -gt 20 ] || { [ "$NODE_MAJOR" -eq 20 ] && [ "$NODE_MINOR" -ge 11 ]; }; then
    pass "Node $(node -v)"
  else
    fail "Node $(node -v) 低于 20.11（.nvmrc 要求 22）"
  fi
else
  fail "未安装 Node"
fi
command -v npm >/dev/null 2>&1 && pass "npm $(npm -v)" || fail "未安装 npm"
command -v mysql >/dev/null 2>&1 && pass "mysql client 可用" || fail "缺少 mysql client"
command -v mysqldump >/dev/null 2>&1 && pass "mysqldump 可用" || fail "缺少 mysqldump"

# ---------- 2. 环境变量 ----------
step "2/9 环境变量"
if [ -n "$ENV_FILE" ] && [ -f "$ENV_FILE" ]; then
  if bash "${SCRIPT_DIR}/check-env.sh" "$ENV_FILE"; then
    pass "env 体检"
    load_env_file "$ENV_FILE"
  else
    fail "env 体检"
  fi
else
  fail "未提供 ENV_FILE（发布必须显式指定目标环境 env 文件）"
fi

# ---------- 3. typecheck ----------
step "3/9 typecheck"
if [ "$FAILED" -eq 0 ]; then
  if npm run typecheck >/tmp/storyhouse-typecheck.log 2>&1; then pass "typecheck（api/store/mini）"; else tail -30 /tmp/storyhouse-typecheck.log; fail "typecheck"; fi
else
  warn "跳过（前置步骤失败）"
fi

# ---------- 4. 单测 ----------
step "4/9 单测"
if [ "$FAILED" -eq 0 ]; then
  if npm test >/tmp/storyhouse-unit.log 2>&1; then pass "单测（api + store）"; else tail -40 /tmp/storyhouse-unit.log; fail "单测"; fi
else
  warn "跳过（前置步骤失败）"
fi

# ---------- 5. 迁移 dry-run ----------
step "5/9 迁移 dry-run"
if [ "$SKIP_MIGRATION" -eq 1 ]; then
  warn "按参数跳过"
elif [ "$FAILED" -ne 0 ]; then
  warn "跳过（前置步骤失败）"
elif [ -z "${DB_ADMIN_USERNAME:-}" ] || [ -z "${DB_ADMIN_PASSWORD:-}" ]; then
  fail "缺少 DB_ADMIN_USERNAME/DB_ADMIN_PASSWORD（DBA 账号），无法做迁移演练"
else
  MIGRATIONS_DIR="${MIGRATIONS_DIR:-${REPO_ROOT}/db-v2}"
  SCRATCH="${DB_DATABASE}_preflight_$(stamp)"
  admin_sql -e "CREATE DATABASE IF NOT EXISTS \`${SCRATCH}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
  if admin_dump_schema "$DB_DATABASE" | admin_sql "$SCRATCH"; then
    BEFORE=$(admin_object_count "$SCRATCH")
    MIG_OK=1
    if [ -d "$MIGRATIONS_DIR" ]; then
      while IFS= read -r sql; do
        [ -n "$sql" ] || continue
        # 关键：去掉 CREATE DATABASE 并把 USE 改写到临时库，防止 dry-run 打到真实库
        if sql_rewrite_for_db "$SCRATCH" < "$sql" \
             | admin_sql "$SCRATCH" 2>/tmp/mig.err; then
          ok "迁移脚本可执行：$(basename "$sql")"
        else
          cat /tmp/mig.err >&2
          MIG_OK=0
          break
        fi
      done < <(migration_files "$MIGRATIONS_DIR")
      AFTER=$(admin_object_count "$SCRATCH")
      if [ "$MIG_OK" -eq 1 ]; then pass "迁移 dry-run（对象数 ${BEFORE} → ${AFTER}）"; else fail "迁移 dry-run"; fi
    else
      warn "未找到迁移目录 ${MIGRATIONS_DIR}，跳过脚本执行"
    fi
  else
    fail "迁移 dry-run：克隆目标库结构失败"
  fi
fi

# ---------- 6. e2e ----------
step "6/9 e2e（临时库）"
if [ "$SKIP_E2E" -eq 1 ]; then
  warn "按参数跳过"
elif [ "$FAILED" -ne 0 ]; then
  warn "跳过（前置步骤失败）"
else
  E2E_DB="${DB_DATABASE}_preflight_e2e_$(stamp)"
  admin_sql -e "CREATE DATABASE IF NOT EXISTS \`${E2E_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
  # 基线优先用 schema.sql（含基础角色/权限数据），否则退化为「克隆目标库结构」，
  # 后者会缺失 schema.sql 内置的配置行，导致 seed 外键失败。
  # 基线 SQL 已纳入仓库 db-v2/（旧路径 repo 根 schema.sql 仅作兼容回退）
  SCHEMA_SQL="${SCHEMA_SQL:-${REPO_ROOT}/db-v2/schema.sql}"
  [ -f "$SCHEMA_SQL" ] || SCHEMA_SQL="${REPO_ROOT}/schema.sql"
  if [ -f "$SCHEMA_SQL" ]; then
    sql_rewrite_for_db "$E2E_DB" < "$SCHEMA_SQL" | admin_sql "$E2E_DB" \
      && ok "e2e 基线已用 schema.sql 构建：$(basename "$SCHEMA_SQL")" \
      || fail "e2e 基线构建失败（schema.sql）"
  else
    warn "缺少 schema.sql（可用 SCHEMA_SQL 指定），退化为结构克隆；e2e 可能因内置配置数据缺失失败"
    admin_dump_schema "$DB_DATABASE" | admin_sql "$E2E_DB" || fail "e2e：克隆目标库结构失败"
  fi
  if [ "$FAILED" -eq 0 ]; then
    # e2e 依赖迁移脚本写入的基础权限/角色数据 + DBA 基础 seed + 演示 seed。
    # 迁移脚本幂等，可在纯结构库上重放。
    MIGRATIONS_DIR="${MIGRATIONS_DIR:-${REPO_ROOT}/db-v2}"
    while IFS= read -r sql; do
      [ -n "$sql" ] || continue
      sql_rewrite_for_db "$E2E_DB" < "$sql" \
        | admin_sql "$E2E_DB" 2>/tmp/e2e-mig.err || { cat /tmp/e2e-mig.err >&2; fail "e2e 迁移重放失败：$(basename "$sql")"; break; }
    done < <(migration_files "$MIGRATIONS_DIR")
    # e2e 的演示 seed 依赖 DBA 基础数据（门店/场地/主题），否则会因 fk_slot_room 等外键失败
    BASE_SEED="${DB_BASE_SEED_SQL:-${REPO_ROOT}/db-v2/seed.sql}"
    if [ -f "$BASE_SEED" ]; then
      if sql_rewrite_for_db "$E2E_DB" < "$BASE_SEED" \
           | admin_sql "$E2E_DB" 2>/tmp/e2e-baseseed.err; then
        ok "e2e 基础数据已导入：$(basename "$BASE_SEED")"
      else
        cat /tmp/e2e-baseseed.err >&2
        fail "e2e 基础数据导入失败（DB_BASE_SEED_SQL）"
      fi
    else
      warn "未找到 DBA 基础数据脚本（DB_BASE_SEED_SQL 或 db-v2/seed.sql），e2e 可能因外键失败"
    fi
    if [ "$FAILED" -eq 0 ] && ALLOW_DEMO_SEED=1 NODE_ENV=test DB_HOST="$DB_HOST" DB_PORT="${DB_PORT:-3306}" \
         DB_USERNAME="$DB_ADMIN_USERNAME" DB_PASSWORD="$DB_ADMIN_PASSWORD" DB_DATABASE="$E2E_DB" \
         npm run seed >/tmp/storyhouse-e2e-seed.log 2>&1; then
      ok "e2e 临时库种子数据就绪"
      # --forceExit：e2e 会留下定时器/连接句柄，不加会在跑完后挂住（实测 >12 分钟不退出）
      if timeout 600 env NODE_ENV=test DB_HOST="$DB_HOST" DB_PORT="${DB_PORT:-3306}" \
           DB_USERNAME="$DB_ADMIN_USERNAME" DB_PASSWORD="$DB_ADMIN_PASSWORD" \
           DB_ADMIN_USERNAME="$DB_ADMIN_USERNAME" DB_ADMIN_PASSWORD="$DB_ADMIN_PASSWORD" \
           DB_DATABASE="$E2E_DB" \
           npx jest --config apps/api/test/jest-e2e.json --runInBand --forceExit \
           >/tmp/storyhouse-e2e.log 2>&1; then
        pass "e2e（$(grep -E '^Tests:' /tmp/storyhouse-e2e.log | tail -1)）"
      else
        grep -E '^(Tests|Test Suites):' /tmp/storyhouse-e2e.log | tail -2
        grep -A10 '●' /tmp/storyhouse-e2e.log | head -40
        fail "e2e（日志：/tmp/storyhouse-e2e.log）"
      fi
    else
      [ -f /tmp/storyhouse-e2e-seed.log ] && tail -20 /tmp/storyhouse-e2e-seed.log
      fail "e2e 种子数据失败"
    fi
  fi
fi

# ---------- 7. 构建 ----------
step "7/9 构建"
if [ "$SKIP_BUILD" -eq 1 ]; then
  warn "按参数跳过"
elif [ "$FAILED" -ne 0 ]; then
  warn "跳过（前置步骤失败）"
else
  if npm run build >/tmp/storyhouse-build.log 2>&1; then
    [ -f apps/api/dist/main.js ] && pass "API 产物 apps/api/dist/main.js" || fail "API 产物缺失"
    [ -f apps/store/dist/index.html ] && pass "门店端产物 apps/store/dist/index.html" || fail "门店端产物缺失"
    if [ -f apps/mini/dist/build/mp-weixin/app.json ]; then ok "小程序产物存在（本次不构建）"; fi
  else
    tail -30 /tmp/storyhouse-build.log
    fail "构建"
  fi
fi

# ---------- 8. sh_app 冒烟 ----------
# 目的：用应用运行账号（最小权限）在临时库上跑 5 条关键链路；缺表/缺授权必须在发布前失败。
# 做法：给临时库建 sh_app 授权 → 用 dist 启一个临时 API（NODE_ENV=test）→ 跑 deploy/smoke/smoke-app.sh。
step "8/9 sh_app 冒烟（临时库 + 最小权限账号）"
if [ "$SKIP_SMOKE" -eq 1 ]; then
  warn "按参数跳过"
elif [ "$FAILED" -ne 0 ]; then
  warn "跳过（前置步骤失败）"
elif [ ! -x deploy/smoke/smoke-app.sh ] && [ ! -f deploy/smoke/smoke-app.sh ]; then
  fail "缺少 deploy/smoke/smoke-app.sh（发布门禁没有冒烟脚本）"
elif [ ! -f apps/api/dist/main.js ]; then
  fail "缺少 API 产物 apps/api/dist/main.js（先跑构建步骤）"
else
  # 冒烟库：优先复用 e2e 临时库；跳过 e2e 时自建（bootstrap + 演示数据），保持门禁独立可跑
  SMOKE_DATABASE="${E2E_DB:-}"
  if [ -z "$SMOKE_DATABASE" ]; then
    SMOKE_DB="${DB_DATABASE}_preflight_smoke_$(stamp)"
    SMOKE_DATABASE="$SMOKE_DB"
    if DB_HOST="$DB_HOST" DB_PORT="${DB_PORT:-3306}" DB_DATABASE="$SMOKE_DB" \
         DB_ADMIN_USERNAME="$DB_ADMIN_USERNAME" DB_ADMIN_PASSWORD="$DB_ADMIN_PASSWORD" \
         bash db-v2/bootstrap.sh >/tmp/storyhouse-smoke-bootstrap.log 2>&1 \
       && ALLOW_DEMO_SEED=1 NODE_ENV=test DB_HOST="$DB_HOST" DB_PORT="${DB_PORT:-3306}" \
            DB_USERNAME="$DB_ADMIN_USERNAME" DB_PASSWORD="$DB_ADMIN_PASSWORD" DB_DATABASE="$SMOKE_DB" \
            npm run seed >>/tmp/storyhouse-smoke-bootstrap.log 2>&1; then
      ok "冒烟库已就绪：${SMOKE_DB}（bootstrap + 演示种子）"
    else
      tail -15 /tmp/storyhouse-smoke-bootstrap.log
      fail "冒烟库初始化失败（db-v2/bootstrap.sh）"
    fi
  fi
  SMOKE_PORT="${SMOKE_PORT:-$(( 31000 + RANDOM % 900 ))}"
  SMOKE_PASS="$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)"
  # 独立账号名：不动线上运行账号 sh_app 的口令（模板权限与 sh_app 完全一致）
  SMOKE_USER="${SMOKE_APP_DB_USER:-sh_smoke}"
  SMOKE_LOG=/tmp/storyhouse-smoke-api.log
  # MySQL 账号 host 是「客户端来源」，preflight 通常与库同机 → 127.0.0.1；
  # 跨机执行时用 SMOKE_APP_DB_HOST 指定运行 preflight 的主机在 MySQL 中看到的 host。
  APP_DB_HOST="${SMOKE_APP_DB_HOST:-127.0.0.1}"
  if DB_HOST="$DB_HOST" DB_PORT="${DB_PORT:-3306}" DB_DATABASE="$SMOKE_DATABASE" \
       DB_ADMIN_USERNAME="$DB_ADMIN_USERNAME" DB_ADMIN_PASSWORD="$DB_ADMIN_PASSWORD" \
       APP_DB_USER="$SMOKE_USER" APP_DB_HOST="$APP_DB_HOST" APP_DB_PASSWORD="$SMOKE_PASS" \
       bash deploy/sql/apply-grants.sh --rotate-password >/tmp/storyhouse-smoke-grants.log 2>&1; then
    ok "临时库 ${SMOKE_USER} 授权完成（host=${APP_DB_HOST}，最小权限模板渲染）"
  else
    tail -10 /tmp/storyhouse-smoke-grants.log
    fail "临时库 sh_app 授权失败（缺授权无法冒烟）"
  fi

  if [ "$FAILED" -eq 0 ]; then
    # 临时 API：test 环境 + 固定 mock 验证码，只用于验证代码与权限，不连生产库
    NODE_ENV=test PORT="$SMOKE_PORT" API_PREFIX=api LOG_LEVEL=error \
      JWT_SECRET="preflight-only-jwt-secret-0123456789abcdef" \
      PAYMENT_CALLBACK_SECRET="preflight-only-callback-secret-0123456789" \
      AUTH_MOCK_CODE=123456 AI_PROVIDER=mock WECHAT_MOCK_ENABLED=true \
      DB_ENABLED=true DB_HOST="$DB_HOST" DB_PORT="${DB_PORT:-3306}" \
      DB_USERNAME="$SMOKE_USER" DB_PASSWORD="$SMOKE_PASS" DB_DATABASE="$SMOKE_DATABASE" DB_TIMEZONE='+08:00' \
      node apps/api/dist/main.js > "$SMOKE_LOG" 2>&1 &
    SMOKE_PID=$!
    READY=0
    for _ in $(seq 1 60); do
      if [ "$(http_code "http://127.0.0.1:${SMOKE_PORT}/api/health" 2)" = "200" ]; then READY=1; break; fi
      kill -0 "$SMOKE_PID" 2>/dev/null || break
      sleep 1
    done
    if [ "$READY" -ne 1 ]; then
      tail -20 "$SMOKE_LOG"
      fail "临时 API 未就绪（端口 ${SMOKE_PORT}）"
    else
      # 显式捕获退出码：set -e 下 `cmd; RC=$?` 会在 cmd 失败时直接终止脚本
      SMOKE_RC=0
      SMOKE_BASE_URL="http://127.0.0.1:${SMOKE_PORT}" AUTH_MOCK_CODE=123456 \
        DB_HOST="$DB_HOST" DB_PORT="${DB_PORT:-3306}" \
        DB_USERNAME="$SMOKE_USER" DB_PASSWORD="$SMOKE_PASS" DB_DATABASE="$SMOKE_DATABASE" \
        bash deploy/smoke/smoke-app.sh >/tmp/storyhouse-smoke.log 2>&1 || SMOKE_RC=$?
      if [ "$SMOKE_RC" -eq 0 ]; then
        pass "sh_app 冒烟 5 条（主题/登录/排期/核销/员工任务）"
      elif [ "$SMOKE_RC" -eq 3 ]; then
        grep -E 'BLOCKED|BLOCK' /tmp/storyhouse-smoke.log | head -3
        fail "sh_app 冒烟存在未接入通道（BLOCKED，见 /tmp/storyhouse-smoke.log）"
      else
        tail -25 /tmp/storyhouse-smoke.log
        fail "sh_app 冒烟失败（日志：/tmp/storyhouse-smoke.log）"
      fi
      kill "$SMOKE_PID" 2>/dev/null || true
      wait "$SMOKE_PID" 2>/dev/null || true
      SMOKE_PID=""
    fi
  fi
fi

# ---------- 9. 备份新鲜度 ----------
step "9/9 备份新鲜度"
if [ -n "${BACKUP_DIR:-}" ] && [ -d "$BACKUP_DIR" ]; then
  LATEST=$(find "$BACKUP_DIR" -name "${DB_DATABASE:-storyhouse}_full_*.sql.gz" -printf '%T@ %p\n' 2>/dev/null | sort -nr | head -1 | cut -d' ' -f2-)
  if [ -n "$LATEST" ]; then
    AGE_H=$(( ( $(now_epoch) - $(stat -c %Y "$LATEST") ) / 3600 ))
    if [ "$AGE_H" -le 26 ]; then
      pass "最近全备 ${AGE_H}h 前：$(basename "$LATEST")"
    else
      fail "最近全备 ${AGE_H}h 前，超过 26h（发布前请先备份）"
    fi
  else
    fail "BACKUP_DIR=${BACKUP_DIR} 内没有全备文件（发布前必须备份）"
  fi
else
  if [ "${NODE_ENV:-}" = "production" ]; then
    fail "未设置 BACKUP_DIR，生产发布无法确认备份新鲜度"
  else
    warn "未设置 BACKUP_DIR，跳过备份新鲜度检查"
  fi
fi

# ---------- 汇总 ----------
printf '\n===== 发布前检查汇总（耗时 %ss）=====\n' "$(elapsed "$START")"
for r in "${RESULTS[@]}"; do printf '  %s\n' "$r"; done
if [ "$FAILED" -ne 0 ]; then
  die "门禁未通过，禁止发布"
fi
ok "全部门禁通过，可以发布"
