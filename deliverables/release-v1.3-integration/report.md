# v1.3 三支整合发布（release/v1.3-integration-20261218-1916）

- 基线：`fix/box-contract-tokens-20261218-1850` @ `aef6f41`（含 UI 打磨基线 `9c552a3`）
- 合入：`fix/ops-report-attribution-20261218-1821` @ `3817a74`、`feature/merchant-asset-pack-20261218-1821` @ `41469a2`
- 方式：以 1 为基底建 release 分支，`--no-ff` 依次合入 2、3；生成物冲突一律重新生成收敛
- 边界：未改 `main`、未 push、未 force

## 1. 输入 bundle 校验

| 分支 | HEAD | bundle | SHA256 |
| --- | --- | --- | --- |
| fix/box-contract-tokens | aef6f41 | npc/storyhouse-booking-box-contract-aef6f41.bundle | 169d37d2…6b3a |
| fix/ops-report-attribution | 3817a74 | ops-report-attribution/storyhouse-booking-ops-report-attribution-3817a74.bundle | 091c1ae5…2d57 |
| feature/merchant-asset-pack | 41469a2 | npc/storyhouse-booking-merchant-asset-pack-41469a2.bundle | 9206ce8b…66a6 |

三者 SHA256 与来件一致，且均以 `9c552a3` 为父提交。

## 2. 冲突清单与解决方式

| 冲突文件 | 类型 | 解决方式 | 收敛结果 |
| --- | --- | --- | --- |
| `packages/contracts/generated/permission-matrix.json`（两次合并各一次） | 生成物 | `npm run permissions:generate` 重新生成 | 362 端点 / 10 身份 / 3620 单元格 / 27 模块 |
| `docs/b3-3b-permission-matrix.md`（两次合并各一次） | 生成物 | 同上（与 json 同源产出） | 与矩阵一致 |
| `packages/contracts/generated/openapi.json` | 自动合并成功 | 仍执行 `npm run contracts:generate` 复核 | 266 登记端点 → 362 路由 |
| `packages/contracts/generated/types.ts` | 自动合并成功 | 同上复核 | 2655 行 |
| `docs/b3-3a-endpoint-coverage.md` | 生成物 | `npm run contracts:coverage` 重新生成 | 端点 266 / 路由 362 / 请求体 108 |
| `packages/contracts/test/contract.test.mjs` | 计数断言 | 按生成结果改为 362（断言值无法由脚本写入，属唯一人工点位） | 与 generated 一致 |

## 3. 合并后能力确认

| 能力 | 证据 |
| --- | --- |
| box 契约：玩家 200 / 店长 403 | `CastingMiniController` 三处 `@Roles(Role.PLAYER)` + 契约 `auth.kind=player`；`p1-box` 用例「权限口径：玩家可读道具箱，店长 403」通过 |
| 门店归因按分享号分行 + 平台经营汇总 | `ops-report-attribution` 4 条用例全通过：同场两个 share_no 分行且各 1 单、SHARE 行合计 2 单、按分享卡下钻、平台汇总订单数与核销/退款字段齐全且门店账号 403 |
| 素材包四类清单与 zip 下载 | `merchant-asset-pack` 3 条用例全通过（四类齐全/权限/空态）；`ThemeAssetPackDrawer` 四类分组 + 前端 `createZip` 生成 zip（CRC32/居中目录/UTF-8 文件名），并用 python `zipfile.testzip()` 验证产物可正常解压 |

## 4. 验证结果

| 项目 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `npm run typecheck` | 通过（api / store / mini） |
| 契约门禁 | `npm run contracts:check` | 33/33 通过（verify + redocly lint + 计数） |
| 权限矩阵 | `npm run permissions:verify` | 362 端点 / 10 身份 / 3620 单元格 / 27 模块，全覆盖通过 |
| 四端构建 | api nest build、store vite build、mini h5、mini mp-weixin | 全部 Build complete |
| 干净库全量 e2e | `db-v2/bootstrap.sh` + `npm run test:e2e -- --forceExit` | 43 suites / 345 tests 全绿 |
| 顺序无关性 | 反转套件顺序再跑全量（干净库） | 43 suites / 345 tests 全绿 |
| 热缓存同库复跑 | 不重置库直接再跑一次全量 | 3 条失败，见 §5 |

## 5. 已知问题（前置存在，非本次引入）

- 现象：同一数据库连续跑第二轮时，`b26-cast`（2 条）与 `b26-role`（1 条）失败；断言处 `list.find(...)` 取不到目标订单。
- 根因：`CharactersService.listMyIntentOrders` 的 `LIMIT 10` 按 `start_at` 升序取最近 10 单；上一轮遗留订单占满窗口，本套件自建「+52h」场次被挤出榜单。
- 归属：基线 `aef6f41` 在同一套「全量跑两遍」实验中同样复现（且多一条 `b27-addon`，4 条失败），本次三条分支未新增失败。
- 处理建议：全量 e2e 前重置库（现有团队口径）；若要支持同库复跑，需另行立项处理测试数据残留与 `LIMIT` 窗口，不在本次整合范围。
