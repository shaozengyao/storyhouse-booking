# B2.5 ⑤ 门店 NPC 缺口 → 本店替补池 → 通知 → 出勤信用（交付说明 v1.2）

分支：`feature/v1.2-npc-gap`｜规格：`deepening/b2.6-phase2-b2.7-spec.md`
**对照行号**：§4.1.1 L577-599（信用规则）、§4.2 L601-651（数据与接口）、§4.3 L653-662（R4-1/R4-1a/R4-2/R4-3）、§4.4 L664-675（AC-NPC-01～08）

## 0. 基线

- 上一轮要求基于 `5ed0f38`，该提交在本沙箱不可得（shallow 克隆），实际从 P0 交付快照 `8bc8cc3` 建分支；本轮在 `75f78ab` 之上继续提交。
- B2.6 / B2.5 既有页面（选角、试装、我的角色、收银台、退款队列）未改动。

## 1. 本轮修复对照（验收报告 6 项）

| # | 问题 | 处理 | 落点 |
|---|---|---|---|
| 1 | `staff_credit_log` 只授 SELECT/INSERT，却执行 `UPDATE score_after` → `sh_app` 1142、事务回滚、`applied=false` 静默 | 改为**只追加**：事务内 `SELECT score FOR UPDATE` → 一次 INSERT 写全 `delta / score_before / score_after / reason / task_id / slot_id`，不再 UPDATE 旧流水；授权保持 SELECT+INSERT。异常不再吞：`apply()` 直接抛出，`applyQuiet()` 写 error 日志 + `STAFF_CREDIT_FAILED` 审计并回传 `error` | `staff-credit.service.ts`、`migration-npc-gap.sql` §4 |
| 2 | 冷却按角色判定，换角色可绕过 | `gap_invite` 增 `cooldown_until`，唯一键改 `UNIQUE(slot_id, staff_id)`；判定只查 `(slot_id, staff_id)`，与 `required_role` 无关（R4-3） | `staff-gap.service.ts` `invite/loadCandidates`、迁移 §5 |
| 3 | 门店缺口页接受邀请后不刷新 | 15s 轮询当前场次看板 + `visibilitychange` 回前台立即刷新；邀请成功后也立即 `refreshBoard` | `NpcGapView.vue` |
| 4 | N-22 gap=0 与 N-21 唯一键未动态验证 | e2e 新增：缺口 0 的场次不发 N-22、同场次重复扫描仍只 1 条；直接 INSERT 同一 `(slot_id, staff_id)` 换角色 → 断言 `ER_DUP_ENTRY` | `apps/api/test/npc-gap.e2e-spec.ts` |
| 5 | LATE −1 待产品确认 | 产品已把「迟到 −1」写进 §4.1.1 L585，本批保留并补齐：宽限 10 分钟、`>30 分钟`升级 NO_SHOW 并回滚 −1（净 −5）、`ON_TIME/LATE/NO_SHOW` 三态互斥、单场净额 `[−5,+4]` | `staff-credit.util.ts`、`registerAttendance` |
| 6 | 测试沙箱无 MySQL，e2e/迁移未动态跑 | 提供测试库建表/种子脚本 + 本轮已在 MySQL 8.0.41 真跑：`npc-gap` e2e 11/11 通过（应用账号 `sh_app`，无 DELETE）、迁移/回滚双向幂等、`sh_app` 实跑无 1142 | 见 §6 |

## 2. 数据模型（`db-v2/migration-npc-gap.sql`，幂等）

| 对象 | 说明 |
|---|---|
| `task.attendance_status` | `ENUM('UNKNOWN','PRESENT','LATE','ABSENT')`，与 `task.status` **解耦**（R4-1） |
| `task.is_substitute` / `gap_source` | 替补单标记与来源 `NPC_GAP` |
| `staff_credit` | 6 类计数 + `score`（默认 100，区间 0–120）+ `last_attend_at` |
| `staff_credit_log` | **只追加**流水：`slot_id / task_id / ref_type / ref_id / event_code / delta / score_before / score_after / reason`；唯一键 `(ref_type, ref_id, event_code)` 与 `(task_id, event_code)` |
| `gap_invite` | `required_role`、`SENT/ACCEPTED/DECLINED/EXPIRED`、`decline_reason`、`cooldown_until`；`UNIQUE(slot_id, staff_id)` |

回滚：`db-v2/rollback-npc-gap.sql`（严格倒序，幂等，可重放）。
权限：`deploy/sql/least-privilege-grants.sql` — `staff_credit` 读写、`staff_credit_log` 只 SELECT/INSERT、`gap_invite` 读写，三表均无 DELETE。

## 3. 接口（仅 GET/POST，统一信封）

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/store/slots/:slotId/staff-gap` | 店长/前台 | `{summary{required,confirmed,pending,absent,gap}, roles[].candidates[]}`，候选附 `cooldownUntil` |
| POST | `/api/store/slots/:slotId/staff-gap/invite` | 店长/前台 | `{roleType, staffIds[]}` ≤3 人；冷却中直接跳过并返回原因 |
| POST | `/api/store/tasks/:taskId/attendance` | 店长/前台 | `{attendanceStatus: PRESENT/LATE/ABSENT, reason?}`；只改 `attendance_status` |
| GET | `/api/staff/gap-invites` | 员工本人 | 我的邀请（SENT/ACCEPTED，含 `cooldownUntil`） |
| POST | `/api/staff/gap-invites/:id/respond` | 员工本人 | `{action: ACCEPT/DECLINE, declineReason?}`；**不接受 `taskId`**（R4-2） |

权限：门店接口 `@Roles(SHOP_MANAGER, FRONT_DESK)` + `assertShopAccess`（跨店 403）；员工令牌访问门店接口 403；员工只能回应发给自己的邀请。

## 4. 口径实现

- **缺口**（AC-NPC-01 / R4-1a）：`需求 − COUNT(task WHERE status IN ('CONFIRMED','CHECKED_IN') AND attendance_status <> 'ABSENT')`，`PENDING/OPEN` 单列「待确认」，缺口 ≥0；`DONE` 不计入已补。
- **候选池**（AC-NPC-02）：本店在职 ∩ 技能匹配 ∩ 未派本场 ∩ 时段无冲突（复用派单 overlap）∩ 无已批准请假 ∩ 不在冷却中。
- **排序**（AC-NPC-03）：分数降序 → 最近出勤降序 → 姓名 → id；无记录按 100 分。
- **通知**（AC-NPC-04/08）：N-21 `bizKey=npc-gap:<slotId>:<staffId>`、N-22 `bizKey=npc-gap-alert:<slotId>:<uid>`，落 `notification_record`，无真实通道标 `MOCK_SENT`。
- **信用**（AC-NPC-07）：`ACCEPT +1`（单日 ≤+3）、`ON_TIME +2`、`LATE −1`、`DECLINE −2`（单日 ≥−4）、`NO_SHOW −5`、`COMPLETE +1`；同 task 同事件幂等；到 0 分不封禁。
  - 迟到→爽约升级：`LATE` 已记后再判 `ABSENT` 时写一条 `NO_SHOW` 流水，`delta=−4` 并注明「回滚 LATE −1，本场净 −5」，历史 `LATE` 行保留可追溯。
  - `COMPLETE` 由 scheduler 扫描（场次已结束且出勤 PRESENT/LATE）。
- **爽约**（R4-1）：只写 `attendance_status='ABSENT'` + 流水，`task.status` 保持 `CONFIRMED`。

## 5. 页面

- 门店端 `#/npc-gap`（新菜单「缺口」）：指标（场次/缺口/待确认/爽约/待回应）、场次缺口表、按角色缺口与候选池（信用分档位、接拒爽计数、最近出勤、邀请/冷却状态）、一键通知（≤3 人）、邀请记录里直接登记「到场/迟到/爽约」；15s 自动刷新 + 回前台刷新。
- 员工端 `staff/pages/home`：补位邀请卡（call time、角色、场次、接受/拒绝），拒绝弹窗必填原因；接受后自动刷新任务列表。

## 6. 验证（本轮全部真跑）

环境：MySQL 8.0.41（本地 3307），应用连接账号 `sh_app`（仅 SELECT/INSERT/UPDATE，**无 DELETE**），清理走 `root` 管理连接。

```
# 1) 测试库（schema 为 e2e 专用最小库，含所需桩表）
mysql -uroot -e "DROP DATABASE IF EXISTS storyhouse_test; CREATE DATABASE storyhouse_test DEFAULT CHARSET utf8mb4"
mysql -uroot storyhouse_test < apps/api/test/sql/npc-gap-schema.sql
mysql -uroot storyhouse_test < db-v2/migration-npc-gap.sql
mysql -uroot storyhouse_test < apps/api/test/sql/npc-gap-data.sql
# 2) 最小权限账号（生产用 deploy/sql/least-privilege-grants.sql）
mysql -uroot -e "CREATE USER 'sh_app'@'%' IDENTIFIED BY '<pwd>'; GRANT SELECT,INSERT,UPDATE ON storyhouse_test.* TO 'sh_app'@'%'"
# 3) 跑 e2e
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse_test \
DB_USERNAME=sh_app DB_PASSWORD=<pwd> \
DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=<root_pwd> \
npx jest --config apps/api/test/jest-e2e.json --runInBand --forceExit npc-gap
```

| 项 | 结果 |
|---|---|
| `npm run typecheck`（api/store/mini） | 通过 |
| `npm test` | 19 套 129 例全绿（含信用口径 12 例：6 类事件、日上限、准时/迟到判定、排序） |
| `npm run build` + `build:mini`（mp-weixin） | 通过 |
| `npc-gap` e2e（`sh_app` 实跑） | **11/11 通过**（6.4s）：AC-NPC-01/01b/02/03/04/05/06/07/07b/08 + 看板快照刷新 |
| 全量 e2e（同一测试库） | 1 套通过（npc-gap），14 套失败；**失败全部是「测试库缺生产表」**（`staff_wechat_bind` 31 次、`booking_order` 15 次、`task_time_log` 10 次等），无时间窗断言失败 |
| 迁移/回滚（MySQL 8.0.41） | 迁移跑 2 遍列/索引数一致（61 列 / 10 索引）；`gap_invite` 换角色重插被唯一键拦截；`staff_credit_log` 同 task 同事件被拦截；回滚跑 2 遍幂等（列回到 19、索引 0）；再重放恢复原状 |
| 截图 | `screenshots/`：`store-gap-board-1440.png`、`store-gap-invited-1440.png`、`store-gap-attendance-1440.png`、`home-invite-320.png`、`home-invite-375.png` |

> e2e 使用 `--forceExit`：仓库调度器有常驻 timer（已 `unref`），Jest 会因连接池浮动句柄不自动退出；不影响断言结果。
> 全量 e2e 若要全绿，需要生产 schema（仓库不带），不在本批范围。

## 7. 关联但未改动

`apps/api/src/modules/slots/slots.service.ts` 的「请假派单守卫」仍保持 P0 状态（等独立测试判定），本批未回退、未修改。
