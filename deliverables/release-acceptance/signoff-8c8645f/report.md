# v1.3 整合终版签收复验（8c8645f5）

- 目标：`8c8645f51f989292176f35edc5f964fe0d71ff01`（release 分支）
- 基线：`1bc66d4`（上轮独立验收通过）
- bundle：`storyhouse-booking-release-v1.3-integration-8c8645f.bundle`
  - SHA256 实测 `4fac1abc2fd952cd9ea57c4b16751bd483ed6dfc800dd28573a06df29aecea02`（与给定一致）
- 增量范围：21 文件（+579/−27，排除交付物），两次热修
  - `34f516e` 主题页底栏 `animation-fill-mode: both → backwards`
  - `8c8645f` 首页锁箱态浏览兜底 + 下单页不可订原因/换场入口 + 新增公开接口 `GET /api/public/shops`（含 `/api/mini/public/shops` 别名）
- 环境：MySQL 8.0.43 @127.0.0.1:3307（本地自建），干净库 bootstrap 23 步，97 表 + 9 视图 = 106 对象，seed 50 场/7 单/3 任务

## 结论：同意发布（签收通过）

无阻塞项。上一轮 P1（契约 `store` 与运行时 `PLAYER` 不一致）在本次明细逐条核验中未复发；新端点契约/矩阵/运行时三方一致。

## 一、新端点权限与数据边界

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| 匿名 `GET /api/public/shops` | 200，count=1 | `evidence/gate4.log` |
| mini 别名 `/api/mini/public/shops` | 200 | 同上 |
| 玩家/店长/平台/前台/DM/区域/平台管理员/运营/财务（10 身份） | 均 200，与矩阵一致 | `evidence/gate4.log` |
| 返回字段 | 仅 8 键 `id,name,city,address,phone,businessOpenTime,businessCloseTime,themeCount` | 同上 |
| 只下发 ACTIVE 店 | 唯一门店置 `SUSPENDED` 后 count 0，恢复后 count 1 | `evidence/public-shops-active.log` |
| 敏感字段 | `tenant_id/ops_status/suspended_reason/created_at/deleted_at/internal` 扫描 0 命中 | 同上 |
| `themeCount` 口径 | api=3，DB `COUNT(*)`=3 一致 | `evidence/gate4.log` |
| 契约/矩阵 | `public` 鉴权 + 200，矩阵 10 身份全 200 | `evidence/quality.log` |

口径说明（P2，非缺陷）：`address`/`phone` 属面向顾客的门店公开信息，与既有公开门店详情一致，不判为敏感字段；若后续要求最小化暴露，可另立需求收敛。

## 二、门禁独立复跑

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| typecheck（mini） | 通过，无输出 | `evidence/quality.log` |
| contracts:check | 33/33 | 同上 |
| permissions:verify | 364 端点 / 10 身份 / 3640 单元格 / 27 模块；200:900、201:366、204:3、401:335、403:2036 | 同上 |
| 四端构建 | api `dist/main.js`、store built 7.45s、h5 DONE、mp-weixin DONE | `evidence/builds.log` |
| 干净库 bootstrap | 23 步全 OK，106 对象 | `evidence/bootstrap.log` |
| 冷缓存全量 e2e | **347/347，44 suites，89.8s，0 flake**（含 `home-browse.e2e-spec.ts`） | `evidence/e2e.log` |

## 三、首页浏览兜底与下单页不可订文案

| 场景 | 预期 | 实测 | 证据 |
| --- | --- | --- | --- |
| 首页锁箱态（无码无邀请） | 出现「看看正在演的主题」且可走通 | 单店：点击后直接写入 `USER_SELECT` 门店上下文，首页渲染门店名/票根/主题/场次；多店：先出「选择门店」列表（含 `N 个主题`/「主题筹备中」），点店后进入，锁箱态消失 | `screenshots/home-before/after-browse-375.png`、`home-browse-list-375.png`、`home-browse-enter-375.png`、`evidence/home-*.txt` |
| 满员场次下单页（slot 213） | 「本场已满员，看看其他场次」+ 换一场 | 命中；无 `人数 0/上限 0/¥0` 空表单 | `screenshots/order-full-375-v2.png`、`evidence/order-full-v2.txt` |
| 包场已订走（slot 214） | 「这场包场已被订走」+ 换一场 | 命中（后端 `orderBlockedReason` 与前端渲染一致） | `screenshots/order-pkg-375-v2.png`、`evidence/order-pkg-v2.txt` |
| 换一场入口 | 跳到选场页并保留主题 | 两个场景均 → `#/pages/slots/index?themeId=1`，标题「选场 · 对号入座 / 雾港谜案」 | `evidence/order-*-v2.txt` |
| 320 窄屏 | 无横向溢出 | 首页锁箱、满员、包场三页 `scrollWidth=320`，`overflowX=false` | `evidence/w320.json`、`screenshots/*-320.png` |
| 底栏 fill-mode | `backwards` 且底栏在视口内 | 375：`fillMode=backwards`，bar 745–812（vh 812）；320：539–640（vh 640），均 `inView=true` | `evidence/ui4.log`、`screenshots/theme-cta-375/320.png` |
| PNG 海报回归 | SVG blob → PNG 下载 | `blob:image/svg+xml` → `download=storyhouse-SC205152.png`，magic `data:image/png;base64,iVBORw0KGgoA` | `evidence/ui4.log` |

## 四、上一轮 PASS 项不回归（API 抽查）

- box 契约：玩家 200 / 店长 403（运行时仍按玩家专属校验）
- 邀请落地：`code=0`，`inviter=玩家小满`，`need=还差 2 人`
- 素材包：`total=23`（COVER 1 / GALLERY 4 / PORTRAIT 6 / COSTUME 12）
- 门店归因：接口 200，rows 正常（当日无分享单，`NO_SHARE` 分支）

以上证据见 `evidence/gate4.log`。

## 五、备注

- 本次只读验收，未修改仓库代码；临时测试门店（id=901）与场次状态变更仅存在于本地验收库，已清理/不影响仓库。
- 未覆盖项：真机微信小程序、真实支付渠道、生产数据量下的并发压测（与前几轮一致，不属本次签收范围）。
