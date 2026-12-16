# B3-3b 独立验收报告（权限矩阵与实跑抽样）

**结论：GO。** AC-B33-04～07 全部通过；发现 1 个 P2 审计重复写入问题、3 个 P3 文档/环境口径问题，均不阻塞本批验收。

| 项 | 值 |
| --- | --- |
| 验收对象 | `feature/v1.3-b3-3b` @ `68d4f06687153de0f9a8dc7dae70bf4656176a04` |
| 基线 | `feature/v1.3-b3-3a` @ `2a898b5` |
| Bundle SHA256 | `01f72c80…e610`，本机 `sha256sum` 一致 |
| 克隆方式 | 从 bundle `git clone --single-branch --branch feature/v1.3-b3-3b`，HEAD 正确 |
| 验收方式 | 独立克隆 + `db-v2/bootstrap.sh` 全新建库；只读验收，未改代码、未合并、未推送 |
| 数据库 | MySQL **8.0.28**（环境无 8.0.40 包，见 P3-4）；`schema 96 表 + 9 视图`，seed 成功 |
| 结论依据 | 本次独立复跑结果，非直接采信交付报告 |

---

## 一、AC 逐条结论

| AC | 结论 | 关键证据 |
| --- | --- | --- |
| AC-B33-04 矩阵覆盖 100% | 通过 | 356 端点 × 10 身份 = 3560 单元格，缺失 0；27 模块；`npm run permissions:verify` 通过 |
| AC-B33-05 矩阵真实（每模块 ≥3 实跑） | 通过 | 89 条探针 × 27 模块全部与矩阵一致，89/89 通过 |
| AC-B33-06 越权 401/403 且留痕、令牌不串号 | 通过 | 5 类以上身份交叉 10/10 通过且均有 audit_log；令牌隔离 6/6 通过 |
| AC-B33-07 幂等不回退 | 通过 | 建单/派单/加购/退款/邀请 5/5，重复提交后记录数均为 1 |

---

## 二、关键断言与复现证据

### 1. 矩阵覆盖与来源（非手填）

```
端点 356 条 / 身份 10 类 / 单元格 3560 个 / 模块 27 个
状态码分布 {"200":858,"201":370,"204":3,"401":331,"403":1998}
含 422 期望 169 条
缺失单元格 0；身份：anonymous,player,staff,shopManager,frontDesk,dm,regionalOps,
platformAdmin,platformOps,platformFinance
```

来源可信性实测：

- `npm run permissions:generate` 重新生成后 `git status --porcelain` 为空 → 生成物 = 源码推导结果。
- 源码扫描与契约：`scanRoutes 356 / operations 356 / endpoints 260 / 路由不在契约 0`。
- 矩阵每格带 `reasons`（如 `ROLE_DENIED / SCOPE_DENIED / PERMISSION_DENIED / ALLOWED`），
  `@Roles` 由控制器装饰器解析（含 `...PLATFORM_ROLES`），平台权限码由 `db-v2/seed.sql` 的
  `ops_role_permission` 解析；平台三角色权限码数量 17/15/8。

### 2. 门禁负向能力（均实测失败，修改后已还原，工作区干净）

| 场景 | 操作 | 实际输出 |
| --- | --- | --- |
| 新增端点缺行 | 从生成物删除 `GET /api/ops/tickets` 一行 | `✗ 新增端点缺矩阵行（源码有、矩阵无）（1） - GET /api/ops/tickets` |
| 生成物漂移 | 给 `ReportsController` 类级 `@Roles` 追加 `Role.DM`，不重新生成 | `✗ 矩阵与源码不一致（40）`，字段级差异：`roles 长度 5≠4`、`cells.dm 期望 200 实际 403` |
| 守卫白名单不一致 | 在矩阵常量追加 `/api/ops/forbidden-probe` | `✗ 平台域过渡白名单与 platform-scope.guard.ts 不一致（1）` |
| seed 权限码漂移 | 给 `PLATFORM_OPS` 增加 `ops.forbidden.probe` | `✗ 矩阵与源码不一致（28）`，`principals[7].permissions 长度 18≠17` |

### 3. 实跑抽样（89 条 / 27 模块）

```
Test Suites: 1 passed；Tests: 4 passed
probes 89 / passed 89 / failed 0 / modules 27
探针期望分布：200×39、401×21、403×27、422×2
模块端点/抽样：AI 4/4、登录鉴权 2/3、健康检查 2/2、报表 3/3、财务 3/3、场次 4/4、
导出 3/3、订单 3/3、订阅消息 3/3、加购 3/3、检查单 3/3、角色 3/3、每日特惠 3/3、
门店主题 3/3、平台登录 3/4、平台运营 4/5、任务 3/3、审计 3/3、收银 3/3、导入 3/3、
退款 4/4、玩家公开 3/3、消息通知 4/4、小程序 3/3、选角 3/3、员工端 5/5、支付 3/3
```

每模块 `min(3, 模块端点数)` 的覆盖要求由 `permissions:verify` 强制；端点不足 3 的模块取全量。

### 4. 身份交叉与留痕（401/403 + audit_log）

10 条交叉调用全部符合期望（6 类调用方：player / staff / shopManager / regionalOps / platformAdmin / anonymous），
`trace_id` 均可在 `audit_log` 追溯。示例（本次复跑）：

```
player        GET  /api/store/audit-logs     403  AUDIT_LOG_ACCESS_DENIED
player        GET  /api/ops/shops            403  ACCESS_DENIED
staff         GET  /api/store/orders         403  ACCESS_DENIED
staff         GET  /api/mini/favorites       403  ACCESS_DENIED
shopManager   GET  /api/ops/tickets          403  ACCESS_DENIED
regionalOps   POST /api/ops/shops/1/submit   403  ACCESS_DENIED
platformAdmin GET  /api/store/orders         403  ACCESS_DENIED
platformAdmin GET  /api/staff/me             403  ACCESS_DENIED
anonymous     GET  /api/store/orders         401  AUTH_REQUIRED
anonymous     GET  /api/staff/me             401  AUTH_REQUIRED
```

### 5. 玩家/员工令牌不串号（6/6）

`player.scope=player`、`staff.scope=staff + staffId`、`sub` 不同、员工取员工档案、
员工令牌访问 `/api/mini/orders` 为 403、玩家订单列表仅本人数据（他人 0 条）。

### 6. 幂等回归（5/5，均查库计数）

| 链路 | 端点 | 首次 | 重放 | 记录数 |
| --- | --- | --- | --- | --- |
| 建单 | `POST /api/mini/orders` | 201 | 201 同 orderId | 1 |
| 派单 | `POST /api/store/slots/:slotId/assign` | 201 | 409 | 1 |
| 加购 | `POST /api/store/cashier/orders/:orderId/addons` | 201 | 201 | 1 |
| 退款 | `POST /api/store/refunds` | 201 | 409 | 1 |
| 邀请 | `POST /api/store/slots/:slotId/staff-gap/invite` | 200 | 200 同 inviteId | 1 |

### 7. 全量 e2e 与基线对照（顺序依赖已证实）

| 分支 | 结果 | 失败项 |
| --- | --- | --- |
| `68d4f06`（当前） | **284/285**，33 suites | `acceptance-fixes › REG-1`，`expect(200) got 403` |
| `2a898b5`（基线） | **275/276**，31 suites | 同一用例、同一行 `acceptance-fixes.e2e-spec.ts:112`、同样 403 |

- 两分支的 `acceptance-fixes` / `npc-p0` 测试文件自基线以来无改动。
- 直接证据：全量跑完后 seed 任务 `task#1` 状态为 `DECLINED`（npc-p0 请假审批联动所改），
  REG-1 依赖该任务为 `CONFIRMED`，导致 DM 查看订单 403。基线同样失败，确属既有顺序依赖，与本批改动无关。

### 8. 401/403 统一审计的实际写入与量级（受控抽样）

同一轮抽样前后对 `audit_log` 计数：

| 指标 | 数值 |
| --- | --- |
| 401 响应（探针 21 + 交叉 2） | 23 |
| `AUTH_REQUIRED` 新增 | 23（1 条/401，无重复） |
| 403 响应（探针 27 + 交叉 8 + 令牌隔离 1） | 36 |
| `ACCESS_DENIED` 新增 | 33 |
| 专项动作新增 | `AUDIT_LOG_ACCESS_DENIED` 2、`EXPORT_ACCESS_DENIED` 1 |
| 平台守卫专项动作新增 | `OPS_SCOPE_DENIED` 6、`OPS_PERMISSION_DENIED` 1 |
| 36 个 403 实际写入审计 | **43 条**（约 1.19 条/403；多出的 7 条为重复，见 P2-1） |

### 9. 不改页面、字段与响应信封

- `git diff 2a898b5 68d4f06 -- apps/store apps/mini packages/types packages/api-client` 为空。
- 唯一运行时代码改动为 `all-exceptions.filter.ts`，diff 仅涉及审计写入分支；
  `{ code, message, data, traceId }` 响应信封构造未变。
- 矩阵方法分布仅 `GET 171 / POST 185`。

### 10. 其他回归

- `npm run typecheck`：api / store / mini 全部通过。
- `npm run contracts:check`：26/26 通过，356 条路由与源码一致。
- `npm test -w @storyhouse/api`：30 suites / 238 tests 全部通过。

---

## 三、问题清单

### P2-1 平台域 403 被重复写审计（建议本迭代修）

- 现象：`PlatformScopeGuard` / `PlatformPermissionGuard` 已分别写 `OPS_SCOPE_DENIED` / `OPS_PERMISSION_DENIED`，
  统一异常过滤器又写一条 `ACCESS_DENIED`，同一 `trace_id` 出现两条记录。
- 复现：以 `shopManager` 调 `GET /api/ops/tickets`，查询
  `SELECT trace_id,action FROM audit_log WHERE trace_id=?` 得到两条。
  受控抽样中 4/10 交叉用例重复，403 审计量被放大到 1.19 条/次。
- 影响：审计查询/统计出现重复条目，量级口径失真；不影响“是否留痕”的 AC 判定。
- 建议：过滤器对已由守卫写专项动作的请求去重（按 trace_id + 已写标记），或守卫不再写、统一由过滤器写。

### P3-2 交付报告称覆盖 201，实际探针无 201

- 89 条探针期望分布为 `200×39 / 401×21 / 403×27 / 422×2`，无 201。
- AC-B33-05 以“每模块 ≥3 端点且与矩阵一致”判定，仍通过；“状态覆盖 200/201”表述需修正。

### P3-3 幂等报告“同 addonId / refundId”表述与响应不符

- 加购/退款的响应体未返回 `addonId` / `refundId`（报告详情为空），实际断言依据是查库记录数=1。
- AC-B33-07“只留 1 条”成立，但“同 ID”不可由响应复核，建议修正表述或补断言。

### P3-4 环境版本差异（非代码问题）

- 本环境无 MySQL 8.0.40 可用包/镜像，验收使用 **8.0.28**；schema、migration、seed、e2e 均通过。
- 建议 CI 固定 8.0.40 再跑一次以消除版本变量。

### 观察项（不计数）

- 未登录 401 也写审计，匿名高频流量会放大 `audit_log`；交付报告已提示，建议网关限流或按路径采样。
- 支付回调缺签名返回 401 会被记为 `AUTH_REQUIRED`（语义上更接近验签失败），属轻微口径问题。

---

## 四、复现命令（干净环境）

```bash
# 0. 校验并克隆
sha256sum storyhouse-booking-b33b-68d4f06.bundle
git clone --single-branch --branch feature/v1.3-b3-3b <bundle> b33b-verify
cd b33b-verify && git rev-parse HEAD        # 68d4f06…
npm install

# 1. 建库（MySQL 8）
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD=*** \
bash db-v2/bootstrap.sh

# 2. 矩阵生成 + 门禁（生成后 git status 应为空）
npm run permissions:generate && git status --porcelain
npm run permissions:verify

# 3. 实跑抽样 / 幂等（运行账号 sh_app，清理账号用 owner）
DB_USERNAME=sh_app DB_PASSWORD=*** DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
  npm run permissions:sample
DB_USERNAME=sh_app DB_PASSWORD=*** DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
  npm run permissions:idempotency

# 4. 全量回归
DB_USERNAME=sh_app DB_PASSWORD=*** DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
  npm run test:e2e
```

负向门禁复现：分别删除矩阵一行、给任一控制器追加未登记的 `@Roles`、篡改矩阵守卫白名单常量、
给 seed 增加一条平台权限码，再执行 `npm run permissions:verify`，均应非 0 退出并输出对应差异。

---

## 五、证据文件

同目录 `evidence/`：

- `b33b-permission-sampling.json` / `.md`：本次 89 条抽样、交叉调用、令牌隔离原始结果
- `b33b-idempotency.json` / `.md`：本次 5 条幂等原始结果
- `permission-matrix.json` / `b3-3b-permission-matrix.md`：本次重新生成的矩阵产物
- `e2e-full.log`：当前分支 284/285 原始输出
- `e2e-baseline.log`：基线 275/276 原始输出
- `audit-before.txt` / `audit-after.txt`：401/403 审计量级测量前后计数
