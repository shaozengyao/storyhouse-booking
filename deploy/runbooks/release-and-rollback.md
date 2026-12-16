# 发布与回滚 Runbook

> 适用：V1 三应用（`apps/api`、`apps/store` 门店 PC、`apps/mini` 小程序）
> 原则：**先备份、再迁移、后发版**；任一步失败即停并回滚，不「带病继续」。
> 配套脚本：`scripts/healthcheck.sh`、`scripts/db-backup.sh`、`ci/release.yml`

---

## 1. 发布前置检查（发布窗口前 1 个工作日完成）

| # | 检查项 | 判定标准 | 责任 |
|---|---|---|---|
| 1 | 变更范围确认 | PR 已合并、CHANGELOG 写明影响面与回滚方式 | 开发 |
| 2 | 数据库迁移评审 | 有 `.up.sql` + `.down.sql`；只增不改；未在业务高峰执行 | DBA |
| 3 | 备份可用 | 最近一次全备 < 26 小时；**发布前 1 小时做基线快照**（`db-backup.sh --baseline`） | 运维 |
| 4 | 镜像与产物 | 镜像 tag = `RELEASE_VERSION`；`apps/store/dist/` 已含 `version.json`；小程序体验版已上传（如本次涉及） | 运维 |
| 5 | 配置差异 | staging 与 prod 的 env 仅域名/密钥/额度不同；`AUTH_MOCK_CODE` 为空、`PAY_MOCK_ALLOWED=false` | 运维 |
| 6 | 密钥有效期 | JWT/DB/微信/AI/OSS 密钥均在有效期内；TLS 剩余 > 14 天 | 运维 |
| 7 | AI 预算 | `AI_MONTHLY_BUDGET_CNY` 当月余额 > 20%；超限会自动降级为模板 | 产品/技术 |
| 8 | 小程序 | 体验版已由 2 家试点门店验收；`MINI_MIN_SUPPORTED_VERSION` 已同步 | 产品 |
| 9 | 支付 | 商户号证书有效；`WX_PAY_NOTIFY_URL` 公网可达（curl 回 200/400 而非 404） | 开发 |
| 10 | 回滚预案 | §6 的命令已核对；上一镜像 tag 与上一静态版本号已记录 | 运维 |
| 11 | 通知 | 门店与服务群已告知发布窗口（建议 02:00–04:00 或营业前） | 运维 |

**门禁**：1–5 任一未过 → 不发布；6–9 未过 → 允许发布但需记录风险与兜底人。

---

## 2. 发布顺序与影响

```text
1. 冻结小程序提审/发布（避免与 API 变更同时上线）
2. DB 基线快照
3. DB 迁移（向后兼容：先加列/加表，不删不改）
4. API 新镜像 → 等 /api/health/ready 通过
5. 门店端静态资源切换（`/srv/store/current` 软链）
6. 冒烟验证
7. 解锁小程序发布（人工提审 → 发布）
```

| 步骤 | 中断时长 | 回滚难度 |
|---|---|---|
| DB 迁移（可空加列/加索引） | 0（`INPLACE, LOCK=NONE`） | 中：需 `.down.sql` |
| API 容器重启 | 10–20 秒（单实例） | 低：切回上一 tag |
| 静态切换 | 0（软链原子切换） | 低：切回上一 release |
| 小程序发布 | 不可逆（审核制） | 高：只能靠服务端开关 |

---

## 3. 执行步骤

### 3.1 备份

```bash
# 全备（若当日已有，可跳过）+ 基线快照
DB_HOST=<host> DB_USER=sh_backup DB_PASSWORD=<pwd> \
  bash deploy/scripts/db-backup.sh
DB_HOST=<host> DB_USER=sh_backup DB_PASSWORD=<pwd> \
  bash deploy/scripts/db-backup.sh --baseline
```

### 3.2 数据库迁移（DBA）

```bash
mysql -h <host> -u sh_dba -p storyhouse < migrations/YYYYMMDD_HHmm_<desc>.up.sql
# 校验对象数与关键列
mysql -h <host> -u sh_ro -p -e \
  "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='storyhouse'"   # 期望 36 或迁移后预期值
```

> 迁移必须**向后兼容**：新列可空/有默认值；老代码在新表结构上仍能运行，否则回滚会失败。

### 3.3 API

```bash
export API_IMAGE=registry.example.com/storyhouse-api:<ver>
docker compose -f /opt/storyhouse/deploy/compose/docker-compose.prod.yml pull api
docker compose -f /opt/storyhouse/deploy/compose/docker-compose.prod.yml up -d --no-deps api
bash deploy/scripts/healthcheck.sh https://api.example.com 90
```

失败判定：健康检查非 0 退出、容器反复重启（`docker compose ps` / `docker logs --tail 100 storyhouse-api`）。

### 3.4 静态资源

```bash
VER=<ver>
rsync -az --delete apps/store/dist/ deploy@<host>:/srv/store/releases/$VER/
ssh deploy@<host> "ln -sfn /srv/store/releases/$VER /srv/store/current.tmp && mv -Tf /srv/store/current.tmp /srv/store/current"
```

验证版本：`curl -s https://store.example.com/version.json` 应与 `RELEASE_VERSION` 一致。

### 3.5 小程序（人工）

1. CI 上传体验版（`ci/mini-upload.sh`，robot=1）。
2. 试点门店验收 30 分钟：登录、选场、下单、支付、核销码、分享。
3. 微信公众平台提审 → 发布。
4. 发布后 1 小时内盯：启动失败率、`/api/mini/**` 5xx、支付回调失败数。

---

## 4. 发布后验证（15 分钟内完成）

```bash
# 一键基础检查（API 存活/就绪 + 门店端 version.json + 证书）
bash deploy/scripts/healthcheck.sh https://api.example.com 60
```

| # | 冒烟项 | 期望 | 命令/入口 |
|---|---|---|---|
| 1 | 健康检查 | 200，`status=ok` | `/api/health` |
| 2 | 就绪探针 | 200 | `/api/health/ready` |
| 3 | 门店端登录 | 登录成功、进入工作台 | `store.<D>/login` |
| 4 | 排期加载 | 周视图 100 场次内首屏 ≤ 2s | 门店端「排期」 |
| 5 | 门店端版本核对 | `version.json` 与 `RELEASE_VERSION` 一致 | `store.<D>/version.json` |
| 6 | 门店端 CORS | 浏览器无跨域报错，登录与列表可加载 | DevTools Network |
| 7 | 小程序主链路 | 浏览 → 选场 → 下单 → 支付 → 核销码 | 体验版/正式版 |
| 8 | 支付回调 | 测试单回调成功、订单转「待到场/待成局」 | 商户平台 + 门店端订单 |
| 9 | 退款 | 小额退款原路返回、`refund_record` 有记录 | 门店端取消订单 |
| 10 | 定时任务 | `PENDING_PAY` 超 15 分钟被关单 | 查 20 分钟前的待支付单 |
| 11 | AI | 生成一次分享海报；mock/真实按环境；失败有降级文案 | 小程序分享页 |
| 12 | 日志 | 有本次 `RELEASE_VERSION` 的启动日志，`traceId` 可串 | `docker logs` / 日志平台 |

任一项失败 → 进入 §5 判定。

---

## 5. 回滚决策矩阵

| 症状 | 判定 | 动作 | 目标时长 |
|---|---|---|---|
| 健康检查连续失败 / 容器 CrashLoop | 阻断级 | 立即回滚 API（§6.1） | ≤ 5 分钟 |
| 5xx > 5% 或核心接口（登录/下单/支付）不可用 | 阻断级 | 回滚 API；必要时同步回滚静态 | ≤ 10 分钟 |
| 支付回调失败 / 订单状态不流转 | 阻断级 | 回滚 API，核对商户号配置；开启线下兜底话术 | ≤ 10 分钟 |
| 静态页面白屏、路由 404 | 高 | 回滚对应站点软链（§6.2） | ≤ 2 分钟 |
| 样式错乱 / 个别页面报错 | 中 | 先关 `FEATURE_FLAGS` 开关；不急于回滚 | ≤ 30 分钟 |
| 性能下降（P95 翻倍） | 中 | 观察 15 分钟；持续则回滚 | ≤ 30 分钟 |
| 迁移后老代码报错 | 高 | 停止后续步骤，执行 `.down.sql` 并回滚 API | ≤ 20 分钟 |
| 小程序新版本问题 | 高 | **服务端开关降级**，下发最低版本提示；不承诺快速回退 | 立即 |
| AI 报错/超预算 | 低 | 自动降级为模板；确认 `AI_FEATURE_FLAGS` 与预算 | — |

**不需要回滚的情况**：单店单用户问题、可由配置/开关解决、影响面 < 1% 且无资金风险。

---

## 6. 回滚步骤

### 6.1 API 回滚

镜像**只打不可变版本 tag**（`storyhouse-api:<semver>-<sha>`），不使用 `:latest`/`:prod` 浮动 tag，否则回滚锚点会被覆盖。

```bash
# 方式一：回到已知版本 tag（推荐）
docker images | grep storyhouse-api | head            # 找到上一个正常 tag
export API_IMAGE=registry.example.com/storyhouse-api:<prev-ver>
docker compose -f /opt/storyhouse/deploy/compose/docker-compose.prod.yml up -d --no-deps api

# 方式二：回到部署前记录的镜像 ID（registry 不可用时的兜底）
# 部署前执行：docker inspect -f '{{.Image}}' storyhouse-api  → 记录为 PREV_ID
PREV_ID=sha256:<部署前记录的值>
API_IMAGE="$PREV_ID" docker compose -f /opt/storyhouse/deploy/compose/docker-compose.prod.yml \
  up -d --no-deps api

bash deploy/scripts/healthcheck.sh https://api.example.com 60
```

### 6.2 静态回滚

```bash
ssh deploy@<host> "ls -1 /srv/store/releases | tail -5"
ssh deploy@<host> "ln -sfn /srv/store/releases/<prev-ver> /srv/store/current.tmp && mv -Tf /srv/store/current.tmp /srv/store/current"
curl -s https://store.example.com/version.json
```

### 6.3 数据库回滚

| 变更 | 回滚方式 | 注意 |
|---|---|---|
| 新增可空列 / 新表 | `ALTER TABLE ... DROP COLUMN` / `DROP TABLE`（确认未被读写） | 先确认应用已回滚 |
| 数据订正 | 用发布前 `_bak_YYYYMMDD` 快照表反向覆盖 | 需 DBA 执行并复核行数 |
| 索引变更 | `DROP INDEX` | 大表在低峰执行 |
| 改列类型 | **不回滚**，改用向前修复脚本 | 需备份 + 双向转换，禁止高峰操作 |
| 灾难性错误 | 全备 + binlog 时间点恢复（PITR） | 见 `db-backup-restore.md` §4，必须演练过 |

### 6.4 回滚后动作

1. 记录：版本号、回滚原因、影响时长、受影响门店/订单数。
2. 校验：`/api/health/ready`、登录、支付回调、订单状态巡检。
3. 复盘：24 小时内给出根因与下次规避项；未修复前禁止再次发布同一版本。
4. 若涉及数据不一致（如重复扣名额、重复退款），先冻结相关订单再修数，走审批。

---

## 7. 小程序专项

| 场景 | 处理 |
|---|---|
| 新版本审核被拒 | 不影响线上旧版；在体验版修正后重新提审 |
| 新版本线上崩溃 | 立即关掉新功能开关（`FEATURE_FLAGS`），下发 `MINI_MIN_SUPPORTED_VERSION` 提示更新；必要时在公众平台使用版本回退（须确认旧版仍兼容当前 API） |
| 接口不兼容旧版 | **禁止**：接口只增字段；确需变更时保留一个版本周期的兼容字段 |
| 体验版连接错环境 | 检查构建时 `MINI_API_BASE_URL`，禁止运行时切换 |

---

## 8. 常见故障处置

| 故障 | 首查 | 处置 |
|---|---|---|
| `/api/health/ready` 503 | `docker logs storyhouse-api`、DB 连接数、磁盘 | 恢复 DB 连接/扩容磁盘；必要时重启 api |
| 502 / 504 | Nginx error log、api 容器状态、`proxy_read_timeout` | API 未就绪则等待；AI 路径超时改异步 |
| 登录全部失败 | `WX_MINI_SECRET`、微信接口返回码、JWT_SECRET 是否被改 | 修正密钥并滚动重启；JWT 轮换后用户重登 |
| 支付成功但订单未更新 | `pay.access.log`、回调验签、`PAY_EXPIRE_MINUTES` | 用商户平台「查询订单」人工补单（需审计），排查验签与 v3 key |
| 定时任务不关单 | `PENDING_PAY` 数量、容器是否重启 | 单实例假设被打破时会重复执行，检查副本数 |
| 图片 403/404 | 桶权限、签名 URL 有效期、CDN 回源配置 | 修正预签名 TTL 与权限；临时降级占位图 |
| AI 全部失败 | `AI_API_KEY`、网关连通性、当月预算 | 关 `AI_FEATURE_FLAGS`，走模板结果，不阻断主流程 |
| 磁盘将满 | 镜像层、日志、备份目录 | 清理旧镜像/日志，备份转异地，设置 `max-size` |

---

## 9. 变更记录模板

```text
发布日期/时间窗：
版本（RELEASE_VERSION）：
变更内容（API / 静态 / 小程序 / DB）：
影响范围（门店、功能、预计中断）：
回滚锚点（上一镜像 tag、上一静态版本、备份文件名）：
验证结果（12 项冒烟）：
遗留问题与下一步：
执行人 / 复核人：
```
