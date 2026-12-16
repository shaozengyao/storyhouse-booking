# P0「内容真相层」+ AI-01 合规修复 · 独立验收报告

- 验收人：测试工程师（独立于开发，未改任何代码）
- 日期：2026-12-16
- 被验代码：分支 `feature/v1.2-p0-content`，提交 `8d59431`（`fix(v1.2-p0): 移除 AI 试装的照片授权假承诺`，父 `63c6d1c`，基 `5b8937e`）
- Bundle 校验：`git bundle verify` 通过（完整历史，`refs/heads/feature/v1.2-p0-content` = `8d5943139c888e54d8a67ead012832bf09da167e`）
- 规格：`deepening/player-experience-synthesis.md` §2（P0-1～P0-5、§2.1 埋点贯穿项）与 §5「AI-01 虚假陈述」裁定
- 证据：本目录 `screenshots/`（26 张，375/320）、`logs/`（typecheck / 单测 / mini 构建 / 全量 e2e / UI 断言 / 埋点出口 / 环境）

## 一、结论

**GO（针对 P0-1～P0-5 与 AI-01 的玩家可见行为，6 项重点全部通过）。**

但有两项 P1 必须在合并/上线前处理，其中第 2 项若按规格原文口径执行，本批将转为 **NO-GO**：

| # | 问题 | 严重度 | 是否阻断本次 6 项重点 | 处置 |
|---|---|---|---|---|
| P1-1 | `POST /public/events` **只写日志不落库**，§2.1「8 个事件全部可落库」未达成（e2e 只断言 `tracked:true`，属自证不足） | P1 | 否 | 埋点 `track()` 落 `track_event`（或产品书面把 AC 改为「落日志」）+ 补 1 条查库断言 |
| P1-2 | 本分支基于 `5b8937e`（未含块④），`public.service` 素材查询**没有 `deleted_at IS NULL`**；而团队集成基线（工作区 `main` `36a725b`）已有该过滤 → 合并时若取本分支版本即**回退块④软删口径**（规格 P0-3 明令「勿回退」） | P1（集成风险） | 否 | 先 rebase 到含块④的 main，冲突处保留 `deleted_at IS NULL`，并补「软删素材不下发」e2e 后复测 |

P2/P3 问题见第五节，均不影响放行判断。

## 二、验收环境（实跑，非推演）

| 项 | 值 |
|---|---|
| 运行时 | Node v22.23.4、npm 10.9.9 |
| 数据库 | **MySQL 8.0.43 Community**（真实实例；`time_zone=+08:00`；`sql_mode` 含 `STRICT_TRANS_TABLES`/`ONLY_FULL_GROUP_BY`） |
| 初始化顺序 | `schema.sql` → `db-v2/migration.sql` → `db-v2/seed.sql` → `migration-b0-notification.sql` → `migration-b25-block3.sql` → `ALLOW_DEMO_SEED=1 npm run seed`（15 场次 / 2 订单 / 3 任务） |
| 服务 | `node apps/api/dist/main.js`（:3000，`AUTH_MOCK_CODE`/`WECHAT_MOCK_ENABLED` 开发占位）+ `apps/mini` H5（vite :5174，`/api` 同源代理） |
| 浏览器 | Chrome 157 headless（CDP），`375×812` 与 `320×780`，`deviceScaleFactor 2` |
| 数据夹具 | 为覆盖「有图/裂图/无图/未备案/取消场次」，临时在库内注入 `theme 1` 的 COVER+3×GALLERY（含 1 个 404）、恐怖度 4/难度 3/卖点 4 条、备案号；**全量 e2e 复跑前已全部还原为 seed 原值**（见 `logs/env.log`、第四节） |
| 账号 | 玩家 `13900000001`（玩家小满，`/mini/auth/login` code=demo），订单 1（slot 4，CONFIRMED） |

## 三、6 项重点逐条结果

| 重点 | 结论 | 关键实测证据 |
|---|---|---|
| 1. 主题页无「角色配置」、无 DM/NPC/HOST，改「本场演职人员人数」 | **PASS** | 页面全文无 `角色配置`/`DM`/`NPC`/`HOST`（详情页、首页、下单页、分享页、AI 页均扫）；详情出现「本场约 3 位演职人员参与」；`GET /api/public/themes/1` 响应无 `roles`，改为 `castSummary:{count:3}`；e2e 断言 JSON 不含 `roleType`/`"difficulty":"[ABC]"`/`NPC` |
| 2. 恐怖度/难度/卖点/备案号真实下发并展示；375 首屏可用；价格在底栏 | **PASS** | 详情 375：决策条 `368–425px`（视口 812）内含 120 分钟 / 4–8 人 / 恐怖度 4（5 点）/ 难度 3（5 点）；类型 `STORYHOUSE · 剧本杀` 在 `91–105px`；价格 `¥168/人` 在底栏 `745–812px`；决策条内无 `¥`；卖点 3 枚（后端第 4 条已截断）；提前 `FILED` 才显示备案号，`NOT_FILED` 时无「备案」行且页面无「已备案」；320 决策条 2×2（行 top `[347,347,395,395]`），内容提示行紧接其后（`facts.bottom 444 → notice.top 477`） |
| 3. GALLERY 横滑 + 首页封面；无图/404 降级渐变不破图 | **PASS** | 剧照 `scrollWidth 526 > clientWidth 343`，可滑到末张（末卡 `right 335 ≤ 375`）；`aspectFill` 生效（uni-image 内层 `background-size: cover`）；单张 404 只该卡降级「剧照加载失败」（3 卡中 1 个占位，整块不消失）；无素材主题（theme 2）无 `<img>`、封面 `242px` 高仍为「类型+标题+渐变」、无剧照区；首页主题卡有封面与 `恐怖 4`/`难度 3` 徽标 |
| 4. 内容提示 + 到场须知；下单页仍只有 1 个勾选 | **PASS** | 内容提示行「含 黑暗 · 枪声 · 血腥」+ 强提示红点；半屏 `634/812 = 78vh`，按 环境/感官/互动 三组展示（黑暗/枪声/血腥/单人任务）+ 适龄提示原文；下单页勾选框 **1 个**（原生 `input[type=checkbox]` 0 个），内容提示合并进唯一勾选文案「…；本场含 黑暗 · 枪声 · 血腥，已了解内容提示」；无内容提示时详情与下单页整块不渲染、不出现「暂无」/「本场含」；到场须知地址/营业/电话与 `/public/shops/1` 逐字一致，含「建议提前 15 分钟到店换装」；`phone` 置空时不出现拨号行 |
| 5. 分享卡昵称/余位真实；取消场次禁用；伪造二维码为 0；真码降级文案存在 | **PASS** | 昵称取当前登录用户：把账号昵称改为「陆青」并重登后海报显示「陆青 邀请你」（旧的硬编码「小满」已无）；`还差 4 人` = `min_players 4 - sold_seats 0`；slot 4 显示「已成局，等你入场」；取消场次（slot 5→CANCELLED）显示「本场已取消，邀请已结束」、`分享给好友` 带 `disabled`、点「保存海报」被拦截并 toast「本场已取消，无法分享」；海报 DOM `canvas=0`、`qr` 节点 `=0`，`qr-mock.ts` 全仓删除（源码与 mp-weixin 产物均搜不到 `buildMockQr`）；降级文案「暂未接入小程序码，请在小程序内搜「戏舍」」在位；打开分享链接 `share_visit` 12→13、`share_link.open_count=1` |
| 6. AI-01：无照片上传/授权勾选/「使用我的照片」；不调用生成接口；明确「暂不支持真人照片」；320/375 无溢出 | **PASS** | 页面仅静态无脸占位；`input[type=file]` 0、checkbox 0、无「选择照片/上传照片/拍照」控件、无「使用我的照片」；文案含「暂不支持真人照片；我们不会收集、上传或保存任何人脸信息」；加载全程无 `/ai/tryon-tasks`（也无 `/ai/share-cards`）请求；唯一 CTA 为「去看场次」；`bodyScrollWidth == innerWidth`（375/320）；页面无 JS 错误 |

补充（同批顺带改动，已复核）：核销页 `canvas=0`、`.qr` 节点 0，保留数字核销码（实测 `801 015`）与「本页不展示二维码」说明 —— 见第 5 项与「P3-4」。

## 四、自动化与构建

| 项 | 命令 | 结果 |
|---|---|---|
| typecheck | `npm run typecheck`（api + store + mini） | **通过**（exit 0，`logs/typecheck.log`） |
| 单元测试 | `npm test` | **api 14 suites / 90 tests 全通过；store 5 files / 14 tests 全通过**（`logs/unit.log`；mini 无 test 脚本） |
| mini 构建 | `npm run build:mini` | **DONE Build complete**（`dist/build/mp-weixin`；仅 sass `@import`/legacy-js-api 弃用告警，非错误） |
| 全量 e2e | `npx jest --config test/jest-e2e.json --runInBand` | **70/71 通过，10 suites 中 9 通过**；唯一失败为 `b0-ui`（`logs/e2e-all.log`） |
| 新增 P0 e2e | `test/p0-content.e2e-spec.ts` | **6/6 通过**（P0-1 无 roles、P0-2 详情/列表字段、P0-3 assets、P0-4 门店字段、8 事件上报） |
| UI 断言 | 自建 CDP 脚本（见 `logs/ui-checks-run1.json` 等） | **105 条断言全部通过**（详情/首页/下单/分享/AI/核销 × 375/320 + 边界态） |

`b0-ui` 单列（**不计缺陷，时间依赖，既有问题**）：
```
创建场次失败 409 该场地在 2026-12-16T19:00:00+08:00 已有场次（含复位缓冲）
  at b0-ui.e2e-spec.ts:122
```
- 原因：`npm run seed` 以「当天 19:00」生成演示场次（slot 4），用例固定创建当天 19:00 场次而撞车；seed 前一日运行时该用例通过。
- 非本批回归：`git diff 5b8937e..8d59431 -- apps/api/test/b0-ui.e2e-spec.ts` 为空，本批未改动该文件；失败原因停在「创建场次」，与 P0 改动无关。

> 说明：首次 UI 脚本有 6 条断言写法有误（选择器 `button` vs `uni-button`、`小程序搜` vs `小程序内搜`、`上传` 命中隐私句、removed `visit_count` 列名等），修正后全部通过；产品行为未发现异常。修正过程与原始输出保留在 `logs/ui-checks-run*.json`、`logs/followup-checks.log`。

## 五、问题清单

### P1-1（阻断 §2.1 验收口径）埋点接口只写日志、不落库
- 现象：`POST /api/public/events` 返回 201 `{tracked:true}`，但 `track_event` 表零新增；服务端仅 `logger.log(JSON)`。
- 复现：
  1. `LOG_LEVEL=log` 启动 API；2. 打开 `/pages/theme/index?id=1`，展开内容提示、滑剧照、展开到场须知（捕获 4 次 `POST /api/public/events` → 201）；
  3. 查库 `SELECT event_code,COUNT(*) FROM track_event GROUP BY event_code;` → 只有 `qr_scan 2`（见 `logs/event-sink.log`）。
- 代码位置：`apps/api/src/modules/public/public.service.ts:490-504`（`track()` 仅日志）（`track()` 仅日志）
- 影响：规格 §2.1 要求「8 个事件全部可在 `POST /public/events` 落库」，现只能靠日志管道消费；「分享→访问→下单」三段归因中的**主题/选场/内容提示/剧照/海报**埋点无法做报表；`p0-content.e2e-spec.ts` 仅断言 `tracked:true`，无法证伪。
- 说明：该实现与基线 `5b8937e` 一致（非本批回退），但本批宣称「8 事件贯穿项已落」，需在此收口或由产品改写 AC。
- 建议：`track()` 写 `track_event`（`event_code/app_source/object_type/object_id/props`），失败静默；e2e 增加「上报后查库 +1」断言。

### P1-2（合并前必办）块④软删过滤存在回退风险
- 事实：本分支 `apps/api/src/modules/public/public.service.ts:75-76` 与 `:139` 素材查询为 `WHERE theme_id = ? ORDER BY sort_no`，无 `deleted_at IS NULL`；集成基线 `main` `36a725b` 的同一处为 `WHERE asset_type='COVER' AND deleted_at IS NULL`、`WHERE theme_id = ? AND deleted_at IS NULL`。本分支 `theme_asset` 表在本基线上也**没有 `deleted_at` 列**。
- 影响：规格 P0-3 ⑤「软删素材不下发（复用块④复测 R3 口径）」在本分支**无法满足**；合并冲突若取本分支一侧，等于回退块④已验收的软删口径。
- 建议：rebase 到含块④的 main → 冲突处保留 `deleted_at IS NULL` → 补 e2e（软删 COVER/GALLERY 不下发）→ 复测 P0-3。

### P3-1（既有，非本批）首页 hero 标题与简介重叠
- 375 下首屏「雾港谜案」与描述文字叠字（`hero__title bottom:150rpx` 固定，`hero__sub` 长文案换行后向上生长）。`home/index.vue` 的 hero 结构与样式本批未改动，属既有问题。截图 `home-375.png`。

### P3-2 取消场次的分享卡标题仍为旧文案
- 取消后海报标题仍显示「还差 2 人成局」，仅在信息块与提示处显示「本场已取消」。建议取消时标题回落「本场已取消」，避免截图外传时口径矛盾。截图 `share-cancelled-375.png`。

### P3-3 `getTheme` SELECT 重复列
- `t.filing_status AS filingStatus`、`t.filing_no AS filingNo` 在同一 SELECT 出现两次（`apps/api/src/modules/public/public.service.ts:113-118`），MySQL 同别名后者覆盖、结果正确，但属可读性/维护风险，建议清理。

### P3-4（范围外变更，需产品知悉）核销页移除二维码
- 原 `buildMockQr` 假码已删，`checkin` 页改为纯数字码 + 「本页不展示二维码」。合规方向正确，但若前台有扫码枪/自助核销流程，需确认是否必须补真码。截图 `checkin-375.png`。

### P3-5（范围外变更）下单页移除 AI 入口
- 原「先看看你在这部戏里的样子 / AI 定妆照」入口整体删除。与 AI-01 合规闭环一致（全站无假承诺入口），但属行为变更，建议在发布说明中标注。

### P3-6 小程序页标题不一致
- `pages.json` 中 `pages/ai/index` 的 `navigationBarTitleText` 仍为「AI 定妆照」，页面自定义标题为「角色试装」（`navigationStyle: custom` 下不显示，无用户可见影响）。

## 六、未覆盖 / 无法在本环境验证

| 项 | 原因 |
|---|---|
| 真实小程序码（appid + 码接口） | 外部门禁；本批已按要求「无真码不渲染任何二维码」，仅验证降级路径 |
| 软删素材不下发 | 依赖块④迁移（本分支未含，见 P1-2） |
| 微信真机（mp-weixin 运行态） | 仅完成 `build:mp-weixin` 构建；UI/交互验收在 H5 完成（uni-app 同源渲染，交互一致，但基础库差异未覆盖） |
| 分享卡保存为图片的真机相册路径 | H5 下 `downloadPoster` 走浏览器下载；小程序端 `saveImageToPhotosAlbum` 未真机验证 |

## 七、放行建议

1. **可放行**：P0-1～P0-5 的玩家可见行为与 AI-01 合规口径全部达标，375/320 无横向溢出、无 JS 错误、无破图、无假二维码。
2. **合并前必办**：按 P1-2 rebase 到含块④的 main 并保留 `deleted_at IS NULL`，补软删 e2e 后复跑 `p0-content` + 全量 e2e。
3. **排期/收口**：P1-1 埋点落库——若坚持规格 §2.1 原文（落库），本批应判 **NO-GO** 直至补齐；若产品书面接受「先落结构化日志、后续补库」，可在发布说明中注明并为 e2e 增加日志/落库断言。
4. 建议顺手修 P3-2（取消场次标题口径）与 P3-3（重复列），成本极低。
5. 回归关注面：`b25-block3` 分享/收藏/审核用例已随全量 e2e 全绿；合并块④后需重跑 `b25-block4` 与 `b25-block3` 防止素材/软删互相影响。

## 八、证据索引（本目录）

- `screenshots/theme-375.png`、`theme-320.png`：决策条 / 卖点 / 内容提示行 / 底栏价格（320 为 2×2）
- `screenshots/theme-notice-375.png`、`theme-notice-320.png`、`order-notice-375.png`：内容提示 78vh 半屏（环境/感官/互动 + 适龄）
- `screenshots/theme-gallery-375.png`：剧照横滑 + 末张 + 单张 404 占位
- `screenshots/theme-arrival-375.png`、`theme-arrival-320.png`：剧场与到店（地址/营业/电话/备案号）
- `screenshots/theme-noasset-375.png`：无图主题渐变降级；`theme-notfiled-375.png`：未备案不显示备案号；`theme-nophone-375.png`：电话为空无拨号
- `screenshots/theme-empty-notice-375.png`、`order-empty-notice-375.png`：无内容提示整块不渲染
- `screenshots/home-375.png`、`home-320.png`：首页封面 + 徽标
- `screenshots/order-375.png`、`order-320.png`：下单页仅 1 个勾选
- `screenshots/share-375.png`：昵称/余位/无二维码/降级文案；`share-confirmed-375.png`：已成局；`share-cancelled-375.png`、`share-cancelled-toast-375.png`：取消禁用与拦截；`share-nickname-var-375.png`：改昵称生效；`share-landing-375.png`：分享落地
- `screenshots/ai-375.png`、`ai-320.png`：AI-01 静态无脸页；`checkin-375.png`：核销页无码
- `logs/`：`git.log`（bundle/提交/差异）、`env.log`、`typecheck.log`、`unit.log`、`mini-build.log`、`e2e-all.log`、`ui-checks-run1.json`、`ui-checks-run2.json`、`followup-checks.log`、`event-sink.log`
