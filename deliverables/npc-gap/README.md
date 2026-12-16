# B2.5 ⑤ 门店 NPC 缺口 → 本店替补池 → 通知 → 出勤信用（交付说明）

分支：`feature/v1.2-npc-gap`｜规格：`deepening/b2.6-phase2-b2.7-spec.md` §4（AC-NPC-01～08）

## 0. 基线说明（先看）

- 任务要求基于 `5ed0f38` 建分支，但该提交在当前沙箱不可得（`git cat-file -t 5ed0f38` → `Not a valid object name`，仓库为 shallow 克隆）。
- 实际基线：`8bc8cc3`（= NPC 工作台 P0 的交付快照，工作树与 P0 交付一致）。
- 从 `8bc8cc3` 新建 `feature/v1.2-npc-gap`，本批改动只落在这条分支上；未 push、未 merge。
- B2.6 / B2.5 既有页面（选角、试装、我的角色、收银台、退款队列）**未改动**。

## 1. 范围

| 做 | 不做 |
|---|---|
| 门店端缺口看板（按场次/角色：需求、已补、待确认、缺口） | 跨店共享池 / 抢单大厅 |
| 本店替补池：`staff_skill` + 时段无冲突 + 历史出勤信用排序 | 平台演员池、双向评分 |
| 一键通知：站内信，落 `notification_record` 标 `MOCK_SENT` | 真实订阅消息 / 企微模板 |
| 员工接受/拒绝：接受生成 `CONFIRMED` 替补任务，拒绝记原因并回候选池 | 自动排班、替补阶梯自动升级 |
| 出勤信用记分与展示（不做惩罚规则） | 工资结算、代发 |

## 2. 数据模型（`db-v2/migration-npc-gap.sql`）

| 对象 | 说明 |
|---|---|
| `task.is_substitute` / `task.gap_source` | 替补单标记与来源（`NPC_GAP`），不影响 `task.status` 既有语义 |
| `staff_credit` | 出勤信用：`score` 默认 100、区间 0–120，`accept/decline/no_show/on_time/late_count`，`last_attend_at` 用于同分排序 |
| `staff_credit_log` | 信用变动流水，唯一键 `(ref_type, ref_id, event)` 保证同一来源同一事件只记一次 |
| `npc_gap_invite` | 补位邀请：`INVITED/ACCEPTED/DECLINED/EXPIRED/CANCELLED`，唯一键 `(slot_id, staff_id, role_type)` |

- 迁移与回滚均用幂等存储过程（`sp_npcgap_add_column` / `sp_npcgap_add_index`），可「迁移 → 回滚 → 重放」往返；`sh_app` 全程无 DELETE，释放/失效一律用状态位。
- `deploy/sql/least-privilege-grants.sql`：新增 3 张表授权（`staff_credit` 读写、`staff_credit_log` 只追加、`npc_gap_invite` 读写），并加入前置守卫与尾置自检名单。

## 3. 接口（仅 GET / POST，统一信封）

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/store/slots/:slotId/staff-gap` | 店长 / 前台 | `{slot, summary{required,confirmed,pending,gap}, roles[]{...,candidates[]}, invites[]}` |
| POST | `/api/store/slots/:slotId/staff-gap/invite` | 店长 / 前台 | `{roleType, staffIds[]}`，单次 ≤3 人；返回 `invited[] / skipped[] / channel: MOCK_SENT` |
| GET | `/api/staff/gap-invites` | 员工本人 | 我的补位邀请（仅 `INVITED/ACCEPTED`） |
| POST | `/api/staff/gap-invites/:id/respond` | 员工本人 | `{action: ACCEPT/DECLINE, reason?}`；接受返回新 `taskId` 与当前缺口 |

权限：缺口看板与通知走 `@Roles(SHOP_MANAGER, FRONT_DESK)` + `assertShopAccess`（跨店 403）；员工端一律从令牌取 `staffId`，不接受入参指定他人，跨店接受直接 403。

## 4. AC 对照

| AC | 落点 | 实现要点 |
|---|---|---|
| 01 缺口计算 | `StaffGapService.loadRoleGaps` | `缺口 = max(0, 需求 − 已确认(CONFIRMED/CHECKED_IN/DONE))`，`PENDING/OPEN` 单列「待确认」不计入已补 |
| 02 候选人排除 | `StaffGapService.loadCandidates` | 本店 `home_shop_id`、`status=ACTIVE`、技能匹配（`theme_id` 为空或同主题）、未派本场、时段 overlap（复用派单口径）、无已批准请假 |
| 03 排序 | `staff-credit.util.sortCandidates` | 信用分降序 → 最近出勤降序 → 姓名 → id；无记录按 100 分参与（新人不在末尾） |
| 04 通知幂等 | `notifications.send` + `bizKey=npc-gap:<slotId>:<staffId>` | 同场同人只落 1 条 `N-21`，重复点邀请不新增 |
| 05 接受生成任务 | `StaffGapService.respond` | 事务内锁 `staff` 行 → 复核技能/重复/冲突/请假 → 插入 `CONFIRMED` 任务（`is_substitute=1`）→ 邀请置 `ACCEPTED`；返回缺口 |
| 06 拒绝 | 同上 | 必填原因写 `decline_reason`，缺口不变；24h 内同场不再邀请（`skipped` 返回原因） |
| 07 信用与审计 | `StaffCreditService.apply` | 每次变动写 `staff_credit_log`（带 `task_id`）+ `audit_log(STAFF_CREDIT_CHANGE)`；唯一键保证重复调用不重复加减分 |
| 08 开场前 2h 汇总 | `StaffGapService.scanGapAlerts`（scheduler 30s sweep） | 缺口 >0 时给店长 1 条 `N-22`（`bizKey=npc-gap-alert:<slotId>:<uid>`），缺口 0 不发，同场次不重复 |

信用分值：接受 +1（上限 120）/ 拒绝 −2 / 爽约 −5 / 准时打卡 +2 / 迟到 −1，下限 0。

## 5. 与规格的偏差（需产品确认）

1. **迟到记分**：AC-NPC-07 只列 4 类事件，按本次需求补了 `LATE`（−1），到岗时间 > call time + 10 分钟判定迟到；如坚持 4 类，删掉 `CREDIT_EVENT_LABEL/CREDIT_DELTA` 中的 `LATE` 与 `StaffCreditService.recordArrival` 的迟到分支即可。
2. **「已补」含 `DONE`**：与既有 `slots.service.conflicts.roleCoverage` 口径保持一致（场次结束后缺口自然为 0）；AC 只写了 CONFIRMED/CHECKED_IN，多算的 DONE 不产生误判缺口。
3. **员工响应入口**：规格建议复用 `/staff/tasks/:id/respond`，但邀请阶段还没有 `task`（接受后才生成），改用 `/staff/gap-invites/:id/respond`，避免提前产生任务污染派单列表与「拒单生成 OPEN」的既有逻辑。
4. **爽约只记分不改状态**：`scanNoShow` 不回写 `task.status`（状态机变更需单独评审），仅记 −5 分。
5. **只做本店**：候选池与接受都校验 `home_shop_id = 场次门店`，无跨店分支（与 Q-NPC-01 一致）。

## 6. 验证

| 项 | 结果 |
|---|---|
| `npm run typecheck`（api / store / mini） | 通过 |
| `npm test` | api 19 套 128 用例、store 5 文件、mini 3 文件（含新增 `staff-credit.util.spec.ts` 11 例）全绿 |
| `npm run build` + `build:mini`（mp-weixin） | 通过 |
| 迁移/回滚（MySQL 8.0.41 实测） | 桩表上执行迁移 2 遍幂等；`staff_credit` 存量回填 3 行；两张唯一键均能挡重复；回滚 2 遍幂等、列与表清除；再重放正常 |
| 缺口口径抽样（真实 SQL） | 需求 2 / 已确认 1 / 待确认 1 → 缺口 1 |
| 截图 | `deliverables/npc-gap/screenshots/`：员工端补位邀请 320/375，门店缺口看板 1440 |

> e2e：`apps/api/test/npc-gap.e2e-spec.ts` 覆盖 AC-01～08；仓库不含 V1 基础 schema，e2e 需在具备 `db-v2/migration.sql` 的环境执行，本沙箱只验证了迁移与核心 SQL。

## 7. 关联但未改动

- `apps/api/src/modules/slots/slots.service.ts` 的「请假派单守卫」（P0 遗留待判定项）本批未回退、未修改，仍等独立测试结论，说明见 `deliverables/npc-p0/slot-assign-leave-guard.md`。
