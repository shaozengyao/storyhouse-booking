# NPC 端 P0（入戏版）交付报告

- 分支：`feature/npc-immersive-20261218-1618`
- 最终基线：`feature/push-open-immersive-20261218-1114` @ `1105bb8`（玩家 P0 修复版，基于最新 `main` `3006920`）
- 合并方式：以玩家 `1105bb8` 为父提交重建 NPC 分支（等效 rebase），共享 tokens/components 全部取玩家版；NPC 只叠加五页、`staff-npc`、`npc.scss`、只读口径 e2e 与本次 P1 修复
- 状态：**最终版，待产品/运营复测**
- 交付时间：2026-12-18（Asia/Shanghai）
- 边界：未合并 main、未 push、未 force、未改 `apps/store`、未改根 README

> **P0 状态**：S-01 今日工作台、S-02 任务详情、S-03 时间轴、S-05 绑定身份、S-10 我的均已完成并通过全部校验。
> 核销、玩家核验/到齐、异常上报/手册/剧本**未实现**，仅在 S-02 保留一句“后续版本能力”静态说明，无点击入口。
>
> **P1 修复（本次新增）**：已绑定员工在新会话/本地令牌丢失后进不去工作台（绑定页显示已绑定 → 点进入被 home 弹回绑定页），已通过「静默换取员工令牌」闭环修复，详见 §2。
>
> **NPC 只读边界**：所有页面只消费既有 staff GET 接口；不返回、不展示玩家姓名/电话/人脸，`npc-immersive-p0` 3 条 e2e 锁定该口径。

---

## 1. 实现范围（仅 P0 五页/状态）

| 页面 | 路径 | 实现要点 |
| --- | --- | --- |
| S-01 今日工作台 | `apps/mini/src/staff/pages/home/index.vue` | 首屏「下一场」票根大卡：开演时间 + 到场时间 + 距到场/距开演倒计时 + 主题/场地 + 角色位/角色名 + 状态章；唯一主行动（接单/到场打卡/完成本场/撤销待确认）+ 任务详情；今日/明日切换；今日任务列表（时间、主题·角色、场地、人数、到场、状态）；补位邀请接受/拒绝（拒绝须写原因）；无任务空态给「店内还有 N 场在等人」 |
| S-02 任务详情 | `apps/mini/src/staff/pages/task/index.vue` | 信息顺序改为 角色 → 时间/场地 → 注意事项 → 时间记录 → 预估结算；只展示场次与角色，不含剧本/手册/线索/玩家信息；完成本场二次确认写清「不可撤销、按门店结算」；拒单抽屉保留原因校验；底部固定单手操作区 |
| S-03 今日时间轴（新增） | `apps/mini/src/staff/pages/timeline/index.vue`、`pages.json` | 打卡与场次节点（到场/开演/收工）合并后按时间排序；当前节点琥珀高亮 +「现在」文字，下一节点显示倒计时；节点状态用「已过/现在/接下来/未到」文字 + 颜色 + 边框三重编码；底部固定「回工作台 / 看这场任务」 |
| S-05 绑定身份 | `apps/mini/src/staff/pages/bind/index.vue` | 保留手机号 + 验证码 + 微信手机号授权 + 扫码/邀请码流程，仅做暗色票根视觉改造；换绑仍提示联系店长，员工端不提供自助解绑；本次新增新会话静默恢复入口 |
| S-10 我的 | `apps/mini/src/staff/pages/my/index.vue` | 员工姓名/角色/门店/脱敏手机号 + 今日角色；今日班次（上班/下班打卡）+ 今日场次/待接/进行中/已完成统计；常用入口（时间轴、我的场次、换班、收入、审批）与设置（换绑、返回玩家版）；不展示玩家姓名/电话/人脸 |

明确不做（无入口、无接口）：
- 核销（仍在前台 PC）
- 玩家核验/到齐确认（P1 提案）
- 异常上报、本场手册、剧本/线索（P1/P2）
- 上述能力仅在 S-02 以一句静态说明出现：「本场手册、到齐确认、异常上报为后续版本能力，当前版本不提供。」不可点击。

## 2. P1 修复：已绑定员工新会话进不去工作台

**现象**：已绑定员工在新会话（本地 `sh_staff_token` 丢失）进入时，绑定页显示「已绑定」，点「进入员工工作台」后 `home.load()` 的 `ensureStaffSession()` 直接打回绑定页；绑定页没有用玩家身份换回员工令牌的入口，`bind` 又强制短信验证码，导致死循环。

**根因**：`ensureStaffSession()` 只读本地 `sh_staff_token`，缺失即同步 `redirectTo` 绑定页；玩家侧入口卡 `/mini/staff/entry` 只返回绑定态，不签发员工令牌。

**修复（前后端各一处，最小闭环）**：
- 后端新增 `POST /api/staff/auth/session`（`StaffAuthController.session` → `StaffAuthService.restore`）：
  - 鉴权与绑定接口同口径：`@Roles(Role.PLAYER)` + `@AllowPlayerInStaff()`，用玩家令牌中的 `wxUserId` 取 openid；
  - 绑定判定与玩家侧 `entry()` **完全一致**（`staff_wechat_bind.app_id='mini_staff' AND status='ACTIVE'`），避免「入口卡说已绑定、换令牌说未绑定」的口径分叉；
  - 命中后复用 `issueToken()` 签发 7 天员工令牌，返回 `{ accessToken, tokenType, expiresIn, staff }`，`staff` 只含脱敏手机号与门店/角色；
  - 未绑定/员工停用统一 401 `{code:40100}`，不泄露员工档案存在性以外信息，不含任何玩家 PII。
- 前端 `apps/mini/src/utils/staff-api.ts` 新增 `restoreStaffSession()`：本地已有员工令牌直接通过；缺失且存在玩家令牌时静默调用上述接口并写入 `sh_staff_token`；失败返回 `false`。
- `home.load()`：先 `restoreStaffSession()` 再 `ensureStaffSession()`；员工令牌过期（`登录状态已失效`）时清本地令牌、静默换回并重试一次，避免被弹回绑定页。
- `bind` 页：`onShow` 时先静默恢复再取 `fetchStaffMe()`，进入工作台前再兜底恢复一次，失败才提示「员工登录已失效」。

**边界**：只新增员工令牌签发入口，不改绑定/解绑规则、不改状态机；响应与页面仍不出现玩家姓名/电话/人脸。

## 3. 共享组件与样式复用

- 复用玩家端 `apps/mini/src/styles/immersive-tokens.scss`（颜色/字体/间距/纸张 token）与 `immersive.scss` 的全局 `.ix-*` 层，未改其值（以玩家 `1105bb8` 为准）。
- 复用 `components/immersive/IxGrain.vue`（颗粒层）、`IxCountdown.vue`（倒计时，`mode="phrase"`）。
- 复用 `staff/components/staff-tabbar.vue` 与既有 `staff-api.ts`、`staff-p0.ts`；仅新增 `restoreStaffSession`，未改既有函数行为。
- `apps/mini/src/staff/styles/npc.scss`：NPC 工具化暗色层（中性冷底、琥珀主行动、票根/印章/时间轴），字号用 px 固定保证 320 下正文 ≥12px。
- `apps/mini/src/utils/staff-npc.ts`：纯函数取数口径（下一场、倒计时、今日统计、时间轴合并、打卡摘要），供四个页面共用。

## 4. 数据与契约变更

- 数据库：**零改动**（无迁移/回滚/seed 变更）。
- 接口：**新增 1 个** `POST /api/staff/auth/session`（仅签发员工令牌）。
- 契约：`packages/contracts/src/endpoints/staff.ts` 登记该端点（`auth: {kind:'staff', roles:['PLAYER']}`），已执行 `npm run contracts:generate`；路由总数 359 → 360。
- 权限矩阵：已执行 `npm run permissions:generate`，360 端点 / 10 身份 / 3600 单元格 / 27 模块，状态码分布 `200:884 / 201:370 / 204:3 / 401:333 / 403:2010`。
- 其它只读复用现有 staff 接口（全部 GET）：`/staff/me`、`/staff/tasks?scope=`、`/staff/tasks/:id`、`/staff/tasks/:id/timeline`、`/staff/schedule`、`/staff/attendance`、`/staff/gap-invites`；写操作沿用既有 `accept|cancel-hold|complete|reject|time-logs|gap-invites/:id/respond`（未改状态机）。
- 与新基线的对齐：玩家 `1105bb8` 的结算单页不再接收 `?month=`，NPC 任务页「查看结算单」同步改为直达，不带月份参数，避免跳到与页面预估不一致的月份。

## 5. 验证证据（本机干净库）

| 项目 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `npm run typecheck` | 通过（api / store / mini） |
| mini 单测 | `npm run test -w @storyhouse/mini` | **95 例通过**（含 `staff-npc.spec.ts` 13 例） |
| H5 构建 | `npm run build:h5 -w @storyhouse/mini` | Build complete |
| 微信小程序构建 | `npm run build:mp-weixin -w @storyhouse/mini` | Build complete |
| 契约校验 | `npm run contracts:check` | 33 passed / 0 failed（360 条路由） |
| 权限矩阵 | `npm run permissions:verify` | 端点 360 / 身份 10 / 单元格 3600 / 模块 27，全覆盖通过 |
| 干净库全量 e2e | `db-v2/bootstrap.sh` + `npm run test:e2e -- --forceExit` | **40 suites / 331 tests 全通过** |

新增 e2e：
- `npc-immersive-p0.e2e-spec.ts`（3 例）：`/staff/tasks`、`/staff/me`、`/staff/tasks/:id(/timeline)` 不返回玩家姓名/电话/人脸，手机号仅脱敏 `1xx****xxxx`。
- `staff-session-restore.e2e-spec.ts`（3 例）：
  1. `SR-01` 未绑定微信 → `POST /staff/auth/session` 返回 401（code 40100），不签发令牌；
  2. `SR-02` 已绑定微信 → 无员工令牌也能换回，响应仅含脱敏手机号，无玩家 PII；
  3. `SR-03` 换回的令牌可直接访问 `/staff/me` 与 `/staff/tasks`（新会话可直接进工作台）。

截图与布局校验（375 / 320 各 6 张，均在 `deliverables/npc-immersive-20261218/screenshots/`）：

| 用例 | 视口宽 | 横向溢出 | 最小正文 |
| --- | --- | --- | --- |
| S-01 有下一场 | 375 / 320 | 0 / 0 | 12px / 12px |
| S-01 无任务 | 375 / 320 | 0 / 0 | 12px / 12px |
| S-02 任务详情 | 375 / 320 | 0 / 0 | 12px / 12px |
| S-03 时间轴 | 375 / 320 | 0 / 0 | 12px / 12px |
| S-05 绑定身份 | 375 / 320 | 0 / 0 | 12px / 12px |
| S-10 我的 | 375 / 320 | 0 / 0 | 12px / 12px |

`layout-report.json` 为逐用例实测（overflow、minFont、offenders），本次 12 张均 `overflow=0`、`min=12`、`offenders=[]`。

## 6. 视觉与可用性

- 沿用「数字道具箱」：暗色舞台底、米色票根、印章状态、卡牌列表；NPC 端更克制、信息优先。
- 颜色：中性冷底 + 琥珀主行动 + 朱砂印章；状态同时用文字（待接单/已接单/已到岗/已完成/待店长确认）、颜色、边框编码。
- 字号：正文用 px 固定，375/320 下最小 12px；≤350px 只收紧间距与超大数字。
- 动效：仅首屏下一场卡 8px 上移，`prefers-reduced-motion: reduce` 时关闭。
- 触控：主按钮 50px、次按钮 44px，底部操作固定在拇指区。
- 口吻：系统口吻 + 角色名，无角色台词、无「抽卡/盲盒/随机角色」。
- 隐私：不展示玩家姓名、电话、人脸；员工本人手机号脱敏。

## 7. 未实现 / 已知限制

- 核销、玩家核验/到齐、异常上报/手册/剧本按范围不做，仅有静态「待开放/后续版本」文案。
- 设计稿的「当班 17:30–22:30」无数据字段，未实现；今日班次以打卡与场次统计呈现。
- seed 演示场次未写 `playerCount`，截图中人数显示「待确认」（真实场次有报名人数时显示实际值）。
- 截图基于 H5 渲染；mp-weixin 仅验证构建通过，未在真机取图。
- 已知偶发（非 NPC 范围）：干净库首次全量 e2e 在 `b1-messages.e2e-spec.ts:167` 出现 1 次失败（期望未读 0、实得 1，拼场成功异步站内信时序竞态）；第二次干净库重跑 **331/331 全通过**，与 NPC/员工会话改动无关。建议玩家侧后续在该用例前置清理或等待该通知。

## 8. 本次改动文件

新增/修改（相对玩家 `1105bb8`）：
- `apps/api/src/modules/staff/staff-auth.controller.ts`（+`POST auth/session`）
- `apps/api/src/modules/staff/staff-auth.service.ts`（+`restore()`）
- `apps/mini/src/utils/staff-api.ts`（+`restoreStaffSession()`）
- `apps/mini/src/staff/pages/{home,task,timeline,bind,my}/index.vue`
- `apps/mini/src/staff/styles/npc.scss`、`apps/mini/src/utils/staff-npc.ts`、`staff-npc.spec.ts`
- `apps/mini/src/pages.json`（新增 `staff/pages/timeline/index`）
- `apps/api/test/npc-immersive-p0.e2e-spec.ts`、`apps/api/test/staff-session-restore.e2e-spec.ts`
- `packages/contracts/src/endpoints/staff.ts`、`generated/*`、`test/contract.test.mjs`（360 条路由）、`docs/b3-3b-permission-matrix.md`
- `deliverables/npc-immersive-20261218/*`（本报告与截图）

## 9. 复现命令（本机）

```bash
# 1) 干净库
mysql -h127.0.0.1 -P3307 -uroot -prootpass -e "DROP DATABASE IF EXISTS storyhouse;"
export DB_HOST=127.0.0.1 DB_PORT=3307 DB_DATABASE=storyhouse \
  DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=rootpass \
  APP_DB_HOST=127.0.0.1 APP_DB_PASSWORD=sh_app_pass_2026 \
  ALLOW_DEMO_SEED=1 NODE_ENV=test MINI_MIN_SUPPORTED_VERSION= V1_STAFF_NAMESPACE_ENABLED=false
bash db-v2/bootstrap.sh

# 2) 全量 e2e（e2e 清理用 DBA 账号，需同时提供 DB_ADMIN_*）
DB_USERNAME=root DB_PASSWORD=rootpass \
DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=rootpass \
npm run test:e2e -- --forceExit

# 3) 前端校验
npm run typecheck
npm run test -w @storyhouse/mini
npm run build:h5 -w @storyhouse/mini
npm run build:mp-weixin -w @storyhouse/mini
npm run contracts:check
npm run permissions:verify
```

截图数据为本地演示数据（员工阿杰今日 1 场 19:00，员工苏芮今日 0 场），仅用于视觉验收，未写入任何迁移或 seed。
