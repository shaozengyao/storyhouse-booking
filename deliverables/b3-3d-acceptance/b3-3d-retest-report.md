# B3-3d 收尾补丁 · 定向复测报告

| 项 | 值 |
| --- | --- |
| 结论 | **GO（建议放行）**：8 项定向复测全部通过，全量 e2e 连续两次 301/301，契约与权限矩阵通过，未发现阻断缺陷 |
| 交付分支 / 提交 | `feature/v1.3-b3-3d` @ `1e2583d21165cb814f9b4166731958c694c99e4a`（基线 `549e95e`） |
| Bundle | `storyhouse-booking-b3-3d-1e2583d.bundle`，实测 SHA256 `b5451e0f1df24cc86d5dea219a266bc8349303543a59e4e928495e332d59ebe2`，与交付声明一致 |
| 改动范围 | 12 个文件（+498/−34）：`apps/api` 审计与异常过滤器、4 个 e2e 用例、契约包内联体校验、1 篇文档；`apps/store`、`apps/mini` **零改动** |
| 独立环境 | 独立克隆 `verify-b33d`（工作区干净）；**真实 MySQL 8.4.5**（非内存替身，96 表 / 9 视图，每次全量跑前 DROP+CREATE+bootstrap）；Node v22.23.4；Asia/Shanghai |
| 验收方式 | 只读验收：不改交付代码、不合并、不推送；临时篡改仅用于验证契约拒绝能力，已回退且 `git status` 干净 |

> 本轮沙箱为新实例，MySQL 8.4.5 与干净库在本机重新部署后独立复测；未复用任何开发侧运行结果。

---

## 一、8 项定向复测结论

| # | 复测点 | 结论 | 关键证据 |
| --- | --- | --- | --- |
| 1 | b33c e2e 环境变量在 `afterAll` 原样还原（串行/随机顺序） | 通过（附说明） | 两种顺序各跑一次：36 套件 / **302 用例全绿**；探针断言 `MINI_*` 为 `undefined`、`DB_ENABLED='true'`。补充：Jest 29 本身按文件隔离 `process.env`，基线跑同一探针也通过，故该风险在本环境不可复现（见 §2.3） |
| 2 | REG-1 不依赖 seed `task#1`，自建数据可过 | 通过 | 人为破坏 seed（`task#1=DECLINED`、`CONFIRMED` seed 订单=0）后：交付版 `acceptance-fixes` **7/7 通过**；基线同库 **REG-1/D-06 失败**（`seedOrderId=0`）。夹具清理后残留 0 行 |
| 3 | 内联 Body 的 type/可选性漂移能被 verify 拒绝 | 通过 | 篡改 `weekly-report.controller.ts` 内联体：`shopId?: string→number` → `contracts:verify` **exit 1**「shopId 类型漂移（登记 string，源码 number）」；`weekStart?:→必填` → 「weekStart 可选性漂移（登记可选，源码必填）」；回退后 verify 恢复通过 |
| 4 | 审计写入失败返回 50001、有动作名、不泄露原始异常 | 通过 | 撤销 `sh_app` 对 `audit_log` 的 INSERT 后：`POST /api/orders` → **500 / code=50001**，`message` 含 `CLIENT_VERSION_WHITELIST`，`data.action=CLIENT_VERSION_WHITELIST`、`retryable=true`，订单数 **2→2**，响应无 SQL/堆栈/表名 |
| 5 | 文档存在 | 通过 | `docs/v1.3-b3-3c-client-gate.md`（98 行）存在；`client-version.ts:3` 的引用可解析 |
| 6 | 幂等报告含 addonId/refundId | 通过 | `test-results/b33b-idempotency.{json,md}`：加购 `45 → 45`、退款 `28 → <未新建>`（409），表格新增「ID（首次 → 重放）」列 |
| 7 | 越权审计 IP 与门店域一致 | 通过 | 带 `X-Forwarded-For: 203.0.113.77, 10.0.0.1` 的门店 403：`EXPORT_ACCESS_DENIED` 记录 `ip=203.0.113.77`，与既有 `OPS_LOGIN_FAILED` 同值；无 XFF 时回落 `127.0.0.1` |
| 8 | 全量 e2e 连续两次 301/301；契约、矩阵通过 | 通过 | 两次干净库全量：**35/35 套件、301/301 用例**；`contracts:check` 261 端点/357 路由/33 测试全过；`permissions:verify` 357×10=3570 通过 |

---

## 二、逐项证据

### 2.1 全量 e2e 连续两次（真实 MySQL）

每次运行前：`DROP DATABASE storyhouse; CREATE DATABASE …; bash db-v2/bootstrap.sh`（96 表 / 9 视图 + seed）。

| 运行 | 套件 | 用例 | 失败 | 用时 | 结果文件 |
| --- | --- | --- | --- | --- | --- |
| 第 1 次 | 35/35 | **301** | 0 | 75.5s | [e2e-b33d-run1.json](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/e2e-b33d-run1.json) |
| 第 2 次 | 35/35 | **301** | 0 | 53.6s | [e2e-b33d-run2.json](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/e2e-b33d-run2.json) |

- 运行账号 `sh_app`（最小权限），非 DBA 账号；与交付声明「301/301」口径一致。
- 两次运行的套件顺序不同（Jest 依据历史耗时排序），均全绿，说明该 301 条对顺序不敏感。

### 2.2 第 1 项：b33c 套件 env 还原

做法：新增临时探针 `zzz-env-restore-probe.e2e-spec.ts`（仅验收副本，已删除），用自定义 sequencer 固定顺序，跑完后断言：

```ts
expect(process.env.MINI_MIN_SUPPORTED_VERSION).toBeUndefined();
expect(process.env.MINI_READONLY_MODE).toBeUndefined();
expect(process.env.MINI_VERSION_WHITELIST).toBeUndefined();
expect(process.env.DB_ENABLED).toBe('true');   // setup-env.ts 的原始值
```

| 顺序 | 结果 | 日志 |
| --- | --- | --- |
| 串行 A：client-gate → readonly → 探针 → 其余 33 套件 | 36/36 套件，**302/302** | [env-runA2.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/env-runA2.log) |
| 串行 B（反向）：readonly → client-gate → 探针 → 其余 33 套件 | 36/36 套件，**302/302** | [env-runB2.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/env-runB2.log) |

两种顺序下，b33c 之后的所有 DB 依赖套件（`acceptance-fixes`、`app`、`b0-*` … `security-fixes`）均通过，未出现 `DB_ENABLED=false` 泄漏导致的 503。

### 2.3 关于「env 泄漏」的补充观察（非缺陷，口径澄清）

- 实测：把 B3-3c 之前的实现（基线 `549e95e`，模块顶层直接 `process.env.X=…`、无还原）用同一探针跑，**探针仍然通过**（[env-baseline-probe.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/env-baseline-probe.log)）。
- 独立最小实验（两个文件 a/b，a 设置 `process.env.LEAK_PROBE`，b 断言 undefined）：**b 通过**，证明 Jest 29 每个测试文件拿到独立的 `process.env` 副本。
- 因此 B3-3c 报告中 P2「可能污染后续套件」在本环境**不可复现**；B3-3d 的 `beforeAll` 保存 / `afterAll` 还原仍是正确的防御性写法（且修正了「env 在模块加载期写入早于 ConfigModule」的顺序），无副作用，本次不视为问题。

### 2.4 第 2 项：REG-1 自建数据

- 破坏 seed 前条件：`UPDATE task SET status='DECLINED' WHERE id=1;` → `task#1=DECLINED`；`UPDATE booking_order SET status='CANCELLED' WHERE remark='__seed__';` → `CONFIRMED` seed 订单数 **0**。
- 交付版仅跑该套件：**7 passed / 7 total**（REG-1、D-06、D-25、D-26、D-27、D-28 全过），日志 [reg1-delivery-sabotaged.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/reg1-delivery-sabotaged.log)。
- 基线版（`549e95e` 独立 worktree，同库同条件）：**3 failed**，REG-1 失败于 `expect(seedOrderId).toBeGreaterThan(0)`（收到 0），D-06 同因，日志 [reg1-baseline-sabotaged.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/reg1-baseline-sabotaged.log)。
- 干净库下交付版再跑一次：7/7 通过，且夹具清理后 `booking_order / slot / task / order_participant` 中 `acceptance-fixes-e2e` 残留均为 **0**（[reg1-delivery-clean.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/reg1-delivery-clean.log)）。

### 2.5 第 3 项：内联 Body 漂移检测

基线（未篡改）`npm run contracts:check`：`261 端点 / 357 路由 / 源码扫描 357 / DTO 98`；契约单测 **33/33**（含新增用例 17 正向、18 类型漂移负向、19 可选性漂移负向）；redocly lint 仅 5 条既有 `no-ambiguous-paths` warning、0 error。

篡改一（类型）：`@Body() body: { shopId?: number; weekStart?: string }` →

```
契约校验失败：
✗ 端点细节与实现不一致（2）
  - POST /api/reports/weekly/push：内联请求体字段 shopId 类型漂移（登记 string，源码 number）
  - POST /api/store/reports/weekly/push：内联请求体字段 shopId 类型漂移（登记 string，源码 number）
exit=1
```

篡改二（可选性）：`{ shopId?: string; weekStart: string }` →

```
  - POST /api/reports/weekly/push：内联请求体字段 weekStart 可选性漂移（登记可选，源码必填）
  - POST /api/store/reports/weekly/push：内联请求体字段 weekStart 可选性漂移（登记可选，源码必填）
exit=1
```

回退后 `contracts:verify` 恢复通过（261/357/357）。日志：[tamper-type.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/tamper-type.log)、[tamper-optional.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/tamper-optional.log)、[contracts-check.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/contracts-check.log)、[contracts-verify-restored.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/contracts-verify-restored.log)。

### 2.6 第 4 项：审计写失败 50001（真实 HTTP + MySQL）

配置：`MINI_MIN_SUPPORTED_VERSION=9.9.9`、`MINI_VERSION_WHITELIST=13800000003`，用 `sh_app` 连接真实 MySQL。

| 步骤 | 结果 |
| --- | --- |
| 正常：白名单 `GET /api/mini/client-config` | 200，`whitelisted=true`，审计行 0 → 1 |
| `REVOKE INSERT ON storyhouse.audit_log FROM 'sh_app'@'127.0.0.1'` 后 `POST /api/orders` | **500**，`code=50001`，`message=审计写入失败（CLIENT_VERSION_WHITELIST），操作已拒绝，请稍后重试`，`data={action:CLIENT_VERSION_WHITELIST, objectType:client_version_gate, objectId:3, retryable:true}`；`booking_order` **2 → 2**（fail-closed，未落业务） |
| 恢复 `GRANT INSERT` 后同一请求 | 进入业务校验返回 400「场次 ID 不合法」（证明门禁放行已恢复） |
| 响应体扫描 | 无 `ER_` / `SQL` / `INSERT INTO` / `audit_log` / 堆栈痕迹 |

原始输出：[scenario-audit.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/scenario-audit.log)、服务端日志 [api-3100.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/api-3100.log)（原始异常只进日志）。

### 2.7 第 5 项：文档

- `docs/v1.3-b3-3c-client-gate.md`：98 行，覆盖配置项、请求头、判定顺序、只读/白名单/审计口径；`client-version.ts:3` 注释引用可解析。

### 2.8 第 6 项：幂等报告 ID

`b33b-idempotency` 套件 5/5 通过，报告新增 ID 列：

| 链路 | 首次 → 重放 | 结论 |
| --- | --- | --- |
| 加购 | `45 → 45`（重放 201，记录 1） | 通过，且断言 `replayAddonId === addonId` |
| 退款 | `28 → <未新建>`（重放 409，记录 1） | 通过，且断言 `refundId` 非空、重放无新 ID |

文件：[b33b-idempotency.md](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/reports/b33b-idempotency.md)、[b33b-idempotency.json](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/reports/b33b-idempotency.json)。

### 2.9 第 7 项：越权审计 IP

| 请求 | 审计行 | ip |
| --- | --- | --- |
| `GET /api/store/exports`（前台令牌，403）+ `X-Forwarded-For: 203.0.113.77, 10.0.0.1` | `EXPORT_ACCESS_DENIED` | **203.0.113.77** |
| `POST /api/ops/auth/login`（未知账号，401）+ 同一 XFF | `OPS_LOGIN_FAILED`（既有 `clientIp()` 调用方） | **203.0.113.77** |
| `GET /api/store/exports`（403，无 XFF） | `EXPORT_ACCESS_DENIED` | `127.0.0.1`（回落 `request.ip`） |

门店域越权审计与平台登录审计取到同一转发首跳，口径一致；无转发头时行为不变。

### 2.10 第 8 项：契约、矩阵、单测

| 项 | 结果 | 证据 |
| --- | --- | --- |
| `contracts:check` | 261 端点 / 357 路由 / 源码扫描 357 / DTO 98；契约单测 **33/33**；lint 0 error | [contracts-check.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/contracts-check.log) |
| `permissions:verify` | 357 端点 × 10 身份 = 3570 单元格 / 27 模块，全覆盖 | [permissions-verify.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/permissions-verify.log) |
| `npm run typecheck` | api / store / mini 全通过 | [typecheck.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/typecheck.log) |
| API 单测 | 35 套件 / **265** 通过（较 B3-3c 的 263 +2，新增 `AuditService` 两条） | [unit-api.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/unit-api.log) |
| store 单测 | 7 文件 / 23 通过 | [unit-store.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/unit-store.log) |
| mini 单测 | 6 文件 / 45 通过 | [unit-mini.log](computer:///workspace/storyhouse-booking-bvu9x335/deliverables/b3-3d-acceptance/evidence/unit-mini.log) |
| `apps/store`、`apps/mini` | 交付 diff **0 个文件** | `git diff --name-only 549e95e 1e2583d -- apps/store apps/mini` |

---

## 三、观察项（均不阻断放行）

| 编号 | 级别 | 内容 | 建议 |
| --- | --- | --- | --- |
| B33D-O1 | P3（既有） | 全量 e2e 必须从干净库起跑：在同一库连续重跑时，`b26-cast` / `b26-role` 会出现唯一键冲突与数据残留失败（本次在「脏库重跑」时复现，清库后 301/301）。与 B3-3d 改动无关 | 测试基础设施改进：套件自行重置夹具或每轮 CI 前 `bootstrap.sh` |
| B33D-O2 | P3（口径） | B3-3c 的 P2「env 污染后续套件」在 Jest 29 下不可复现（Jest 按文件隔离 `process.env`），本补丁属防御性改进、无副作用 | 保留补丁；后续新用例沿用同样写法即可 |
| B33D-O3 | P3 | 审计失败返回 HTTP 500 + 50001（而非 403/503）。接口层可诊断，但若前端按 5xx 统一 toast「服务器开小差」，用户看不到 `message` | 前端/网关针对 50001 做专门文案；或评估改为 503 + 50001 |
| B33D-O4 | P3（既有） | openapi lint 有 5 条 `no-ambiguous-paths` warning（exit 0），属历史路径风格问题 | 单独排期，不影响本批 |

---

## 四、未覆盖 / 限制（如实标注）

- 未在微信开发者工具或真机验证小程序分包；本轮补丁不含客户端代码，相关结论沿用 B3-3c。
- 支付为 mock 通道、登录为受控 mock code，未接真实 `code2session` / 微信支付回调。
- 未做并发压测与多实例配置热更新验证（门禁配置为进程启动读取）。
- 未对 UI 做像素级 diff（本批 `apps/store`、`apps/mini` 零改动）。
- 基线「301 有 REG-1 flake」的结论，本轮以**定向破坏 seed**方式复现其根因（`seedOrderId=0`），未再完整复跑基线 301 条。

---

## 五、复核命令（本报告全部数据可重放）

```bash
# 0) 校验 bundle 并独立检出
sha256sum storyhouse-booking-b3-3d-1e2583d.bundle    # b5451e0f…9be2
git init repo && cd repo
git fetch <bundle> 'refs/heads/feature/v1.3-b3-3d:refs/heads/feature/v1.3-b3-3d'
git checkout -b verify-b33d 1e2583d
npm ci

# 1) 真实 MySQL + 干净库（96 表 / 9 视图）
mysql -uroot -p -h127.0.0.1 -e "DROP DATABASE IF EXISTS storyhouse; CREATE DATABASE storyhouse DEFAULT CHARACTER SET utf8mb4 DEFAULT COLLATE utf8mb4_0900_ai_ci;"
DB_HOST=127.0.0.1 DB_DATABASE=storyhouse DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
  APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD=*** bash db-v2/bootstrap.sh

# 2) 全量 e2e（连续两次，每次前重复第 1 步）
cd apps/api && DB_USERNAME=sh_app DB_PASSWORD=*** DB_ADMIN_USERNAME=storyhouse \
  DB_ADMIN_PASSWORD=*** TZ=Asia/Shanghai \
  npx jest --config test/jest-e2e.json --runInBand --json --outputFile=/tmp/e2e.json

# 3) 契约 / 矩阵 / 单测
npm run contracts:check && npm run permissions:verify && npm run typecheck
npm test -w @storyhouse/api && npm test -w @storyhouse/store && npm test -w @storyhouse/mini

# 4) 内联体漂移：临时把 weekly-report.controller.ts 的 shopId?: string 改成 number
npm run contracts:verify      # 期望 exit 1「shopId 类型漂移（登记 string，源码 number）」
git checkout -- apps/api/src/modules/reports/weekly-report.controller.ts

# 5) REG-1 去 seed 依赖
mysql … -e "UPDATE task SET status='DECLINED' WHERE id=1; UPDATE booking_order SET status='CANCELLED' WHERE remark='__seed__';"
npx jest --config test/jest-e2e.json --runInBand acceptance-fixes   # 期望 7/7

# 6) 审计 50001 + IP 口径
MINI_MIN_SUPPORTED_VERSION=9.9.9 MINI_VERSION_WHITELIST=13800000003 node dist/main.js
bash evidence/tools/scenario-audit.sh
```

---

## 六、结论

**GO。** 8 项定向复测全部通过：b33c 套件 env 在 `beforeAll` 写入、`afterAll` 还原，两种顺序下后续 33 个 DB 套件均无污染；REG-1 已改为自建场次/订单/DM 任务，破坏 seed 后仍 7/7 通过（基线同条件失败），夹具清理无残留；内联 Body 的 type 与可选性漂移均被 `contracts:verify` 拒绝并给出精确字段与两侧类型；强制审计写失败返回 50001、带动作名与可诊断 `data`、原始异常不出响应、业务不落库；台账文档补齐；幂等报告可直接复核 `addonId/refundId` 首次与重放值；越权审计 IP 与平台登录统一取 `clientIp()` 转发首跳；全量 e2e 连续两次 301/301，契约 261/357、矩阵 357×10、单测 265+23+45、typecheck 全通过。建议放行，O1～O4 作为测试与文案改进项排期。
