# storyhouse-booking V1 部署交付包（三应用）

> 版本：v0.2（按已确定的三应用边界重写）
> 日期：2026-12-15
> 上游输入：`prd-v2.md`、`tech-architecture.md`、`design/design-spec.md`、`db-design.md`、`schema.sql`
> 应用边界（用户已确认）：`apps/api`、`apps/store`（门店 PC）、`apps/mini`（玩家微信小程序，uni-app + Vue 3）
> 状态：**模板与方案，未连接任何真实云资源，未执行任何生产操作，未改动仓库**

---

## 0. 边界声明（先读）

| 项 | 说明 |
|---|---|
| 已做 | 三应用部署架构、环境矩阵与变量清单、Compose/Nginx/CI 模板、发布回滚与备份/健康检查/最小权限 runbook |
| 未做 | 未申请或登录任何云账号；未建库、未建 Bucket、未申请证书与域名；**未执行 `docker compose config/up`、`nginx -t`、镜像构建、uni-app 构建**（本机无 Docker/Nginx/微信工具链） |
| 验证状态 | 逐文件结论见 [§6 验证状态](#6-验证状态哪些跑过哪些没跑过)；除 §6「已验证」列出的项目外，其余均为**设计推断** |
| 不改仓库 | 所有文件只写在本共享目录；仓库代码路径按 §2 已确认边界书写 |
| 不含 | 业务代码、DDL 变更、接口字段定义、AI 提示词与模型选型 |

**落地顺序**：`01` 架构 → `02` 环境与密钥 → `compose/` + `nginx/` 在 dev 跑通 → `ci/` 接入 → `runbooks/` 作为发布门禁。

---

## 1. 文件索引

| 交付物 | 文件 | 内容 |
|---|---|---|
| ① 部署架构 | [`01-deployment-architecture.md`](01-deployment-architecture.md) | 三制品清单、拓扑、域名与端口、构建与上传、MySQL、Nginx、对象存储/CDN、日志、监控、扩容边界 |
| ② 环境矩阵与密钥 | [`02-environments-and-secrets.md`](02-environments-and-secrets.md) | dev/staging/prod 矩阵、API/门店端/小程序变量清单（含 `AI_*`、微信与支付占位）、密钥分级与轮换 |
| ② 变量样例 | `env/api.{dev,staging,prod}.env.example`、`env/store.env.example`、`env/mini.env.example` | 可直接复制的模板，密钥位一律 `__CHANGE_ME__` |
| ③ Compose | `compose/docker-compose.{dev,staging,prod}.yml` | dev 本地库+API；staging 单机全栈；prod 单机全栈（MySQL 可用托管实例替代） |
| ③ Nginx | `nginx/nginx.conf`、`nginx/conf.d/{api,store,legacy}.conf`、`nginx/snippets/{tls,security-headers,proxy-common}.conf` | 边缘 TLS、门店静态站点、SPA 回退、`/api` 反代、限流、安全响应头、旧域名引导 |
| ③ CI | `ci/ci.yml`、`ci/release.yml`、`ci/mini-upload.sh` | 构建校验、版本发布（人工审批门）、小程序体验版上传 |
| ④ 发布与回滚 | [`runbooks/release-and-rollback.md`](runbooks/release-and-rollback.md) | 发布前检查、发布步骤、发布后验证、回滚决策矩阵、故障处置 |
| ④ 数据库备份 | [`runbooks/db-backup-restore.md`](runbooks/db-backup-restore.md) + `scripts/db-backup.sh`、`scripts/db-restore-verify.sh` | 备份策略、脚本用法、季度恢复演练、发布前基线快照 |
| ④ 健康检查 | `scripts/healthcheck.sh` | API 存活/就绪 + 门店站点 + 证书到期探测，可直接给监控或发布脚本调用 |
| ④ 最小权限 | [`runbooks/least-privilege.md`](runbooks/least-privilege.md) | MySQL/主机/容器/OSS/微信/AI/CI 账号矩阵与边界、轮换与复核 |

---

## 2. 应用边界与制品命名（已确定）

```text
storyhouse-booking/
├── apps/
│   ├── api/       # NestJS 单体，命名空间 /api/mini/**、/api/store/**
│   ├── store/     # 门店协作端 PC Web（Vue 3 + TypeScript + Element Plus + Vite）
│   └── mini/      # 玩家端微信小程序（uni-app + Vue 3 + TypeScript）
├── deploy/        # 本包迁入位置（compose/nginx/ci/scripts/env）
├── schema.sql     # DBA 维护，36 个对象（33 表 + 3 视图）
└── package.json   # npm workspaces
```

| 制品 | 构建 | 产物 | 发布通道 |
|---|---|---|---|
| API | `docker build -f Dockerfile.server .` | 镜像 | 镜像 tag 切换 |
| 门店端 | `npm run build -w apps/store` | `apps/store/dist/` | `/srv/store/releases/<ver>` + `current` 软链 |
| 小程序 | `npm run build:mp-weixin -w apps/mini` | `apps/mini/dist/build/mp-weixin/` | `miniprogram-ci` → 体验版 → 人工提审 |

**制品 tag**：`storyhouse-api:<semver>-<git-sha7>`，例 `storyhouse-api:1.0.0-a1b2c3d`；不使用 `:latest` / `:prod` 浮动 tag（会让回滚锚点失效）。

**V1 不做**：平台运营端（ops-web）、员工助手（staff-web）、`/api/ops`、`/api/staff` 命名空间，以及对应的二级域名、Nginx 站点与 CI 任务。PRD 2.1 的四端形态是目标态，**不是 V1 交付范围**；扩展方式见 [01 §8](01-deployment-architecture.md#8-未来多应用扩展非-v1-交付)。

---

## 3. 一句话结论

V1 用**单机单实例 + 一个门店静态站点 + 小程序审核通道 + 托管 MySQL + 对象存储/CDN**即可承接首批 5–8 家、同城 2–4 店小连锁；扩容的唯一硬约束是**定时任务与 API 同进程**，横向扩容前必须先拆任务执行者并引入分布式锁。

---

## 4. 外部依赖（均未接入，需开通后才能部署）

| # | 依赖 | 用于 | 责任方 | 阻塞 |
|---|---|---|---|---|
| 1 | 云主机 2C4G 起 + 公网 IP + 安全组 | API/Nginx | 运维 | 全部 |
| 2 | 域名 + ICP 备案 + TLS 证书（`store.` / `api.`，旧 `booking.` 可选） | 门店端、API | 业务/法务 | 小程序提审、支付回调 |
| 3 | MySQL 8.0.36（云托管优先） | 业务库 | DBA | 全部 |
| 4 | 对象存储（公共桶 + 私有桶）+ CDN | 封面、检查拍照、AI 素材 | 开发/运维 | 图片与 UGC |
| 5 | 微信小程序 AppID/Secret + 主体类目资质 | 登录、体验版上传 | 业务/法务 | 提审 |
| 6 | 微信支付商户号 + API v3 Key + 证书 + 回调域名 | 支付、退款 | 财务/商务 | 交易闭环 |
| 7 | 订阅消息模板（成局/提醒/退款/邀请） | 通知 | 产品/开发 | 触达 |
| 8 | 短信签名与模板报备 | 兜底通知 | 运营 | 触达 |
| 9 | AI 供应商 + Key + 月预算 + 内网网关 | AI-01/03/07/08 | 采购/技术 | AI 上线 |
| 10 | 内容安全服务（输入/输出审核） | 合规 | 开发 | 合规验收 |
| 11 | 镜像仓库 + CI 运行器 | 制品分发 | 运维 | 发布 |
| 12 | 日志/监控/告警（云日志或自建 + 企微机器人） | 可观测 | 运维 | 排障 |

---

## 5. 仍需确认的事项

### 5.1 阻塞落地

| # | 事项 | 当前假设 | 影响 |
|---|---|---|---|
| 1 | 实际域名（`store.` / `api.` / 旧 `booking.` 是否保留） | `*.example.com` 占位 | Nginx、证书、回调、`CORS_ORIGINS` 全量替换 |
| 2 | prod MySQL 是否云托管 | 建议托管，staging 用容器 | 备份方式、连接参数 |
| 3 | **AI 生成接口是同步还是异步（requestId + 轮询）** | 按同步写 130s 超时 | 若同步，小程序 `wx.request` 60s 上限会截断，建议异步 |
| 4 | `Dockerfile.server` 是否提供多阶段 `build` 目标 | 已提供：`Dockerfile.server` 含 `build`/`runtime` 两阶段，dev compose 用 `target: build` | 已解决 |
| 5 | 门店端生产是否直连 `api.<D>` | 直连（模板默认） | 若改同域 `/api` 反代，需在 `store.conf` 内加 proxy 段 |

### 5.2 需开发补齐（模板按约定写，代码尚不存在）

| # | 事项 |
|---|---|
| 6 | `/api/health` 是否返回 `releaseVersion`（线上版本核对） |
| 7 | env 变量名与本包 `02` 的差异（以 Joi `env.validation.ts` 为准） |
| 8 | 小程序分包划分（决定主包体积门禁的精确校验方式） |
| 9 | uni-app 产物路径是否为 `dist/build/mp-weixin`（模板默认；若改 `manifest.json` 的 `outputDir` 需同步 CI） |

### 5.3 需产品/业务拍板

| # | 事项 | 影响的部署面 |
|---|---|---|
| 10 | Q-01 小程序主体/类目/备案是否齐备 | 能否提审、能否用手机号与支付 |
| 11 | Q-02 收款模式（门店直连 / 平台代收） | 回调地址、退款权限、对账 |
| 12 | 发布窗口与可接受中断时长 | 是否需双实例滚动（涉及定时任务拆分） |
| 13 | AI 月预算与灰度门店名单 | `AI_MONTHLY_BUDGET_CNY`、`AI_FEATURE_FLAGS` |

---

## 6. 验证状态（哪些跑过、哪些没跑过）

### 6.1 已实际执行并通过

| 项目 | 方法 | 结论 |
|---|---|---|
| 5 个 YAML（3 Compose + 2 CI） | PyYAML `safe_load` 解析 | 通过，结构与 `services`/`jobs` 关键字合法 |
| 4 个 Shell 脚本 | `bash -n` 语法检查 | 通过 |
| `scripts/healthcheck.sh` | 对不可达地址 `https://127.0.0.1:9` 实跑 | 正确输出 `[FAIL] HTTP=000`、退出码 1（发现并修复 `HTTP=000000` 取值 bug） |
| `scripts/db-backup.sh` | 缺 `DB_HOST` 实跑 | 正确以「缺少 DB_HOST」中止 |
| Nginx 配置结构 | 括号平衡 + 语句终止符静态扫描 | 通过；`nginx.conf` 的 4 处告警为 `log_format`/`gzip_types` 多行续写，属正常 |
| 变量清单与文档一致性 | 与 `tech-architecture.md` §7、`prd-v2.md` 12.7 逐项对照 | 变量名与含义对齐，未与真实代码校验 |
| Compose 构建上下文与 Dockerfile 引用 | PyYAML 解析 3 个 compose + 按 compose 相对路径规则解析 `build.context`/`dockerfile`/`target` | 通过：均指向仓库根 `Dockerfile.server`（stage `build`/`runtime` 存在） |
| `db-v2/bootstrap.sh` 从零初始化 | 空库实跑 + 重跑幂等 | 通过：33 表 → 75 表 + 7 视图，B0 补丁 `notification_record.status/provider` 就位 |
| `deploy/smoke/smoke-app.sh` | 最小权限账号实跑 5 条 + 撤销授权负向验证 | 通过：全绿；撤销 `theme`/`task` 授权后立即 FAIL（500/1142），恢复后重新 PASS |
| `deepening/deploy/scripts/preflight.sh` | 实跑（`--skip-e2e`） | 全绿 61s；新增第 8 步 sh_app 冒烟可用 |

### 6.2 未执行（必须在上线前补跑）

| 项目 | 原因 | 建议补跑时机 |
|---|---|---|
| `docker compose config` / `docker compose build` | 本机无 Docker 守护进程 | 有 Docker 的构建机首日（脚本已按本仓库路径校验） |
| `docker compose up`（dev，mysql + api） | 同上 | 开发首日 |
| `nginx -t` 与真实加载 | 本机无 Nginx，且证书/证书路径为占位 | 拿到域名与证书后，在 staging 先 `nginx -t` |
| `docker build -f Dockerfile.server .` | 本机无 Docker 守护进程 | 有 Docker 的构建机首日 |
| uni-app 构建与 `miniprogram-ci upload` | 无微信开发者工具/私钥 | 拿到 AppID 与上传私钥后 |
| MySQL 初始化（82 对象：75 表 + 7 视图）与备份恢复 | 本机 MySQL 8.0.28 空库跑 `db-v2/bootstrap.sh` | 通过：33 表 → 75 表 + 7 视图，B0 补丁字段就位，重跑幂等 |
| 支付回调连通性、TLS 证书链 | 无公网域名 | staging 部署后 |
| 监控告警链路（探针/企微机器人） | 无真实告警通道 | staging 部署后 |

> 结论：本包可作为**落地脚本基线**，但不能视为「已验证可上线」。§6.2 全部通过前，发布清单（`runbooks/release-and-rollback.md §1`）不视为满足。
