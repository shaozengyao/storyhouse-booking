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

## 4. 数据迁移需求（待 DBA，不在本次自行改库）

现有 `schema.sql` 可支撑 V1/MVP。V2 以下字段/表需要 DBA 评估，本文只列需求，不执行 DDL：

| 优先级 | 对象 | 建议新增 | 用途 | 临时兜底 |
| --- | --- | --- | --- | --- |
| P0 | `user_account` | `wechat_openid`、`wechat_unionid`、`avatar_url` | 小程序身份 | mock openid 仅存在 JWT |
| P0 | 新表 `ai_task` | capability/status/input_json/output_json/provider/model/cost/moderation_json | AI 调用审计与成本 | 当前同步 mock，不落库 |
| P0 | 新表 `share_card` | slot_id/user_id/image_url/copy/channel/clicks/conversions | 分享卡与归因 | 返回内存对象 |
| P1 | 新表 `notification_record` | template/channel/user_id/payload/status/sent_at/error | 订阅消息/短信回执 | 结构化日志 |
| P1 | `theme` | `cover_url`、`banner_url`、`tags_json`、`ai_disclosure` | 暗夜视觉与 AI 标识 | 前端渐变占位 |
| P1 | `slot` | `share_text`、`group_progress_snapshot` | 分享与拼场进度 | 实时聚合 |
| P2 | `booking_order` | `player_state`、`cancel_reason_code` | 7 态玩家视图与客服 | 后端映射 10→7 态 |
| P2 | `token_blacklist` / `wechat_session` | openid/session_key 过期 | 登出与换发 | JWT 2h 自然过期 |

约束：
- 字段契约仍以 DBA schema 为准；应用侧 `synchronize=false`。
- 新表落地前，AI/分享/通知均保持无状态 mock，禁止在业务表塞 JSON 临时字段。
- 迁移需提供回滚脚本与索引评估（`ai_task(shop_id,created_at)`、`share_card(slot_id)`）。

## 5. 分阶段拆解

| 阶段 | 范围 | 交付 | 验收 |
| --- | --- | --- | --- |
| P0 保护基线 | 提交并推送 V1 | 分支、commit | 远端可检出、main 不变 |
| P1 多应用骨架 | workspaces、apps/api/store/mini、packages | 三端可启动 | typecheck/build 通过 |
| P2 门店暗夜 | tokens、布局导航、今日/排期/订单 | 可操作 PC 端 | 浏览器实测 + 对比度 |
| P3 小程序 MVP | 首页/主题/选场/订单/AI 入口 | H5 预览 + mp-weixin 构建 | 真实接口 + 微信开发者工具 |
| P4 AI 真实化 | provider 适配器、预算、限流、审核 | 灰度开关 | mock/真实同契约 |
| P5 微信/支付/通知 | code2session、订阅消息、微信支付 | 正式链路 | 端到端验收 |
| P6 数据迁移 | 上表 DDL、回滚、索引 | DBA 迁移包 | 双写/回滚演练 |

本次完成 P0–P3 的骨架与代表页面，P4 之后保留边界与开关。

## 6. 验收口径

1. `npm run typecheck`：api/store/mini 三端通过。
2. `npm run build`：api + store 成功；`npm run build:mini` 产出 `apps/mini/dist/build/mp-weixin`。
3. `npm test` / `npm run test:e2e`：V1 业务不回归，新增 AI mock 用例。
4. 门店端：暗夜主题、导航 IA（今日/排期/订单/派单/现场/数据/设置）、今日/排期/订单可操作。
5. 小程序 H5：首页 3 主题、主题详情 AI 入口、选场 7 天日期条、订单页、AI 定妆照 2 张 mock 图。
6. AI：`AI_PROVIDER=mock` 下无外呼；关闭能力时入口隐藏、接口 `50100`；失败不阻断下单。
7. 安全：无真实微信/支付/短信/AI 密钥入库；密钥与开关只走 env。
