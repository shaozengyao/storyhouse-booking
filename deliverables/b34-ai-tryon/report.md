# B3-4b AI 试装链路加固与结果页 交付报告

- 基线：`preview/v1.2-demo-content` · `571ef1e`（演示内容版）
- 交付分支：`feature/v1.2-tryon-result`
- 交付方式：分支 + commit + git bundle；**未合并 main、未 push**
- 范围约束：未修改 `apps/mini/src/pages/theme/**`、`apps/mini/src/utils/poster.ts`、`db-v2/**`、`packages/contracts/**`；接口信封与业务状态机未改

---

## 1. 改动清单

### 1.1 后端 AI 网关（B3-4b-1）

| 文件 | 改动 |
| --- | --- |
| [env.validation.ts](file:///workspace/storyhouse-booking/apps/api/src/config/env.validation.ts) | `AI_TIMEOUT_MS` 保持 60s 默认；`AI_MONTHLY_BUDGET_CNY` 默认值由 `0` 改为 `200`；新增 `AI_IMAGE_PROVIDER` / `AI_IMAGE_BASE_URL` / `AI_IMAGE_API_KEY`；生产环境强制 `AI_MONTHLY_BUDGET_CNY > 0` |
| [.env.example](file:///workspace/storyhouse-booking/apps/api/.env.example) | 同步 `AI_MONTHLY_BUDGET_CNY=200`，补图片链路 `AI_IMAGE_PROVIDER/AI_IMAGE_BASE_URL/AI_IMAGE_API_KEY` 与超时/预算说明 |
| [ai.controller.ts](file:///workspace/storyhouse-booking/apps/api/src/modules/ai/ai.controller.ts) | `materials`、`compliance-check` 补 `RateLimitGuard`（6 次/分钟）；保留既有 `tryon-tasks`(10)、`share-cards`(20) 限流 |
| [ai.service.ts](file:///workspace/storyhouse-booking/apps/api/src/modules/ai/ai.service.ts) | `AbortController` 真正消费 `AI_TIMEOUT_MS`；网关失败/超时/解析失败写 `ai_request_log(status='FAILED', degrade_reason, error_code, error_message, latency_ms)`；预算熔断沿用并补默认值；AI-01 改走图片供应商抽象；删除不再使用的 `mockImage` |
| [ai.service.spec.ts](file:///workspace/storyhouse-booking/apps/api/src/modules/ai/ai.service.spec.ts) | 新增 4 条单测：预算熔断、mock 失败落库、real 图片未接入报错、网关超时 `TIMEOUT` |

成功率口径（可直接查询）：

```sql
SELECT shop_id,
       DATE(created_at) AS day,
       SUM(status = 'SUCCEEDED') / NULLIF(SUM(status IN ('SUCCEEDED','FAILED','REJECTED')), 0) AS success_rate
  FROM ai_request_log
 WHERE capability = 'AI-01'
 GROUP BY shop_id, DATE(created_at);
```

### 1.2 图片链路抽象

| 文件 | 改动 |
| --- | --- |
| [image-provider.ts](file:///workspace/storyhouse-booking/apps/api/src/modules/ai/image-provider.ts)（新增） | `AI_IMAGE_PROVIDER=mock/real`；mock 读取主题封面、角色立绘、角色首套服装，转 base64 内联进 1080×1440 SVG，输出 2 张「概念试装」；real 仅校验 env，未接入供应商时明确 503，不静默返回占位图 |
| 结果文案 | 两张图均带 `AI 生成 · 概念效果` 角标与 `概念效果，非实拍、非真人照；现场以门店实际服装为准` |

实测合成结果（本机）：
- 图 1 内联 3 张门店素材（封面/立绘/服装），图 2 内联 4 张（含封面复用）；
- 响应 `provider=mock`、`images.length=2`，与既有 `app.e2e-spec.ts:543-550` 断言兼容。

### 1.3 玩家端试装结果页

| 文件 | 改动 |
| --- | --- |
| [tryon-result/index.vue](file:///workspace/storyhouse-booking/apps/mini/src/pages/tryon-result/index.vue)（新增） | 4 态：生成中 / 成功 / 失败 / 改用模板；模板卡、AI 概念图轮播、概念标识、失败重试 ≤2 次、保存、分享、看场次；375/320 适配 |
| [tryon/index.vue](file:///workspace/storyhouse-booking/apps/mini/src/pages/tryon/index.vue) | 选择角色/服装后跳转结果页；第 3 步方式选择（模板始终可用，AI 仅 `enabled && shopEnabled && themeEnabled && entries.tryon && !mock` 时展示）；风格三选一仅 AI 显示 |
| [tryon-flow.ts](file:///workspace/storyhouse-booking/apps/mini/src/utils/tryon-flow.ts)（新增） | 失败映射（401/42200 多来源/429/50100/50300/网络/空图）、重试上限 2 次 |
| [tryon-flow.spec.ts](file:///workspace/storyhouse-booking/apps/mini/src/utils/tryon-flow.spec.ts)（新增） | 4 条单测：42200 文案分流、可重试边界、≤2 次上限、禁用词 |
| [tryon-export.ts](file:///workspace/storyhouse-booking/apps/mini/src/utils/tryon-export.ts)（新增） | H5 保存：SVG → 1080×1440 canvas → PNG data URL；canvas 失败回落 SVG；小程序端不调用 |
| [tryon-export.spec.ts](file:///workspace/storyhouse-booking/apps/mini/src/utils/tryon-export.spec.ts)（新增） | 3 条单测：PNG 画布尺寸/深色底、canvas 不可用抛错、PNG 下载 |
| [api.ts](file:///workspace/storyhouse-booking/apps/mini/src/utils/api.ts) | 错误对象保留业务 `code` 与 HTTP 状态，供结果页失败映射 |
| [pages.json](file:///workspace/storyhouse-booking/apps/mini/src/pages.json) | 注册 `pages/tryon-result/index` |

关键行为：
- 模板引擎不调用 AI、不消耗 `ai_quota`；
- AI 引擎复用现有 `POST /api/ai/tryon-tasks`（仅传 `themeId/role/style`，未改 DTO）；
- 失败重试参数不变，第 3 次失败只保留「改用模板合成」；
- 「改用模板合成」离线也必定成功（已实测断网场景）；
- 不出现相机/相册/头像上传，不出现 `chooseImage`/`chooseAvatar`；
- 免责子串 `模板试穿：不采集人脸` 保留，`tryon-card.spec.ts` 4/4 通过。

---

## 2. 验证记录

### 2.1 静态检查

| 项 | 结果 |
| --- | --- |
| `npm run typecheck`（api/store/mini） | 通过 |
| `npm run build -w @storyhouse/api` | 通过 |
| `npm run build:h5 -w @storyhouse/mini` | 通过（仅既有 SCSS @import 顺序告警） |
| `git diff db-v2` | 空 |
| `git diff packages/contracts` | 空 |

### 2.2 单元测试

| 套件 | 结果 |
| --- | --- |
| API Jest | 35 suites / 269 tests 全通过 |
| Mini Vitest | 8 files / 52 tests 全通过（含 `tryon-card.spec.ts` 4、`tryon-flow.spec.ts` 4、`tryon-export.spec.ts` 3） |
| Store Vitest | 7 files / 23 tests 全通过 |

### 2.3 E2E

新增 [b34-ai-hardening.e2e-spec.ts](file:///workspace/storyhouse-booking/apps/api/test/b34-ai-hardening.e2e-spec.ts)，4/4 通过：

| 用例 | 验证点 |
| --- | --- |
| mock 失败 | `AI_MOCK_FAIL_RATE=1` → 503 + `ai_request_log(FAILED, MODEL_ERROR, 50300)`；随后成功一次，同表可算成功率 |
| 网关超时 | 本地假网关挂起 + `AI_TIMEOUT_MS=200` → 约 200ms 返回 503 + `TIMEOUT/50300` |
| 预算熔断 | 造 100 分成本 + `AI_MONTHLY_BUDGET_CNY=1` → 503，文案含「预算」 |
| 限流 | `materials` 第 7 次 429；`compliance-check` 换前台账号第 7 次 429（code 42900） |

既有 AI 相关回归：`app.e2e-spec.ts`、`acceptance-fixes.e2e-spec.ts`、`security-fixes.e2e-spec.ts` 共 **30/30 通过**。

`npm run contracts:verify` 仍报 `GET /api/media/*path` 未登记——该问题在 `571ef1e` 基线即存在（演示媒体路由），本次未新增/修改任何接口，不作为本批回归项。

### 2.4 页面实测

截图目录：[deliverables/b34-ai-tryon/screenshots](file:///workspace/storyhouse-booking/deliverables/b34-ai-tryon/screenshots)

| 截图 | 说明 |
| --- | --- |
| [tryon-select-375.png](file:///workspace/storyhouse-booking/deliverables/b34-ai-tryon/screenshots/tryon-select-375.png) | 选择页 375：mock 下只显示模板入口，AI 入口按条件隐藏 |
| [tryon-result-template-375.png](file:///workspace/storyhouse-booking/deliverables/b34-ai-tryon/screenshots/tryon-result-template-375.png) | 模板成功卡 375：立绘+服装、角色/服装/尺码、模板合成、免责句 |
| [tryon-result-template-320.png](file:///workspace/storyhouse-booking/deliverables/b34-ai-tryon/screenshots/tryon-result-template-320.png) | 模板成功卡 320：无横向溢出 |
| [tryon-result-generating-375.png](file:///workspace/storyhouse-booking/deliverables/b34-ai-tryon/screenshots/tryon-result-generating-375.png) | 生成中：三步进度，无假百分比 |
| [tryon-result-ai-375.png](file:///workspace/storyhouse-booking/deliverables/b34-ai-tryon/screenshots/tryon-result-ai-375.png) | AI 成功：合成概念图、角标「AI 生成 · 概念效果」、非实拍/非真人照提示 |
| [tryon-result-ai-failed-375.png](file:///workspace/storyhouse-booking/deliverables/b34-ai-tryon/screenshots/tryon-result-ai-failed-375.png) | 服务端 50300：重试（2）/改用模板/返回重选 |
| [tryon-result-ai-offline-failed-375.png](file:///workspace/storyhouse-booking/deliverables/b34-ai-tryon/screenshots/tryon-result-ai-offline-failed-375.png) | 断网失败：可重试 |
| [tryon-result-fallback-template-375.png](file:///workspace/storyhouse-booking/deliverables/b34-ai-tryon/screenshots/tryon-result-fallback-template-375.png) | 点击「改用模板合成」后成功回到模板卡 |
| [tryon-result-fallback-template-320.png](file:///workspace/storyhouse-booking/deliverables/b34-ai-tryon/screenshots/tryon-result-fallback-template-320.png) | 320 宽回退模板卡无溢出 |

实测断言（Chrome CDP）：
- 375 / 320 `scrollWidth <= innerWidth` 均为 true；
- 回退模板后页面仍包含 `模板合成` 与 `模板试穿：不采集人脸`。

---

## 3. 发现与边界

1. **AI 入口仍按规格在 mock 下隐藏**：演示环境玩家从选择页看不到 AI；AI 路径仅通过直链（`engine=ai`）做内部走查与失败演示，页面会提示「演示环境：概念示意由门店素材合成，非真实模型出图」。
2. **real 图片链路未接真实供应商**：`AI_IMAGE_PROVIDER=real` 只会返回明确的 50300，并落 FAILED；不会用假图冒充真实生成。
3. **`contracts:verify` 既有失败**：`GET /api/media/*path` 未登记早于本批，未在本次范围内修契约。
4. **分享**：H5 复制分享文案，小程序走 `onShareAppMessage` 落主题详情（带 `characterId`），不以结果页为落地页；分享图不使用 `data:` 图。
5. **保存**：模板卡保存前把门店图片转 data URI；H5 端统一把 SVG 画到 1080×1440 canvas 后导出 PNG（相册/微信可直接预览），canvas 失败时回落 SVG；小程序端保持原保存逻辑（提示长按保存）。
6. **env 样例**：`apps/api/.env.example` 已把 `AI_MONTHLY_BUDGET_CNY` 改为 200，并补充 `AI_IMAGE_PROVIDER/AI_IMAGE_BASE_URL/AI_IMAGE_API_KEY` 与超时/预算说明。

## 4. P2 记录（本批不改）

1. **`mock://` 历史图**：早期 AI 资产可能存 `mock://` 地址，未做迁移/兼容，按需在数据清理时处理。
2. **单实例限流**：`RateLimitGuard` 为进程内计数，多实例部署会按实例拆分额度，后续需换 Redis/网关限流。
3. **图片链路超时**：`AI_TIMEOUT_MS` 目前约束文本网关；图片供应商（real）接入时需单独补图片请求超时与重试策略。

## 5. 复现方式

```bash
# 依赖
npm install
# 静态检查 / 单测
npm run typecheck
npm run test
# 新增加固 e2e（需本地 MySQL + seed）
npm run test:e2e -w @storyhouse/api -- b34-ai-hardening
# 页面
npm run dev:api   # 3000
npm run dev:mini  # 5174
# 模板结果
open 'http://localhost:5174/#/pages/tryon-result/index?themeId=1&characterId=101&costumeId=201&engine=template'
# AI 内部走查
open 'http://localhost:5174/#/pages/tryon-result/index?themeId=1&characterId=101&costumeId=201&engine=ai'
```
