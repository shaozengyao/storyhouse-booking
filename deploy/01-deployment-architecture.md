# 01 部署架构（三应用）

> 输入：`prd-v2.md`（AI 第 12 章 / 13.7 前置依赖 / 14.6–14.8）、`tech-architecture.md`（§7 配置、§9 数据库、§11 部署）、`db-design.md`（§11 上线、§12 运维）、`design/design-spec.md`（性能预算）
> 应用边界（**已由用户确认**）：`apps/api`、`apps/store`（门店 PC）、`apps/mini`（玩家小程序，uni-app + Vue 3）
> 结论对象：V1 首个可发布形态。**所有云资源均为待开通项，本文不代为开通。**

---

## 1. 制品清单与发布通道

两个前端 + 一个 API，发布节奏不同：门店端可日更，小程序受审核约束、**不可即时回滚**。

| 制品 | 技术形态 | 构建命令 | 产物 | 发布通道 | 回滚单位 |
|---|---|---|---|---|---|
| API | NestJS 11 单体，单镜像单实例 | `docker build -f Dockerfile.server -t storyhouse-api:<ver> .` | OCI 镜像 | 镜像 tag 切换 → `compose up -d api` | 上一镜像 tag / 镜像 ID（秒级） |
| 门店协作端 | Vue 3 + TypeScript + Element Plus + Vite | `npm run build -w apps/store` | `apps/store/dist/` 静态文件 | 上传 `/srv/store/releases/<ver>/` → 切 `current` 软链 | 切回上一 release 目录（≤2 分钟） |
| 玩家端小程序 | uni-app + Vue 3 + TypeScript → 微信小程序 | `npm run build:mp-weixin -w apps/mini` | `apps/mini/dist/build/mp-weixin/` | `miniprogram-ci` 上传体验版 → 人工提审 → 发布 | **服务端开关降级 + 小程序后台版本回退**（见 §5.4） |
| 数据库 | MySQL 8.0.36+ | 由 DBA 执行 `schema.sql` / `migrations/*.up.sql` | 库（36 对象） | 发布窗口手工执行 | `.down.sql` + 备份回滚（向后兼容原则） |

**版本一致性**：一次发布的 API、门店端、小程序最低版本由同一个 `RELEASE_VERSION`（`<semver>-<sha7>`）贯穿；门店端产物内写 `version.json`，线上用 `curl https://store.<D>/version.json` 核对。

---

## 2. 部署拓扑（V1 单机形态）

```text
              微信客户端（小程序）                    浏览器（门店 PC）
                    │ HTTPS /api/mini/**                │ HTTPS store.<D>
                    │ 微信支付回调 /pay/notify           │
        ┌───────────┴──────────────┐                    │
        │                          ▼                    ▼
        │              ┌─────────────────────────────────────┐
        │              │ Nginx 1.27（边缘，TLS 终止）          │
        │              │  store.<D>  ├ 静态站点 + SPA 回退    │
        │              │  api.<D>    ├ /api/ 反代 → api:3000  │
        │              │  booking.<D>└ 旧二维码引导页（可选）  │
        │              │  限流 / 安全响应头 / HSTS / 访问日志  │
        │              └───────────────┬─────────────────────┘
        │                              │ docker 内网（不暴露 3000）
        │              ┌───────────────▼─────────────────────┐
        │              │ API 容器（单实例，非 root，只读根）   │
        │              │ NestJS：/api/mini/**、/api/store/**  │
        │              │ 定时任务（支付超时/流局/退款重试）     │
        │              │ AI 适配层（mock | openai-compatible）│
        │              └───┬──────────────┬──────────────┬───┘
        │                  │              │              │
        │       ┌──────────▼───────┐  ┌───▼──────────┐   │
        │       │ MySQL 8.0.36     │  │ 对象存储+CDN │   │
        │       │ 内网 3306        │  │ 公共/私有桶  │   │
        │       │ 每日全备 + binlog│  └──────────────┘   │
        │       └──────────────────┘                     │
        │                                                │
        └────────────────────────────────────────────────┘
                    外部：微信支付 / 订阅消息 / 短信 / 内容安全 / AI 模型
                    旁路：外部探针（60s）→ /api/health/ready；告警 → 企微机器人
```

**形态结论**

| 决策 | 结论 | 理由 / 代价 |
|---|---|---|
| 部署单位 | 单台 2C4G 起步（API + Nginx + 门店静态），MySQL 建议云托管 | 首批 5–8 家小连锁，QPS 低；单机故障即全站不可用，靠备份 + 快速重建兜底 |
| API 副本数 | **1**（单镜像单实例） | `@nestjs/schedule` 定时任务与 API 同进程，多副本会重复关单/重复退款（tech-architecture §9.5） |
| 门店静态载体 | 同机 Nginx + `/srv/store/releases/<ver>` + `current` 软链 | 体积小、回滚只需切软链；CDN 作为可选加速层，不做唯一入口 |
| 小程序产物 | 不部署在本机 | 由微信托管；本机只保留 `miniprogram-ci` 上传能力与私钥（CI secret） |
| 数据库 | staging 可与应用同机容器；**prod 建议 RDS/云 MySQL** | 备份、binlog、磁盘与主从由云承担，降低运维面 |
| HTTPS | 在 Nginx 终止，容器内只跑 HTTP | 与 tech-architecture §11.4 一致 |

---

## 3. 域名、端口与网络

### 3.1 域名规划（V1 只需 2 个必选域名）

`<D>` = 主域名占位（示例 `storyhouse.example.com`），实际以备案主体为准。

| 域名 | 指向 | 用途 | 备注 |
|---|---|---|---|
| `store.<D>` | Nginx | 门店协作端 | 需登录；必须加入 `CORS_ORIGINS` |
| `api.<D>` | Nginx → api:3000 | API（小程序 + 门店端共用） | **必须加入小程序 request 合法域名**（HTTPS + 已备案 + 无端口） |
| `booking.<D>`（可选） | Nginx → `/srv/legacy` | 旧 V1 H5 二维码兜底引导页 | 保留至少一个版本周期（PRD 2.6）；无旧物料可不部署 |
| `cdn.<D>` / `img.<D>`（可选） | CDN | 公共图片 / 私有图签名 | 未上 CDN 时由 Nginx 或对象存储直连服务 |

约束（PRD 8.3 / Q-01）：小程序只能请求已配置的 HTTPS 域名，**不支持 IP、端口、自签名证书**；域名需完成 ICP 备案。支付回调 `WX_PAY_NOTIFY_URL` 必须落在 `api.<D>` 且公网可达。

### 3.2 端口与暴露面

| 端口 | 服务 | 暴露范围 |
|---|---|---|
| 443 / 80 | Nginx | 公网（80 仅 301 到 443） |
| 3000 | API | 仅 docker 内网 `app` 网络，**不映射宿主机** |
| 3306 | MySQL | 仅内网/安全组白名单；公网一律不开放 |
| 22 | SSH | 仅跳板机/固定办公 IP |

---

## 4. 构建流程

### 4.1 API 镜像

多阶段构建，构建上下文为仓库根（npm workspaces 依赖），运行阶段只留生产依赖：

```dockerfile
# Dockerfile.server（建议形态，需开发落库）
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/
RUN npm ci --workspaces --include-workspace-root
COPY apps/api apps/api
RUN npm run build -w apps/api

FROM node:22-alpine
ENV NODE_ENV=production TZ=Asia/Shanghai
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/
RUN npm ci --omit=dev --workspaces --include-workspace-root && npm cache clean --force
COPY --from=build /app/apps/api/dist apps/api/dist
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
```

要点：`TZ=Asia/Shanghai`（与 DB 同时区）、非 root 运行、镜像不含 `.env`、监听 `0.0.0.0`、`target: build` 阶段供 dev compose 使用。

### 4.2 门店端静态站点

- 构建期注入 `VITE_API_BASE_URL=https://api.<D>`（生产直连 API 域名）。
- 产物 `apps/store/dist/` 只含静态文件，**禁止任何密钥**（`tech-architecture.md` §7.2）。
- 发布目录：`/srv/store/releases/<RELEASE_VERSION>/`，`/srv/store/current` 为软链；保留最近 3 个版本用于秒级回滚。
- 构建后写入 `dist/version.json`（`app/version/sha/builtAt`），`index.html` 必须 `no-store`，带 hash 的 `assets/*` 长缓存。

### 4.3 小程序构建与上传（uni-app）

```bash
npm ci
# uni-app 生产构建（Vue 3 + Vite 模式）
npm run build:mp-weixin -w apps/mini          # 产物：apps/mini/dist/build/mp-weixin

# 上传体验版（只上传，不提审、不发布）
npx miniprogram-ci upload \
  --pp apps/mini/dist/build/mp-weixin \
  --pkp "$MINI_UPLOAD_KEY_PATH" \
  --appid "$MINI_APPID" \
  --uv "$RELEASE_VERSION" --ud "v$RELEASE_VERSION" --robot 1
```

- `--robot 1` = 体验版，供门店验收；**提审与发布必须人工在微信公众平台操作**。
- AppID 来源：uni-app 的 `manifest.json` 中 `mp-weixin.appid`；CI 侧用变量覆盖或分环境 manifest，禁止把上传私钥放仓库。
- 环境隔离：uni-app 用 `.env.development` / `.env.staging` / `.env.production` + `--mode`，变量以 `VITE_` 前缀在构建期注入（见 `env/mini.env.example`）。
- 包体门禁：主包 ≤ 1.5MB（硬上限 2MB）、分包总量 ≤ 6MB（PRD 8.9 / AC-P20）；CI 构建后统计 `dist/build/mp-weixin` 体积，超限即失败。
- 产物路径若因 `manifest.json` 的 `outputDir` 改变，需同步 `ci/mini-upload.sh` 的 `MINI_DIST`。

---

## 5. 关键中间件

### 5.1 MySQL

| 项 | 值 | 说明 |
|---|---|---|
| 版本 | 8.0.36+ | `utf8mb4` / `utf8mb4_0900_ai_ci`（db-design D1） |
| 时区 | `+08:00` / 容器 `TZ=Asia/Shanghai` | 业务时间为本地时间语义，禁止 UTC 混用 |
| 对象数 | 36（33 表 + 3 视图） | 初始化后校验 `information_schema.tables` |
| 账号 | `sh_app`（读写）、`sh_ro`（只读报表）、`sh_backup`、DBA 迁移账号 | 见 `runbooks/least-privilege.md` |
| 关键参数 | `innodb_buffer_pool_size` = 物理内存 50–60%；`max_connections=200`；`slow_query_log=ON`、`long_query_time=0.5`；`log_bin=ON`、`binlog_format=ROW`、`binlog_expire_logs_seconds=2592000`（30 天） | 慢查询阈值沿用 db-design §12 |
| 连接池 | 单实例 10（可配） | 扩容前先算 `副本数 × 池上限 < max_connections − 保留` |
| 备份 | 每日全备 + binlog，7 天全备 / 30 天 binlog | 见 `runbooks/db-backup-restore.md` |
| 变更 | 只增不改；加列可空/带默认；加索引 `ALGORITHM=INPLACE, LOCK=NONE` | db-design §11.2 |

**`synchronize` 必须为 `false`**：代码不建表、不改表，表结构由 DBA 脚本负责。

### 5.2 Nginx

职责：TLS 终止、门店静态托管、`/api` 反代、限流、安全响应头、访问日志。

| 项 | 配置 | 位置 |
|---|---|---|
| 站点 | `store.<D>` 静态 + SPA 回退；`api.<D>` 仅 `/api/**`（其余 404）；`booking.<D>` 可选引导页 | `conf.d/{store,api,legacy}.conf` |
| 反代与 traceId | 透传客户端 `X-Trace-Id`，缺省用 `$request_id` 兜底 | `nginx.conf` 的 `map` |
| 超时 | 普通接口 60s；AI 生成路径 130s（若为同步生成） | `conf.d/api.conf` |
| 限流 | `limit_req_zone ... rate=30r/s`，API 位置 `burst=60 nodelay`；`limit_conn` 50 | `nginx.conf` + `api.conf` |
| 上传 | **不经 Nginx**：图片走对象存储预签名直传，`client_max_body_size 10m` 仅兜底 | `nginx.conf` |
| 缓存 | `assets/*` 1 年 immutable；`index.html`/`version.json` no-store；`/api` 不缓存 | `conf.d/store.conf` |
| 安全头 | HSTS、`nosniff`、`Referrer-Policy`、`X-Frame-Options`、`Permissions-Policy`；CSP 先 Report-Only | `snippets/security-headers.conf` |

> 注意：Nginx `add_header` 在 location 内出现会**覆盖**上层继承。模板中凡自定义 `Cache-Control` 的 location 都重新 `include` 了安全头片段。

### 5.3 对象存储与 CDN

| 桶 | 读权限 | 写路径 | 内容 | 生命周期 |
|---|---|---|---|---|
| `storyhouse-public` | 公共读（仅经 CDN） | 发布流水线 / 门店端上传 | 主题封面、剧照、海报底图 | 长期 |
| `storyhouse-private` | 私有（签名 URL / CDN 回源签名） | 小程序预签名直传 | 检查拍照、AI 上传原图、AI 生成物 | 原图与生成物 7 天自动删除（AC-AI-06）；日志 URL 同步失效 |

- 直传：API 签发 ≤10 分钟预签名 URL → 客户端直传 → 服务端只存 URL 与元数据，不落二进制（tech-architecture §13）。
- 限制：类型白名单（jpg/jpeg/png/webp）、单文件 ≤ 10MB；封面 ≤ 200KB、列表图 ≤ 80KB。
- CDN：`cdn.<D>` 缓存 `assets/` 与公共图片 30 天；`index.html` 不进 CDN（或 TTL 0 + 发布后刷新）；`img.<D>` 私有回源签名。
- 内容安全：上传后异步检测，命中即隔离并留痕（PRD 12.9）。

### 5.4 小程序版本策略（无「一键回滚」的补偿设计）

小程序审核周期不可控、线上版本不能即时回退（PRD 8.3），因此：

1. **服务端开关优先**：`FEATURE_FLAGS` 控制新功能可见性；出问题关开关而非等发版。
2. **最低版本门禁**：`MINI_MIN_SUPPORTED_VERSION` 由 API 下发，低于则提示更新（PRD 8.10）。
3. **保留上一版**：必要时在公众平台使用版本回退，回退前必须确认服务端接口仍兼容旧版。
4. **接口兼容窗口**：接口只增字段，不删不改语义；删除字段需跨两个发布。
5. **体验版双轨**：每次发布先出体验版给 2 家试点门店验收，通过后再提审。

---

## 6. 日志

| 来源 | 落地 | 格式 | 保留 |
|---|---|---|---|
| API | stdout → docker `json-file`（50MB × 5）或 `LOG_FORMAT=json` 落 `/var/log/storyhouse/api.log` | JSON：`ts, level, traceId, method, path, status, durationMs, appSource, shopId(脱敏), errorCode` | 30 天 |
| Nginx | `/var/log/nginx/{access,error,store.access,api.access,pay.access}.log` + logrotate | `$time_iso8601 $trace_id $status $request_time $upstream_response_time $request_method $uri` | 14 天 |
| 审计 | MySQL `audit_log`（只追加） | 变更前后值 | ≥ 1 年（PRD 14.7），db-design 要求 2 年 |
| AI 请求 | MySQL `ai_request_log` + `ai_asset` | requestId、能力、provider/model、promptVersion、token/张数、耗时、成本（分）、审核结论 | 180 天（PRD 12.11） |
| 支付/退款 | `payment_record` / `refund_record` | 与财务账期对齐 | ≥ 5 年 |

**禁止写入日志**：手机号（含请求体）、`Authorization`、支付单号/证书、AI 原始图片 URL 中带 token 的部分。

**关联方式**：前端报错提示带 `traceId` → Nginx `$trace_id` → API 日志 `traceId` → 5xx 堆栈，三处同值，是排障入口（tech-architecture §8.1）。

---

## 7. 监控与告警（V1 最小集）

| 类别 | 指标 | 阈值 | 动作 |
|---|---|---|---|
| 存活 | `GET /api/health` 非 200 | 连续 3 次（60s/次） | 企微告警 + 值班 |
| 就绪 | `GET /api/health/ready` = 503（DB 不可用） | 立即 | P1 告警，查 MySQL/连接数/磁盘 |
| 站点 | `store.<D>/version.json` 200 且版本与发布一致 | 2 次 | 告警 |
| 证书 | TLS 到期 < 14 天 | 每日 | 告警并检查续签 |
| 容器 | 重启次数、CPU > 80% 持续 10 分钟、内存 > 85% | — | 告警 |
| 错误率 | 5xx 占比 > 1%（5 分钟窗口） | — | 告警 |
| 延迟 | P95 > 1s（普通接口）/ > 30s（AI） | — | 告警 |
| DB | 连接数 > 80%、慢查询/分钟 > 20、磁盘 > 80%、备份失败 | — | 告警 |
| 支付 | 回调验签失败、`PENDING_PAY` 超 20 分钟未关单 | > 0 / > 5 单 | 告警（可能定时任务停摆） |
| AI | 成功率 < 95%、当日成本 > 80% 预算、熔断触发 | — | 告警 + 自动降级为模板（PRD 12.10） |
| 备份 | 最近一次全备成功时间 > 26 小时 | — | 告警 |

实现：V1 用**外部探针 + 云监控/`docker stats` + 日志关键字告警**即可；Prometheus + Grafana 与日志聚合排 V2.1（tech-architecture §8.2）。`scripts/healthcheck.sh` 可直接被探针或发布流水线调用。

---

## 8. 未来多应用扩展（非 V1 交付）

PRD 2.1 的目标态还有平台运营端（ops-web，`/api/ops`）与员工助手（staff-web，`/api/staff`）。**V1 不实现、不预留空站点、不出现在 CI 与发布清单中**。扩展时的改动点已收敛，按下列顺序加即可：

| 步骤 | 改动 | 是否影响现有三应用 |
|---|---|---|
| 1 | 新增 `apps/ops`，独立构建与 `/srv/ops/releases` 目录 | 否 |
| 2 | 新增 `conf.d/ops.conf`：独立域名 + **IP 白名单/企业 VPN** + 二次验证（`OPS_MFA_ENABLED`） | 否 |
| 3 | API 增加 `/api/ops/**` 命名空间与平台角色（跨租户），补审计 | 是（接口层，不改现有契约） |
| 4 | `CORS_ORIGINS` 追加运营端域名；`02` 的环境矩阵补一列 | 否 |
| 5 | CI/发布矩阵加一个 app；审批门与权限分级同步 | 否 |

扩容相关（与前端数量无关）：API 横向扩容前必须先拆出独立任务执行者 + 分布式锁；否则重复关单/退款。静态站点流量增长接 CDN；DB 压力加只读副本承接报表（`sh_ro` 已预留）。

---

## 9. 外部依赖（需开通/申请，当前均未接入）

| 依赖 | 用途 | 责任方（PRD 13.7） | 阻塞 |
|---|---|---|---|
| 云主机（2C4G 起）+ 公网 IP + 安全组 | 运行 API/Nginx | 运维 | 全部 |
| 域名 + ICP 备案 + TLS 证书（`store.`/`api.`） | 两端口与 API | 业务/法务 | 小程序提审、支付回调 |
| MySQL 8.0.36 实例（或同机容器起步） | 业务库 | DBA/运维 | 全部 |
| 对象存储 + CDN | 图片、AI 素材 | 开发/运维 | 图片与 UGC |
| 微信小程序 AppID/Secret、类目与主体资质 | 登录、上传 | 业务/法务 | 提审 |
| 微信支付商户号、API v3 密钥、证书、回调域名 | 支付/退款 | 财务/商务 | 交易闭环 |
| 订阅消息模板（成局/提醒/退款/邀请） | 通知 | 产品/开发 | 触达 |
| 短信签名与模板报备 | 兜底通知 | 运营 | 触达 |
| AI 模型供应商 + API Key + 预算审批 | AI 能力 | 采购/技术 | AI 上线 |
| 内容安全服务 | 双向审核 | 开发 | 合规 |
| 镜像仓库 | 镜像分发 | 运维 | 发布 |
| 日志/监控/告警通道 | 可观测 | 运维 | 排障 |
