# B2 验收清单（v1.1-b2）

> 依据 `product-review.md` v2.4 §8 Batch 2。本批从 `f7a4a35` 开 `feature/v1.1-b2`，只做不依赖外部资质的一组：
> B2-1 Excel 导入、B2-3 经营周报、B2-4 今日可约、B2-5 订阅消息。
> B2-2 员工自助只出范围与影响报告（见第 6 节），未写代码；B2-7 / B2-8 继续冻结。

## 0. 编号对照（避免与复盘编号混淆）

| 本批顺序 | 你的编号 | 复盘 §8 编号 | 事项 |
|---|---|---|---|
| 1 | B2-1 | **B2-2** | Excel 导入向导（PS-32） |
| 2 | B2-3 | B2-3 | 经营周报（PS-31） |
| 3 | B2-4 | B2-4 | 今日可约解禁（PS-30 / PL-23） |
| 4 | B2-5 | B2-5 | 订阅消息（4 条模板） |
| — | B2-2 | **B2-1** | 员工自助轻端：只报告，未开工 |

## 1. B2-1 Excel 导入（PS-32）

| 验收项 | 实现 / 举证 |
|---|---|
| 模板与 B1-5 同源 | `apps/api/src/modules/imports/import-spec.ts` 表头与 `deploy/onboarding/import-onboarding.mjs` 完全一致；`GET /api/store/imports/templates?type=THEME\|ROOM\|STAFF` 返回列定义 + 样例行 + 带 BOM 的 CSV |
| 校验（行号 + 原因） | 主题：必填/类型/时长/人数倒挂/价格/定金比例/卖点提醒；场地：容量/状态/承载主题必须存在；人员：手机号格式与重复/用工类型/技能枚举/关联主题；逐行 `OK/WARN/ERROR` |
| dry-run 不写业务数据 | `POST /api/store/imports/validate` 只写 `import_batch(VALIDATED)` + `import_row`，业务表零写入；错误行 `canConfirm=false` |
| 事务回滚 | 确认导入 `POST /api/store/imports/:batchNo/confirm` 单事务写业务表 + `audit_log`；任一步失败整体回滚，批次置 `FAILED` 并返回 422 |
| 审计 | 同事务写 `IMPORT_CONFIRM`（门店、操作人、批次、类型、行数、创建数量） |
| 同文件幂等 | `sha256(内容)` + `uk_import_file(shop_id, import_type, file_hash)`；重复预检复用批次，已确认再传返回 409 并带原批次号 |
| 仅店长可导 | 控制器 `@Roles(SHOP_MANAGER)`；e2e 前台账号 403 |
| 敏感字段 | 人员手机号只用于写入 `staff`，预检/详情响应统一脱敏 `137****1234` |
| 前端向导 | 设置 → 导入：选类型 → 下载模板 → 上传/粘贴 CSV → 预检结果 → 确认导入；`components/settings/ImportWizard.vue` |
| 错误行导出 | `GET /api/store/imports/:batchNo/errors.csv`：错误/提醒行 + 行号 + 原因 + 脱敏字段，带 BOM；向导内“导出错误行”按钮 |

**边界**：文件格式为 UTF-8 CSV（Excel 可直接打开/保存），未引入 .xlsx 解析依赖；若必须直读 .xlsx，需要新增解析库并单独做安全评审（当前不擅自加依赖）。单次 ≤500 行 / 2MB。

## 2. B2-3 经营周报（PS-31）

| 验收项 | 实现 / 举证 |
|---|---|
| 指标与看板同口径 | 逐日看板 = 场次开场日命中 AND 支付日命中；周汇总同公式（`DATE(paid_at)=DATE(start_at)` 且都在本周），实收 = 支付 − 退款成功 |
| 接口 | `GET /api/store/reports/weekly?shopId=&weekStart=`；`POST /api/store/reports/weekly/push` |
| 落库 | `shop_weekly_report` 按 `(shop_id, week_start)` upsert，写 `prev_week/top_themes/todo/suggestion/version`；零 DDL |
| 无数据周 | `hasData=false` + “本周无经营数据”，不臆造指标 |
| 下周待办只列可执行项 | 复用 B1 的 5 个待办 key：`grouping / diff1 / missingDm / pendingStart / refundPending`（无 `pendingReset`），WHERE 与 PS-37 chip 同一套 |
| 推送 | 站内消息发给 `shop_member` 的 ACTIVE 店长（`N-16`）；订阅消息/企微返回 `EXTERNAL_BLOCKED`，不伪造 SENT；`push_status` 落库，失败可重试 |
| 门店开关 | `shop_rule_config.weekly_report_enabled`，关闭后推送 422 |
| 权限 | 店长 / 财务可看，前台 403；推送仅店长 |
| 前端 | 侧栏“周报”（仅店长/财务可见）→ `WeeklyReportView.vue`：周切换、四项指标与环比、Top3 主题、待办、建议、推送 |
| 入参校验 | 非法 `weekStart`（格式或日期不存在）返回 **400**，不落 SQL |
| 推送开关 | `shop_rule_config.weekly_report_enabled`，关闭后推送 422 |

## 3. B2-4 今日可约（PS-30 / PL-23）

| 验收项 | 实现 / 举证 |
|---|---|
| 服务端开关 | 读 `shop_rule_config.daily_offer_enabled`；**无配置行时默认关**，存量店按库值（种子为 1，可在设置→规则关闭）；关闭时玩家列表返回 `[]`、`public/daily-offers/feature` 返回 `enabled=false`、放量/推送 422；前端构建开关 `VITE_FEATURE_DAILY_OFFERS` 仍默认关 |
| 放量 | 沿用已有 `POST /shops/:shopId/daily-offers`，校验场次未开场/未过截止/未成局/未满/小程序可见 |
| 特价最低价保护 | `promo_min_price_ratio`（默认 0.5）：特价不得低于原价 × 比例，也不得低于 1 元；服务端 422 兜底，前端二次确认后先做同规则提示 |
| 二次确认 + 审计 | 前端 `ElMessageBox.confirm`；后端 `DAILY_OFFER_PUBLISH` 审计记录 before/after 价格 |
| 限频 1 次/天/店 | 推送按 `notify_marketing_daily_limit`（默认 1）校验，超出返回 409 |
| 曝光/点击/成交 | 现有 `exposure_count/click_count/order_count` 保留并在放量池展示 |
| 门店开关配置 | 设置 → 规则新增“今日可约”开关、“特价下限（%）”、“经营周报推送” |

## 4. B2-5 订阅消息（4 条模板）

| 验收项 | 实现 / 举证 |
|---|---|
| 4 条模板 | `N-02 拼场还差 N 人`、`N-03 拼场即将截止`、`N-04 已成局`、`N-06 未成局已退款`（product-review §8 的 4 条）；`GET /api/public/subscription-templates` |
| 授权落库 | `POST /api/mini/subscriptions` 写 `subscribe_grant`（ACCEPT/REJECT、场景码、来源页、授予时间） |
| 去重 | 同一玩家 + 模板的有效 ACCEPT 幂等返回原记录 `duplicated=true`；拒绝后 7 天内重复 REJECT 也幂等 |
| 拒绝静默 | `reject_until = +7 天`（R-22） |
| 不伪造 SENT | 真实下发未接入：发送验证只写 `notification_record(status=MOCK_SENT, fail_code=EXTERNAL_BLOCKED)`，响应 `status=EXTERNAL_BLOCKED`；同一天同模板同接收人按 `biz_key` 去重 |
| 门店可见 | 设置 → 通知：4 条模板、微信模板 ID 未配置、授权/拒绝/已用计数、`EXTERNAL_BLOCKED` 标签、验证发送按钮 |
| 玩家入口 | 支付成功页“接收提醒”按钮：只调授权接口落库并提示模板审核中，不伪造微信下发 |
| 站内可用 | 模板未过审不影响站内消息（B1-2 消息中心继续工作） |

## 5. 测试与验证

- typecheck：`npm run typecheck`（api / store / mini）通过。
- 单测：`npm test` → api **81/81**、store **14/14**（新增 `import-spec.spec.ts`、`weekly-report.spec.ts`）。
- e2e：`DB_USERNAME=sh_app … npm run test:e2e` → **59/59 通过**（原 55 + B2 4 条）。
- build：`npm run build` 通过（API + Store）。
- 新增 e2e：`apps/api/test/b2.e2e-spec.ts`
  - 导入：模板 → 预检（手机号脱敏）→ 确认（主题 DRAFT）→ 同文件 409 → 错误行 422 → 场地/人员导入 → 前台 403。
  - 周报：指标可算 → 推送站内 → 订阅/企微 `EXTERNAL_BLOCKED` → 无 `SENT` 记录 → 前台 403。
  - 今日可约：开关关 → 列表空 + 入口 false + 放量 422；开 → 低于 50% 特价 422；有效特价 201；重复推送 409。
  - 订阅消息：3 模板 → 授权/拒绝去重 → 拒绝 7 天 → 发送 `EXTERNAL_BLOCKED` → 记录 `MOCK_SENT`。

## 6. B2-2 员工自助：范围与影响（未开工）

**产品定义（复盘 §10 D-5）**：员工端形态有 3 个选项——① 微信内 H5 独立工程；② 复用门店端 `/m`；③ 玩家小程序分包。复盘建议 **③ 分包**，不新增第三个工程。

**若按 ③ 落地的范围**
- 任务列表/详情：接单、拒单（回 `OPEN` 保留历史）、完成/打卡；
- 请假申请与门店审批；我的收入（只读，不含手机号与订单金额明细）；
- 小程序分包 `staff/` + 扫码绑定（`staff_wechat_bind` 已建）、一次性令牌；
- 开放 `/api/staff/*`（现默认 404 的 `StaffTasksController` 需补打卡/请假/我的收入与权限）；
- 派单三栏与代确认入口（UI P1-04）。

**影响**
- 前端：新增分包页面与分包构建配置，不改玩家主包路由；不改第三个工程，符合“只建两个工程”。
- 后端：`/api/staff` 从占位转实现；员工与玩家身份隔离、绑定率低会导致接单率假低；拒单后无人可派（跨店调剂 V1.2）。
- 数据：`staff_wechat_bind` / `staff_leave` 表已就绪，零 DDL；需明确“员工不可见金额与手机号”的字段裁剪。
- 测试：需新增员工端登录/绑定、接拒单状态同步、撞号引导的 e2e。

**结论**：按 D-5 ③ 分包可在 B2 内做，不动主包、不加工程；但需要你确认形态与“请假审批人”口径后再开工，本批未写任何员工端代码。

## 7. 外部依赖与未做项

| 项 | 状态 | 说明 |
|---|---|---|
| 订阅消息真实下发 | `EXTERNAL_BLOCKED` | 模板未过审、类目资质未齐备；已落授权与失败记录，未伪造 SENT |
| 企微卡片 / 短信兜底 | `EXTERNAL_BLOCKED` | 周报与订阅消息仅站内可用 |
| .xlsx 原生解析 | 未做 | 仅 CSV（Excel 兼容），需新增依赖时单独评审 |
| B2-2 员工自助 | 未开工 | 见第 6 节，等形态确认 |
| B2-6 稳定性治理 | 未做 | 不在本批 |
| B2-7 代客下单 / B2-8 报价页 | 冻结 | 未触碰 |

## 8. 验收修复记录（第二轮）

| # | 级别 | 问题 | 修复 | 举证 |
|---|---|---|---|---|
| 1 | P0 | 周报 `AS empty` 撞 MySQL 8 保留字，周报接口 500 | 改 `AS emptyCount` 并同步取值；全仓 `AS <alias>` 扫描仅此一处保留字 | `GET /reports/weekly` 200；b2 e2e |
| 2 | P1 | 最小权限脚本缺导入/周报表，实跑 1142 | `least-privilege-grants.sql` 补 `import_batch` / `import_row` / `shop_weekly_report` 的 SELECT/INSERT/UPDATE（无 DELETE） | 本地撤销 `sh_app` 全部权限后按脚本重授，全量 e2e 用 `sh_app` 跑通 |
| 3 | P1 | 重复预检 `DELETE import_row` 与应用账号无 DELETE 冲突 | 改为 `INSERT ... ON DUPLICATE KEY UPDATE`（`batch_id,row_no` 幂等覆盖），应用账号无 DELETE | 同文件重复预检 e2e；`DELETE` 探针返回 1142 |
| 4 | P1 | 周报实收 25200 vs 看板 20200（跨日预付订单被周报多算） | 周汇总改为与看板逐日完全同公式：`DATE(paid_at)=DATE(start_at)` 且两者都在本周 | e2e 断言周报实收 = 本周 7 天看板实收之和（20200） |
| 5 | P2 | 周报待办 `filter=grouping`、`pendingReset` 无人消费 | 待办改用 B1 的 5 个 key（`grouping/diff1/missingDm/pendingStart/refundPending`），WHERE 与 PS-37 chip 同一套 | e2e 断言 5 个 key 顺序 |
| 6 | P2 | 非法 `weekStart` 返回 422 | 改为 400（格式 + 真实日期双校验） | e2e `2026-02-30` → 400 |
| 7 | P2 | 导入错误行无法带走 | 新增 `errors.csv` 导出 + 向导按钮 | e2e 校验 BOM 与 `2,错误` |
| 8 | P2 | 订阅模板 product-review 4 条、实现 3 条 | 对齐为 `N-02/N-03/N-04/N-06`；小程序支付成功页加“接收提醒”授权入口（真实未接，只落授权并标 `EXTERNAL_BLOCKED`） | e2e 4 模板；`pages/success` 入口 |
| 9 | P2 | 客单价不同源：周报用支付额、看板用净额（退款 100 时 20200 vs 20100） | 新增唯一 helper `avgTicketFen(net, completed)`，看板与周报同公式同日期基准：净实收 / 完成订单数 | 单测 2 条；e2e 断言周报客单价 = 本周看板净实收加权 / 完成单数 |
| 10 | P2 | MySQL 8 默认 `caching_sha2_password`，API 首连 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` | 连接配置显式 `allowPublicKeyRetrieval: true`，并在 README「数据库约定」写明与 `mysql_native_password` 二选一 | mysql2 源码确认该开关生效；最小权限 e2e 连接通过 |

## 9. P3 backlog（本轮不修）

| 项 | 说明 |
|---|---|
| Top3 主题跨日预付 | 预支付订单的主题归属仍可能落在支付日/开场日之外，需产品确认口径 |
| 空场含未来 | 周未结束时的“空场”包含尚未开场的场次，需按“已过时点”重算 |
| issues 为空 | 周报建议在无异常时为空数组，前端需补空态文案 |
| 超长文本 | 主题名/建议超长时的截断与 tooltip |
| mini shopId 固定 | 小程序当前写死门店 1，需按扫码/定位解析 |

