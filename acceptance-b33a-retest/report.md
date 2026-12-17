# B3-3a 修复复测报告（P2 / P3）

> 复测对象：`feature/v1.3-b3-3a` @ `fa20333c715d709c9506c74bd3cc51893bd02dd2`
> 上一轮：`2a898b5`（GO，附 P2/P3）
> 复测方式：从新 bundle 独立克隆；只读验收，未修改交付代码、未合并、未推送。
> 复测时间：2026-12-17

## 一、结论

**GO**。上一轮 P2（OpenAPI 路径模板、nullable、未使用组件）已修复；P3（匿名内联 Body 未登记）已登记并具备字段集合级校验。全量 e2e 在本机 MySQL 上复现 **276/276 通过**。

**非阻断遗留 P3**：内联 Body 的校验目前只比对字段名，不比对字段类型/可选性。把源内联 Body 的 `shopId?: string` 改成 `shopId?: number` 或 `shopId: string`，`verify` 仍通过。建议后续补上类型/可选性比对，避免内联 Body 契约静默漂移。

## 二、交付物与变更面

| 项 | 结果 |
| --- | --- |
| Bundle SHA256 | `5d3e50d74592eebd4a6bed1f4966910c59683656f49df3f4b2f1260b861a960e`，与给定值一致 |
| 克隆 HEAD | `fa20333c715d709c9506c74bd3cc51893bd02dd2` |
| 父提交 | `2a898b5` |
| 分支 | `feature/v1.3-b3-3a` |
| 修复提交规模 | 15 文件，+2436 / −2761（主要是生成物重写） |
| 整分支规模 | 49 文件，+55926 / −0 |
| `apps/` 改动（vs `2a898b5` / vs 基线） | **0** / **0** |
| 根 `README.md` 改动（vs `2a898b5` / vs 基线） | **0** / **0** |

`packages/contracts/` 之外仍只有 `docs/b3-3a-endpoint-coverage.md`、`package.json`、`package-lock.json`。

证据：[scope-and-bundle.txt](evidence/scope-and-bundle.txt)

## 三、P2 复测：OpenAPI 路径参数

### 3.1 路径模板

独立解析 `generated/openapi.json`：

| 指标 | 结果 |
| --- | --- |
| paths 总数 | 330 |
| 含 `:param` 的 path | **0** |
| 含 `{param}` 的 path | 191 |
| `in:path` 参数声明 | 211 |
| 声明参数未出现在模板 | **0** |
| 模板参数未声明 | **0** |

抽样：

```text
/api/ai/materials/{assetNo}/review
/api/checklists/{slotId}
/api/checklists/{slotId}/complete
/api/finance/reconcile-runs/diffs/{id}/resolve
```

证据：[openapi-path-check.txt](evidence/openapi-path-check.txt)

### 3.2 Redocly

```bash
npm run contracts:check
# 契约校验通过：
#   ✓ 登记端点 260 个 / 展开路由 356 条 / 源码扫描 356 条
#   ✓ 请求体 DTO 98 类全部有 schema
# Woohoo! Your API description is valid.
# You have 5 warnings.
# tests 18 / pass 18 / fail 0
# exit 0
```

Redocly JSON 结果：**0 error / 5 warning**，5 条全部为 `no-ambiguous-paths`，与交付说明一致：

- `/api/ops/themes/reviews/{reviewId}` 与 `/api/ops/themes/{themeId}/take-down`
- `/api/staff/shifts/tasks/{id}` 与 `/api/staff/shifts/{id}/{approve|cancel|reject|respond}`（4 条）

属现网路由本身的静态段/参数段同层歧义，第一刀不改路由，保留 warning 合理。

### 3.3 nullable 与未使用组件

- 全文档 `nullable: true` 但没有 `type` 的节点：**0**；
- `components.schemas` 99 个，未被引用的组件：**0**；
- `$ref` 1829 处 / 99 个唯一引用 / 无法解析 **0**。

`OrderDetail.slot` 由 `z.unknown().nullable()` 生成，修复后 OpenAPI 为 `{}`、TS 为 `unknown`；`unknown` 本身包含 null，语义未收紧，属于合法且等价的处理。

## 四、P3 复测：周报推送内联 Body

### 4.1 登记结果

源：`apps/api/src/modules/reports/weekly-report.controller.ts:26-36`

```ts
@Post('push')
@Roles(Role.SHOP_MANAGER)
@HttpCode(HttpStatus.OK)
push(
  @CurrentUser() user: AuthUser,
  @Body() body: { shopId?: string; weekStart?: string },
  @Query('shopId') queryShopId?: string,
)
```

契约：

- 路径：`/api/reports/weekly/push`、`/api/store/reports/weekly/push`
- 方法：`POST`
- query：`shopId`
- body：`shopId`、`weekStart`
- 生成 OpenAPI：两个 path 均有 `query:shopId` 与 `requestBody.$ref = WeeklyPushBody`
- 生成 TS：`WeeklyPushBody { shopId?: string; weekStart?: string }`

证据：[weekly-push-contract.txt](evidence/weekly-push-contract.txt)

### 4.2 字段漂移负向实测

| 场景 | 结果 |
| --- | --- |
| 源内联 Body 新增 `reason?: string` | `verify` exit 1，列出 `内联请求体字段未登记 reason`（两个 path 各一条） |
| 源内联 Body 删除 `weekStart` | `verify` exit 1，列出 `登记了内联请求体没有的字段 weekStart` |
| 源内联 Body 类型 `shopId?: string` → `shopId?: number` | **未捕获**，`verify` exit 0 |
| 源内联 Body 可选性 `shopId?: string` → `shopId: string` | **未捕获**，`verify` exit 0 |

结论：**字段集合漂移已能拦截；字段类型/可选性漂移尚未拦截**。代码中 `bodyShape` 已采集 `type` 与 `optional`（`scripts/scan-routes.mjs`），但 `src/audit.ts` 只比较 `name`，建议补齐。

证据：[neg-body-add-field.log](evidence/neg-body-add-field.log)、[neg-body-remove-field.log](evidence/neg-body-remove-field.log)、[neg-body-type-change-NOT-caught.log](evidence/neg-body-type-change-NOT-caught.log)、[neg-body-optional-change-NOT-caught.log](evidence/neg-body-optional-change-NOT-caught.log)

## 五、既有门禁回归

| 场景 | 结果 |
| --- | --- |
| 未登记端点探针 `GET /api/store/orders/probe-unregistered` | `verify` exit 1，列出该端点 |
| 手改 `generated/openapi.json` 的 200 描述 | `verify` exit 1，给出 `openapi.paths./api/store/orders.get.responses.200.description` 差异 |
| `contracts:generate` 后工作区 | `git status --porcelain` 为空，生成物 = 源 |
| `generated/types.ts` 严格 tsc | exit 0 |

证据：[neg-unregistered.log](evidence/neg-unregistered.log)、[neg-handedit-openapi.log](evidence/neg-handedit-openapi.log)、[contracts-check.log](evidence/contracts-check.log)

## 六、回归测试

| 项 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过（api/store/mini，exit 0） |
| `npm test` | API 238 / store 23 / mini 42，全通过 |
| `npm run test:e2e -w @storyhouse/api` | **276 / 276 通过**（第 2 次全量运行，exit 0） |

### e2e 运行说明

- 环境：MySQL 8.4.13 LTS，`db-v2/bootstrap.sh` 全新初始化 + seed。
- 第 1 次全量运行：275/276，失败 `acceptance-fixes.e2e-spec.ts › REG-1`，DM 查看种子订单返回 403；失败前 `task.id=1` 已被其他套件置为 `DECLINED`。
- 第 2 次全量运行：276/276，exit 0。
- 这是既有 e2e 套件对种子任务状态的顺序/数据依赖（`b2-1`、`npc-gap` 会临时 park/restore 种子任务），与本分支无关：`apps/` 与 `apps/api/test` 相对基线零改动。

证据：[e2e-276-pass.log](evidence/e2e-276-pass.log)、[e2e-run1-275-flake.log](evidence/e2e-run1-275-flake.log)、[typecheck.log](evidence/typecheck.log)、[unit-tests.log](evidence/unit-tests.log)

## 七、上一轮问题闭环

| 编号 | 上一轮问题 | 本轮结论 |
| --- | --- | --- |
| P2-1 | OpenAPI 使用 `:param`，Redocly 212 errors | **已修复**：0 个 `:param`，191 个 `{param}`，Redocly 0 error / 5 ambiguous warnings |
| P2-2 | `OrderDetail.slot` nullable 无 type | **已修复**：全文档 0 个无 type 的 nullable |
| P2-3 | 未使用组件警告 | **已修复**：99 个组件全部被引用，Redocly 无 `no-unused-components` |
| P3-1 | 周报推送内联 Body 未登记 | **主体已修复**：已登记 body/query，字段集合漂移可拦截；类型/可选性比对仍缺失 |

## 八、复现命令

```bash
git clone -b feature/v1.3-b3-3a \
  /trae/shared/agv2_f6f2c4dbd5bbafc48a3ed52a18170383e5bb814d/b3-3a-handoff/storyhouse-booking-b33a-fa20333.bundle \
  /tmp/b33a2
cd /tmp/b33a2 && npm ci

npm run contracts:check          # verify + redocly + 18 tests
npm run contracts:generate && git status --porcelain
npm run typecheck
npm test

# e2e（需 MySQL 8.4）
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
DB_ADMIN_USERNAME=admin DB_ADMIN_PASSWORD=admin \
APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD=storyhouse ALLOW_DEMO_SEED=1 \
bash db-v2/bootstrap.sh

DB_USERNAME=sh_app DB_PASSWORD=storyhouse \
DB_ADMIN_USERNAME=admin DB_ADMIN_PASSWORD=admin \
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
npm run test:e2e -w @storyhouse/api
```

## 九、未覆盖

- 内联 Body 的字段类型/可选性漂移（见第四节，已实测未捕获）。
- OpenAPI 下游代码生成器/Swagger UI 的实际消费；本轮已用 Redocly 结构校验替代。
- 7 个模块逐页 UI 人工回归；`apps/` 零改动，页面源码与基线一致。
