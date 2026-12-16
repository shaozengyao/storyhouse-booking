# P0「内容真相层」+ AI-01 · rebase 复测报告（49d2173）

- 复测人：测试工程师（独立，未改代码）
- 日期：2026-12-16
- 被验代码：`feature/v1.2-p0-content` @ `49d2173`（基于 `preview/v1.2-integration` `f21a69e`），三提交：`380c499` → `8b3f989` → `49d2173`
- Bundle 校验：`git bundle verify` 通过（完整历史，`refs/heads/feature/v1.2-p0-content` = `49d217312dd046b29d51cd25ec8e54fef1d7fe20`）
- 规格：`player-experience-synthesis.md` §2 / §2.1 / §5 AI-01
- 证据：本目录 `screenshots/`（24 张）、`logs/`（typecheck、单测、mini 构建、全量 e2e、UI 断言、软删 API、埋点落库、基线对照、环境）

## 一、结论

**GO。** 首轮两个 P1 均已闭环，P0 六项在整合基线上无回归；整合回归（块④软删、S1、B2-1 员工入口）未被改坏。新增 1 个 P2（选场类埋点缺 `slotId` 参数）不影响玩家可见行为，建议本批顺手修或在下一批收口。

| 上轮问题 | 状态 | 本轮证据 |
|---|---|---|
| P1-1 埋点只写日志不落库 | **已闭环** | 实跑页面产生 9 条 `track_event`：8 类最小集 + `slot_view`，`app_source=MINI`，`object_type/object_id` 正确（`logs/track-event-rows.json`） |
| P1-2 素材查询缺 `deleted_at IS NULL`（回退块④） | **已闭环** | 详情 / 列表 / 分享落地三处全部过滤软删；库内保留 3 行软删素材做反向对照（`logs/soft-delete-api.json`） |
| 新增 P2-1 选场类埋点 `slotId` 为空 | **新发现（非阻断）** | `slot_view`/`slot_order_click` 落库 `object_type=theme、props.slotId=null`，与 §2.1「关键参数 slotId,mode」不符 |

## 二、P1 闭环验证

### P1-1 埋点真正落库（不是只看 tracked:true）

真实 UI 操作（主题页展开内容提示、横滑剧照、展到场须知、点选场；选场页点场次、确认拼场；分享页点分享、保存海报）后查库：

```
9 条新行：theme_view / theme_slot_click / content_notice_open / gallery_view /
         pre_show_open / slot_view / slot_order_click / share_click / share_poster_save
app_source：全部 MINI
object_type/object_id：theme/1（主题级）、slot/1（分享级）
props：themeId=1、source=mini、entryScene/position/index/code[]/channel/saved 均在
```
- `p0-content.e2e-spec.ts` 已由「只看 HTTP」改为查库断言：行数、`app_source=MINI`、`object_type/object_id`、`props`（含 `p0run` 标记清理），6/6 通过。
- 服务端 `track()` 现执行 `INSERT INTO track_event (event_code, app_source, shop_id, wx_user_id, object_type, object_id, props, occurred_at)`。

### P1-2 软删口径（详情/列表/分享落地）

夹具：主题 1 的 seed 封面置软删（`sort_no` 最小），另插 1 条软删剧照 + 3 条有效剧照/封面（含 1 个 404）。

| 检查 | 结果 | 实测值 |
|---|---|---|
| 详情 `assets` 不含软删封面 | PASS | `[cover.png, g1.png, g2.png, missing-404.png]`（`storyhouse.example` 未下发） |
| 详情 `assets` 不含软删剧照 | PASS | `deleted-gallery.png` 未下发 |
| 列表 `coverUrl` 取有效素材 | PASS | `http://127.0.0.1:8099/cover.png` |
| 分享落地 `theme.coverUrl` | PASS | `http://127.0.0.1:8099/cover.png`（shareNo `share_1_mxpsumx9`） |
| 反向对照：库内确有软删行 | PASS | 3 行 `deleted_at IS NOT NULL` |

## 三、P0 六项回归（整合基线）

| 项 | 结果 | 本轮证据 |
|---|---|---|
| 1 角色语义（无角色配置、无 DM/NPC/HOST、演职人员人数） | PASS | 详情/首页/下单/分享/AI 页全文无 `角色配置`/`DM`/`NPC`/`HOST`；「本场约 3 位演职人员参与」；接口 `castSummary.count=3`、无 `roles` |
| 2 决策轴 + 375 首屏 + 价格底栏 | PASS | 375：决策条 368–425px（120 分钟 / 4–8 人 / 恐怖度 4 / 难度 3），类型在 91–105px，价格 `¥168/人` 在底栏 745–812；320：决策条 2×2；卖点 3 枚（第 4 条被后端截断）；`FILED` 显备案号、`NOT_FILED` 不显；空值不渲染 0/— |
| 3 剧照横滑 + 封面 + 降级 | PASS | 剧照 `scrollWidth 526 > clientWidth 343`，可滑至末张；`aspectFill=background-size:cover`；单张 404 只该卡降级；无图主题无 `<img>` 且封面 242px 渐变 |
| 4 内容提示 + 到场须知 + 单勾选 | PASS | 提示行「含 黑暗 · 枪声 · 血腥」；半屏 78vh 三组 + 适龄；下单页勾选 **1 个**（原生 checkbox 0），提示并入同一句；无提示时详情/下单整块不渲染；地址/营业/电话/备案号与门店接口逐字一致；`phone=''` 不出拨号 |
| 5 分享卡 | PASS | 昵称随账号改（改「陆青」重登即生效）；`还差 4 人`=min−sold；已成局/取消两态正确；取消禁用 + 拦截 toast；`canvas/qr` 节点 0；降级文案在位；`share_visit` 递增（26→27） |
| 6 AI-01 | PASS | 无 file/上传控件/勾选/「使用我的照片」；「暂不支持真人照片」在位；无 `/ai/tryon-tasks`；唯一 CTA「去看场次」；320/375 无横向溢出 |

另：核销页 `canvas=0`、`.qr=0`，保留数字核销码（实测 `386 562`）。

## 四、自动化结果

| 项 | 结果 |
|---|---|
| `npm run typecheck` | **通过**（exit 0） |
| `npm test` | **api 17 suites / 103 tests 全通过；store 5 files / 14 tests；mini 2 files 全通过** |
| `npm run build:mini` | **DONE Build complete**（仅 sass 弃用告警） |
| 全量 e2e（13 suites） | **115/116 通过，12/13 suites 通过**；唯一失败 `b2-1 AC-11`（基线时间窗，见第五节） |
| `p0-content` / `b25-block4` / `b25-block3` / `b25-s1` / `b1` / `b1-messages` / `b0-ui` | 全部 **PASS** |
| UI 断言 | 六项回归 86 条 + 补充 19 条 + 软删 5 条 + 埋点 4 条；除下述「断言写法」项外全部通过 |

> 说明：`ui-checks-retest-run1.log` 中有 7 条 FAIL 属**脚本断言写法**问题（`button` vs `uni-button`、`小程序搜` vs `小程序内搜`、`上传` 命中隐私句、`id=` vs `orderId=`、昵称取自 `wx_user` 而非 `user_account`、决策条条目数写死 2），已在 run2/run3/run4 用正确选择器与数据源复测通过；产品行为无异常。

## 五、b2-1 AC-11 单列（基线时间窗，不计 P0 缺陷）

- 失败点：`b2-1.e2e-spec.ts:349` 签退 `POST /staff/attendance/check-out` → `422`（`expected 200, got 422`）。
- 根因（代码 + 数据可复算）：
  1. 用例把当日任务挂在 `slot = now + 90min`、时长 120min 的场次上；任务完成后状态变 `DONE`；
  2. `findNearestTask` 只挑 `CONFIRMED/CHECKED_IN` 的任务 → 落回 seed 的 `task 1`（staff 1，`CONFIRMED`，场次 **19:00–21:00**）；
  3. 签退守卫「`now < endAt - 60` 拒绝」→ 21:00−60 = **20:00**；本轮运行时刻 15:2x，故必然 422；20:00 后运行则通过。
- 基线复核：在 `f21a69e` 干净 worktree（独立 branch `basecheck`、独立库 `storyhouse_base`）跑 `b2-1` → **29 passed / 1 failed**，同一用例同一行同一 422（`logs/b2-1-baseline-f21a69e.log`）。
- 结论：**pre-existing 时间窗/seed 夹具问题**，与 P0 无关（`git diff f21a69e..49d2173 -- apps/api/src/modules/staff` 为空）。
- 建议：用例改为自带「唯一 CONFIRMED 任务」或在 `afterAll` 清理 seed 任务；或允许签退窗口按测试时钟注入。

## 六、新发现问题

### P2-1 选场类埋点缺 `slotId`，对象归因落到 theme
- 现象：`slot_view` / `slot_order_click` 落库为 `object_type=theme, object_id=1, props.slotId=null`，仅 `props.mode=MIXED` 正常；规格 §2.1 要求关键参数 `slotId, mode`。
- 证据：`logs/track-event-rows.json`（`slot_view`/`slot_order_click` 两行）；同轮 `share_click`/`share_poster_save` 的 `object_type=slot, props.slotId=1` 正常，说明服务端与端上其他页面正确，问题局限在选场页。
- 代码：`apps/mini/src/pages/slots/index.vue:27-38` 的 `track()` 只传 `themeId/shopId/source/props`，未把 `slotId` 传给 `api.trackEvent`；`public.service.ts` 按 `dto.slotId` 决定 `object_type` 并**覆盖** `props.slotId`，因此 props 里写也无效。
- 影响：选场漏斗无法按场次归因（选场成功率、场次热度），不影响玩家可见流程与订单。
- 建议：`track(event, props, slotId?)` 或在两处调用补 `slotId: slot.id`；`p0-content.e2e-spec.ts` 增加「`slot_view`/`slot_order_click` 的 `object_type='slot'` 且 `props.slotId` 非空」断言。

### 其余上轮 P3 现状
- P3-1 首页 hero 标题/简介重叠：仍在（既有，非本批）。
- P3-2 取消场次海报标题仍「还差 N 人成局」：仍在（与「本场已取消」并存，分享已禁用）。
- P3-3 `getTheme` 重复列：已随 rebase 不存在（当前 SELECT 无重复别名）。
- P3-4/P3-5 核销页去二维码、下单页去 AI 入口：行为未变，仍属需产品知悉的范围外变更。

## 七、未覆盖 / 限制

| 项 | 原因 |
|---|---|
| 真小程序码、微信真机 | 外部门禁；仅 mp-weixin 构建 + H5 验收 |
| 埋点在弱网/离线下的重试 | 端上 `catch(()=>undefined)` 失败静默，未做弱网注入 |
| b2-1 AC-11 通过性 | 受 seed 任务时间窗限制，20:00 后复跑可验证（本轮已用基线对照证明与本批无关） |

## 八、证据索引

- `logs/git.log`：bundle 校验、提交链、干净工作树
- `logs/typecheck.log`、`logs/unit.log`、`logs/mini-build.log`、`logs/e2e-all.log`
- `logs/soft-delete-api.json`：软删三处过滤 + 反向对照
- `logs/track-event-rows.json`：9 条埋点落库明细（含 P2-1）
- `logs/b2-1-baseline-f21a69e.log`：基线 worktree 复现 AC-11
- `logs/ui-checks-retest-run1..4.log`：六项 + 边界 UI 断言
- `screenshots/theme-375.png`、`theme-320.png`、`theme-notice-375.png`、`theme-gallery-375.png`、`theme-arrival-375.png`、`theme-noasset-375.png`、`theme-notfiled-375.png`、`theme-nophone-375.png`、`theme-empty-notice-375.png`、`home-375.png`、`home-320.png`、`order-375.png`、`order-320.png`、`order-notice-375.png`、`order-empty-notice-375.png`、`share-375.png`、`share-confirmed-375.png`、`share-cancelled-375.png`、`share-cancelled-toast-375.png`、`share-nickname-var-375.png`、`share-landing-375.png`、`ai-375.png`、`ai-320.png`、`checkin-375.png`
