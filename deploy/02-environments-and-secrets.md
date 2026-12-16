# 02 环境矩阵与密钥管理（三应用）

> 依据：`prd-v2.md`（12.7 AI 变量、13.7 前置依赖、14.8 验收环境）、`tech-architecture.md`（§7 配置、§11 部署、§13 安全）、`db-design.md`（§11/§12）
> 应用边界（已确认）：`apps/api`、`apps/store`、`apps/mini`；命名空间仅 `/api/mini/**`、`/api/store/**`
> 变量名是本包的**建议基线**；开发落地时须与 `apps/api/src/config/env.validation.ts`（Joi）逐项对齐，缺失即启动失败。
> 样例：`env/api.{dev,staging,prod}.env.example`、`env/store.env.example`、`env/mini.env.example`

---

## 1. 环境矩阵

| 维度 | dev（本地） | staging（预发/验收） | prod（生产） |
|---|---|---|---|
| 用途 | 开发自测、联调 | 测试验收、门店试点、小程序体验版 | 真实客户与真实订单 |
| 访问入口 | `localhost:5173`（vite）、`localhost:3000`（API） | `store-staging.<D>` / `api-staging.<D>` | `store.<D>` / `api.<D>` |
| API 运行 | 宿主 `nest start --watch`，或 compose 内热更新 | 单容器（镜像 tag 与 prod 同源） | 单容器单实例，`restart: unless-stopped` |
| 门店端 | `vite dev`，代理 `/api` | Nginx 静态 + `current` 软链 | 同左，保留 3 个历史 release |
| 数据库 | compose 内 MySQL 8.0.36，库 `storyhouse`；或 `DB_ENABLED=false` 跑单测 | 独立实例/容器，库 `storyhouse_staging`，数据可重置 | 云 MySQL（建议），库 `storyhouse`，每日全备 + binlog |
| 数据 | 种子/演示数据，可随意清空 | 脱敏造数，覆盖 PRD 14.8 状态组合；**禁止导入生产真实手机号** | 真实数据，禁止手动 UPDATE（除审批后的订正） |
| 小程序 | 微信开发者工具 + 测试 AppID；`MINI_API_BASE_URL=http://127.0.0.1:3000` | 体验版（robot 1），`api-staging` 域名 | 正式版，`api` 域名，需提审发布 |
| 微信登录 | mock / 测试号 | 测试 AppID + 测试手机号 | 正式 AppID + 手机号快速验证（按次计费） |
| 支付 | `PAYMENT_PROVIDER=mock` | `wxpay`（测试商户号，1 分钱验证，PRD 14.8） | `wxpay` 正式商户号 + 正式证书 |
| AI | `AI_PROVIDER=mock`，可配延迟/失败率 | `mock` 或真实模型（小额度），验收 AC-AI-02 | `openai-compatible` 真实模型；**未配密钥则关闭能力，禁止回落 mock** |
| 对象存储 | 可选，本地目录兜底 | 独立 staging 桶 | 生产公共桶 + 私有桶 + CDN |
| 日志级别 | `debug` | `log` | `log`（排障临时 `debug`，事后恢复） |
| 备份 | 无 | 每周一次（可重建即可） | 每日全备 + binlog；发布前基线快照 |
| 发布方式 | 无需发布 | CI 产物 → 人工触发部署 | CI 产物 → 人工审批 → 部署 → 冒烟 |
| 可用性要求 | 无 | 工作时间可用 | 营业时段（约 10:00–24:00）必须可用，故障 15 分钟内响应 |
| 域名备案 | 不需要 | 需要（小程序 request 域名必须备案） | 需要 |
| 数据保留 | 无 | 30 天 | 订单 ≥ 3 年、审计 ≥ 1 年、支付/退款 ≥ 5 年（PRD 14.7 / Q-14） |

**隔离硬规则**

1. 三套环境**不共用**数据库、对象存储桶、微信商户号、AI Key、JWT 密钥。
2. staging 与 prod 可用同一镜像 tag，但**必须**不同 `env_file` 与不同 `JWT_SECRET`。
3. 任何环境都禁止把生产库导出文件放进 dev/staging；需要样本时由 DBA 脱敏导出。
4. 小程序「体验版」只能连 `api-staging`，构建期通过 `MINI_API_BASE_URL` 固定，禁止运行时切换。

---

## 2. 后端变量清单（`apps/api`）

「密钥」列：●=敏感，必须走密钥管理/环境变量注入，禁止入库入仓；○=可明文。

### 2.1 运行时与安全

| 变量 | 必填 | 密钥 | dev | staging | prod | 说明 |
|---|---|---|---|---|---|---|
| `NODE_ENV` | 是 | ○ | `development` | `production` | `production` | 影响错误细节与日志 |
| `PORT` | 否 | ○ | `3000` | `3000` | `3000` | 容器内监听，不对外 |
| `API_PREFIX` | 否 | ○ | `api` | `api` | `api` | 与 tech-architecture §4.1 一致 |
| `CORS_ORIGINS` | 生产必填 | ○ | `http://localhost:5173,http://127.0.0.1:5173` | `https://store-staging.<D>` | `https://store.<D>` | 逗号分隔；**不得用 `*`**；小程序不受 CORS 约束，无需列 |
| `LOG_LEVEL` | 否 | ○ | `debug` | `log` | `log` | `error/warn/log/debug/verbose` |
| `LOG_FORMAT` | 否 | ○ | `pretty` | `json` | `json` | 便于采集 |
| `TRUST_PROXY` | 是 | ○ | `false` | `1` | `1` | 取真实 IP（限流、审计）依赖此项 |
| `RELEASE_VERSION` | 是 | ○ | `local` | `<semver>-<sha7>` | `<semver>-<sha7>` | 与镜像 tag、门店端 `version.json` 一致 |
| `JWT_SECRET` | 生产必填 | ● | `dev-only-not-a-secret` | 32+ 随机 | 32+ 随机，独立 | 泄露=全站可伪造登录 |
| `JWT_EXPIRES_IN` | 否 | ○ | `7200` | `7200` | `7200` | 秒；V1 不做 refresh |
| `AUTH_MOCK_CODE` | 否 | ● | `123456` | 空 | **必须为空/删除** | 生产保留=任意手机号可登录 |

### 2.2 数据库

| 变量 | 必填 | 密钥 | dev | staging | prod | 说明 |
|---|---|---|---|---|---|---|
| `DB_ENABLED` | 否 | ○ | `true` | `true` | `true` | `false` 跳过连接（单测/CI） |
| `DB_HOST` | 是 | ○ | `mysql` | `mysql-staging.<内网>` | RDS 内网地址 | 禁止公网地址 |
| `DB_PORT` | 否 | ○ | `3306` | `3306` | `3306` | |
| `DB_USERNAME` | 是 | ○ | `sh_app` | `sh_app` | `sh_app` | 不用 root/DBA 账号跑业务 |
| `DB_PASSWORD` | 是 | ● | `storyhouse_dev` | 随机 | 随机 32+ | 90 天轮换 |
| `DB_DATABASE` | 是 | ○ | `storyhouse` | `storyhouse_staging` | `storyhouse` | |
| `DB_POOL_SIZE` | 否 | ○ | `10` | `10` | `10` | 扩容前重算 |
| `DB_LOGGING` | 否 | ○ | `false` | `false` | `false` | 生产排障临时开，15 分钟内关 |
| `DB_TIMEZONE` | 是 | ○ | `+08:00` | `+08:00` | `+08:00` | 与库、容器一致 |
| `DB_SSL` | 否 | ○ | `false` | `true` | `true` | 云库跨可用区时开启 |

### 2.3 微信登录与身份

| 变量 | 必填 | 密钥 | dev | staging | prod | 说明 |
|---|---|---|---|---|---|---|
| `WX_MINI_APPID` | 是 | ○ | 测试 AppID | 体验 AppID | 正式 AppID | 需与 `apps/mini/manifest.json` 的 `mp-weixin.appid` 一致 |
| `WX_MINI_SECRET` | 是 | ● | 测试值 | 体验 secret | 正式 secret | `code2Session` 用；**绝不进前端或小程序包** |
| `WX_SESSION_TTL_DAYS` | 否 | ○ | `30` | `30` | `30` | 会话 30 天（PRD 8.4） |
| `WX_PHONE_MODE` | 否 | ○ | `mock` | `fast` | `fast` | `fast`=手机号快速验证，`sms`=手动兜底 |
| `WX_PHONE_UNIT_COST_CNY` | 否 | ○ | `0` | `0.03` | `0.03` | 成本核算（A-05） |

### 2.4 微信支付（占位，待商户号到位）

| 变量 | 必填 | 密钥 | dev | staging | prod | 说明 |
|---|---|---|---|---|---|---|
| `PAYMENT_PROVIDER` | 是 | ○ | `mock` | `wxpay` | `wxpay` | `mock` 只允许非生产 |
| `PAY_MOCK_ALLOWED` | 是 | ○ | `true` | `true` | **`false`** | 生产为 true = 可伪造支付成功 |
| `WX_PAY_MCHID` | wxpay 必填 | ○ | 空 | 测试商户号 | 正式商户号 | |
| `WX_PAY_APPID` | wxpay 必填 | ○ | 空 | 小程序 AppID | 小程序 AppID | 需与商户号绑定 |
| `WX_PAY_API_V3_KEY` | wxpay 必填 | ● | 空 | 测试 v3 key | 正式 v3 key（32 位） | 回调解密，泄露=可伪造回调 |
| `WX_PAY_SERIAL_NO` | wxpay 必填 | ○ | 空 | 测试证书序列号 | 正式证书序列号 | |
| `WX_PAY_PRIVATE_KEY_PATH` | wxpay 必填 | ● | 空 | `/run/secrets/wxpay.key` | 同左 | 只读挂载，0600，不烤进镜像 |
| `WX_PAY_NOTIFY_URL` | wxpay 必填 | ○ | 空 | `https://api-staging.<D>/api/mini/pay/notify` | `https://api.<D>/api/mini/pay/notify` | 必须公网 HTTPS |
| `WX_PAY_REFUND_NOTIFY_URL` | 否 | ○ | 空 | 同上 `/refund-notify` | 同上 | |
| `PAY_EXPIRE_MINUTES` | 否 | ○ | `15` | `15` | `15` | 超时关单（AC-P05） |

### 2.5 订阅消息与短信

| 变量 | 必填 | 密钥 | dev | staging | prod | 说明 |
|---|---|---|---|---|---|---|
| `WX_SUBSCRIBE_TMPL_GROUP_SUCCESS` | 是 | ○ | 空 | 测试模板 ID | 正式模板 ID | 成局通知 |
| `WX_SUBSCRIBE_TMPL_REMIND` | 是 | ○ | 空 | 同上 | 同上 | 开场提醒 |
| `WX_SUBSCRIBE_TMPL_REFUND` | 是 | ○ | 空 | 同上 | 同上 | 退款进度 |
| `WX_SUBSCRIBE_TMPL_INVITE` | 否 | ○ | 空 | 同上 | 同上 | 邀请/拼场进度 |
| `SMS_PROVIDER` | 否 | ○ | `mock` | `aliyun`/`tencent` | 同左 | 兜底通道 |
| `SMS_ACCESS_KEY_ID` | 否 | ● | 空 | 测试子账号 | 生产子账号 | 最小权限，仅短信 API |
| `SMS_ACCESS_KEY_SECRET` | 否 | ● | 空 | 测试 | 生产 | |
| `SMS_SIGN_NAME` | 否 | ○ | 空 | 测试签名 | 已报备签名 | 需报备（13.7） |
| `SMS_TEMPLATE_CODE_LOGIN` / `_GROUP` / `_REFUND` | 否 | ○ | 空 | 测试模板 | 正式模板 | 与订阅消息互补，不重复触达 |

### 2.6 对象存储与 CDN

| 变量 | 必填 | 密钥 | dev | staging | prod | 说明 |
|---|---|---|---|---|---|---|
| `OSS_ENDPOINT` | 是 | ○ | `http://minio:9000`（可选） | `<region>.aliyuncs.com` 等 | 同左 | S3/OSS/COS 兼容 |
| `OSS_REGION` | 否 | ○ | `local` | 实际地域 | 实际地域 | |
| `OSS_BUCKET_PUBLIC` | 是 | ○ | `storyhouse-dev` | `storyhouse-staging` | `storyhouse-public` | 封面/剧照 |
| `OSS_BUCKET_PRIVATE` | 是 | ○ | `storyhouse-dev-private` | `storyhouse-staging-private` | `storyhouse-private` | 检查拍照/AI 原图与生成物 |
| `OSS_ACCESS_KEY_ID` | 是 | ● | `minio` | 子账号 | 子账号（仅两桶读写） | 禁止主账号 AK |
| `OSS_ACCESS_KEY_SECRET` | 是 | ● | `minio123` | 子账号 | 子账号 | |
| `OSS_PRESIGN_TTL_SECONDS` | 否 | ○ | `600` | `600` | `600` | 直传 URL 有效期 ≤10 分钟 |
| `OSS_MAX_UPLOAD_MB` | 否 | ○ | `10` | `10` | `10` | 与前端/网关同值 |
| `OSS_CDN_BASE_URL_PUBLIC` | 否 | ○ | 空 | `https://cdn-staging.<D>` | `https://cdn.<D>` | 公共图 |
| `OSS_CDN_BASE_URL_PRIVATE` | 否 | ○ | 空 | `https://img-staging.<D>` | `https://img.<D>` | 私有图（签名） |

### 2.7 AI（PRD 12.7）

| 变量 | 必填 | 密钥 | dev | staging | prod | 说明 |
|---|---|---|---|---|---|---|
| `AI_PROVIDER` | 是 | ○ | `mock` | `mock` 或 `openai-compatible` | `openai-compatible` | 切换供应商只改此项（AC-AI-02） |
| `AI_BASE_URL` | 真实模型必填 | ○ | 空 | 网关/供应商地址 | 内网网关地址 | 优先内网，避免直连公网 |
| `AI_API_KEY` | 真实模型必填 | ● | 空 | 测试 Key | 正式 Key | **仅服务端**；未配置则能力关闭 |
| `AI_MODEL` | 是 | ○ | `mock-text` | 同生产型号 | 文本模型名 | |
| `AI_IMAGE_MODEL` | 否 | ○ | `mock-image` | 同生产 | 图像模型名 | 缺省回落 `AI_MODEL` 或模板 |
| `AI_TIMEOUT_MS` | 否 | ○ | `60000` | `60000` | `60000` | 文本；图像 120000 |
| `AI_IMAGE_TIMEOUT_MS` | 否 | ○ | `120000` | `120000` | `120000` | |
| `AI_MAX_RETRY` | 否 | ○ | `1` | `1` | `1` | 重试 1 次后转备用/模板（12.8） |
| `AI_MONTHLY_BUDGET_CNY` | 是 | ○ | `0`（不限） | `50` | 按套餐核定 | 超限熔断转模板并告警 |
| `AI_FEATURE_FLAGS` | 是 | ○ | `AI-01,AI-03,AI-07,AI-08` | `AI-03,AI-07,AI-08` | `AI-03,AI-07,AI-08`（AI-01 按灰度主题） | 未开启则小程序不显示入口（AC-AI-11） |
| `AI_MOCK_LATENCY_MS` | 否 | ○ | `800` | `2000` | 空 | mock 延迟，验证超时/降级 |
| `AI_MOCK_FAIL_RATE` | 否 | ○ | `0` | `0.1` | 空 | mock 失败率，验证熔断 |
| `AI_MODERATION_ENABLED` | 是 | ○ | `false` | `true` | `true` | 输入/输出双向审核（AC-AI-04） |
| `AI_ASSET_TTL_DAYS` | 否 | ○ | `7` | `7` | `7` | 原图/生成物 7 天过期（AC-AI-06） |
| `AI_PROMPT_VERSION` | 否 | ○ | `dev` | `<ver>` | `<ver>` | 与固定回归样例集绑定 |

### 2.8 限流、开关与可观测

| 变量 | 必填 | 密钥 | dev | staging | prod | 说明 |
|---|---|---|---|---|---|---|
| `RATE_LIMIT_LOGIN_PER_MIN` | 否 | ○ | `100` | `10` | `10` | 同手机号/IP 每分钟 |
| `RATE_LIMIT_ORDER_PER_MIN` | 否 | ○ | `100` | `30` | `30` | 防刷单 |
| `IDEMPOTENCY_TTL_HOURS` | 否 | ○ | `72` | `72` | `72` | 与 db-design 一致 |
| `MINI_MIN_SUPPORTED_VERSION` | 是 | ○ | `0.0.0` | `<ver>` | `<ver>` | 低于则提示更新（8.10） |
| `FEATURE_FLAGS` | 否 | ○ | `all` | 按需 | 按需 | 通用灰度开关，逗号分隔 |
| `ALERT_WEBHOOK_URL` | 否 | ● | 空 | 测试群 | 值班群机器人 | 告警出口 |
| `METRICS_ENABLED` | 否 | ○ | `false` | `false` | `false` | V2.1 起开 |

> 未来新增运营端/员工助手时，另需 `OPS_MFA_ENABLED` 等平台侧变量，V1 不定义（见 `01 §8`）。

---

## 3. 前端与小程序变量

### 3.1 门店端（`apps/store`，构建期注入，`VITE_` 前缀）

| 变量 | dev | staging | prod | 说明 |
|---|---|---|---|---|
| `VITE_API_BASE_URL` | `/api`（vite 代理） | `https://api-staging.<D>` | `https://api.<D>` | 打包进产物，**禁止放密钥** |
| `VITE_APP_TITLE` | `StoryHouse 门店` | `StoryHouse 门店（预发）` | `StoryHouse 门店` | |
| `VITE_ENV` | `dev` | `staging` | `prod` | 用于页脚标识与错误上报分流 |
| `VITE_BUILD_VERSION` | `local` | `<ver>` | `<ver>` | 与 `RELEASE_VERSION`、`version.json` 一致 |
| `VITE_SENTRY_DSN`（可选） | 空 | 测试项目 | 生产项目 | 前端错误上报，需脱敏 |
| `VITE_PROXY_TARGET` | `http://127.0.0.1:3000` | — | — | 仅 dev 生效 |

### 3.2 小程序（`apps/mini`，uni-app，`VITE_` 前缀 + `--mode`）

| 变量 | dev | staging | prod | 说明 |
|---|---|---|---|---|
| `VITE_API_BASE_URL` | `http://127.0.0.1:3000` | `https://api-staging.<D>` | `https://api.<D>` | 必须 HTTPS + 备案 + 后台白名单（dev 在开发者工具关闭校验） |
| `VITE_APP_ENV` | `dev` | `staging` | `prod` | 控制调试面板与 mock 开关 |
| `VITE_ENABLE_DEBUG` | `true` | `false` | `false` | 生产必须 false |
| `VITE_SENTRY_DSN`（可选） | 空 | 测试项目 | 生产项目 | 与门店端同源策略 |
| `MINI_APPID`（CI 变量） | 测试 AppID | 体验 AppID | 正式 AppID | 对应 `manifest.json` 的 `mp-weixin.appid` |
| `MINI_UPLOAD_KEY_PATH`（CI 机密） | — | 私钥路径 | 私钥路径 | 仅 CI 可见，不入仓 |

构建：`npm run build:mp-weixin -w apps/mini -- --mode production`，产物 `apps/mini/dist/build/mp-weixin`。

---

## 4. 密钥管理

### 4.1 分级与存放

| 级别 | 内容 | 存放位置 | 谁能读 |
|---|---|---|---|
| L0 本地 | dev `.env` | 开发者本机（gitignore） | 开发者本人；只用假值 |
| L1 CI/CD | 镜像仓库 token、部署 SSH key、小程序上传私钥 | GitHub Environments secrets（prod 环境配人工审批） | 流水线；日志脱敏 |
| L2 主机运行时 | API `.env`（DB/JWT/微信/AI/OSS） | `/etc/storyhouse/api.env`，`root:root 0600`，`env_file` 注入 | root + 部署账号（sudo 读） |
| L2' 进阶 | 同上 | 云 KMS/SSM 或 Vault，容器启动时拉取 | 实例角色（RAM Role） |
| L3 证书/私钥 | 微信支付私钥、TLS 私钥 | `/etc/storyhouse/secrets/`，0600，只读挂载 `/run/secrets` | 容器内仅 API 用户 |

**禁止**：密钥写入仓库、镜像、前端产物、**小程序包（`VITE_` 变量会进包）**、共享目录、日志、工单、聊天记录；`.env.example` 只放 `__CHANGE_ME__`。

### 4.2 轮换周期

| 密钥 | 周期 | 方式 | 影响 |
|---|---|---|---|
| `JWT_SECRET` | 90 天 | 双密钥并行（新签旧验）→ 旧 key 到期下线 | 用户需重新登录；小程序静默续期可缓解 |
| DB 密码 | 90 天 | 先在库中改密 → 再更新 env → 滚动重启 | 秒级中断 |
| `WX_MINI_SECRET` | 泄露或 180 天 | 微信后台重置 | 登录失败窗口，低峰执行 |
| 微信支付 API v3 Key | 泄露即换 | 商户平台重置 | 回调解密失败，需同步更新 |
| 微信支付证书 | 到期前 30 天 | 商户平台续期 → 换文件 → 重启 | 支付/退款 |
| AI API Key | 90 天或按供应商 | 新 key 预热 → 切 `AI_API_KEY` → 旧 key 吊销 | AI 短暂失败，已有降级 |
| OSS AK | 90 天 | 新建子账号 AK → 切换 → 删除旧 | 上传短暂失败 |
| TLS 证书 | 自动续签 | ACME/云证书 | 无 |
| 小程序上传私钥 | 每年或人员变动 | 微信后台重置 | CI 上传 |

### 4.3 泄露处置

1. 立即在源头吊销/重置（微信后台、云 AK、AI 供应商）。
2. 评估影响面：`JWT_SECRET` 泄露 → 强制全员重新登录；支付 key 泄露 → 核对回调与退款记录。
3. 替换 env → 滚动重启 → 验证 `/api/health/ready`、登录、支付回调。
4. 检索日志与审计是否出现异常调用（按 `traceId`、IP、时间窗）。
5. 记录事件（时间、范围、处置、复核人），保留 1 年。

### 4.4 访问控制

- 生产 env 文件仅 root 与部署账号可读；部署账号通过 sudo 白名单执行固定命令，不给全权 sudo。
- 云账号按「人」开子账号并强制 MFA；CI 用独立机器身份，不使用个人 AK。
- 微信公众平台/商户平台管理员不超过 2 人，开发者权限按项目授予，离职 24 小时内回收。
