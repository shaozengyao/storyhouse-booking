# B3-3b P2 定向复测报告（越权审计去重）

**结论：GO。** P2-1（平台域 403 同 trace 双写审计）已修复并实测确认；AC-B33-04～07 复测仍全部通过；本批改动未触及页面、字段与响应信封。仅有 1 项既有测试顺序不稳定问题（非本批引入）与 2 项 P3 观察，不阻塞交付。

| 项 | 值 |
| --- | --- |
| 复测对象 | `feature/v1.3-b3-3b` @ `1e93b54f86ab3454394e343dcbfbdd9947fb6e5b` |
| 上轮对象 | `68d4f06687153de0f9a8dc7dae70bf4656176a04`（P2-1 提出方） |
| Bundle | `storyhouse-booking-b33b-1e93b54.bundle` |
| Bundle SHA256 | `b4f6202e478cc6130d0e330941343875142f7e209f1dde4a1240394fb90f983c`，本机 `sha256sum` 一致 |
| 克隆 | 从 bundle `git clone --single-branch --branch feature/v1.3-b3-3b`，HEAD 正确，`git status` 干净 |
| 数据库 | MySQL 8.0.28；每次实验前 `DROP DATABASE` 后按 `db-v2/bootstrap.sh` 全新建库（96 表 / 9 视图） |
| 验收方式 | 只读验收，未改代码、未合并、未推送；负向实验改动均用备份还原，结束 `git status` 为空 |

---

## 一、P2 修复内容核对（代码层面）

`git diff 68d4f06 1e93b54 --stat`：9 个文件，全部在 `apps/api/src/common` 与 `apps/api/test`，运行时代码仅 5 个文件：

- `platform-scope.guard.ts`：不再注入 `AuditService`、不再直接落库；`OPS_SCOPE_DENIED` / `OPS_TOKEN_REVOKED` 改为挂 `request.deniedAudit` 后抛异常。
- `platform-permission.guard.ts`：同上，`OPS_PERMISSION_DENIED` 改为挂意图。
- `all-exceptions.filter.ts`：`auditDenied()` 优先消费 `request.deniedAudit` 写**一条**并保留动作码；新增 `hasAuditWritten()` 短路，业务层已写专项审计时不再补通用行。
- `trace.storage.ts`：新增请求级 `AsyncLocalStorage` 审计标记（`markAuditWritten` / `hasAuditWritten`），随 `runWithTraceId` 初始化（`trace-id.middleware` 覆盖全部请求）。
- `audit.service.ts`：`write` / `writeStrict` 入口置位已写标记。

`git diff --stat 2a898b5 1e93b54 -- apps/store apps/mini packages/types packages/api-client` 为空；响应信封 `{ code, message, data, traceId }` 构造未改动。

---

## 二、定向复测项与结果

### 1. 平台越权同 trace 仅 1 条且动作码正确 —— 通过

受控抽样（89 探针 + 10 交叉 + 令牌隔离 + P2 用例）后直接查库：

```
audit_log 总行数 70
按 trace_id 分组：cnt=1 的 trace 70 个；多行 trace 0 个
```

平台域 10 次 403/401 的落库动作码（每行均为独立 trace，无伴随通用行）：

| 动作码 | 条数 | 示例路径 |
| --- | --- | --- |
| `OPS_SCOPE_DENIED` | 8 | `GET /api/ops/tickets`（SHOP_MANAGER）、`GET /api/store/orders`（PLATFORM_ADMIN）、`POST /api/ops/shops/1/submit`（REGIONAL_OPS） |
| `OPS_PERMISSION_DENIED` | 2 | `GET /api/ops/banners`、`POST /api/ops/accounts`（PLATFORM_FINANCE） |
| `OPS_TOKEN_REVOKED` | 1 | `GET /api/ops/me`（账号 DISABLED 后旧令牌 401） |

`after_data` 保留 `operator_type`（OPS_USER / STAFF）、`method`、`path`、`result=DENIED|REVOKED`；`app_source` 为 OPS/STORE，符合守卫原口径。P2 新增 e2e 用例「一次越权只留一条审计，平台专项动作码保留」5 场景全部通过（4 个 403 + 停用令牌 401）。

### 2. 业务层已写专项审计时不再补通用行 —— 通过

- 平台登录失败：`POST /api/ops/auth/login`（账号已停用）返回 401，同 trace 仅 `OPS_LOGIN_DISABLED` 1 条，**无** `AUTH_REQUIRED` 补行（库中 id=69）。
- 审计/导出越权：`AUDIT_LOG_ACCESS_DENIED` 3 条、`EXPORT_ACCESS_DENIED` 1 条，各自 trace 均只有 1 行，无 `ACCESS_DENIED` 补行。
- 源码核查：全仓库除 `ops-auth.service.ts` 外，没有「业务层写审计后再抛 403」的同请求路径，因此该去重短路不会误吞正常越权留痕。

### 3. 401/403 留痕仍满足 AC-B33-06 —— 通过

本轮抽样涉及 **401 共 25 次 / 403 共 40 次**（探针 21/27 + 交叉 2/8 + 令牌隔离 0/1 + P2 用例 2/4），落库：

| 响应 | 落库行数 | 明细 |
| --- | --- | --- |
| 401 × 25 | 25 | `AUTH_REQUIRED` 23 + `OPS_TOKEN_REVOKED` 1 + `OPS_LOGIN_DISABLED` 1 |
| 403 × 40 | 40 | `ACCESS_DENIED` 26 + `OPS_SCOPE_DENIED` 8 + `OPS_PERMISSION_DENIED` 2 + `AUDIT_LOG_ACCESS_DENIED` 3 + `EXPORT_ACCESS_DENIED` 1 |

即 **401 与 403 均为 1.00 条/次**（上轮 403 为 36 次写 43 条 = 1.19 条/次），重复写入已消除。匿名 401 仍有 `AUTH_REQUIRED`，未因去重丢失。

### 4. 权限矩阵 / 抽样 / 契约校验 —— 通过

| 项目 | 结果 |
| --- | --- |
| `permissions:generate` 后 `git status --porcelain` | 空（生成物 = 源码推导，可复现） |
| 矩阵规模 | 356 端点 × 10 身份 = 3560 单元格；缺失 0；`reasons` 缺失 0 |
| 模块 | 27 个（最大 订单 45、员工端 41；最小 登录鉴权 2、健康检查 2） |
| 状态码分布 | 200×858 / 201×370 / 204×3 / 401×331 / 403×1998；含 422 期望 169 条 |
| `permissions:verify` | 通过（端点全覆盖、生成物与源一致、每模块抽样 ≥3 且期望一致） |
| `permissions:sample` | **89/89** 通过，27 模块；期望分布 200×39 / 401×21 / 403×27 / 422×2 |
| 交叉身份 | 10/10 通过，每条均有 `traceId` 且动作码正确 |
| 令牌不串号 | 6/6 通过（`player.scope=player`、`staff.scope=staff+staffId`、`sub` 不同、员工令牌访问 `/api/mini/orders` 403、玩家仅见本人订单） |
| `contracts:check` | 26/26 通过 |
| `npm run typecheck` | api / store / mini 全部通过（退出码 0） |
| `npm test -w @storyhouse/api` | 30 suites / 238 tests 全通过 |

负向门禁复测（修改后均还原，`git status` 为空）：

| 注入场景 | 实际结果 |
| --- | --- |
| 从生成物删除 `GET /api/ops/tickets` 一行 | 退出码 1，`- GET /api/ops/tickets`（新增端点缺行） |
| 给 `ReportsController` 类级 `@Roles` 追加 `Role.DM`（不重新生成） | 退出码 1，列出 20+ 条矩阵差异 |
| 删除 `platform-scope.guard.ts` 中 `/api/ops/themes` 白名单 | 退出码 1，`平台域过渡白名单与 platform-scope.guard.ts 不一致（1）` |

### 5. 幂等回归 —— 通过

建单 / 派单 / 加购 / 退款 / 邀请 5/5 通过，重复提交后记录数均为 1（建单重放同 orderId=4；派单第二次 409；加购 1 条；退款第二次 409；邀请同 inviteId）。与上轮一致，未受 P2 改动影响。

### 6. 全量 e2e —— 286 用例全部通过，但存在既有顺序不稳定

| 运行 | 结果 | 说明 |
| --- | --- | --- |
| 全量 #1（新库） | **285/286**，33 suites | 唯一失败 `acceptance-fixes › REG-1`，`expect(200) got 403` |
| 全量 #2（新库，另一进程） | **286/286**，33 suites | 全部通过，复现开发侧「286/286」口径 |
| 隔离实验 | 7/7 → 9/9 → 1 failed | 见下 |

顺序依赖隔离实验（同一新库，逐步执行）：

1. 新库单跑 `acceptance-fixes`：**7/7 通过**（含 REG-1）。
2. 单跑 `npc-p0`：9/9 通过；随后 `task#1`（seed 订单所在场次的 DM 任务）状态变为 `DECLINED`。
3. 同库再跑 `acceptance-fixes`：**REG-1 失败**，`acceptance-fixes.e2e-spec.ts:112`，`expected 200 got 403`。

根因：`npc-p0` 的请假审批用例会把与该请假时段重叠的在场任务改为 `DECLINED`（含 seed `task#1`），而 `orders.service.ts` 的订单详情校验要求「本人在该场次存在非 DECLINED/REPLACED 的任务」（约 L2501-2507），因此 DM 查看 seed 订单返回 403。两个测试文件自基线 `2a898b5` 起未改动，上轮基线同样失败，**与本次 P2 改动无关**；全量结果取决于 jest 套件执行顺序（本次两次运行分别为 285/286 与 286/286）。

---

## 三、问题清单

### P2-1（上轮）平台域 403 重复审计 —— 已修复，关闭

同 trace 双写消失，专项动作码保留，401/403 均 1.00 条/次。

### P3-A 全量 e2e 套件顺序依赖（既有，非本批引入）

- 现象：`npc-p0` 与 `acceptance-fixes` 同进程执行时，前者把 seed `task#1` 改为 `DECLINED`，后者 REG-1 因业务规则返回 403；两次全量分别为 285/286、286/286。
- 影响：CI 结果不稳定，易误判为回归。
- 建议（交开发，非本次验收阻塞）：`npc-p0` 的请假时段避开 seed 场次，或 `acceptance-fixes` 自建订单/任务，消除跨套件共享状态。

### P3-B 平台越权审计的 IP 取值口径变化（本批引入，轻微）

- 修复前守卫用 `clientIp(request)`（优先取 `X-Forwarded-For` 第一跳），现统一由过滤器写 `request.ip`。
- 影响：反代部署下平台域 `OPS_*_DENIED` 记录的可能是代理 IP；本地/直连无差异（本轮均为 127.0.0.1）。
- 建议：过滤器 intent 分支改用 `clientIp(request)`；不阻塞。

### P3-C 幂等报告 `addonId` / `refundId` 为空（沿用上轮 P3-3）

- 加购/退款响应体未返回 `addonId` / `refundId`，报告 detail 拼接为空串；实际断言依据为查库记录数=1，AC-B33-07 成立。
- 建议修正报告表述或补 ID 断言，不阻塞。

### 观察项（不计数）

- 匿名高频 401 仍逐条写 `AUTH_REQUIRED`，压测场景会放大 `audit_log`，建议网关限流/按路径采样。
- 去重语义为「本请求已写过任意审计」，当前代码中不存在「业务成功审计后同请求再抛 403」的路径；后续若新增此类流程需注意。

---

## 四、未覆盖 / 无法验证

- 本环境无 MySQL 8.0.40 可用包，仍使用 **8.0.28**；schema、migration、seed、e2e 均通过，版本变量未消除（沿用上轮 P3-4）。
- 未在真实反向代理/网关下验证 `X-Forwarded-For` 记录（见 P3-B），仅有本地直连证据。

---

## 五、复现命令

```bash
# 0. 校验并克隆
sha256sum storyhouse-booking-b33b-1e93b54.bundle   # b4f6202e…983c
git clone --single-branch --branch feature/v1.3-b3-3b <bundle> b33b-verify2
cd b33b-verify2 && git rev-parse HEAD              # 1e93b54f…

# 1. 建库（每次实验前先 DROP DATABASE storyhouse）
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD=*** \
bash db-v2/bootstrap.sh

# 2. 矩阵与门禁
npm run permissions:generate && git status --porcelain   # 应为空
npm run permissions:verify
npm run contracts:check && npm run typecheck

# 3. 抽样 + 幂等
DB_USERNAME=sh_app DB_PASSWORD=*** DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
  npm run permissions:sample
DB_USERNAME=sh_app DB_PASSWORD=*** DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
  npm run permissions:idempotency

# 4. 审计去重断言（抽样后直接查库）
mysql -e "SELECT cnt,COUNT(*) traces FROM (SELECT trace_id,COUNT(*) cnt
  FROM audit_log WHERE trace_id IS NOT NULL GROUP BY trace_id) t GROUP BY cnt;"
# 期望：仅 cnt=1，且多行 trace 为 0

# 5. 全量回归（顺序不稳定，建议跑两次）
DB_USERNAME=sh_app DB_PASSWORD=*** DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
  npm run test:e2e
```

---

## 六、证据文件

同目录 `evidence/`：

- `audit-stats-p2-retest.txt`：抽样后审计总量、动作码分布、每 trace 条数、多行 trace 数
- `audit-denial-rows-p2-retest.txt`：平台/业务专项动作码逐行明细（含 method/path/result）
- `sampling-p2-retest.log` + `b33b-permission-sampling-p2.json` / `.md`：89 探针、交叉调用、令牌隔离原始结果
- `b33b-idempotency-p2.json`：5 条幂等原始结果
- `permission-matrix-p2.json`：本次重新生成的矩阵（与上轮一致）
- `e2e-p2-run1-285of286.log` / `e2e-p2-run2-286of286.log`：两次全量原始输出
- `order-dependency-experiment.log`：REG-1 顺序依赖隔离实验（单跑通过 → npc-p0 改 task#1 → 复跑失败）
- `gates-p2-retest.log` / `typecheck-p2-retest.log`：生成、校验、契约与类型检查输出
