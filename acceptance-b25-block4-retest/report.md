# B2.5 块 ④ P1-1 复测报告（软删修复）

- 复测人：测试工程师（独立于开发）
- 日期：2026-12-16
- 被复测提交：`da1ed9d340e6739c439e5b1a3afb80dcac221e14`（父 `b6be6f3`，与 bundle 一致，`git bundle verify` 通过）
- 上一轮结论：NO-GO（P1-1：`sh_app` 缺 `theme_asset`/`room_theme` 的 DELETE，块 ④ 写路径全 500）
- 复测环境：**MySQL 8.0.43 Community**（`time_zone=+08:00`，`STRICT_TRANS_TABLES`），非 MariaDB；API 以 `DB_USERNAME=sh_app`（最小权限账号）运行
- 未改代码（含未给 `sh_app` 加 DELETE）；仅新增本证据目录

## 一、结论

**GO —— P1-1 已关闭**，且修复没有引入回归。

| 复测项 | 结果 |
|---|---|
| 1. `sh_app` 下主题/场地新建与编辑不再 500；DELETE 仍 1142；SELECT/UPDATE 正常；安全断言生效 | **通过**（0 次 1142、0 次 500、118 次写 201）|
| 2. 软删迁移在真实 MySQL 8 幂等/回滚/重放；列与存活索引正确 | **通过**（首装/幂等/回滚×2/重放全部 exit=0；2 列 + 2 索引正确）|
| 3. 块 ④ e2e 10/10；全量 e2e（b0-ui 单列）；typecheck/单测/构建 | **通过**（e2e 10/10；全量 68/69，唯一失败为 b0-ui 时间依赖；单测 90+14；typecheck 与 api/store 构建通过）|
| 4. 读取过滤 `deleted_at IS NULL`；重复保存不产生重复有效行 | **通过**（R1–R5 全绿，库内核对无重复有效行）|

## 二、复测项 1：最小权限账号下的写路径

运行时账号 `sh_app`（授权与 `deploy/sql/least-privilege-grants.sql` 一致，本轮**未**增加 DELETE）：

| 检查 | 实测 |
|---|---|
| 建主题（含封面/图集） | **201**，`reviewStatus=DRAFT` |
| 编辑主题（含替换封面/图集、已上架复审） | **201**，`reviewSubmitted=true` |
| 建场地 / 编辑场地（含改绑主题） | **201** |
| 服务端 `DELETE command denied` 次数 | **0** |
| `/store/themes`、`/store/rooms` 的 5xx | **0**（201 共 118 次）|
| `sh_app` 直连 `DELETE FROM theme_asset/room_theme` | 仍 **ERROR 1142**（两张表）|
| `sh_app` 直连 `SELECT` / `UPDATE deleted_at` | 正常（`select_ok`、`UPDATE ... ok`）|
| 最小权限安全断言 | `least-privilege.spec.ts` **12/12 通过**；含 `theme_asset`/`room_theme` 禁止 DELETE 的显式断言 + 运行时代码「不得出现 `DELETE FROM`」扫描 |

**安全断言有效性做了负向对照**（临时探针，随后删除，仓库无残留）：
- 注入 `src/modules/__probe_delete_guard.ts`（含 `DELETE FROM theme_asset`）→ 该用例 **1 failed / 11 passed**；
- 删除探针 → **12 passed**；`git status` 干净。

## 三、复测项 2：迁移（真实 MySQL 8）

`db-v2/migration-b25-block4-soft-delete.sql` / `rollback-b25-block4-soft-delete.sql`：

| 步骤 | 结果 |
|---|---|
| 干净首装（先回滚到无列） | exit=0；`deleted_at` 出现：`room_theme` 第 4 位、`theme_asset` 第 10 位（均 `AFTER created_at`）；`datetime NULL DEFAULT NULL`；注释「软删时间（NULL=有效；应用账号无 DELETE 权限）」 |
| 索引 | `theme_asset(idx_asset_theme_alive)` = (theme_id, asset_type, deleted_at)；`room_theme(idx_roomtheme_room_alive)` = (room_id, deleted_at) |
| 重复执行（幂等） | exit=0；列数 2、索引数 2（不重复、不报错）|
| 回滚 ×1 | exit=0；列 0、索引 0 |
| 回滚 ×2（幂等） | exit=0 |
| 重放（再次应用） | exit=0；列回到 2 |
| 部分状态探针（仅删索引后重跑） | 迁移**不会**补回索引（`idx_after_partial=0`）——见 P3-1 |

> 迁移文件用 `DELIMITER` + 存储过程，需用 mysql 命令行执行（README 已写明执行顺序：`schema.sql → db-v2/migration.sql → migration-b0 → migration-b25-block4.sql → migration-b25-block4-soft-delete.sql → seed`）。

## 四、复测项 3：自动化与构建

| 项 | 结果 |
|---|---|
| 块 ④ e2e（**sh_app** 运行时）| **10/10 通过**（上一轮同条件为 8/10 失败）|
| 全量 e2e（9 suites，owner 运行时）| **68/69 通过**，8/9 suites；唯一失败 `b0-ui`（见下，时间依赖单列）|
| API 单测 | 15 suites / **90 tests 通过**（较上轮 +3，来自 least-privilege 新断言）|
| store 单测（vitest）| 5 files / **14 tests 通过** |
| typecheck（api + store + mini）| 通过 |
| build（api、store）| 通过（store 仅 chunk 体积提示，非错误）|

`b0-ui` 单列（与上一轮同一处，非本修复引入）：`创建场次失败 409 该场地在 2026-12-16T14:00:00+08:00 已有场次（含复位缓冲）` —— 种子演示场次按「当天 14:00」生成，与用例固定时刻撞车，属跨批次时间依赖问题。

## 五、复测项 4：读取过滤与重复保存

| 用例 | 预期 | 实测 |
|---|---|---|
| R1/R2 主题连续保存 3 次（封面 A→B→B→C，图集 A1→无→C1）| 读到的永远是最后一次有效值 | `GET /store/themes/:id/edit` 封面 `cover-C.jpg`、图集 `["gallery-C1.jpg"]`；门店主题列表 `coverUrl=cover-C.jpg` |
| R3 玩家端主题详情素材 | 只返回有效素材 | 返回 `COVER=cover-C` + `GALLERY=gallery-C1` 共 2 条；4 条软删行不出现 |
| R4 场地改绑主题 X→Y | 列表只显示 Y；旧主题建场被拒 | 改绑后 `themeIds=["Y"]`；用 X 建场 → **422 该场地不可承载所选主题**；用 Y 建场 → **201** |
| R5 场地重复保存（容量 6→7→8）| 绑定不重复、以最后一次为准 | `capacity=8`、`themeIds=["Y"]`；`room_theme` 该场地仅 2 行（1 软删 + 1 有效）|
| 封面门禁 | 软删后无有效封面不可提交 | 清空封面后提交 → **422 请至少上传 1 张封面后再提交审核**；有有效封面 → 201 |
| 库内重复有效行 | 无 | `COVER` 按主题分组、`room_theme` 按 (room,theme) 分组 **均无输出** |

库内样例（主题 60）：6 行素材 = 2 有效（cover-C、gallery-C1）+ 4 软删（deleted_at 有值）；场地 19：`room_theme` 2 行（旧绑定软删、新绑定有效）。

## 六、遗留问题（均未在本提交范围，建议排后续）

| 编号 | 级别 | 说明 |
|---|---|---|
| P3-1 | 低 | 迁移幂等只以「列是否存在」为条件：若出现「列在、索引不在」的部分状态（正常 DDL 原子，仅人为删索引才会出现），重跑不会补索引。建议索引判断独立于列判断 |
| P3-2 | 低 | （上轮遗留，未在本提交修改）下线会把 `theme_review.reviewer_user_id` 覆盖为下线操作人（实测 8→5）；`audit_log` 可追溯 |
| P3-3 | 低 | （上轮遗留）预检审计 action 为 `AI_COMPLIANCE_CHECK`，与其余 `THEME_*` 命名不一致 |
| P3-4 | 低 | `seed.ts` 中 `INSERT IGNORE INTO room_theme (room_id, theme_id)` 不会复活被软删的行；重跑 seed 时若演示场地主题曾被软删，会保持软删。演示环境重置需注意 |
| P3-5 | 低 | 软删行无清理/归档任务，`theme_asset` 随每次保存线性增长（本次 3 次保存即留 4 行历史）。建议后续加归档或定期清理策略 |
| P3-6 | 低 | （上轮遗留）`seed.ts`、`test/support/admin-db.ts` 未设 `allowPublicKeyRetrieval`，MySQL 8 默认 `caching_sha2_password` 下 `npm run seed` 会 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`；本次以 `mysql_native_password` 规避 |

范围外（不变）：Q-07 硬阻断、Q-10 运营全域登录、Q-13 开户，均按范围不计缺陷。

## 七、证据索引（本目录）

- `logs/migration-and-grants.log`：MySQL 版本/时区、干净首装、幂等、回滚×2、重放、部分状态探针、`sh_app` 授权与 1142/UPDATE/SELECT 实测
- `logs/retest-ac-and-regression.log`：18 条可执行 AC（`sh_app` 运行时）+ R1–R5 + 封面门禁
- `logs/e2e-block4-shapp.log`：块 ④ e2e 在 `sh_app` 下 10/10
- `logs/e2e-all.log`：全量 e2e 68/69（含 `b0-ui` 失败原文）
- `logs/typecheck-and-unit.log`：typecheck + API 90 单测 + store 14 单测
- `logs/db-softdelete-snapshot.log`：软删/有效行明细与全库重复有效行检查
- `logs/api-shapp-server.log`：`sh_app` 运行时服务端日志（0 次 1142、0 次 5xx、118 次写 201）
- `scripts/`：`run-ac.mjs`、`regr-softdelete.mjs`、`cover-gate.mjs`

## 八、放行建议

1. 块 ④ 可按 **GO** 进入合入流程；上线前需把 `migration-b25-block4-soft-delete.sql` 纳入 DBA 发布单（与 `migration-b25-block4.sql` 一起，回滚逆序）。
2. 建议同批跟进 P3-2/P3-3（审核留痕口径），P3-1/P3-4/P3-5/P3-6 可排后续批次。
3. UI 无改动（本提交仅后端 + SQL + README），上一轮 320/375/1280 截图仍然有效。
