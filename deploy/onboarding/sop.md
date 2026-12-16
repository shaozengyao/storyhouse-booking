# 开店数据代录 SOP（B1-5）

> 范围：**只做开店数据代录**（门店信息 / 场地 / 主题 / 人员）+ 主题可售最小路径。
> **不含员工代客下单、改价折让、线下收款登记、订单代建**——属 B2-7 待拍板；B1 内零新增页面。
> 对外话术：代客下单由前台在 B2 提供，当前请用线下登记 + 系统锁位。

## 1. 交付物

| 文件 | 用途 |
|---|---|
| `templates/1-shop.csv` | 门店基础信息（1 行） |
| `templates/2-rooms.csv` | 场地与可承载主题 |
| `templates/3-themes.csv` | 主题与价格、人数、时长 |
| `templates/4-staff.csv` | 人员、技能、可排班主题 |
| `import-onboarding.mjs` | 校验 + `--dry-run` + 受控写入 |
| `deploy/sql/theme-review-approve.sql` | 平台受控致 APPROVED（B2.5 起已停用，改由运营端 `/ops/themes/reviews` 审核；文件保留 30 天仅作应急） |

模板首行是表头，**表头由产品签字定版**；示例数据仅为格式示意，交付门店前删除。

## 2. 字段口径

### 1-shop.csv
`name,city,address,phone,business_open_time,business_close_time`
- 时间 `HH:mm`；开始时间必须早于结束时间；只更新 `--shop-id` 指定的门店。

### 2-rooms.csv
`name,capacity,status,theme_names`
- `status`：`IDLE` / `MAINTENANCE`。
- `theme_names`：多个用 `|` 分隔，必须存在于 `3-themes.csv` 或门店已有主题。

### 3-themes.csv
`name,type,duration_min,buffer_min,min_players,max_players,price_package_yuan,price_seat_yuan,deposit_value,selling_points`
- `type`：`SCRIPT` / `ESCAPE` / `NPC_HALL`；价格单位**元**，脚本写入时转分。
- `min_players ≤ max_players`；`deposit_value` 为 0–1 的比例（默认 0.3）。
- 新主题写入为 `DRAFT`（不可售），必须走第 5 节才可售。

### 4-staff.csv
`name,phone,employment_type,skills,theme_names`
- `skills`：`DM` / `NPC` / `CONTROL` / `MAKEUP`，多个用 `|` 分隔。
- 每个主题至少要有一名 `DM`（含未限定主题的通用 DM），否则 `--dry-run` 报「没有可排班的 DM」。

## 3. 代录顺序（单店目标 ≤60 分钟）

1. 向门店收**标准表**（只收本目录 4 张表，不收原始 Excel/聊天记录）。
2. 填表并自查：主题名、场地名、手机号在表内不得重复。
3. 跑 dry-run：`npm run onboarding:dry-run -- --dir <目录> --shop-id <门店ID>`。
4. 按报告修表，直到 0 error（warning 与门店确认）。
5. 双人复核：`--operator`（执行人）与 `--reviewer`（复核人）必须是不同的人。
6. 正式写入：`npm run onboarding:import -- --dir <目录> --shop-id <ID> --operator 张三 --reviewer 李四`。
7. 走主题可售路径（第 5 节）。
8. 门店端抽查：主题、场地、人员、排期各建 1 条验证。

## 4. 校验与回滚

`--dry-run` 报出：
- 必填缺失（门店/主题/场地/人员逐字段）；
- 重名（主题名、场地名、手机号，含与库内已有数据比对）；
- 技能不匹配（非法技能值、关联主题不存在、主题缺 DM）；
- 数值非法（人数、时长、价格、营业时间）。

写入规则：
- 全部写入在**一个事务**内，任一条失败整体 `ROLLBACK`，不留半套数据；
- 每条写入同步写 `audit_log`（`action=ONBOARDING_IMPORT`，含 operator/reviewer）；
- 脚本不提供 DELETE；误录数据由 DBA 在维护窗口按审计记录人工回滚，禁止脚本裸删。

## 5. 主题可售最小路径（5 分钟内可售）

1. 门店端对代录主题执行「提交审核」：`POST /api/themes/:themeId/submit-review`（`DRAFT/REJECTED → PENDING`，写 `theme_review` 快照与审计）。
2. 平台执行受控脚本：
   ```sql
   SET @theme_id = <ID>; SET @submit_no = <提交序号>; SET @ops_user_id = <运营账号>;
   SET @review_note = '资料齐全';
   -- B2.5 起停用：改由运营端主题审核工作台完成放行
   -- SOURCE deploy/sql/theme-review-approve.sql;
   ```
   仅允许 `PENDING → APPROVED`，写 `THEME_REVIEW_APPROVE` 审计；重复执行 `affectedRows=0`。
3. 门店端确认主题状态为「已通过」后即可建场售卖。

## 6. 验收对照（B1-5）

| 验收 | 举证 |
|---|---|
| 1 店 3 主题/2 场地/5 人员 ≤60 分钟可用 | 第 3 节步骤计时记录 + 门店端抽查截图 |
| dry-run 报必填缺失/重名/技能不匹配 | `--dry-run` 输出报告（第 4 节） |
| 写入走事务 + 双人复核 + 审计，失败整体回滚 | 脚本 `beginTransaction/rollback` + `audit_log` 查询 |
| 代录主题 5 分钟内可售且有审计 | `theme_review` / `theme.review_status` / `audit_log` |
| B1 交付物无「代客下单」入口或文案 | 路由与页面清单检索（`apps/store/src/router`、`apps/mini/src`） |
