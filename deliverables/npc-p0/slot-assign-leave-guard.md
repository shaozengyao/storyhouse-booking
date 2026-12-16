# 待判定改动：派单侧「已批准请假」守卫

> 本文件仅说明这一处越界改动（派工层），不是 P0 交付主体。当前**未回退、未 push**，等待独立测试判定。

## 1. 位置

- 文件：[apps/api/src/modules/slots/slots.service.ts](file:///workspace/storyhouse-booking-h0rooofw/apps/api/src/modules/slots/slots.service.ts#L682-L696)
- 提交：`5ed0f38`（分支 `feature/v1.2-npc-p0`，基于 `b0acadb`）
- 行号：`682`–`696`，位于 `assign()` 的派单事务内、`staff ... FOR UPDATE` 锁行与「本店人员」校验之后、「归档 OPEN 补位 / 重复派单校验」之前。该文件在本次提交中**只有这一处改动**。

## 2. 行为变化

| | 改动前（`b0acadb`） | 改动后（`5ed0f38`） |
| --- | --- | --- |
| 派单给该时段已批准请假的员工 | 允许，照常写入 `task` | 抛 `422 / 42200`「该人员该时段已批准请假，不能派单」 |

- 判定条件：`staff_leave` 存在 `staff_id = 派单对象`、`status = 'APPROVED'`、`start_at < slot.end_at AND end_at > slot.start_at` 的记录。
- 只读检查，不写库、不改状态机、不影响事务内其它步骤。
- 影响面：门店端派单接口 `POST /api/slots/:id/assign`（以及复用该方法的所有派单入口）。未改任务状态、未改结算与收入口径。
- 边界：仅拦截 `APPROVED`；`PENDING` 请假仍可派单（由请假审批时的「进行中场次」校验兜底），已进行中的场次不会被这条守卫影响（派单只在开演前发生）。

## 3. 为什么它属于越界

这是派工层（`slots.service.assign`）的准入规则变更，按团队规则应先停下说明再改；本次未先确认即写入，属流程问题。功能上它服务于「请假与任务联动」，但落地位置在派单侧，需独立验收。

## 4. 回退方式（任选其一）

**方式 A：按提交整体回滚该文件（推荐，文件仅此一处改动）**

```bash
cd /workspace/storyhouse-booking-h0rooofw
git checkout b0acadb -- apps/api/src/modules/slots/slots.service.ts
git diff --stat b0acadb -- apps/api/src/modules/slots/slots.service.ts   # 应为空输出
```

**方式 B：只删这一块**

删除 `slots.service.ts` 中 `682`–`696` 行（从注释 `// 请假与任务联动：已批准的请假时段禁止再派单（NPC-P0）` 到该 `if` 块结束的 `}`），保留其后的「拒单遗留 OPEN 补位」逻辑。

回退后需执行：

```bash
npm run typecheck
npx jest --config apps/api/jest.config.js apps/api/src/modules/staff   # 请假相关单测
```

回退**不影响**：
- `staff-leave.service.ts` 中「审批请假时拦截进行中场次」的校验（属请假流程，不在此项范围内）；
- `staff_leave` 与 `task` 的联动、结算与换班逻辑。

## 5. 测试判定建议

- 重点回归：`POST /api/slots/:id/assign` 现有 e2e（含派单成功、重复派单、跨店拦截等用例）。
- 新增正向用例：该员工有 `APPROVED` 请假且时段重叠 → 返回 `422/42200`；请假时段不重叠 → 派单成功。
- 若现有派单用例出现非预期 422（例如种子数据里存在历史 `APPROVED` 请假），即视为影响现有派单，按方式 A 回退。

## 6. 当前状态

- 代码：保留守卫，**未回退**。
- 仓库：`feature/v1.2-npc-p0` @ `5ed0f38`，**未 push、未 merge**。
- 本说明文件为新增未跟踪文件，未提交；回传的 bundle 仍对应 `5ed0f38`。
