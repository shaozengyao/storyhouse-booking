# B3-1c 玩家端运营位（AC-B31-10）独立验收报告

- 验收对象：`feature/v1.3-b3-1c @ 27625cbcc1a0f4ca6064b8a3fe940c7f59254d4c`
- 交付物：`storyhouse-booking-b31c-27625cb.bundle`
- 验收日期：2026-12-17
- 验收方式：独立克隆 + 全新库 + 只读验收（不改代码、不合并、不推送）

## 一、结论

**NO-GO**

阻断项 1 个：`SLOT` 运营位的同店 `linkThemeId` 补全实际永远返回 `null`，导致所有 `SLOT` 型运营位点击后不跳选场页，只提示「该活动暂未开放」。该行为与「SLOT 跳转 linkThemeId 仅同店补全」的验收要求直接冲突，且已用真实 API + H5 点击复现。

其余主流程（鉴权隔离、状态/时间过滤、三级作用域、排序、limit、首页/门店页数量、空态/加载/素材失败降级、跳转白名单）均通过。

## 二、基线与环境

| 项 | 结果 |
|---|---|
| bundle SHA256 | `07bbc526cb70d1b28e4f17cc32812d5b6d5d52233762007ea5d77d36c515e578`，与给定值一致 |
| 交付提交 | `27625cb`，`refs/remotes/origin/feature/v1.3-b3-1c` 指向同一提交 |
| 数据库 | MySQL 8.0.28，按 `db-v2/bootstrap.sh` 从零初始化 |
| 建库结果 | `base_table=95 view=9 total=104`，seed 成功（slots 15 / orders 2 / tasks 3） |
| e2e | 28 suites / **253 tests 全部通过**（含 `b31c-mini-banners.e2e-spec.ts`） |
| 类型检查 | `npm run typecheck`（api/store/mini）rc=0 |
| 小程序单测 | `npm test -w @storyhouse/mini`：42 tests 全部通过 |
| 工作区 | 验收克隆位于 `/tmp/b31c-work/repo`，`git status` 干净；未改交付代码 |

建库与测试命令：

```bash
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD=*** \
bash db-v2/bootstrap.sh

DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
DB_USERNAME=sh_app DB_PASSWORD=*** \
DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** \
npm run test:e2e
```

## 三、API 验收结果

独立脚本共 29 项断言：**27 通过，2 失败（同一根因）**。

| 验收点 | 结果 | 关键断言 |
|---|---|---|
| 匿名访问 | 通过 | `GET /api/mini/promo-banners` → **401** |
| 员工令牌 | 通过 | → **403 / code=40300** |
| 平台令牌 | 通过 | → **403 / code=40300** |
| 玩家令牌访问 `/api/ops/banners` | 通过 | → **403** |
| 仅 `PUBLISHED` + 时间窗内 | 通过 | 过期/未开始/`DRAFT`/`OFFLINE` 全部不可见 |
| PLATFORM 作用域 | 通过 | 三家测试门店均可见 |
| TENANT 作用域 | 通过 | 仅同租户门店可见；B 租户运营位不出现在 A 租户门店 |
| SHOP 作用域 | 通过 | 仅本店可见；A1 的 SHOP 位不出现在 A2 |
| 按 `sortNo` 升序 | 通过 | 实际返回 `[10,20,30,40,50,60,70,80]`，与期望完全一致 |
| `limit` 默认 3 | 通过 | `limit=3`，返回 3 条 |
| `limit` 最大 10 | 通过 | 造 12 条匹配数据，`limit=99` → `limit=10, len=10, total=12` |
| `limit` 下限 | 通过 | `limit=0` 收敛为 1（代码下限保护） |
| 位置参数 | 通过 | 省略默认 `MINI_HOME`；`MINI_SHOP` 正确；非法值 **422/42200** |
| 门店校验 | 通过 | 不存在门店、停用门店均 **404/40400** |
| 起始时间边界 | 通过 | `start_at=now` 立即可见 |
| **SLOT 同店补全** | **失败** | 同店场次仍返回 `linkThemeId: null` |
| SLOT 跨店不补全 | 通过 | 跨店场次返回 `null`（但同店正向用例失败） |
| 非 SLOT 不下发 `linkThemeId` | 通过 | `THEME` 类型为 `null` |

失败实测（seed 门店 1 / 场次 1，场次确属该店）：

```bash
INSERT INTO promo_banner (..., link_type, link_value, ...)
VALUES ('PLATFORM', ..., 'MINI_ACTIVITY', 'DBG-SLOT-1', ..., 'SLOT', '1', ...);

curl -s "http://127.0.0.1:3000/api/mini/promo-banners?shopId=1&position=MINI_ACTIVITY&limit=10" \
  -H "Authorization: Bearer <player-token>"
```

实际响应（节选）：

```json
{
  "title": "DBG-SLOT-1",
  "linkType": "SLOT",
  "linkValue": "1",
  "linkThemeId": null
}
```

期望：`linkThemeId: "1"`。

## 四、前端验收结果（H5 实测）

启动方式：`VITE_SINGLE_SHOP_ID=1 npm run dev:h5`，Chrome 157 无头 + CDP 驱动，真实请求本地 API。

| 验收点 | 结果 | 实测 |
|---|---|---|
| 首页最多 3 条 | 通过 | 库中 5 条 `MINI_HOME`，首页渲染 **3** 个 `.promo__item` |
| 门店页 1 条 | 通过 | 库中 3 条 `MINI_SHOP`，门店页渲染 **1** 个（`promo__item--single`） |
| 加载态 | 通过 | 暂停 `promo-banners` 请求时：骨架 **1**、卡片 **0**；放行后卡片 **3**、骨架 **0** |
| 空态 | 通过 | 删除门店位后：卡片 0、骨架 0、无空卡片容器，门店主内容正常 |
| 素材失败降级 | 通过 | 图片地址全部 404 时：`img.promo__img` 数量 **0**，标题与渐变底正常展示，无破图 |
| 白名单拒绝 `https://` | 通过 | 点击后 URL 不变，提示「该活动暂未开放」 |
| 白名单拒绝 `//` | 通过 | 点击后 URL 不变，提示「该活动暂未开放」 |
| 白名单拒绝 `javascript:` | 通过 | 点击后 URL 不变，提示「该活动暂未开放」 |
| 白名单放行站内页 | 通过 | `/pages/help/index` 点击后跳转 `#/pages/help/index` |
| **SLOT 同店跳转** | **失败** | 点击后 URL 不变，提示「该活动暂未开放」；截图见 `evidence/slot-click-toast.png` |
| ACTIVITY 仅提示不跳转 | 通过（已知边界） | 单测返回 `null`，不产生跳转 |
| 未登录不展示 | 通过（已知边界） | 服务端匿名 401；H5 在 mock 登录失败时按空态处理 |

## 五、缺陷清单

### B31C-01｜SLOT 运营位同店 `linkThemeId` 永远为空（严重：高 / P1，阻断）

- 位置：`apps/api/src/modules/mini/mini.service.ts`
  - `listPromoBanners()` 调用 `resolveSlotThemes(rows, shop.id)`
  - `resolveSlotThemes()` 内 `Number(slot.shopId) === shopId`
- 复现路径：
  1. 按 `db-v2/bootstrap.sh` 建库；
  2. 在门店 1 的 `MINI_ACTIVITY` 位插入 `link_type='SLOT', link_value='1'` 的 `PUBLISHED` 运营位（场次 1 属于门店 1）；
  3. 玩家令牌请求 `GET /api/mini/promo-banners?shopId=1&position=MINI_ACTIVITY&limit=10`；
  4. 实际 `linkThemeId=null`，期望 `linkThemeId="1"`；
  5. H5 点击该卡片不跳选场页，只提示「该活动暂未开放」。
- 根因（已实测）：
  - TypeORM MySQL 驱动默认 `bigNumberStrings: true`，`shop.id` 返回**字符串** `"1"`；
  - `resolveSlotThemes()` 形参声明为 `number`，内部用 `Number(slot.shopId) === shopId`，即 `number === string`，恒为 `false`；
  - 实测输出：`shop.id = "1" typeof = string`，`Number(slot.shopId) === shop.id -> false`。
- 影响：所有 `SLOT` 型运营位均无法跳转，前端 `resolveBannerRoute` 因 `linkThemeId` 为空返回 `null`。
- 修复建议（交开发，不在本次验收内实施）：
  - 调用处归一化：`resolveSlotThemes(rows, Number(shop.id))`；
  - 或比较处双方归一化：`Number(slot.shopId) === Number(shopId)`；
  - 补充 e2e：同店 SLOT 必须返回 `linkThemeId`，跨店 SLOT 必须为 `null`。

### B31C-02｜e2e 未覆盖 SLOT 正向路径（测试缺口：中 / P2）

`b31c-mini-banners.e2e-spec.ts` 的造数全部使用 `link_type='NONE'`，只断言了作用域/时间/排序/limit/鉴权，没有断言 `linkThemeId`。因此 **253/253 全绿不能证明“SLOT 同店补全”通过**。建议补同店正向与跨店反向两条 e2e。

## 六、已知边界与未覆盖说明

- `ACTIVITY` 类型仅提示不跳转：符合约定，未计缺陷。
- 未登录不展示：服务端匿名 401 已验证；H5 开发态 `ensureLogin()` 会按 mock `demo` 自动登录，这是既有全局 mock 行为，未计 B3-1c 缺陷。
- 本次未验证 B3-1b 的 `shop.ops_status='READY'` 玩家可见性过滤（不属 B3-1c 交付范围）。
- 前端实测为 Chromium 157 H5 构建，未在微信开发者工具/真机验证；DOM 数量、点击路由、降级行为已实测。
- 数据库使用 MySQL 8.0.28（Debian 13 无官方 MySQL 包），建库对象数与仓库 `verify-fresh-db.sh` 期望一致（95 表 + 9 视图）。

## 七、复核材料

- 失败截图：`acceptance-b31c/evidence/slot-click-toast.png`（SLOT 卡片点击后仍停留首页，底部提示「该活动暂未开放」）。
- API 断言原始输出：`acceptance-b31c/evidence/api-assertions.txt`（29 项，27 PASS / 2 FAIL）。
- 全量 e2e 日志：`acceptance-b31c/evidence/e2e-full.log`（28 suites / 253 tests passed）。
- 类型检查日志：`acceptance-b31c/evidence/typecheck.log`（rc=0）。
- 本报告所有断言均由独立脚本与 curl/CDP 实测产生；测试数据已按前缀清理，交付代码未改动。
