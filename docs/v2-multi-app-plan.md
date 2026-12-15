# StoryHouse 多应用 V2 实施方案

> 版本：v0.1（骨架落地版）
> 日期：2026-12-15
> 上游：`prd-v2.md`、`design/design-system.md`、`design/design-spec.md`、`tech-architecture.md`、`market-ops-brief.md`
> 基线：`feature/v1-baseline`（commit `98d6bd4`，V1 MVP）

## 1. 应用边界

| 应用 | 目录 | 使用者 | 职责 | 技术 |
| --- | --- | --- | --- | --- |
| API 业务中台 | `apps/api` | 门店端 / 小程序 / 运营后台 | 认证、场次、订单、支付、AI、通知、调度 | NestJS 11 + TypeScript + MySQL 8 |
| 门店协作端 | `apps/store` | 店长、前台、DM、NPC、财务、区域运营 | 今日、排期、订单、派单、现场、数据、设置 | Vue 3 + TS + Element Plus + Vite |
| 玩家端小程序 | `apps/mini` | 玩家 | 首页、主题、选场、订单、AI 定妆照、分享 | **uni-app + Vue 3 + TypeScript** |
| 共享类型 | `packages/types` | 三端 | 领域类型、API 信封、AI 能力契约 | TS |
| 共享 API client | `packages/api-client` | 门店端 / 小程序 | 统一端点与 transport 注入（axios / uni.request） | TS |
| 设计令牌 | `packages/design-tokens` | 门店端 / 小程序 | 暗夜色板、动效、圆角、状态映射 | CSS / SCSS / TS |

**为什么不是 Taro**：用户优先建议 Taro + Vue 3，但 `prd-v2.md` §2.8 明确结论为「uni-app + Vue 3 + TS」。按要求以 PRD 为准，选用 uni-app；后续若必须切 Taro，页面结构与 `@storyhouse/api-client` 可复用。

**玩家 H5 去向**：`apps/store` 内 `/m/*` 仅作为 V1 迁移期兜底，不再新增功能；V2 玩家能力以小程序为准。

## 2. 目录结构

```text
storyhouse-booking/
├── apps/
│   ├── api/                 # NestJS（原 apps/server）
│   │   └── src/modules/
│   │       ├── ai/          # AI mock + provider 切换点
│   │       ├── mini/        # 微信登录占位、玩家聚合入口
│   │       ├── notifications# 通知模板与发送边界（日志 mock）
│   │       ├── scheduler/   # 时间驱动（原 jobs）
│   │       └── ...          # shops/slots/orders/payments/tasks/checklists/reports/public
│   ├── store/               # 门店协作端（原 apps/web，暗夜主题）
│   └── mini/                # 微信小程序（uni-app）
├── packages/
│   ├── types/
│   ├── api-client/
│   └── design-tokens/
├── docs/
│   ├── tech-architecture.md
│   └── v2-multi-app-plan.md
└── package.json             # workspaces + 统一脚本
```

## 3. API 契约变更

### 3.1 命名空间

- V1 既有 `/api/public/*`、`/api/orders/*`、`/api/slots/*` 保持兼容，门店端不回归。
- 新增 `/api/mini/*`：小程序专用聚合（登录占位，后续订阅消息、分享回调）。
- 新增 `/api/store/*`：门店扩展能力（通知模板等），沿用 JWT + 角色守卫。
- 统一响应 `{ code, message, data, traceId }` 不变。

### 3.2 新增接口

| 方法 | 路径 | 说明 | 鉴权 |
| --- | --- | --- | --- |
| POST | `/api/mini/auth/login` | 微信登录占位：`{code?, phone?}` → `token/openid/mock` | 公开 |
| GET | `/api/ai/feature-flags` | AI provider、能力开关、入口可见性 | 公开 |
| POST | `/api/ai/tryon-tasks` | AI-01 定妆照（授权必填） | 公开（玩家） |
| POST | `/api/ai/share-cards` | AI-03 拼场分享卡（5:4） | 公开（玩家） |
| POST | `/api/ai/materials` | AI-07 角色卡/线索卡/DM 手册草稿 | 店长/前台 |
| POST | `/api/ai/compliance-check` | AI-08 文案合规预检 | 店长/前台 |
| GET | `/api/store/notifications/templates` | 通知模板与渠道边界 | 登录员工 |

### 3.3 AI 契约（mock 与真实一致）

```json
{
  "requestId": "ai_...",
  "capability": "AI-01",
  "status": "SUCCEEDED",
  "result": {},
  "moderation": { "passed": true, "hits": [] },
  "usage": { "inputTokens": 480, "outputTokens": 180, "images": 2, "latencyMs": 120 },
  "cost": 28,
  "provider": "mock",
  "model": "gpt-4o-mini",
  "promptVersion": "v2.0-ai-01-mock"
}
```

- `AI_PROVIDER=mock` 时只返回占位图（内联 SVG data URI）、结构化物料与规则合规结果。
- `AI_PROVIDER=openai-compatible` 时保留适配器入口，未配置网关直接 `50100`，避免误调用产生费用。
- 失败（超时/限额/内容拒绝）一律降级，不阻断下单、支付、履约。
- 入口可见性以 `feature-flags.entries` 为准，不在前端写死。

### 3.4 微信登录占位

- 开发期 `WECHAT_MOCK_ENABLED=true`：不调用微信，返回 `openid=mock_openid_<userId>` 与演示玩家 JWT。
- 接入真实微信时只替换 `MiniService.login` 中的 code2session 分支，返回结构不变。

## 4. 数据迁移（DBA V2 迁移包已落地）

DBA 的 `db-v2/`（`design.md` / `migration.sql` / `seed.sql` / `rollback.sql`）已在本地 MySQL 验证：
连续执行 2 次 `migration.sql` 幂等（75 表 / 7 视图不变），`rollback.sql` 可回到 V1 的 33 表且数据完整，
再次迁移 + `seed.sql` 成功。V2.0 只接入下列实际用到的对象：

| 状态 | 对象 | 用途 |
| --- | --- | --- |
| 已接入 | `wx_user` + `booking_order.wx_user_id` | 小程序登录身份，openid/mock 与手机号绑定 |
| 已接入 | `booking_order.channel=MINI`、`source_channel`、`share_link_id` | 渠道与分享归因 |
| 已接入 | `slot.mini_visible` | 小程序只展示可上架场次 |
| 已接入 | `checkin_code` / `checkin_record` | 成局生成 6 位核销码，门店核销留痕 |
| 已接入 | `share_link` | AI-03 分享卡实例与归因载体 |
| 已接入 | `ai_request_log` / `ai_asset` | AI mock 请求日志与生成物元数据 |
| 仅建表 | 租户/平台/巡检/导入/对账等其余表 | 不开放 V2.0 功能，不写业务数据 |

约束：
- 字段契约以 DBA `db-v2/migration.sql` 为准；应用侧 `synchronize=false`，未自行改 DDL。
- 迁移和回滚均在开发库执行，未接触生产库；`rollback.sql` 在存在 `channel=MINI` 订单时会主动中止。
- 其余增量字段（主题审核、通知记录、工单等）等对应页面/流程立项后再接，不做“为 42 张表而做功能”。

## 5. 分阶段拆解

| 阶段 | 范围 | 交付 | 验收 |
| --- | --- | --- | --- |
| P0 保护基线 | 提交并推送 V1 | 分支、commit | 远端可检出、main 不变 |
| P1 多应用骨架 | workspaces、apps/api/store/mini、packages | 三端可启动 | typecheck/build 通过 |
| P2 门店暗夜 | tokens、布局导航、七页 + 抽屉/弹窗/状态 | 可操作 PC 端 | 浏览器实测 + 对比度 |
| P3 小程序 MVP | 首页/主题/选场/下单支付 mock/订单详情/核销/分享卡/AI/我的 | H5 预览 + mp-weixin 构建 | 真实接口 + 微信开发者工具 |
| P4 AI 真实化 | provider 适配器、预算、限流、审核 | 灰度开关 | mock/真实同契约 |
| P5 微信/支付/通知 | code2session、订阅消息、微信支付 | 正式链路 | 端到端验收 |
| P6 数据迁移 | DBA `db-v2` 迁移/回滚/种子 | 已本地验证并接入实际字段 | 幂等/回滚/兼容通过 |

本次完成 P2 门店暗夜补齐、P3 小程序 MVP 全流程与 P6 实际字段接入；P4/P5 保持边界与开关。

## 6. 验收口径

1. `npm run typecheck`：api/store/mini 三端通过。
2. `npm run build`：api + store 成功；`npm run build:mini` 产出 `apps/mini/dist/build/mp-weixin`。
3. `npm test` / `npm run test:e2e`：V1 业务不回归，新增 AI mock 用例。
4. 门店端：暗夜主题、导航 IA（今日/排期/订单/派单/现场/数据/设置）、今日/排期/订单可操作。
5. 小程序 H5：首页 3 主题、主题详情 AI 入口、选场 7 天日期条、订单页、AI 定妆照 2 张 mock 图。
6. AI：`AI_PROVIDER=mock` 下无外呼；关闭能力时入口隐藏、接口 `50100`；失败不阻断下单。
7. 安全：无真实微信/支付/短信/AI 密钥入库；密钥与开关只走 env。
