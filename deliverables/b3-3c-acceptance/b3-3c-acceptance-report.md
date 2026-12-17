# B3-3c 客户端版本门禁与只读降级 · 独立验收报告

| 项 | 值 |
| --- | --- |
| 结论 | **GO（建议放行）**：B3-3c 功能验收项全部通过；无阻断缺陷。附 2 项 P2「测试卫生」风险，均非本批产品功能引入 |
| 交付分支 / 提交 | `feature/v1.3-b3-3c` @ `666a92a`（实现提交 `c775f5a`），基线 `68d4f06` |
| Bundle SHA256 | 实测 `00145df357cf90b95a24cc66734501cfa4cdf1763b623a470cf063740de4d82c`，与交付声明一致 |
| 独立环境 | 独立克隆 `/workspace/b33c-verify/repo`（分支 `verify-b33c`，工作区干净）；真实 MySQL **8.4.5**（非内存替身）；Node `v22.23.4`；Asia/Shanghai |
| 验收方式 | 只读验收：未改交付代码、未合并、未推送；仅本机建库/造数与临时脚本 |

> 开发沙箱使用内存 `DatabaseService` 替身，本报告全部关键断言均在真实 MySQL + 真实 HTTP 服务上复测。

---

## 一、重点验收项结论

| 验收点 | 结论 | 关键证据 |
| --- | --- | --- |
| 小程序构建期写入版本号 | 通过 | 默认构建产物 `n="1.3.0"`；`VITE_MINI_CLIENT_VERSION=1.3.7` 覆盖后为 `n="1.3.7"`；产物无未替换的 `__MINI_CLIENT_VERSION__`；`app.json` 含 `pages/upgrade/index` |
| 低版本首个请求前拦截并进更新页 | 通过 | H5 低版本（1.2.9）启动仅发出 `GET /api/mini/client-config`，随即 `#/pages/upgrade/index?platform=mini&current=1.2.9&min=1.3.0`；服务端拦截下单后订单数不变 |
| 更新页 320/375 无横向溢出、按钮 ≥44px | 通过 | 320：`scrollWidth=320`，按钮 `238×48px`；375：`scrollWidth=375`，按钮 `293×48px` |
| 只读模式 GET 放行、写操作 403/40302 且有原因 | 通过 | 订单列表/详情、关注、运营位 GET 均 200；下单/支付/核销/授权 POST 均 `403 + 40302`，提示含「灰度只读模式…下单/支付/核销」 |
| 员工分包低版本 403/40301、无只读降级 | 通过 | 只读开关开启时，非白名单员工 `GET /api/staff/tasks` 仍 `403 + 40301` |
| 白名单仅内部账号、每次使用写审计、审计失败不放行 | 通过 | 内部账号连续两次写请求审计行 +1/+1；仅手机号在名单的纯玩家仍 40302；撤销审计 INSERT 后请求 500 且订单数不变 |
| 门店端 1440 无布局变化且 `apps/store` 零改动 | 通过 | `git diff 68d4f06 666a92a -- apps/store` = 0 文件；1440×900 `scrollWidth=1440`，登录页正常渲染 |
| 契约 261 端点 / 357 路由 / 矩阵 357×10 | 通过 | `contracts:verify` 261/357/357，DTO 98；`contracts:test` 26/26；`permissions:verify` 357×10=3570、27 模块 |
| 按模块回滚后契约与矩阵仍通过 | 通过 | 回滚到基线 `68d4f06`：契约 260/356、矩阵 356×10=3560、契约测试 26/26 全通过 |
| 真实 MySQL 全量 e2e | 通过（附说明） | 交付提交干净库重跑：35 套件 / 300 用例全通过；新增 2 套件 15 用例全通过。首跑 299/300 的单点失败已在基线同点复现，判定为既有用例顺序耦合，非本批回归 |

---

## 二、AC-B33-08：版本门禁

### 2.1 构建期版本号

- `apps/mini/vite.config.ts` 通过 `define.__MINI_CLIENT_VERSION__` 注入，默认取 `apps/mini/package.json` 的 `1.3.0`。
- 实测微信小程序构建产物 `utils/client-version.js`：`n="1.3.0"`；以 `VITE_MINI_CLIENT_VERSION=1.3.7` 重建后为 `n="1.3.7"`。
- 产物中检索 `__MINI_CLIENT_VERSION__` 为 0 处（已被构建期替换），`app.json` 已注册 `pages/upgrade/index`。

### 2.2 首个业务请求前校验

- 客户端 `App.vue onLaunch` 调用 `ensureClientGate`，`utils/api.ts` / `utils/staff-api.ts` 的 transport 在发业务请求前 `await` 同一次探测（并发共享 Promise）。
- 端到端实测（H5 同构构建 1.2.9 + 真实 API `MINI_MIN_SUPPORTED_VERSION=1.3.0`）：
  - 网络请求序列仅：`GET /api/mini/client-config`；
  - 页面 hash 自动变为 `#/pages/upgrade/index?platform=mini&current=1.2.9&min=1.3.0`；
  - 页面显示「需要更新小程序 / v1.2.9 → v1.3.0 / 三步升级指引」。
- 服务端拦截发生在业务写库前：`POST /api/orders` 被 403 后 `booking_order` 计数 `19 → 19`。

### 2.3 门禁判定（真实 HTTP + MySQL）

| 场景 | 结果 |
| --- | --- |
| 探测低版本玩家端 | `200`，`blocked=true`、`minSupportedVersion=1.3.0`、升级指引完整 |
| 玩家低版本 GET 浏览 / 查订单（只读关闭） | `403 / 40301`，提示含最低版本与升级步骤 |
| 玩家缺版本头 | `403 / 40301`，`clientVersion=0.0.0`（未知版本按最低处理） |
| 员工分包低版本 | `403 / 40301`，`platform=staff`，无只读降级 |
| 登录 `/api/mini/auth/login` 低版本 | `201`，被豁免 |
| 支付回调 `/api/payments/callback` 低版本 | `400` 参数校验（未返回 40301，证明豁免生效） |
| 门店端旧令牌（无 `scope`）访问 `/api/orders` | `403 / 40300` 业务规则，非门禁（证明未误伤） |
| `MINI_MIN_SUPPORTED_VERSION=` 空值 | `gateEnabled=false`，低版本 GET `200`、POST 进入参数校验（开关可即时关闭） |

---

## 三、AC-B33-09：灰度只读降级

配置：`MINI_MIN_SUPPORTED_VERSION=1.3.0`、`MINI_READONLY_MODE=true`、白名单 `13800000003`。

| 场景 | 结果 |
| --- | --- |
| 探测低版本玩家端 | `readOnly=true`、`blocked=false`，`readOnlyReason` 含「灰度只读模式…下单/支付/核销请升级」 |
| GET 订单列表 | `200`，返回本人订单列表 |
| GET 订单详情 | `200`，金额/支付/场次完整 |
| GET 关注列表 | `200`（`{list:[],total:0}`） |
| GET 运营位 | `200` |
| POST 下单 `/api/orders` | `403 / 40302`，提示含「灰度只读模式…下单/支付/核销」；订单数不变 |
| POST 核销 `/api/orders/1/checkin` | `403 / 40302` |
| POST 支付 `/api/payments/prepay` | `403 / 40302` |
| POST 授权 `/api/mini/consents` | `403 / 40302` |
| 员工分包 GET（只读开关开启，非白名单员工） | `403 / 40301`，无只读降级 |

---

## 四、白名单与审计（AC-B33-08）

- 内部账号判定：`scope=staff/platform`，或玩家手机号命中 `staff` 表 `ACTIVE` 档案；纯玩家即使手机号在名单也不生效。
- 实测（真实 MySQL）：
  - 内部账号（玩家令牌 + 在职员工手机号 `13800000003`）连续两次 `POST /api/orders`：均越过门禁进入 DTO 校验（`400`），审计行数 `1 → 2 → 3`，**每次 +1**；
  - 仅手机号在名单的纯玩家 `13900000001`：`403 / 40302`，审计不增加；
  - 带内部账号令牌的探测请求：`whitelisted=true`，审计再 +1；
  - 审计明细：`actor_id=7`、`app_source=MINI`、`action=CLIENT_VERSION_WHITELIST`、`object_type=client_version_gate`、原因含「客户端 1.2.9 低于最低版本 1.3.0」。
- **审计失败 fail-closed**：撤销 `sh_app` 对 `audit_log` 的 INSERT 后，内部账号写请求返回 `500`，订单数 `19 → 19`（未放行、未落业务）；恢复授权后同一请求恢复 `200`。

---

## 五、AC-B33-10：视口、门店端与回滚

### 5.1 强制更新页（H5 同构构建 + Chromium 实测）

| 视口 | `document.scrollWidth` | 横向溢出 | 按钮尺寸 | 版本展示 |
| --- | --- | --- | --- | --- |
| 320×760 | 320 | 否 | 238×48px（两个按钮均 48px 高） | v1.2.9 → v1.3.0 |
| 375×812 | 375 | 否 | 293×48px（两个按钮均 48px 高） | v1.2.9 → v1.3.0 |

截图：[upgrade-320.png](screenshots/upgrade-320.png)、[upgrade-375.png](screenshots/upgrade-375.png)、[gate-nav-375.png](screenshots/gate-nav-375.png)。

### 5.2 门店端

- `git diff --name-only 68d4f06 666a92a -- apps/store` = **0 个文件**。
- 门店端构建通过（1935 modules），1440×900 登录首屏渲染正常：`innerWidth=1440`、`scrollWidth=1440`、无横向溢出。
- 截图：[store-1440.png](screenshots/store-1440.png)。

### 5.3 回滚（基线 `68d4f06` 独立 worktree）

| 项 | 交付提交 | 回滚基线 |
| --- | --- | --- |
| 契约 | 261 端点 / 357 路由 | 260 端点 / 356 路由 |
| 契约单测 | 26/26 | 26/26 |
| 权限矩阵 | 357×10=3570 | 356×10=3560 |
| 矩阵模块 | 27 | 27 |

回滚后契约与矩阵校验均通过，符合 AC-B33-10。

---

## 六、契约、矩阵、单元测试与回归

| 项 | 结果 | 证据 |
| --- | --- | --- |
| 契约校验 | 261 端点 / 357 路由 / 源码扫描 357；请求体 DTO 98 类 | [contracts-verify.log](evidence/contracts-verify.log) |
| 契约单测 | 26 passed / 0 failed | [contracts-tests.log](evidence/contracts-tests.log) |
| 权限矩阵 | 端点 357 / 身份 10 / 单元格 3570 / 模块 27，全覆盖 | [permissions-verify.log](evidence/permissions-verify.log) |
| API 单测 | 34 suites / 263 passed | [unit-api.log](evidence/unit-api.log) |
| 小程序单测 | 6 files / 45 passed | [unit-mini.log](evidence/unit-mini.log) |
| 门店端单测 | 7 files / 23 passed | [unit-store.log](evidence/unit-store.log) |
| API 全量 e2e（真实 MySQL） | 35 suites / **300 passed**；新增 b33c 两套件 8+7=15 全通过 | [e2e-delivery-summary.json](evidence/e2e-delivery-summary.json) |

### 6.1 全量 e2e 首跑单点失败说明（重要）

- 首跑结果：`299 passed / 1 failed`，失败为 `acceptance-fixes.e2e-spec.ts › REG-1`，DM 查看订单详情返回 `403 / 40300「只能查看本人任务相关场次的订单」`，**不是门禁 40301/40302**。
- 根因：该用例依赖 seed 任务处于 `CONFIRMED`，而既有套件会在运行中临时把 seed 任务置为 `DECLINED`；Jest 冷缓存下的套件顺序使该用例在其后执行。
- 归因验证：在**基线 `68d4f06`** 的独立 worktree、干净库上跑全量 e2e，得到同样失败（`284 passed / 1 failed`，同一文件同一行 112），证明为**既有用例顺序/数据耦合**，非 B3-3c 引入。
- 交付提交重跑（Jest 重新排序后）：**300/300 全通过**。新增 b33c 用例两次运行均 15/15 通过。
- 用例口径：基线实测既有 e2e 为 **285** 条（非 286），交付新增 15 条，合计 300 条。

---

## 七、问题清单（均不阻断本批放行）

| 编号 | 级别 | 问题 | 复现 | 建议 |
| --- | --- | --- | --- | --- |
| B33C-Q1 | P2（既有） | 全量 e2e 套件顺序/数据耦合：`acceptance-fixes REG-1` 依赖 seed 任务状态，冷缓存顺序下失败 | 干净库 bootstrap → 全量 `--runInBand` 首跑；基线 `68d4f06` 同点复现 | 测试内自行重置 seed 任务或在断言前固定数据；与 B3-3c 无关，单独立项 |
| B33C-Q2 | P2（本批引入） | b33c e2e 在模块顶层设置 `process.env.MINI_MIN_SUPPORTED_VERSION=9.9.9` / `MINI_READONLY_MODE=true`，`setup-env.ts` 与 `afterAll` 未恢复；`--runInBand` 下可能污染后续套件 | 见 `apps/api/test/b33c-client-gate.e2e-spec.ts:20-23`、`b33c-readonly.e2e-spec.ts:16-19`；本次运行未触发后续失败，但属顺序敏感风险 | 在 `beforeAll` 保存、`afterAll` 恢复这 3 个 `MINI_*` 变量，或改用每套件独立 env |
| B33C-Q3 | P3 | 审计写失败时返回 `500 / 50000「服务器开小差」`，虽满足「不放行」，但缺少可诊断原因 | 撤销 `audit_log` INSERT 后发起白名单请求（场景 B12） | 建议显式映射为 `403/503` 并提示「审计不可用，暂不放行」 |
| B33C-Q4 | P3 | 代码注释引用的 `docs/v1.3-b3-3c-client-gate.md` 不存在 | `apps/api/src/common/client-gate/client-version.ts:3` | 补文档或删除引用 |
| B33C-Q5 | P3 | 全新安装/未登录的内部账号低版本首次探测无令牌，会被直接送更新页（白名单需登录态才生效） | 清空 storage 后以低版本启动 | 作为已知边界写入发布说明；如需支持，先登录再探测或提供「内部账号登录」入口 |

---

## 八、未覆盖 / 限制（如实标注）

- 未在微信开发者工具/真机运行小程序分包；构建产物与 H5 同构行为已验证，真机安全区与微信 webview 差异未覆盖。
- 支付为 mock 通道，未接真实微信支付回调；登录为受控 mock code，未接 `code2session`。
- 门店端仅实测 1440 登录首屏渲染 + 源码零改动，未逐页做像素级视觉 diff。
- 员工端仅验证 API 门禁与 H5 同构请求头行为，未在真实员工分包真机走派单/打卡流程。
- 未做并发压测、未验证多实例下配置热更新（门禁配置为进程启动读取）。

---

## 九、复核命令（关键步骤）

```bash
# 1) 校验并独立克隆
sha256sum storyhouse-booking-b33c-666a92a.bundle
git init repo && cd repo
git fetch <bundle> 'refs/heads/feature/v1.3-b3-3c:refs/heads/feature/v1.3-b3-3c'
git checkout -b verify-b33c 666a92a

# 2) 真实 MySQL 8.4.5 + 从零建库（96 表 / 9 视图）
PATH=/path/mysql/bin:$PATH DB_HOST=127.0.0.1 DB_DATABASE=storyhouse \
  DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=root \
  APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD=storyhouse bash db-v2/bootstrap.sh

# 3) 全量 e2e（真实 MySQL，运行账号 sh_app，最小权限）
cd apps/api && DB_USERNAME=sh_app DB_PASSWORD=storyhouse \
  DB_ADMIN_USERNAME=storyhouse DB_ADMIN_PASSWORD=storyhouse TZ=Asia/Shanghai \
  npx jest --config test/jest-e2e.json --runInBand --json --outputFile=e2e.json

# 4) 契约 / 矩阵 / 单测
npm run contracts:verify && npm run contracts:test && npm run permissions:verify
npm test -w @storyhouse/api && npm test -w @storyhouse/mini && npm test -w @storyhouse/store

# 5) 构建期版本号
VITE_MINI_CLIENT_VERSION=1.3.7 npm run build:mp-weixin -w @storyhouse/mini

# 6) 回滚基线
git worktree add --detach /tmp/base 68d4f06 && cd /tmp/base
npm run contracts:verify && npm run permissions:verify
```

关键断言原始输出见 [evidence/](evidence/)：`scenario-a.log`（强门禁）、`scenario-b.log`（只读/白名单/审计 fail-closed）、`viewport-result.json`（320/375 量测 + 请求顺序）、`e2e-delivery-summary.json`、`e2e-baseline-summary.json`。

---

## 十、结论

**GO。** B3-3c 的版本门禁、只读降级、员工分包无降级、白名单与审计 fail-closed、更新页视口、门店端零改动、契约 261/357 与矩阵 357×10、按模块回滚等验收点，均已在真实 MySQL 与真实 HTTP 链路上独立复测通过；新增 15 条 e2e 全部通过，全量 300 条在稳定顺序下全绿。建议放行，并把 Q1/Q2 作为测试基础设施改进项排期，Q3～Q5 作为后续小修。
