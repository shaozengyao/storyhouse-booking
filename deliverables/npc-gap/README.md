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
| 6 | 测试沙箱无 MySQL，e2e/迁移未动态跑 | 测试库改由**真实 schema + 全部迁移**建起（见 §6），并删除手写桩 schema `apps/api/test/sql/npc-gap-schema.sql`、`npc-gap-data.sql`（桩库把 STORED 生成列写成普通列、缺 `ck_slot_mixed_price` / `uk_slot_room_start`，不能作门禁基线） | 见 §6 |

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

环境：MySQL 8.0.41（本地 3306），库 `storyhouse` 由**真实 schema + 全部迁移**建起；应用连接账号 `sh_app`（仅 SELECT/INSERT/UPDATE，**无 DELETE**），清理走 `DB_ADMIN_*`（root）管理连接。

### 6.1 门禁基线（禁止简化 schema 自证）

```bash
# 1) 真实 schema（生产导出，仓库不携带，取团队材料的 storyhouse-booking/schema.sql 与 db-v2/migration.sql）
#    + 仓库内全部业务迁移 + 种子
mysql -uroot -e "DROP DATABASE IF EXISTS storyhouse; CREATE DATABASE storyhouse DEFAULT CHARSET utf8mb4"
mysql -uroot storyhouse < <材料>/schema.sql          # 生产 schema 导出（V1）
mysql -uroot storyhouse < <材料>/db-v2/migration.sql # V2 增量（建 notification_record 等）
for f in db-v2/migration-b0-notification.sql db-v2/migration-b2-1-staff.sql db-v2/migration-b2-1-fix.sql \
         db-v2/migration-b25-block3.sql db-v2/migration-b25-block4.sql db-v2/migration-b25-block4-soft-delete.sql \
         db-v2/migration-npc-p0.sql db-v2/migration-npc-gap.sql; do mysql -uroot storyhouse < "$f"; done
mysql -uroot storyhouse < <材料>/db-v2/seed.sql      # sys/dict/通知模板
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse DB_USERNAME=root DB_PASSWORD= \
  ALLOW_DEMO_SEED=1 npm run seed -w @storyhouse/api  # 业务种子：shop/theme/room/staff/slot/task

# 2) 最小权限账号（生产用 deploy/sql/least-privilege-grants.sql）
mysql -uroot -e "CREATE USER 'sh_app'@'%' IDENTIFIED BY '<pwd>'; GRANT SELECT,INSERT,UPDATE ON storyhouse.* TO 'sh_app'@'%'"

# 3) 跑 e2e（必须 --forceExit：调度器 timer/连接池句柄导致 Jest 不自动退出）
DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse \
DB_USERNAME=sh_app DB_PASSWORD=<pwd> DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=<root_pwd> \
npx jest --config apps/api/test/jest-e2e.json --runInBand --forceExit npc-gap
```

- **运行时硬门禁**：`npc-gap.e2e-spec.ts` 的 `assertRealSchema()` 在 `beforeAll` 里查 `information_schema`，断言 `slot.buffer_end_at` 为 `STORED GENERATED` 且 `uk_slot_room_start` 存在；任何手写/简化 schema 会直接失败，不允许再出现「自造 schema 跑绿」。文件头注释同样写明该基线与 CI 用法。
- `createSlot()` 夹具不再写 `buffer_end_at`（真实 schema 是 `end_at + buffer_min + extension_min` 的 STORED 生成列），并补齐 `duration_min / min_players / max_players` 以满足 `ck_slot_players`、`ck_slot_mixed_price`。

### 6.2 本轮夹具修复

| 问题 | 修复 |
|---|---|
| `npc-gap.e2e-spec.ts:64` 给 STORED 生成列 `slot.buffer_end_at` 赋值 → 真实库失败 | `createSlot` 只写可写列；新增 `assertRealSchema()` 前置断言；删除手写桩 schema/data |
| `b2-1 AC-11` 下班打卡必然 422 | 造一条「刚结束且已完成（DONE）」任务，并把该员工 now±4h 内的活跃任务收敛为 `DONE`，使打卡走「无进行中任务」常规分支（`bizDate=今天`、不参与场次窗口校验），不再依赖时间窗抖动 |
| `b2-1 AC-07` 深夜跑 `/staff/tasks` 今日列表为空 | `todaySlotAt()`：`now+90min` 跨日时收敛到当天 23:50，today 入口与上班打卡窗口不随墙钟漂移 |

### 6.3 结果

| 项 | 结果 |
|---|---|
| `npm run typecheck -w @storyhouse/api` | 通过（0 error） |
| `npm test -w @storyhouse/api` | 19 套 **129 例全绿** |
| `npm run build -w @storyhouse/api` | 通过 |
| `npc-gap` e2e（真实 schema + `sh_app`） | **11/11 通过**：AC-NPC-01/01b/02/03/04/05/06/07/07b/08 + 看板快照刷新 |
| `b2-1` e2e（真实 schema + `sh_app`） | **30/30 通过**，含 AC-11 收入条目、AC-07/08 接单、AC-13/16 打卡 |
| 全量 e2e（真实 schema + `sh_app`，`--runInBand --forceExit`） | **15 套 136 例全绿**（迁移/回滚往返后复跑仍全绿） |
| 迁移/回滚往返 | 回滚后 `gap_invite`/`staff_credit`/`staff_credit_log` 与 `task` 三列两索引全部清除；重放完整恢复；再跑一遍幂等 |
| `sh_app` 最小权限实跑 | `SELECT/INSERT/UPDATE` 正常；对三张表 `DELETE` 均返回 `ER_TABLEACCESS_DENIED_ERROR`（1142） |
| 截图 | `screenshots/`：`store-gap-board-1440.png`、`store-gap-invited-1440.png`、`store-gap-attendance-1440.png`、`home-invite-320.png`、`home-invite-375.png` |

> 本轮只改测试夹具与交付文档，**未改任何业务规则**（`slots.service.ts` 请假派单守卫仍保持 P0 状态）。
> 日志：`evidence/`（`e2e-npcgap.txt` 11/11、`e2e-b21.txt` 30/30、`e2e-full.txt` 136/136、`unit.txt`、`typecheck.txt`、`build.txt`、`migration-rollback.txt`）。

## 7. 关联但未改动

`apps/api/src/modules/slots/slots.service.ts` 的「请假派单守卫」仍保持 P0 状态（等独立测试判定），本批未回退、未修改。
