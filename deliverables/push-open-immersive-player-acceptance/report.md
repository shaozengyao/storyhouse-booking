# 玩家端「数字道具箱 / 推开就入戏」P0+P1 定向复测报告（验收修订版）

- 复测人：测试工程师（只读，不改代码、不合并、不推送）
- 复测时间：2026-12-18 14:14–14:30（Asia/Shanghai）
- 被测：分支 `feature/push-open-immersive-20261218-1114`，**HEAD `bfb2684`**（`bfb268459982eea6679342227b4a6dc989dc4b59`），基线 `7e2bcb1`
- Bundle：`push-open-immersive-player.bundle`，SHA256 `16b0784e08df2798cb946e06ab84459f7d4796ec2448be797e2e75638f20ed14`；**可直接 `git clone` 成功**（上轮缺前置提交的问题已消失）
- 环境：Debian 13 / Node 22.23.4 / MySQL 8.0.43（自建，3307）/ Chrome 157（无头）
- 证据：`evidence/`（10 份日志 + `dom-audit.json`）+ `screenshots/`（375/320 共 32 张）

## 0. 结论：**GO**

首轮 2 项 P1 已全部关闭并复测通过；6 项 P2 中 5 项关闭，1 项（演示媒体绝对地址）保留但不影响本次放行。全量 e2e 312/312、契约 33/33、权限矩阵 359×10、typecheck 与双端构建通过。

## 1. 定向复测结果（7 项）

| # | 复测项 | 结果 | 关键实测 |
| --- | --- | --- | --- |
| 1 | 字号统计（P1-1） | **通过** | 375/320 共 32 个页面组合：可见文本 `<12px` 数量 **0**，最小字号 **12px**，`overflowX=0`；H5 tabBar 标签已为 12px |
| 2 | box 权限矩阵与运行时一致（P1-2） | **通过** | 矩阵 `player=200`，`staff/shopManager/frontDesk/dm/regionalOps/platform*=403`，`anonymous=401`；运行时同样 200/403/401；OpenAPI 鉴权描述=`player`；`character` 端点同步修正 |
| 3 | 320 卡号遮挡（P2-1） | **通过** | 320 下卡号 `01/06` 位于左上、火漆“封”位于右上，互不遮挡（`screenshots/box-card-320.png`） |
| 4 | 回滚/授权（P2-2 及数据链路） | **通过** | 迁移连跑 2 次恒 1 行；回滚后表不存在；**DROP 后表级授权仍保留**（与修正后注释一致）；重建后 `sh_app` 可读，`DELETE` 仍 1142；`SHA256SUMS` 中两个 P1 文件 OK |
| 5 | 角色口吻 | **通过** | 全包扫描角色口吻仅“推开门”“你拿到了这张卡（今晚归你演）”；“本场你演”已全部改为“本场角色” |
| 6 | 全量 e2e | **通过** | **312 / 312，37 suites，82.1s**（含新增“权限一致性：仅玩家本人 200，店长/前台/平台均 403”） |
| 7 | contracts / permissions / 构建 | **通过** | `contracts:check` 33/33、OpenAPI 359 操作；`permissions:verify` 359 端点/10 身份/3590 单元格/27 模块（200=875，403=2014）；typecheck 通过；H5 与 mp-weixin 均 `Build complete`；mini 单测 78/78 |

## 2. 复测明细

### 2.1 字号与溢出（DOM 审计）

方法：H5 产物 + Chrome 157，`prefers-reduced-motion: reduce`，375×812 与 320×640 逐页：遍历可见文本节点取 `getComputedStyle().fontSize`，统计 `<12px`；同时检测 `documentElement.scrollWidth > innerWidth`。

结果：`violations=0`、`overflowX=0`，最小字号 12px，覆盖 16 个页面 × 2 宽度 = 32 组合（home 有票/无票、theme、slots、ticket、orders、share、box 有卡/锁定/已散场、door、tryon、tryon-result、my-characters、today、profile）。

复现命令（本机）：
```
TOKEN_PLAYER=<玩家令牌> TOKEN_PLAYER2=<空订单玩家令牌> node /tmp/tooling/audit.mjs
# 输出：[ticket@375] <12px=0/78 min=12 overflowX=false
```
审计明细：`evidence/dom-audit.json`、`evidence/dom-audit.log`。

观察到（不计缺陷）：每页有 4 个 400px 宽、无文本的容器被 `body{overflow-x:hidden}` 裁剪，页面 `scrollWidth` 恒等于视口宽、无可见横向滚动、无文本被裁切。

### 2.2 box 权限：矩阵 / 运行时 / 契约三方一致

| 身份 | 矩阵期望 | 运行时实测 |
| --- | --- | --- |
| 匿名 | 401 | 401 `40100` |
| 玩家本人（订单 14，D-2 已散场） | 200 | 200 `FINISHED`，卡 `01/06` |
| 店长 / 前台 / DM / 区域运营 | 403 | 403 `当前账号无权限执行该操作` |
| 平台管理员 | 403 | 403 `平台账号不能访问门店/员工/玩家接口` |
| 玩家读不存在订单 | 404 | 404 |
| 玩家读无主订单 | 403 | 403 `只能查看自己的订单` |

`GET /api/mini/orders/:orderId/character` 同样：玩家 200、店长/平台 403。证据：`evidence/matrix-retest.log`、`evidence/api-auth-retest.log`。

### 2.3 数据与授权

- 干净库 `bootstrap.sh`：**23/23 步**，97 表 + 9 视图；seed 连跑 2 次均为 50 场 / 7 单 / 1 卡。
- 迁移幂等：连续 2 次 → 行数 1 / 1；回滚 → 表不存在；重建 → 回填 1 行。
- 授权：回滚后 `information_schema.table_privileges` 仍为 INSERT/SELECT/UPDATE；**不重跑授权**直接重建表后 `sh_app` 读取成功；`DELETE` 报 1142。
- `db-v2/SHA256SUMS`：`migration-p1-role-card.sql`、`rollback-p1-role-card.sql` 均 OK。
- 证据：`evidence/bootstrap-fresh.log`、`evidence/db-retest.log`。

### 2.4 业务回归

- e2e：`312 passed / 312 total`，37 suites，82.1s（日志 `evidence/e2e-full.log`）。
- 契约：`# pass 33 / # fail 0`；权限：`端点 359 / 身份 10 / 单元格 3590 / 模块 27`。
- 类型检查、H5 构建、mp-weixin 构建、mini 单测 78/78 全绿（`evidence/quality.log`、`evidence/builds.log`）。
- `apps/store` 改动 **0**；全量改动 96 文件（含交付截图）；媒体资产 61 个（`evidence/00-environment-bundle.log`）。

## 3. 首轮问题关闭情况

| 编号 | 问题 | 状态 |
| --- | --- | --- |
| P1-1 | 功能性文字 5.5–11px | **已关闭**：0 处 <12px（375/320） |
| P1-2 | box 契约 `store` 与运行时不符 | **已关闭**：契约 `player` + 控制器 `@Roles(PLAYER)`，矩阵/运行时一致 |
| P2-1 | 320 火漆遮挡卡号 | **已关闭** |
| P2-2 | 回滚注释与 MySQL 8 实测不符 | **已关闭**：注释已更正，实测一致 |
| P2-3 | bundle 缺前置提交无法 clone | **已关闭**：本次 bundle 可直接 `git clone`，HEAD `bfb2684` |
| P2-4 | 交付报告字号表述失准 | **已关闭**：本轮审计 0 违规，与报告一致 |
| P2-5 | “本场你演”疑似第三处角色口吻 | **已关闭**：改为“本场角色” |
| P2-6 | 演示媒体地址默认 `localhost:3000` | **未修复（保留 P2）**：seed 默认 `ASSET_BASE` 仍指向 `http://localhost:3000/api/media/...`，远程预览/真机需注入可访问地址；`assetMissing` 只在 `avatar/portrait` 为 `NULL` 时兜底，不覆盖 404 断链 |

## 4. 未覆盖 / 说明

1. **mp-weixin 原生 tabBar 字号**：小程序 tabBar 为原生组件，样式不可控；本轮仅验证构建通过与 H5 覆盖（H5 已 12px）。真机未测。
2. **mp-weixin 真机渲染**：未在微信开发者工具/真机逐页复核，仅构建通过。
3. **跨店隔离**：seed 仅 1 家门店，无法构造跨店账号；已用“玩家仅能读本人订单 + 全部非玩家令牌 403”覆盖同类风险。
4. **对比度**：未做 WCAG 像素级计算，仅人工目检 + 字号/溢出测量。
5. **动效过程**：仅在 `prefers-reduced-motion: reduce` 下截图，未逐帧评估正常动效。
6. **台词/本场任务/箱内道具**：交付声明为 P2 未建模，未验收内容。

## 5. 证据索引

| 文件 | 内容 |
| --- | --- |
| `evidence/00-environment-bundle.log` | 环境、bundle SHA256、直接 clone 成功、HEAD、改动范围、61 资产 |
| `evidence/bootstrap-fresh.log` | 干净库 23 步、97 表/9 视图、seed 50/7 |
| `evidence/db-retest.log` | 迁移幂等、回滚、DROP 后授权保留、重建可读、DELETE 1142、SHA256SUMS |
| `evidence/matrix-retest.log` | box/character 矩阵单元格、OpenAPI 鉴权描述、359 操作 |
| `evidence/api-auth-retest.log` | 匿名/玩家/店长/前台/DM/区域/平台 运行时状态码 |
| `evidence/e2e-full.log` | 312/312、37 suites |
| `evidence/quality.log` | typecheck、契约 33/33、权限 359×10、mini 78/78 |
| `evidence/builds.log` | H5 / mp-weixin 构建 |
| `evidence/dom-audit.log` `dom-audit.json` | 32 个页面组合字号/溢出审计（violations=0） |
| `screenshots/*-375.png` `screenshots/*-320.png` | 本轮 375/320 截图（16 页 × 2 宽） |

## 6. 放行意见

GO。建议合并前仅确认：部署/远程预览时注入可公网访问的 `ASSET_BASE`（P2-6），并知悉小程序原生 tabBar 字号不受样式控制（非阻断）。
