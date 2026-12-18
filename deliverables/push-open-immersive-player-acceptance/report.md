# 玩家端「数字道具箱 / 推开就入戏」P0+P1 独立验收报告

- 验收人：测试工程师（独立验收，只读，不改代码、不合并、不推送）
- 验收时间：2026-12-18 13:00–13:40（Asia/Shanghai）
- 被测分支：`feature/push-open-immersive-20261218-1114`，HEAD `87fde64`，基线 `origin/main` `7e2bcb1`
- Bundle：`push-open-immersive-player.bundle`，SHA256 `157cf84c…8d75e`（**校验一致**）
- 验收环境：Debian 13 / Node 22.23.4 / MySQL 8.0.43（社区版，自建实例，端口 3307）/ Chrome 157（无头）
- 证据目录：`evidence/`（日志、JSON）+ `screenshots/`（375/320，共 37 张）

## 0. 结论：**NO-GO（有条件放行）**

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| P0 | 0 | 无阻断项：数据/迁移、接口鉴权、发卡幂等、回归、构建、资产兜底均通过 |
| P1 | 2 | ① 多处功能性文字实际字号 5.5–11px，低于“正文 ≥12px”验收线；② 新端点契约 `auth.kind` 登记错误，权限矩阵与运行时结论相反 |
| P2 | 6 | 见 §5，均为视觉细节/文档准确性问题 |

放行条件：修复两项 P1（字号、契约登记）并重新生成契约产物与截图复测。若产品书面豁免“正文 ≥12px”与“矩阵口径一致”两项标准，可判定 GO——本次功能面未发现阻断缺陷。

## 1. 验收口径与说明

1. 本机没有 Docker 与 MySQL 二进制，验收时下载 MySQL 8.0.43 社区版并 `--initialize-insecure` 新建干净实例（3307），再执行仓库 `db-v2/bootstrap.sh`；与 `docker-compose.yml` 的 `mysql:8.0` 语义一致。
2. Bundle **不能直接 `git clone`**：包内缺少 `7e2bcb1` 的父提交 `ccb5576`（详见 P2-3）。验收方式为“含 `7e2bcb1` 的仓库 + `git fetch <bundle>`”，取得 HEAD `87fde64`，与交付声明一致。
3. 交付说明中“`ccb5576` 已不在远端 main”与实测一致（远端 main 为 `7e2bcb1`），按 `7e2bcb1` 作为基线验收。
4. `apps/store` 改动文件数 **0**；全量改动 54 个文件，均在 `apps/mini`、`apps/api`、`packages/*`、`db-v2`、`deploy/sql`、`docs`、`report.md`。

## 2. 数据与迁移（全部通过）

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| 新表 `order_role_card` 结构 | 通过：12 列、`UNIQUE uk_order_role_card_order(order_id)`、3 个二级索引、`ENUM('ISSUED','VOID')` 默认 ISSUED | `evidence/db-schema.log` |
| `db-v2/bootstrap.sh` 步骤数 | 通过：`STEPS_TOTAL=23`，干净库 23/23 全绿 | `evidence/bootstrap-fresh.log` |
| 对象数量 | 通过：97 张表 + 9 个视图 | `evidence/db-schema.log`（第 6 节） |
| 迁移重复执行 | 通过：连续执行 2 次，行数恒为 1（`INSERT IGNORE` + UNIQUE 生效） | `evidence/db-migrate-rollback.log` |
| 回滚 | 通过：`rollback-p1-role-card.sql` 后表不存在（`information_schema` = 0） | 同上 |
| 回滚后再升级 | 通过：重跑 migration 回填 1 行；全量 bootstrap `--skip-demo-seed` 再次 23 步全绿 | `evidence/db-regrant-bootstrap.log` |
| `sh_app` 权限 | 通过：仅 SELECT/INSERT/UPDATE；`DELETE` 报 **1142**（`DELETE command denied … 'order_role_card'`） | `evidence/db-grants-sh_app.log` |
| seed D-2 民国已散场场次 | 通过：`2026-12-16 19:00 DONE`、订单 `COMPLETED`、`checked_in_at=18:52`、卡 `01/06`、角色 111 苏曼卿 | `evidence/db-schema.log`（第 5 节） |
| seed 可重复执行 | 通过：连续 2 次 seed，均 `slots=50 / orders=7 / cards=1`，D-2 场次仍唯一 | `evidence/db-seed-repeat.log` |

## 3. API（功能通过，契约登记有 P1）

接口：`GET /api/mini/orders/:orderId/box`（只读，统一信封 `code/message/data/traceId`）。

| 场景 | 期望 | 实测 | 结论 |
| --- | --- | --- | --- |
| 匿名 | 401 | 401 `40100` | 通过 |
| 玩家本人已散场订单 21 | 200 + `FINISHED` + 角色卡 | 200，`state=FINISHED`，卡 `01/06`、`assetMissing=false` | 通过 |
| 不存在的订单 | 404 | 404 `40400` | 通过 |
| 玩家访问他人订单（user 12 的订单 128） | 403 且不泄露 | 403 `只能查看自己的订单` | 通过 |
| 门店店长令牌 | 403 | 403 `仅小程序玩家可查看角色状态` | 通过 |
| 前台令牌 | 403 | 403 同上 | 通过 |
| 平台管理员令牌 | 403 | 403 `平台账号不能访问门店/员工/玩家接口` | 通过 |
| 非法 orderId `abc` | 4xx | 400 `参数 orderId 不合法` | 通过（非 422，可接受） |
| 伪造/失效令牌 | 401 | 401 | 通过 |

发卡生命周期（独立造一场“开场前 10 分钟”的场次，避免撞上既有核销时间窗）：

| 步骤 | 实测 |
| --- | --- |
| 核销前 | `state=LOCKED`、`card=null`（未核销不伪造角色） |
| 核销（201） | `state=READY`，卡 `01/06` 固定发放；DB 1 行 `ISSUED` |
| 重复核销 | 409 `该订单已核销`，DB 仍 1 行 |
| 撤销核销（200） | DB `status=VOID` + `voided_at` 保留；箱子回 `LOCKED`、`card=null` |
| 再次核销（201） | 复用同一卡号 `01/06`，`issued_at` 不变，DB 仍 1 行、`voided_at=NULL` |
| 无选角订单核销 | `state=PENDING_CARD`、`card=null`（不编造角色） |

证据：`evidence/api-auth-matrix.log`、`evidence/api-card-flow.log`、`evidence/api-void-reissue.log`。

> 说明：订单 15/17 为今日 19:00 场次，13:16 撤销核销被既有规则拦截（`42205` 核销时间窗），因此另造窗口内场次完成 VOID 链路验证；该 422 是既有业务规则，不是缺陷。

## 4. 业务回归（全部通过）

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 全量 e2e（干净库 bootstrap 后） | **311 / 311 通过，37 suites，83s**（含新增 `p1-box` 6 条） | `evidence/e2e-full.log` |
| `contracts:check` | 33 / 33 通过；OpenAPI operations = **359** | `evidence/contracts-permissions.log` |
| `permissions:verify` | 359 端点 / 10 身份 / 3590 单元格 / 27 模块，通过 | 同上 |
| typecheck（api/store/mini） | 通过 | `evidence/typecheck.log` |
| H5 构建 | `DONE Build complete.` | `evidence/builds.log` |
| mp-weixin 构建 | `DONE Build complete.` | 同上 |
| `apps/store` 零改动 | 0 个文件 | `evidence/00-environment-bundle.log` |

e2e 复现命令（与交付说明一致）：
`MINI_MIN_SUPPORTED_VERSION= DB_HOST=127.0.0.1 DB_PORT=3307 DB_DATABASE=storyhouse DB_USERNAME=root DB_PASSWORD=*** DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=*** npm run test:e2e -- --forceExit`

## 5. 视觉与交互（主体通过，字号不达标）

方法：H5 产物 + Chrome 157 无头，`prefers-reduced-motion: reduce`，375×812 与 320×640，逐页截图并测量 `scrollWidth`、可见文本 computed `font-size`。

已核对页面：首页有票 / 首页无票 / 主题详情 / 选场 / 票根 / 票根夹 / 分享 / 试装 / 试装结果 / 道具箱（锁定·准备中·有卡·已散场）/ 推门 / 今日 / 我的角色。

| 检查项 | 结果 |
| --- | --- |
| 横向溢出 | **37 张截图全部 `scrollWidth == viewport`，无横向溢出** |
| 暗光可读 | 主文案（说明段）≥12px、金色/纸色对比可读；**小号标签在暗底上偏弱（见 P1-1）** |
| 状态不只靠颜色 | 通过：印章均为“文字 + 颜色 + 边框”（箱子还锁着/箱子开了/已散场/进行中/已核销） |
| reduced-motion | 通过：全局 `@media (prefers-reduced-motion: reduce)` 关闭 `ix-rise/stamp-in/lid/door` 动画，截图在降级下正常 |
| 推门可跳过 | 通过：“跳过，直接进入本场”常驻，且 `sh_door_<orderId>` 同场只弹一次 |
| 角色卡固定发放 | 通过：无抽卡/盲盒/稀有度/概率文案；核销即发、撤销作废、再核销复用卡号 |
| 分享不解锁 | 通过：分享页“分享不设奖励，也不解锁角色卡。”；帮助页“分享不解锁角色卡” |
| 核销码 | 通过：票根为 6 位数字文本（`398 039`），页面明示“本页不展示二维码”，未绘制假二维码 |

P1-1（字号）实测（375 宽）：`box-ready` 37 条可见文本中 23 条 <12px，最小 6.5px；`ticket` 66 条中 37 条 <12px，最小 7px；`orders` 154 条中 99 条 <12px；`theme` 229 条中 144 条 <12px。320 宽进一步恶化：`box-ready` 最小 5.5px、`ticket` 最小 6px。明细见 `evidence/font-sizes.json`。

## 6. 资产与兜底（通过）

| 检查 | 结果 |
| --- | --- |
| 媒体资产 | 通过：`apps/api/media` 共 **61** 个 webp，媒体路由 200 可访问 |
| 立绘加载 | 通过：角色卡 111/101 立绘在 H5 正常显示 |
| 缺图兜底 | 通过：`portrait_url IS NULL` 时接口 `assetMissing=true`、前端走文字卡（e2e 覆盖，代码分支存在） |
| 推门跳过 | 通过 |
| 核销码真实 | 通过：来自订单 `checkin_code` 真实数据 |

## 7. 问题清单

### P1-1 功能性文字实际字号 5.5–11px，低于“正文 ≥12px”

- 复现步骤：
  1. H5 跑起来，375 宽打开 `#/pages/order-detail/index?orderId=15`，DevTools 选中票面标签：`厅`、`拼场`、`合计`、`票号` = **7.5px**；印章 `进行中` = **9px**；提示句 `核销完成，去箱子看看本场角色。` = **11px**。
  2. 打开 `#/pages/box/index?orderId=15`：`P2` = **6.5px**，`ROLE CARD · 01/06` = **7px**，`已发放 / 固定发放` = **7px**，`已就绪` = **8px**。
  3. 打开 `#/pages/slots/index?themeId=1`：`可预订` / `已成局` = **9.5px**；`#/pages/orders/index` 最小 7px。
  4. 切 320 宽重复：道具箱最小 **5.5px**、票根 **6px**。
- 预期：正文与功能性文字 ≥12px（375 下 24rpx）。实际：大量 6–11px（对应 13/14/16/18/20/22rpx）。
- 影响：暗光房间场景下可读性差；与交付报告“正文最小 12px”的表述不符；320 小屏更明显。
- 证据：`evidence/font-sizes.json`、`screenshots/box-ready-320.png`、`screenshots/ticket-375.png`。
- 建议：将功能性标签统一提到 ≥24rpx（12px），纯装饰英文如需保留也建议 ≥20rpx 并提高不透明度。

### P1-2 新端点契约 `auth.kind` 错误，权限矩阵与运行时相反

- 复现步骤：
  1. `packages/contracts/src/endpoints/casting.ts` 中 `GET /api/mini/orders/:orderId/box` 登记为 `auth: { kind: 'store' }`。
  2. `packages/contracts/generated/permission-matrix.json` 该行：`shopManager / frontDesk / dm / regionalOps = 200`。
  3. 用店长令牌（13800000000）、前台令牌（13800000002）调该接口，实际 **403**（`仅小程序玩家可查看角色状态`）。
  4. `npm run permissions:verify` 仍通过（只校验矩阵自洽，不校验运行时）。
- 预期：契约/矩阵与运行时一致；`registry.ts` 已支持 `kind: 'player'`（全仓 14 处使用）。
- 影响：权限文档与契约校验结果失真，后续按矩阵实现会误判“店长可读玩家箱”。
- 证据：`evidence/00-environment-bundle.log` 末尾、`evidence/api-auth-matrix.log`。
- 建议：改为 `auth: { kind: 'player' }` → `npm run contracts:generate && npm run permissions:verify`。

### P2 清单

1. **320 宽角色卡封蜡遮挡卡号**：`screenshots/box-ready-320.png` 中火漆“封”压住 `ROLE CARD · 01/06` 的尾号；375 正常。建议 320 下缩印或错位。
2. **回滚脚本注释不准确**：`rollback-p1-role-card.sql` 称“DROP TABLE 会移除表级授权”，MySQL 8.0.43 实测删除表后 `information_schema.table_privileges` 仍保留 SELECT/INSERT/UPDATE（`evidence/db-rollback-privileges.log`）。重跑授权无副作用，仅注释需修正。
3. **bundle 不可直接 clone**：缺少前置提交 `ccb5576`，`git clone <bundle>` 失败，需在含 `7e2bcb1` 的仓库内 `fetch`（`evidence/00-environment-bundle.log`）。交付时建议 `git bundle create … ^7e2bcb1` 或附前置提交。
4. **交付报告风险条与实测不符**：报告称“320 装饰英文接近 12px 下限”，实测装饰英文最低 6.5px（320 下 5.5px）。
5. **角色口吻口径待确认**：除约定的“推开门”“你拿到了这张卡”外，首页/票根还有“本场你演 …”“本场你演 / YOUR ROLE”，箱内有“你的角色”。若按“仅两处”字面验收属越界，建议产品确认是否把“本场你演”视为选角事实信息而非角色口吻。
6. **演示媒体地址依赖 `ASSET_BASE`**：seed 默认 `http://localhost:3000/api/media/...`，角色卡 `asset_url` 存的是该快照；远程预览/真机访问会断链，而 `assetMissing` 只在 `NULL` 时兜底、不覆盖 404。建议 seed 部署时显式注入可公网访问的 `ASSET_BASE`，或前端对图片 `onerror` 回落文字卡。

## 8. 未覆盖 / 无法验证

1. **跨店隔离**：seed 仅有 1 家门店，无法构造“跨店账号读他店订单”；已用“玩家仅能读本人订单 + 全部非玩家令牌 403”覆盖同类风险。`apps/mini/orders/:orderId/box` 在实现上只按 `userId` 判定，不含门店维度。
2. **mp-weixin 真机 / 微信开发者工具渲染**：仅验证构建通过，未在真机跑视觉；H5 以 Chrome 模拟 375/320。
3. **动画过程**：仅在 `prefers-reduced-motion: reduce` 下截图确认降级；未逐帧评估正常动效（推门/开箱）中间态。
4. **对比度**：未做 WCAG 像素级对比度计算，仅人工目检 + 字号测量。
5. **小程序端保存卡面**：受平台限制，未验证 `previewImage`/长按保存在真机的实际表现。
6. **`pages/today` 的“特价场”列表**：当前为空（`listDailyOffers` 无数据），与首页场次来源不同（首页读 `listSlots`），属既有逻辑，未计入缺陷。
7. **台词 / 本场任务 / 箱内道具**：交付已声明为 P2 未建模，本次不做内容验收。

## 9. 证据索引

| 文件 | 内容 |
| --- | --- |
| `evidence/00-environment-bundle.log` | 环境版本、bundle SHA256、clone 失败/fetch 成功、改动范围、矩阵行 |
| `evidence/bootstrap-fresh.log` | 干净库 23/23 步、97 表 9 视图 |
| `evidence/db-schema.log` | 表结构、唯一键、状态枚举、D-2 演示数据 |
| `evidence/db-grants-sh_app.log` | sh_app SELECT/INSERT/UPDATE 通过、DELETE 1142 |
| `evidence/db-migrate-rollback.log` | 迁移重复执行、回滚、回滚后读取 |
| `evidence/db-regrant-bootstrap.log` | 回滚后全量 bootstrap 复跑、授权恢复 |
| `evidence/db-rollback-privileges.log` | DROP 后表级授权是否残留（P2-2 依据） |
| `evidence/db-seed-repeat.log` | seed 连续两次结果一致 |
| `evidence/e2e-full.log` | 311/311、37 suites |
| `evidence/contracts-permissions.log` | 契约 33/33、359 端点、3590 单元格 |
| `evidence/typecheck.log` `evidence/builds.log` | 类型检查、H5/mp-weixin 构建 |
| `evidence/api-auth-matrix.log` | 匿名/本人/他人/店长/前台/平台/非法参数矩阵 |
| `evidence/api-card-flow.log` | 核销发卡、重复核销 409、撤销失败原因、无角色准备中 |
| `evidence/api-void-reissue.log` | VOID → 再次核销复用卡号、单行 |
| `evidence/font-sizes.json` / `font-sizes.log` | 各页文本字号分布与最小字号 |
| `screenshots/*-375.png` `screenshots/*-320.png` | 375/320 逐页截图（含 ticket-top/bottom 视口图） |
