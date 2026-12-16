# B3-3a 独立验收报告

> 验收对象：`feature/v1.3-b3-3a` @ `2a898b50eea2786cbf2debbbb08c2b7b1e54392c`
> 验收方式：从 bundle 独立克隆，只读验收；未修改交付代码、未合并、未推送。
> 验收时间：2026-12-17

## 一、结论

**GO（有条件，针对 AC-B33-01～03）**：三项 AC 的指定验收点全部通过，可合并。

**阻断项：无。** 但发现 1 个 P2 生成物规范问题，必须在 B3-3b 消费 OpenAPI 之前修复：

- `generated/openapi.json` 的路径参数使用 Express 写法 `:param`，不是 OpenAPI 3.0.3 要求的 `{param}`。Redocly 严格校验报 **212 errors**（211 条 `path-parameters-defined` + 1 条 `struct`），涉及 **191 条含路径参数的路由、211 处路径参数声明**。
- 若本轮门禁要求“生成物必须通过 OpenAPI 3.0.3 规范校验”，则结论应改判为 **NO-GO**；按当前 AC 文本（生成物 = 源、可解析、可 tsc、手改被拒）判定为 GO。

另有 1 个 P3：`POST /api/reports/weekly/push` 的匿名内联 `@Body` 未登记，且现有扫描器对“内联 Body”存在盲区。

## 二、交付物与环境

| 项 | 结果 |
| --- | --- |
| Bundle SHA256 | `be42b0d25f43fbb975ece17b8e0a785c39bd3be041a721637e82a2978db2fadb`，与给定值一致 |
| 克隆后 HEAD | `2a898b50eea2786cbf2debbbb08c2b7b1e54392c` |
| 分支 | `feature/v1.3-b3-3a` |
| 基线 | `1652969f6bf4aacdbbb9f2f2d7012e1277192449`（`feature/v1.3-b3-2c`） |
| Node / npm | v22.23.4 / 10.9.9 |
| 数据库 | MySQL 8.4.13 LTS（本机启动；schema 文档目标为 8.0.43，8.4 LTS 兼容） |
| 安装 | `npm ci` 成功，1320 packages |

证据：[scope-and-bundle.txt](evidence/scope-and-bundle.txt)

## 三、变更面核对（AC-B33-03 的前置）

```bash
git diff --shortstat 1652969..2a898b5
# 48 files changed, 56251 insertions(+)

git diff --name-only 1652969..2a898b5 -- apps/ | wc -l      # 0
git diff --name-only 1652969..2a898b5 -- README.md | wc -l  # 0
```

`packages/contracts/` 之外仅 3 个文件：`docs/b3-3a-endpoint-coverage.md`、`package.json`、`package-lock.json`。  
lockfile 为纯新增 20 行（`zod` + `@storyhouse/contracts` workspace 链接），无删除行，不改变既有依赖版本。

**结论：`apps/` 与根 `README.md` 零改动；页面源码与基线逐字节一致，页面行为不存在由本提交引入的变化。**

## 四、端点登记双向一致（AC-B33-02）

### 4.1 独立扫描方法

不使用交付方的 `scan-routes.mjs`，另写 TypeScript Compiler API 扫描器，直接解析 `apps/api/src/**/*.controller.ts` 的 AST：

- 读取 `@Controller(...)` 的字符串/数组路径；
- 读取 `@Get/@Post/...` 处理函数与路径；
- 展开 `/api` 全局前缀；
- 统计处理函数数、展开路由数、命名空间分布、重复路由。

### 4.2 结果

| 指标 | 独立扫描 | 契约登记 | 差异 |
| --- | --- | --- | --- |
| 控制器文件 | 50 | — | — |
| 端点（处理函数） | **260** | **260** | 0 |
| 展开路由（方法 + 路径） | **356** | **356** | 0 |
| 源码有、契约无 | 0 | — | 0 |
| 契约有、源码无 | — | 0 | 0 |
| 重复路由 | 0 | 0 | — |
| 非字面量路径（无法静态解析） | 0 | — | — |

按命名空间独立核对：

| 命名空间 | 路由数 |
| --- | --- |
| `/api/store/*` | **118** |
| `/api/mini/*` | **50** |
| `/api/staff/*` | **36** |
| `/api/ops/*` | **33** |
| 其他（历史无前缀，如 `/api/orders`） | 119 |
| 合计 | **356** |

`/api/ops`、`/api/store`、`/api/mini`、`/api/staff` 均与交付报告一致。

证据：[independent-scan.json](evidence/independent-scan.json)、[contracts-check.log](evidence/contracts-check.log)

## 五、98 类 `@Body` DTO 覆盖

独立 AST 扫描结果：

- `@Body` 参数出现 **108** 次；
- 去重后 **99** 个类型文本，其中 **98 个为具名 DTO 类**，1 个为匿名对象类型；
- 98 个具名类 **全部**能在 `packages/contracts/dist/schemas/bodies.js` 中找到 `<Type>Schema`，缺失 **0**；
- 契约中登记了请求体的端点 **107** 个，与“107 个按处理函数去重的具名 Body 使用”一致。

抽查字段质量（非空壳 schema）：

- `CreateOrderDtoSchema` 与 `apps/api/src/modules/orders/dto/order.dto.ts` 的 `slotId/mode/seats/contactName/contactPhone/channel/shareNo` 及约束一致；
- `AcceptTaskDtoSchema.confirmConflict?: boolean` 与源 DTO 一致；
- `AddAddonDtoSchema` 的 `skuId` 正则、`qty` 1–20、`collectMode` 枚举与源一致。

**边界（P3）**：`apps/api/src/modules/reports/weekly-report.controller.ts:28` 的 `push` 使用匿名内联类型：

```ts
push(
  @CurrentUser() user: AuthUser,
  @Body() body: { shopId?: string; weekStart?: string },
  @Query('shopId') queryShopId?: string,
)
```

契约中该端点登记为 `request.body: null`。交付方扫描器把该内联类型解析为 `bodyType = ''`（falsy），因此 `verify` 的“请求体存在性”比对不会报错。  
这不影响“98 类具名 DTO 全覆盖”的结论，但意味着“全部请求体已登记”并不成立，且内联 Body 的字段漂移不会被当前门禁捕获。

## 六、生成物：可解析、可 tsc、与源一致（AC-B33-01）

### 6.1 `generated/openapi.json`

- `JSON.parse` 成功；
- OpenAPI `3.0.3`，`paths` 330 个，操作 **356** 个；
- `operationId` 356 个且全部唯一；
- `$ref` 1827 处、98 个唯一引用、无法解析 **0**；
- `components.schemas` 113 个。

### 6.2 `generated/types.ts`

- 2594 行；
- 无运行时依赖（仅类型声明）；
- 独立执行严格 tsc 通过：

```bash
./node_modules/.bin/tsc --noEmit --strict --skipLibCheck \
  --target ES2022 --module ESNext --moduleResolution Bundler \
  packages/contracts/generated/types.ts
# exit 0
```

### 6.3 生成物 = 源

```bash
npm run contracts:generate
git status --porcelain
# 空输出
```

重新生成后工作区无差异，说明入库生成物与 `src/` 登记源逐字一致。

## 七、`contracts:check` 一键门禁与负向能力

### 7.1 正向

```bash
npm run contracts:check
# 契约校验通过：
#   ✓ 登记端点 260 个 / 展开路由 356 条 / 源码扫描 356 条
#   ✓ 请求体 DTO 98 类全部有 schema
# tests 14 / pass 14 / fail 0
# exit 0
```

### 7.2 负向 1：未登记端点

在独立克隆中临时新增 `ProbeUnregisteredController`，提供 `GET /api/store/orders/probe-unregistered`：

```text
✗ 未登记端点（源码有、契约无）（1）
    - GET /api/store/orders/probe-unregistered
verify exit=1
```

验证后已删除探针文件，`git status` 为空。证据：[neg-unregistered.log](evidence/neg-unregistered.log)

### 7.3 负向 2：手改 `openapi.json`

手工把 `/api/store/orders` 的 200 描述改为“手工改过的描述”：

```text
✗ 生成物与源不一致（1）
    - openapi.paths./api/store/orders.get.responses.200.description：
      期望 "成功"，实际 "手工改过的描述"
verify exit=1
```

随后 `git checkout` 复原。证据：[neg-handedit-openapi.log](evidence/neg-handedit-openapi.log)

### 7.4 负向 3：手改 `types.ts`

把 `AcceptTaskDto.confirmConflict` 从 `boolean` 改为 `string`：

```text
✗ 生成物与源不一致（1）
    - generated/types.ts:8：期望 "  confirmConflict?: boolean;"，实际 "  confirmConflict?: string;"
verify exit=1
```

随后复原。证据：[neg-handedit-types.log](evidence/neg-handedit-types.log)

## 八、回归：typecheck、单测、e2e

| 项 | 命令 | 结果 |
| --- | --- | --- |
| typecheck（api/store/mini） | `npm run typecheck` | 通过（exit 0） |
| API 单测 | `npm test -w @storyhouse/api` | 30 suites / **238 tests** 全通过 |
| store 单测 | `npm test -w @storyhouse/store` | 7 files / **23 tests** 全通过 |
| mini 单测 | `npm test -w @storyhouse/mini` | 5 files / **42 tests** 全通过 |
| 全量 e2e | `npm run test:e2e -w @storyhouse/api` | 31 suites / **276 tests** 全通过（fresh DB） |

证据：[typecheck.log](evidence/typecheck.log)、[unit-tests.log](evidence/unit-tests.log)、[e2e-fresh-db-276.log](evidence/e2e-fresh-db-276.log)

### e2e 前置条件说明（重要）

276 通过是在**全新初始化的库**上复现的：

```bash
mysql -h127.0.0.1 -uadmin -padmin -e "DROP DATABASE IF EXISTS storyhouse;"
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
DB_ADMIN_USERNAME=admin DB_ADMIN_PASSWORD=admin \
APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD=storyhouse ALLOW_DEMO_SEED=1 \
bash db-v2/bootstrap.sh
```

在同一库上**不重新 seed 直接跑第二遍**时，结果是 **275/276**，失败项：

```text
FAIL test/acceptance-fixes.e2e-spec.ts
● 验收修复回归 (e2e) › REG-1 玩家订单列表/详情可见金额，门店执行角色不可见
  expected 200 "OK", got 403 "Forbidden"
```

原因：上一轮 e2e 把 `task.id=1`（DM 阿杰 / staff 1 / user 3）置为 `DECLINED`，`assertOrderAccess` 对受限员工只允许查看“未 DECLINED 任务关联场次”的订单，于是 DM 查看种子订单返回 403。  
这是**既有 e2e 用例的数据隔离问题**，与本分支无关：本分支 `apps/` 零改动；重新 bootstrap 后 276 全通过。交付报告未注明“必须 fresh DB”，建议补进复现说明。

## 九、发现的问题

### P2-1（需在 B3-3b 前修复）OpenAPI 路径模板不符合 3.0.3

**现象**：`generated/openapi.json` 的路径键使用 `:param`，例如：

```json
"/api/ai/materials/:assetNo/review"
```

而 OpenAPI 3.0.3 要求 `/api/ai/materials/{assetNo}/review`。同时该操作声明了 `parameters: [{ name: "assetNo", in: "path" }]`，严格校验器会认为该参数“未在路径中使用”。

**证据**：

```bash
redocly lint packages/contracts/generated/openapi.json --max-problems 1000 --format=json
# 212 errors / 46 warnings
# 211 × path-parameters-defined
#   1 × struct（components.schemas.OrderDetail.properties.slot: nullable=true 但未定义 type）
# 警告：info-license 1、tag-description 27、operation-4xx-response 3、no-unused-components 15
```

受影响的路径参数路由 191 条、路径参数声明 211 处；所有含 `:id/:slotId/:orderId/...` 的路径都无法被 Swagger UI、代码生成器等标准工具正确消费。  
宽松校验器 `@apidevtools/swagger-cli validate` 会返回 valid，因此仅靠“JSON 可解析”无法发现该问题。

**复现**：

```bash
npm --prefix /tmp/redocly install @redocly/cli@1.34.2
/tmp/redocly/node_modules/.bin/redocly lint \
  packages/contracts/generated/openapi.json --max-problems 1000
```

**建议**：生成 OpenAPI 时把 `:param` 转成 `{param}`（仅改生成器，不改登记源），并在 CI 增加 OpenAPI 规范校验；同时修复 `nullable` 无 `type` 的 schema 生成。

证据：[openapi-redocly-lint.log](evidence/openapi-redocly-lint.log)

### P3-1 匿名内联 `@Body` 未登记且门禁不可见

- 位置：`apps/api/src/modules/reports/weekly-report.controller.ts:28`
- 现状：契约 `request.body: null`；扫描器 `bodyType=''`，`verify` 不报错。
- 影响：该端点请求体字段不在契约/生成类型中；后续改动不会被“请求体存在性”检查捕获。
- 建议：把该内联结构提成具名 DTO 并登记 schema，或让扫描器支持匿名对象类型。

### 非问题说明

- 240/260 响应仍为 JSON 对象占位、仅 20 个结构化：与“第一刀只登记、不猜字段”的交付边界一致，不作为缺陷。
- 错误码为登记口径（401/403/404/400/409/422/429/500 的推导规则），非逐端点真实抛出集合：交付报告已声明留待后续，不作为本刀缺陷。
- 权限矩阵、版本门禁不在本刀范围。

## 十、AC 对照

| AC | 结论 | 证据 |
| --- | --- | --- |
| AC-B33-01 契约单一来源；手改生成物被拒并给差异字段 | 达成 | 生成物 = 源（generate 后零 diff）；手改 openapi/types 均 exit 1 并给出字段/行号 |
| AC-B33-02 全部现网端点登记；未登记端点 CI 失败并列出 | 达成 | 独立 AST 扫描 260/356 与登记 260/356 双向 0 差异；探针端点被列出 |
| AC-B33-03 冻结不改行为 | 达成 | `apps/` 与根 README 零改动；typecheck、单测 303、e2e 276 通过 |

## 十一、未覆盖/环境限制

- 未在真实 MySQL 8.0.43 上跑 e2e，使用 MySQL 8.4.13 LTS；schema 与迁移均成功，276 用例通过。
- “7 个模块逐页 UI 回归”未做人工逐页点检；因 `apps/` 零改动，页面行为由源码一致性保证，e2e 与 typecheck 作为补充证据。
- 未验证 OpenAPI 生成客户端/网关的实际消费行为；P2-1 已给出静态规范证据。
- 未验证错误码在运行时的真实抛出集合（交付报告已声明不在本刀范围）。

## 十二、关键复现命令汇总

```bash
# 1. 独立克隆
git clone -b feature/v1.3-b3-3a \
  /trae/shared/agv2_f6f2c4dbd5bbafc48a3ed52a18170383e5bb814d/b3-3a-handoff/storyhouse-booking-b33a-2a898b5.bundle \
  /tmp/b33a
cd /tmp/b33a && npm ci

# 2. 契约门禁
npm run contracts:check

# 3. 生成物确定性
npm run contracts:generate && git status --porcelain

# 4. 回归
npm run typecheck
npm test
# fresh DB 后：
npm run test:e2e -w @storyhouse/api

# 5. 负向验证（临时改动后必须复原）
#    新增未登记控制器 → npm run contracts:verify
#    手改 generated/openapi.json → npm run contracts:verify
#    手改 generated/types.ts → npm run contracts:verify
```
