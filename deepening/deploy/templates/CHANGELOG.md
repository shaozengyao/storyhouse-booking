# 变更记录（模板）

格式：Keep a Changelog；版本号：语义化版本（MAJOR.MINOR.PATCH）。
发布时 `RELEASE_VERSION` 必须在本文件存在对应小节，否则 `release.sh` 会拒绝发布。

## [Unreleased]

### Added
### Changed
### Fixed

## [2.0.0] - 2026-12-16

### Added
- 门店协作端七页、小程序全流程、AI mock 能力
- V2 数据库迁移（82 个对象：75 表 + 7 视图）

### Changed
- 环境变量校验：生产禁止 mock 验证码/微信/支付与弱密钥

### Fixed
- 通知记录新增 MOCK_SENT/provider 状态

### 回滚方式
- 静态站：`scripts/rollback.sh 2.0.0`
- API：切回上一镜像 tag / 上一 API 产物
- 数据库：迁移只增不改，回退数据走备份恢复（`scripts/db-restore-verify.sh` 验证后由 DBA 执行）

## [1.1.0] - 2026-12-15

### Added
- B2 多店/员工助手能力
