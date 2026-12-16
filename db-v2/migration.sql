-- =============================================================================
-- storyhouse-booking V2.0 数据库增量迁移（up）
-- 目标库：MySQL 8.0.36+（InnoDB / utf8mb4_0900_ai_ci）
-- 依据：prd-v2.md（r2，2026-12-15）第 12 章、页面清单、§13.6
-- 基线：schema.sql（V1，33 表 + 3 视图）
--
-- 执行前置：
--   1. 已完成全量备份（含 booking_order / payment_record / refund_record / audit_log）。
--   2. 已确认 Q-03：若 V1 存在真实订单，先阅读 design.md §8.5 的身份映射可选项。
--   3. 写窗口：门店端与小程序停止写入（V1 只读），迁移期间只允许 DBA 执行本脚本。
--   4. 执行方式：mysql -h <host> -P <port> -u <dba> -p < migration.sql
--   5. sql_mode 需为 MySQL 默认（不要启用 ANSI_QUOTES）：过程参数中的 DDL 片段用双引号包裹。
--   6. 脚本使用 DELIMITER，必须用 mysql 命令行客户端执行（GUI/ORM 的脚本执行器可能不支持）。
--
-- 幂等约定：
--   - 新表一律 CREATE TABLE IF NOT EXISTS。
--   - 加列/加索引/加外键一律先查 information_schema 再执行（见 §1 过程）。
--   - 回填全部带 @mig_cutoff 时间截断或派生条件，可重复执行。
--   - ENUM 只在末尾追加值（INSTANT DDL），不删除、不重排。
--   - 本脚本不包含 DROP TABLE / DROP COLUMN / DELETE。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';
SET @mig_cutoff := '2026-12-16 00:00:00';   -- 迁移窗口开始时间：只回填此时间之前创建的 V1 数据

CREATE DATABASE IF NOT EXISTS `storyhouse`
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_0900_ai_ci;
USE `storyhouse`;

-- =============================================================================
-- §0 迁移台账（用于识别版本与审计执行时间，不参与业务）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `schema_migration` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `version`    VARCHAR(20)  NOT NULL COMMENT '版本号，如 v2.0.0',
  `name`       VARCHAR(100) NULL     COMMENT '变更说明',
  `applied_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `note`       VARCHAR(200) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_migration_version` (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='数据库迁移台账';

-- =============================================================================
-- §1 幂等 DDL 工具过程（迁移结束后删除，不留在业务库）
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_v2_add_column`;
DROP PROCEDURE IF EXISTS `sp_v2_add_index`;
DROP PROCEDURE IF EXISTS `sp_v2_add_fk`;
DROP PROCEDURE IF EXISTS `sp_v2_add_check`;

DELIMITER $$

CREATE PROCEDURE `sp_v2_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND COLUMN_NAME = p_column) = 0 THEN
    SET @v2_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE v2_stmt FROM @v2_ddl;
    EXECUTE v2_stmt;
    DEALLOCATE PREPARE v2_stmt;
  END IF;
END$$

CREATE PROCEDURE `sp_v2_add_index`(
  IN p_table VARCHAR(64),
  IN p_index VARCHAR(64),
  IN p_definition VARCHAR(500)
)
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND INDEX_NAME = p_index) = 0 THEN
    SET @v2_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD ', p_definition);
    PREPARE v2_stmt FROM @v2_ddl;
    EXECUTE v2_stmt;
    DEALLOCATE PREPARE v2_stmt;
  END IF;
END$$

CREATE PROCEDURE `sp_v2_add_fk`(
  IN p_table VARCHAR(64),
  IN p_fk VARCHAR(64),
  IN p_definition VARCHAR(500)
)
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = p_table
         AND CONSTRAINT_NAME = p_fk AND CONSTRAINT_TYPE = 'FOREIGN KEY') = 0 THEN
    SET @v2_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD CONSTRAINT `', p_fk, '` ', p_definition);
    PREPARE v2_stmt FROM @v2_ddl;
    EXECUTE v2_stmt;
    DEALLOCATE PREPARE v2_stmt;
  END IF;
END$$

CREATE PROCEDURE `sp_v2_add_check`(
  IN p_table VARCHAR(64),
  IN p_check VARCHAR(64),
  IN p_definition VARCHAR(500)
)
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = p_table
         AND CONSTRAINT_NAME = p_check AND CONSTRAINT_TYPE = 'CHECK') = 0 THEN
    SET @v2_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD CONSTRAINT `', p_check, '` ', p_definition);
    PREPARE v2_stmt FROM @v2_ddl;
    EXECUTE v2_stmt;
    DEALLOCATE PREPARE v2_stmt;
  END IF;
END$$

DELIMITER ;

-- =============================================================================
-- §2 新建表
-- 域 A：租户与平台（5）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `tenant` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '商户ID',
  `tenant_no`     VARCHAR(20)  NOT NULL COMMENT '对外商户号，T+6位',
  `code`          VARCHAR(32)  NOT NULL COMMENT '商户编码（接口/对账用）',
  `name`          VARCHAR(60)  NOT NULL COMMENT '商户/品牌名',
  `contact_name`  VARCHAR(40)  NULL     COMMENT '联系人',
  `contact_phone` VARCHAR(20)  NULL     COMMENT '联系电话',
  `status`        ENUM('ACTIVE','SUSPENDED','CLOSED') NOT NULL DEFAULT 'ACTIVE'
                  COMMENT 'ACTIVE 正常/SUSPENDED 停用（门店只读、不可新下单）/CLOSED 关闭',
  `note`          VARCHAR(200) NULL,
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tenant_no` (`tenant_no`),
  UNIQUE KEY `uk_tenant_code` (`code`),
  KEY `idx_tenant_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='租户/商户（多租户根，PRD 2.5）';

CREATE TABLE IF NOT EXISTS `tenant_plan` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT UNSIGNED NOT NULL,
  `plan_code`          ENUM('TRIAL','STANDARD','CHAIN','CUSTOM') NOT NULL DEFAULT 'TRIAL'
                       COMMENT '套餐：试用/标准版/连锁版/定制',
  `shop_limit`         SMALLINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '门店数上限',
  `ai_text_quota_shop` INT UNSIGNED NOT NULL DEFAULT 100 COMMENT '每店每月文本生成次数',
  `ai_image_quota_shop` INT UNSIGNED NOT NULL DEFAULT 30 COMMENT '每店每月图像生成次数',
  `price_fen`          INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '本账期费用（分）',
  `billing_cycle`      ENUM('MONTH','YEAR') NOT NULL DEFAULT 'YEAR',
  `period_start`       DATE NOT NULL COMMENT '账期开始',
  `period_end`         DATE NOT NULL COMMENT '账期结束（含）',
  `status`             ENUM('ACTIVE','EXPIRED','CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  `note`               VARCHAR(200) NULL,
  `created_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tenant_period` (`tenant_id`,`period_start`),
  KEY `idx_plan_status` (`status`,`period_end`),
  CONSTRAINT `fk_plan_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenant` (`id`),
  CONSTRAINT `ck_plan_period` CHECK (`period_end` >= `period_start`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='套餐与账期记录（V2.0 只记录，不自动扣费，PRD 2.5/PO-03）';

CREATE TABLE IF NOT EXISTS `ops_role` (
  `code`        VARCHAR(32) NOT NULL COMMENT '平台角色编码',
  `name`        VARCHAR(40) NOT NULL,
  `description` VARCHAR(200) NULL,
  `status`      ENUM('ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE',
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='平台运营端角色（与门店 sys_role 分离，PRD 5.3）';

CREATE TABLE IF NOT EXISTS `ops_user` (
  `id`                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `phone`               VARCHAR(20)  NOT NULL COMMENT '登录手机号',
  `name`                VARCHAR(40)  NOT NULL,
  `password_hash`       VARCHAR(100) NOT NULL COMMENT 'bcrypt',
  `role_code`           VARCHAR(32)  NOT NULL,
  `mfa_enabled`         TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '1=已开启二次验证',
  `mfa_secret`          VARCHAR(255) NULL COMMENT 'TOTP 密钥，应用层加密存储',
  `password_changed_at` DATETIME NULL COMMENT '90 天强制改密依据',
  `last_login_at`       DATETIME NULL,
  `status`              ENUM('ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE',
  `created_at`          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ops_phone` (`phone`),
  KEY `idx_ops_role` (`role_code`,`status`),
  CONSTRAINT `fk_ops_user_role` FOREIGN KEY (`role_code`) REFERENCES `ops_role` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='平台运营账号（独立体系，不属任何租户，PRD 5.5/PO-11）';

CREATE TABLE IF NOT EXISTS `ops_role_permission` (
  `role_code`       VARCHAR(32) NOT NULL,
  `permission_code` VARCHAR(48) NOT NULL,
  `access_level`    ENUM('WRITE','READ','APPROVAL') NOT NULL COMMENT '平台侧无 SELF 范围',
  `created_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`role_code`,`permission_code`),
  KEY `idx_orp_permission` (`permission_code`),
  CONSTRAINT `fk_orp_role` FOREIGN KEY (`role_code`) REFERENCES `ops_role` (`code`),
  CONSTRAINT `fk_orp_permission` FOREIGN KEY (`permission_code`) REFERENCES `sys_permission` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='平台角色-权限映射（PRD 5.3 权限矩阵）';

-- =============================================================================
-- 域 B：微信身份、关注与授权（5）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `wx_user` (
  `id`                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `app_id`            VARCHAR(32) NOT NULL DEFAULT 'mini' COMMENT '小程序 AppID 标识（openid 作用域）',
  `openid`            VARCHAR(64) NOT NULL COMMENT '微信 openid；注销时改写为 cancelled_<id> 以解绑',
  `unionid`           VARCHAR(64) NULL,
  `phone`             VARCHAR(20) NULL COMMENT '绑定手机号明文；接口默认脱敏',
  `phone_masked`      VARCHAR(20) GENERATED ALWAYS AS
                      (CASE WHEN `phone` IS NULL THEN NULL
                            ELSE CONCAT(LEFT(`phone`,3),'****',RIGHT(`phone`,4)) END) STORED
                      COMMENT '派生脱敏手机号',
  `phone_bound_at`    DATETIME NULL,
  `nickname`          VARCHAR(40) NULL,
  `avatar_url`        VARCHAR(500) NULL,
  `status`            ENUM('ACTIVE','CANCELLED') NOT NULL DEFAULT 'ACTIVE'
                      COMMENT 'CANCELLED=已注销：phone 置空、openid 改写、订单保留',
  `last_login_at`     DATETIME NULL,
  `cancel_requested_at` DATETIME NULL,
  `cancelled_at`      DATETIME NULL,
  `created_at`        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wx_openid` (`app_id`,`openid`),
  KEY `idx_wx_phone` (`phone`),
  KEY `idx_wx_unionid` (`unionid`),
  KEY `idx_wx_status_created` (`status`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='小程序微信用户（玩家唯一身份，PRD 8.4；手机号不唯一，允许一号多微信）';

CREATE TABLE IF NOT EXISTS `wx_user_shop` (
  `wx_user_id`         BIGINT UNSIGNED NOT NULL,
  `shop_id`            BIGINT UNSIGNED NOT NULL,
  `first_source`       ENUM('NATURAL','SHARE','QR_MATERIAL','SEARCH','NOTIFICATION','OTHER') NOT NULL DEFAULT 'NATURAL'
                       COMMENT '首次触达来源（归因）',
  `first_share_link_id` BIGINT UNSIGNED NULL,
  `visit_count`        INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '访问次数，异步累加',
  `first_seen_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_seen_at`       DATETIME NULL,
  `status`             ENUM('ACTIVE','UNSUBSCRIBED') NOT NULL DEFAULT 'ACTIVE' COMMENT '关注门店关系（N-15 触达依据）',
  `created_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`wx_user_id`,`shop_id`),
  KEY `idx_wxs_shop` (`shop_id`,`status`,`last_seen_at`),
  CONSTRAINT `fk_wxs_user` FOREIGN KEY (`wx_user_id`) REFERENCES `wx_user` (`id`),
  CONSTRAINT `fk_wxs_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家关注门店（PRD 8.4「关注门店」站内关系）';

CREATE TABLE IF NOT EXISTS `wx_user_contact` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `wx_user_id`   BIGINT UNSIGNED NOT NULL,
  `name`         VARCHAR(20) NOT NULL COMMENT '联系人姓名/昵称',
  `phone`        VARCHAR(20) NOT NULL COMMENT '联系人手机号，仅本人可见',
  `is_default`   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `use_count`    INT UNSIGNED NOT NULL DEFAULT 0,
  `last_used_at` DATETIME NULL,
  `created_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_contact_user` (`wx_user_id`,`last_used_at`),
  CONSTRAINT `fk_contact_user` FOREIGN KEY (`wx_user_id`) REFERENCES `wx_user` (`id`),
  CONSTRAINT `ck_contact_name` CHECK (CHAR_LENGTH(`name`) BETWEEN 1 AND 20)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家常用联系人（PL-16，P1）';

CREATE TABLE IF NOT EXISTS `subscribe_grant` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `wx_user_id`    BIGINT UNSIGNED NULL COMMENT '玩家订阅；与 staff_id 二选一',
  `staff_id`      BIGINT UNSIGNED NULL COMMENT '员工订阅（N-11/N-14，员工 H5）',
  `template_code` VARCHAR(48) NOT NULL COMMENT '对应 notification_template.code（模板下线不删记录）',
  `scene_code`    VARCHAR(16) NULL COMMENT 'N-01～N-17',
  `scope`         ENUM('ONCE','LONG') NOT NULL DEFAULT 'ONCE',
  `status`        ENUM('ACCEPT','REJECT','CONSUMED','EXPIRED') NOT NULL,
  `granted_at`    DATETIME NULL,
  `used_at`       DATETIME NULL,
  `expire_at`     DATETIME NULL,
  `reject_until`  DATETIME NULL COMMENT '用户拒绝后的静默截止（默认 +7 天，R-22）',
  `source_page`   VARCHAR(32) NULL COMMENT '授权发生的页面：pay_success/order_detail 等',
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_sub_user` (`wx_user_id`,`template_code`,`status`),
  KEY `idx_sub_staff` (`staff_id`,`template_code`,`status`),
  KEY `idx_sub_expire` (`expire_at`),
  CONSTRAINT `fk_sub_user` FOREIGN KEY (`wx_user_id`) REFERENCES `wx_user` (`id`),
  CONSTRAINT `fk_sub_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `ck_sub_subject` CHECK (`wx_user_id` IS NOT NULL OR `staff_id` IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='订阅消息授权（玩家/员工；一次性/长期 + 拒绝静默，PRD 7.5/8.8/R-22）';

CREATE TABLE IF NOT EXISTS `user_consent` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `wx_user_id`   BIGINT UNSIGNED NULL,
  `order_id`     BIGINT UNSIGNED NULL,
  `staff_id`     BIGINT UNSIGNED NULL,
  `consent_type` ENUM('PRIVACY','PHONE','LOCATION','AI_FACE','MINOR','MARKETING','TERMS') NOT NULL,
  `version`      VARCHAR(20) NOT NULL COMMENT '协议/授权书版本号',
  `granted`      TINYINT UNSIGNED NOT NULL COMMENT '1=同意 0=拒绝',
  `scene`        VARCHAR(32) NULL COMMENT 'confirm_order/ai_tryon/ai_share 等',
  `ip`           VARCHAR(45) NULL,
  `created_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_consent_wx` (`wx_user_id`,`consent_type`,`created_at`),
  KEY `idx_consent_order` (`order_id`,`consent_type`),
  KEY `idx_consent_staff` (`staff_id`,`consent_type`),
  CONSTRAINT `fk_consent_user` FOREIGN KEY (`wx_user_id`) REFERENCES `wx_user` (`id`),
  CONSTRAINT `fk_consent_order` FOREIGN KEY (`order_id`) REFERENCES `booking_order` (`id`),
  CONSTRAINT `fk_consent_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `ck_consent_subject` CHECK (`wx_user_id` IS NOT NULL OR `order_id` IS NOT NULL OR `staff_id` IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='授权与同意留痕（隐私/手机号/位置/人脸/未成年人/营销，AC-P17/18、AC-AI-06）';

-- =============================================================================
-- 域 C：门店多应用配置与运营位（2）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `shop_app_config` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`      BIGINT UNSIGNED NOT NULL,
  `app_code`     ENUM('MINI','STORE','STAFF') NOT NULL COMMENT '小程序/门店端/员工助手',
  `config`       JSON NOT NULL COMMENT '应用级配置快照（导航、主题色、首页模块、默认值等）',
  `version`      INT UNSIGNED NOT NULL DEFAULT 1,
  `status`       ENUM('DRAFT','PUBLISHED') NOT NULL DEFAULT 'PUBLISHED',
  `published_at` DATETIME NULL,
  `updated_by`   BIGINT UNSIGNED NULL COMMENT '操作人 user_account.id',
  `created_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_app_shop` (`shop_id`,`app_code`),
  KEY `idx_app_status` (`app_code`,`status`),
  CONSTRAINT `fk_appconfig_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='门店多应用配置（替代 PRD 13.6 的 shop.mini_config 单列，改为按应用一行 JSON，避免频繁 DDL）';

CREATE TABLE IF NOT EXISTS `promo_banner` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `scope_type`  ENUM('PLATFORM','TENANT','SHOP') NOT NULL DEFAULT 'SHOP' COMMENT '平台级/租户级/门店级',
  `tenant_id`   BIGINT UNSIGNED NULL COMMENT 'TENANT 级必填',
  `shop_id`     BIGINT UNSIGNED NULL COMMENT 'SHOP 级必填；PLATFORM/TENANT 为 NULL',
  `position`    ENUM('MINI_HOME','MINI_SHOP','MINI_ACTIVITY') NOT NULL,
  `title`       VARCHAR(60) NOT NULL,
  `image_url`   VARCHAR(500) NOT NULL,
  `link_type`   ENUM('NONE','THEME','SLOT','ACTIVITY','PAGE') NOT NULL DEFAULT 'NONE',
  `link_value`  VARCHAR(200) NULL COMMENT 'themeId/slotId/活动码/页面路径',
  `start_at`    DATETIME NOT NULL,
  `end_at`      DATETIME NOT NULL,
  `sort_no`     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `status`      ENUM('DRAFT','PUBLISHED','OFFLINE') NOT NULL DEFAULT 'DRAFT',
  `created_by`  BIGINT UNSIGNED NULL,
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_banner_shop` (`shop_id`,`position`,`status`,`sort_no`),
  KEY `idx_banner_time` (`status`,`start_at`,`end_at`),
  KEY `idx_banner_tenant` (`tenant_id`,`position`,`status`),
  KEY `idx_banner_scope` (`scope_type`,`position`,`status`),
  CONSTRAINT `fk_banner_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenant` (`id`),
  CONSTRAINT `fk_banner_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `ck_banner_time` CHECK (`end_at` > `start_at`),
  CONSTRAINT `ck_banner_scope` CHECK (
    (`scope_type` = 'PLATFORM' AND `tenant_id` IS NULL AND `shop_id` IS NULL)
    OR (`scope_type` = 'TENANT' AND `tenant_id` IS NOT NULL AND `shop_id` IS NULL)
    OR (`scope_type` = 'SHOP' AND `shop_id` IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='运营位/公告/活动入口（PO-08、PL-01、PL-19）';

-- =============================================================================
-- 域 D：分享、小程序码与来源归因（3）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `qr_code` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `scene`         VARCHAR(32) NOT NULL COMMENT '小程序码 scene，≤32 可见字符，含 shopId/themeId/source',
  `shop_id`       BIGINT UNSIGNED NOT NULL,
  `theme_id`      BIGINT UNSIGNED NULL,
  `material`      ENUM('TABLET','DOOR','CASHIER','POSTER','DM_CARD','BANNER','OTHER') NOT NULL DEFAULT 'OTHER'
                  COMMENT '物料类型（PRD 2.6：每个物料独立码）',
  `channel`       ENUM('NATURAL','SHARE','OFFICIAL_ACCOUNT','OFFLINE','MEITUAN','DOUYIN') NOT NULL DEFAULT 'OFFLINE',
  `campaign_code` VARCHAR(32) NULL COMMENT '活动/主题季编码',
  `image_url`     VARCHAR(500) NULL COMMENT '码图（对象存储）',
  `status`        ENUM('ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE',
  `created_by`    BIGINT UNSIGNED NULL,
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_qr_scene` (`scene`),
  KEY `idx_qr_shop` (`shop_id`,`material`,`status`),
  KEY `idx_qr_campaign` (`campaign_code`),
  CONSTRAINT `fk_qr_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_qr_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='小程序码/物料码（来源细分，PRD 2.6）';

CREATE TABLE IF NOT EXISTS `share_link` (
  `id`                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `share_no`            VARCHAR(24) NOT NULL COMMENT '对外 shareId（不含手机号）',
  `slot_id`             BIGINT UNSIGNED NOT NULL,
  `shop_id`             BIGINT UNSIGNED NOT NULL,
  `theme_id`            BIGINT UNSIGNED NOT NULL,
  `inviter_wx_user_id`  BIGINT UNSIGNED NULL COMMENT '分享者；匿名分享为 NULL',
  `share_type`          ENUM('FRIEND','TIMELINE','POSTER','QR') NOT NULL DEFAULT 'FRIEND',
  `card_template`       VARCHAR(32) NULL COMMENT '模板版式编码（模板优先，AI 只生成文案）',
  `card_title`          VARCHAR(40) NULL COMMENT '分享卡标题（≤14 字，R-23）',
  `card_copy`           VARCHAR(120) NULL COMMENT '邀请文案，可编辑后分享',
  `ai_generated`        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `ai_request_id`       BIGINT UNSIGNED NULL COMMENT 'AI-03 文案请求；模板回落时为 NULL',
  `image_url`           VARCHAR(500) NULL COMMENT '海报/卡片图（1080×1440 或 5:4）',
  `status`              ENUM('ACTIVE','EXPIRED','DISABLED') NOT NULL DEFAULT 'ACTIVE',
  `expire_at`           DATETIME NULL,
  `open_count`          INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '打开次数（异步累加）',
  `visitor_count`       INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '去重访问人数（异步累加）',
  `order_count`         INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '带来下单数（异步累加）',
  `paid_order_count`    INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '带来支付成功数（异步累加）',
  `created_at`          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_share_no` (`share_no`),
  KEY `idx_share_slot` (`slot_id`,`status`,`created_at`),
  KEY `idx_share_inviter` (`inviter_wx_user_id`,`created_at`),
  CONSTRAINT `fk_share_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`),
  CONSTRAINT `fk_share_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_share_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`),
  CONSTRAINT `fk_share_inviter` FOREIGN KEY (`inviter_wx_user_id`) REFERENCES `wx_user` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='分享实例：分享卡/海报/AI 文案/归因载体（PL-13/PL-14、AI-03、N-02）';

CREATE TABLE IF NOT EXISTS `share_visit` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `share_link_id`      BIGINT UNSIGNED NOT NULL,
  `visitor_key`        CHAR(64) NOT NULL COMMENT 'openid 或匿名标识的 sha256，不存原值',
  `wx_user_id`         BIGINT UNSIGNED NULL COMMENT '已登录访问者；免登录进度页为 NULL',
  `is_new_visitor`     TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `converted_order_id` BIGINT UNSIGNED NULL COMMENT '本次访问带来的订单（归因回写）',
  `entry_scene`        VARCHAR(64) NULL COMMENT '小程序 scene 原文（脱敏后）',
  `visited_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_visit_link` (`share_link_id`,`visited_at`),
  KEY `idx_visit_key` (`visitor_key`,`visited_at`),
  KEY `idx_visit_order` (`converted_order_id`),
  CONSTRAINT `fk_visit_share` FOREIGN KEY (`share_link_id`) REFERENCES `share_link` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='分享打开/免登录进度页访问（分享率与带来下单统计，保留 90 天）';

-- =============================================================================
-- 域 E：通知模板与发送记录（2）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `notification_template` (
  `id`                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code`                VARCHAR(48) NOT NULL COMMENT '模板编码，如 N04_MINI_PLAYER',
  `scene_code`          VARCHAR(16) NOT NULL COMMENT 'PRD 7.5 场景编号 N-01～N-17',
  `audience`            ENUM('PLAYER','STAFF','SHOP','OPS') NOT NULL,
  `channel`             ENUM('MINI_SUBSCRIBE','SMS','INBOX','WECOM') NOT NULL,
  `provider_template_id` VARCHAR(64) NULL COMMENT '微信/短信服务商模板ID，未申请为 NULL',
  `title`               VARCHAR(60) NOT NULL,
  `content`             VARCHAR(500) NOT NULL COMMENT '站内/订阅消息正文，变量 {{x}}',
  `sms_content`         VARCHAR(140) NULL COMMENT '短信兜底 ≤70 字，含退订方式',
  `variables`           JSON NULL COMMENT '允许变量白名单（场次/时间/人数/金额/门店名）',
  `status`              ENUM('DRAFT','PENDING_REVIEW','ACTIVE','OFFLINE') NOT NULL DEFAULT 'DRAFT',
  `version`             INT UNSIGNED NOT NULL DEFAULT 1,
  `reviewed_at`         DATETIME NULL,
  `updated_by`          BIGINT UNSIGNED NULL,
  `created_at`          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tpl_code` (`code`),
  KEY `idx_tpl_scene` (`scene_code`,`channel`,`status`),
  CONSTRAINT `ck_tpl_sms` CHECK (`channel` <> 'SMS' OR `sms_content` IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='通知模板（平台统一维护，PO-09/PS-27；禁止自由文本群发，PRD 7.5）';

CREATE TABLE IF NOT EXISTS `notification_record` (
  `id`                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `scene_code`        VARCHAR(16) NOT NULL,
  `template_id`       BIGINT UNSIGNED NULL,
  `template_version`  INT UNSIGNED NULL,
  `channel`           ENUM('MINI_SUBSCRIBE','SMS','INBOX','WECOM') NOT NULL,
  `audience`          ENUM('PLAYER','STAFF','SHOP','OPS') NOT NULL,
  `receiver_type`     ENUM('WX_USER','STAFF','USER_ACCOUNT','OPS_USER') NOT NULL,
  `receiver_id`       BIGINT UNSIGNED NOT NULL,
  `receiver_name`     VARCHAR(40) NULL COMMENT '昵称/姓名（非必要不返回）',
  `phone_masked`      VARCHAR(20) NULL COMMENT '仅存脱敏手机号',
  `shop_id`           BIGINT UNSIGNED NULL,
  `order_id`          BIGINT UNSIGNED NULL,
  `slot_id`           BIGINT UNSIGNED NULL,
  `task_id`           BIGINT UNSIGNED NULL,
  `ticket_id`         BIGINT UNSIGNED NULL,
  `biz_key`           VARCHAR(64) NULL COMMENT '业务去重键，如 order:<id>:N-04',
  `dedup_key`         CHAR(64) NULL COMMENT 'scene+receiver+biz_key 的 sha256；NULL 不参与去重',
  `status`            ENUM('PENDING','SENT','DELIVERED','READ','CLICKED','FAILED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `provider_msg_id`   VARCHAR(64) NULL,
  `fail_code`         VARCHAR(32) NULL,
  `fail_reason`       VARCHAR(200) NULL,
  `retry_count`       TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `scheduled_at`      DATETIME NULL,
  `sent_at`           DATETIME NULL,
  `delivered_at`      DATETIME NULL,
  `read_at`           DATETIME NULL,
  `clicked_at`        DATETIME NULL,
  `payload`           JSON NULL COMMENT '模板变量快照（不含敏感明文）',
  `created_at`        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notify_dedup` (`dedup_key`),
  KEY `idx_notify_inbox` (`receiver_type`,`receiver_id`,`read_at`,`created_at`),
  KEY `idx_notify_send` (`status`,`scheduled_at`),
  KEY `idx_notify_order` (`order_id`,`created_at`),
  KEY `idx_notify_shop` (`shop_id`,`created_at`),
  KEY `idx_notify_tpl` (`template_id`,`created_at`),
  KEY `idx_notify_scan` (`status`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='通知发送记录：订阅消息/短信/站内/企微统一落库（N-01～N-17、AC-X03，保留 12 个月）';

-- =============================================================================
-- 域 F：平台巡检、工单与一致性（5）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `shop_inspection` (
  `id`                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `inspection_no`        VARCHAR(24) NOT NULL,
  `shop_id`              BIGINT UNSIGNED NOT NULL,
  `inspector_ops_user_id` BIGINT UNSIGNED NULL,
  `inspected_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `total_items`          TINYINT UNSIGNED NOT NULL DEFAULT 12,
  `passed_items`         TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `result`               ENUM('PASS','FAIL') NOT NULL,
  `ready_marked`         TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '1=本次巡检后标记可营业（AC-O02）',
  `note`                 VARCHAR(300) NULL,
  `created_at`           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_inspection_no` (`inspection_no`),
  KEY `idx_insp_shop` (`shop_id`,`inspected_at`),
  KEY `idx_insp_result` (`result`,`inspected_at`),
  CONSTRAINT `fk_insp_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_insp_ops` FOREIGN KEY (`inspector_ops_user_id`) REFERENCES `ops_user` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='门店巡检批次（PO-04，12 项）';

CREATE TABLE IF NOT EXISTS `shop_inspection_item` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `inspection_id` BIGINT UNSIGNED NOT NULL,
  `item_code`     VARCHAR(32) NOT NULL COMMENT '巡检项编码，见 dict_item(inspection_item)',
  `item_label`    VARCHAR(60) NOT NULL COMMENT '模板文案快照',
  `passed`        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `note`          VARCHAR(200) NULL,
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_insp_item` (`inspection_id`,`item_code`),
  CONSTRAINT `fk_inspitem_insp` FOREIGN KEY (`inspection_id`) REFERENCES `shop_inspection` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='门店巡检明细（12 项逐项结果）';

CREATE TABLE IF NOT EXISTS `ops_ticket` (
  `id`                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `ticket_no`             VARCHAR(24) NOT NULL,
  `type`                  ENUM('REFUND_FAIL','SUPPORT','INSPECTION','CONSISTENCY','THEME_REVIEW') NOT NULL,
  `tenant_id`             BIGINT UNSIGNED NULL,
  `shop_id`               BIGINT UNSIGNED NULL,
  `order_id`              BIGINT UNSIGNED NULL,
  `refund_id`             BIGINT UNSIGNED NULL,
  `subject`               VARCHAR(100) NOT NULL,
  `description`           VARCHAR(1000) NULL,
  `player_phone_masked`   VARCHAR(20) NULL,
  `amount_fen`            INT UNSIGNED NULL,
  `priority`              ENUM('P0','P1','P2') NOT NULL DEFAULT 'P1',
  `status`                ENUM('OPEN','PROCESSING','PENDING_CONFIRM','CLOSED','CANCELLED') NOT NULL DEFAULT 'OPEN',
  `retry_count`           TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '退款失败重试次数快照（PO-06 展示）',
  `assignee_ops_user_id`  BIGINT UNSIGNED NULL,
  `sla_due_at`            DATETIME NULL,
  `first_response_at`     DATETIME NULL,
  `closed_at`             DATETIME NULL,
  `close_note`            VARCHAR(300) NULL,
  `source`                ENUM('AUTO','SHOP','OPS','PLAYER') NOT NULL DEFAULT 'AUTO',
  `created_at`            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ticket_no` (`ticket_no`),
  KEY `idx_ticket_sla` (`status`,`sla_due_at`),
  KEY `idx_ticket_shop` (`shop_id`,`created_at`),
  KEY `idx_ticket_order` (`order_id`),
  KEY `idx_ticket_refund` (`refund_id`),
  KEY `idx_ticket_assignee` (`assignee_ops_user_id`,`status`),
  CONSTRAINT `fk_ticket_tenant` FOREIGN KEY (`tenant_id`) REFERENCES `tenant` (`id`),
  CONSTRAINT `fk_ticket_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_ticket_assignee` FOREIGN KEY (`assignee_ops_user_id`) REFERENCES `ops_user` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='运营工单：退款异常/支持/巡检/一致性/主题复核（PO-06、N-12、N-13）';

CREATE TABLE IF NOT EXISTS `ops_ticket_action` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `ticket_id`      BIGINT UNSIGNED NOT NULL,
  `action`         VARCHAR(32) NOT NULL COMMENT 'RETRY_REFUND/MANUAL_TRANSFER/NOTE/NOTIFY/ASSIGN/CLOSE',
  `operator_type`  ENUM('OPS_USER','SHOP','SYSTEM') NOT NULL,
  `operator_id`    BIGINT UNSIGNED NULL,
  `content`        VARCHAR(500) NULL,
  `attachment_url` VARCHAR(500) NULL COMMENT '转账凭证等',
  `before_status`  VARCHAR(24) NULL,
  `after_status`   VARCHAR(24) NULL,
  `created_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ticket_action` (`ticket_id`,`created_at`),
  CONSTRAINT `fk_action_ticket` FOREIGN KEY (`ticket_id`) REFERENCES `ops_ticket` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='工单处理记录（全程留痕，AC-O04）';

CREATE TABLE IF NOT EXISTS `consistency_check` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `check_date`     DATE NOT NULL,
  `scope_type`     ENUM('GLOBAL','SHOP') NOT NULL DEFAULT 'SHOP',
  `shop_id`        BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'GLOBAL 时为 0（避免唯一键 NULL 失效）',
  `check_code`     ENUM('SEAT_SUM','STATUS_CONFLICT','GROUP_WITHOUT_ORDER','SLOT_OVERLAP','REFUND_STUCK','AMOUNT_MISMATCH') NOT NULL,
  `metric`         VARCHAR(40) NULL,
  `expected_value` BIGINT NOT NULL DEFAULT 0,
  `actual_value`   BIGINT NOT NULL DEFAULT 0,
  `diff_value`     BIGINT NOT NULL DEFAULT 0,
  `status`         ENUM('PASS','FAIL','ALERTED','RESOLVED') NOT NULL DEFAULT 'PASS',
  `detail`         JSON NULL,
  `ticket_id`      BIGINT UNSIGNED NULL,
  `checked_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_consistency` (`check_date`,`scope_type`,`shop_id`,`check_code`),
  KEY `idx_cons_status` (`status`,`check_date`),
  KEY `idx_cons_shop` (`shop_id`,`check_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='每日数据一致性巡检（R-28、N-13、AC-X02）';

-- =============================================================================
-- 域 G：改签留痕与核销（3）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `order_change_log` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id`         BIGINT UNSIGNED NOT NULL,
  `change_type`      ENUM('RESCHEDULE','CANCEL','REFUND','PRICE_ADJUST','CHECKIN','CHECKIN_REVERT','STATUS_FIX') NOT NULL,
  `from_slot_id`     BIGINT UNSIGNED NULL,
  `to_slot_id`       BIGINT UNSIGNED NULL,
  `from_status`      VARCHAR(24) NULL,
  `to_status`        VARCHAR(24) NULL,
  `amount_delta_fen` INT NOT NULL DEFAULT 0 COMMENT '正=补收，负=退差（R-11 差价结算）',
  `refund_id`        BIGINT UNSIGNED NULL,
  `payment_id`       BIGINT UNSIGNED NULL,
  `reason`           VARCHAR(200) NULL COMMENT '改签/取消原因，R-18 审计要求',
  `operator_type`    ENUM('PLAYER','SHOP','OPS','SYSTEM') NOT NULL DEFAULT 'SYSTEM',
  `operator_id`      BIGINT UNSIGNED NULL,
  `app_source`       ENUM('MINI','STORE','OPS','STAFF','SYSTEM') NOT NULL DEFAULT 'SYSTEM',
  `request_id`       VARCHAR(64) NULL COMMENT '幂等/追踪',
  `snapshot`         JSON NULL COMMENT '变更前后金额与场次快照',
  `created_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ocl_order` (`order_id`,`created_at`),
  KEY `idx_ocl_type` (`change_type`,`created_at`),
  KEY `idx_ocl_to_slot` (`to_slot_id`),
  CONSTRAINT `fk_ocl_order` FOREIGN KEY (`order_id`) REFERENCES `booking_order` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='订单变更记录（改签保留原单号，R-11；取消/退款/核销撤销留痕）';

CREATE TABLE IF NOT EXISTS `checkin_code` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id`     BIGINT UNSIGNED NOT NULL,
  `shop_id`      BIGINT UNSIGNED NOT NULL,
  `code6`        CHAR(6) NOT NULL COMMENT '6 位数字码，一码一单',
  `active_code6` CHAR(6) GENERATED ALWAYS AS
                 (CASE WHEN `status` = 'ACTIVE' THEN `code6` ELSE NULL END) STORED
                 COMMENT '派生列：仅 ACTIVE 参与唯一约束，码可回收复用',
  `status`       ENUM('ACTIVE','USED','EXPIRED','REVOKED') NOT NULL DEFAULT 'ACTIVE',
  `issued_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `expire_at`    DATETIME NULL COMMENT '至场次结束（R-24）',
  `used_at`      DATETIME NULL,
  `used_by`      BIGINT UNSIGNED NULL,
  `rotate_seq`   INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '动态二维码轮换序号（QR 本体不落库）',
  `created_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_checkin_order` (`order_id`),
  UNIQUE KEY `uk_checkin_active` (`shop_id`,`active_code6`),
  KEY `idx_checkin_status` (`status`,`expire_at`),
  CONSTRAINT `fk_ccode_order` FOREIGN KEY (`order_id`) REFERENCES `booking_order` (`id`),
  CONSTRAINT `fk_ccode_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `ck_ccode_format` CHECK (CHAR_LENGTH(`code6`) = 6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='核销码：6 位码落库；动态二维码为签名 token，不落库（R-24、PL-10）';

CREATE TABLE IF NOT EXISTS `checkin_record` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id`      BIGINT UNSIGNED NOT NULL,
  `slot_id`       BIGINT UNSIGNED NOT NULL,
  `shop_id`       BIGINT UNSIGNED NOT NULL,
  `channel`       ENUM('SCANNER','CAMERA','MANUAL_CODE','MANUAL_ORDER') NOT NULL COMMENT '扫码枪/摄像头/手输码/手输单号（AC-S07）',
  `code_type`     ENUM('QR','CODE6','ORDER_NO') NOT NULL,
  `code_value`    VARCHAR(64) NULL COMMENT '码值；二维码仅存哈希前缀',
  `result`        ENUM('SUCCESS','DUPLICATE','OUT_OF_WINDOW','INVALID','REVERTED') NOT NULL,
  `operator_id`   BIGINT UNSIGNED NULL,
  `operator_role` VARCHAR(32) NULL,
  `reason`        VARCHAR(200) NULL COMMENT '窗口外/撤销原因（R-13/R-18）',
  `revert_by`     BIGINT UNSIGNED NULL,
  `reverted_at`   DATETIME NULL,
  `trace_id`      VARCHAR(64) NULL,
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ci_order` (`order_id`,`created_at`),
  KEY `idx_ci_shop` (`shop_id`,`created_at`),
  KEY `idx_ci_result` (`result`,`created_at`),
  CONSTRAINT `fk_ci_order` FOREIGN KEY (`order_id`) REFERENCES `booking_order` (`id`),
  CONSTRAINT `fk_ci_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='核销流水（三通道、重复拦截、撤销留痕，AC-S07/S08）';

-- =============================================================================
-- 域 H：增长与留存（4）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `slot_daily_offer` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`            BIGINT UNSIGNED NOT NULL,
  `slot_id`            BIGINT UNSIGNED NOT NULL,
  `offer_date`         DATE NOT NULL COMMENT '今日可约展示日（今天/明天/后天）',
  `original_price_fen` INT UNSIGNED NOT NULL,
  `promo_price_fen`    INT UNSIGNED NOT NULL,
  `status`             ENUM('DRAFT','PUBLISHED','OFFLINE','EXPIRED') NOT NULL DEFAULT 'DRAFT',
  `added_by`           BIGINT UNSIGNED NULL,
  `published_at`       DATETIME NULL,
  `notified_at`        DATETIME NULL COMMENT 'N-15 最后通知时间（限频 1 次/天/店）',
  `exposure_count`     INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '异步累加',
  `click_count`        INT UNSIGNED NOT NULL DEFAULT 0,
  `order_count`        INT UNSIGNED NOT NULL DEFAULT 0,
  `note`               VARCHAR(200) NULL,
  `created_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_offer_slot_date` (`slot_id`,`offer_date`),
  KEY `idx_offer_shop` (`shop_id`,`offer_date`,`status`),
  CONSTRAINT `fk_offer_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_offer_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`),
  CONSTRAINT `ck_offer_price` CHECK (`promo_price_fen` <= `original_price_fen`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='今日可约池：放量与特价（PS-30、PL-23、AC-S22）';

CREATE TABLE IF NOT EXISTS `shop_weekly_report` (
  `id`                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`             BIGINT UNSIGNED NOT NULL,
  `week_start`          DATE NOT NULL COMMENT '周一',
  `week_end`            DATE NOT NULL COMMENT '周日',
  `slot_count`          INT UNSIGNED NOT NULL DEFAULT 0,
  `completed_slot_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `empty_slot_count`    INT UNSIGNED NOT NULL DEFAULT 0,
  `seat_rate`           DECIMAL(5,4) NOT NULL DEFAULT 0,
  `group_order_count`   INT UNSIGNED NOT NULL DEFAULT 0,
  `group_success_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `group_success_rate`  DECIMAL(5,4) NOT NULL DEFAULT 0,
  `gross_paid_fen`      BIGINT NOT NULL DEFAULT 0 COMMENT '支付成功合计（分）',
  `refunded_fen`        BIGINT NOT NULL DEFAULT 0,
  `net_revenue_fen`     BIGINT NOT NULL DEFAULT 0 COMMENT '实收 = 支付 − 退款（R-27）',
  `order_count`         INT UNSIGNED NOT NULL DEFAULT 0,
  `avg_ticket_fen`      INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '客单价，分母=已完成订单',
  `prev_week`           JSON NULL COMMENT '上周对比快照',
  `top_themes`          JSON NULL,
  `todo`                JSON NULL COMMENT '下周待办：待成局/缺DM/待复位',
  `suggestion`          VARCHAR(200) NULL COMMENT '规则生成的建议（V2.0 不用 AI）',
  `generated_at`        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `pushed_at`           DATETIME NULL,
  `push_status`         ENUM('PENDING','SENT','FAILED','DISABLED') NOT NULL DEFAULT 'PENDING',
  `version`             INT UNSIGNED NOT NULL DEFAULT 1,
  `created_at`          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_weekly` (`shop_id`,`week_start`),
  KEY `idx_weekly_push` (`push_status`,`week_start`),
  CONSTRAINT `fk_weekly_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `ck_weekly_range` CHECK (`week_end` >= `week_start`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='经营周报快照（PS-31、N-16、AC-S23；与看板同口径）';

CREATE TABLE IF NOT EXISTS `import_batch` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `batch_no`       VARCHAR(24) NOT NULL,
  `shop_id`        BIGINT UNSIGNED NOT NULL,
  `import_type`    ENUM('THEME','ROOM','STAFF','SLOT') NOT NULL,
  `file_name`      VARCHAR(200) NOT NULL,
  `file_hash`      CHAR(64) NOT NULL COMMENT '文件 sha256，用于同文件幂等',
  `total_rows`     INT UNSIGNED NOT NULL DEFAULT 0,
  `success_rows`   INT UNSIGNED NOT NULL DEFAULT 0,
  `warning_rows`   INT UNSIGNED NOT NULL DEFAULT 0,
  `error_rows`     INT UNSIGNED NOT NULL DEFAULT 0,
  `status`         ENUM('PARSED','VALIDATED','CONFIRMED','FAILED','CANCELLED') NOT NULL DEFAULT 'PARSED',
  `result_summary` JSON NULL,
  `created_by`     BIGINT UNSIGNED NULL,
  `confirmed_by`   BIGINT UNSIGNED NULL,
  `confirmed_at`   DATETIME NULL,
  `created_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_import_no` (`batch_no`),
  UNIQUE KEY `uk_import_file` (`shop_id`,`import_type`,`file_hash`),
  KEY `idx_import_shop` (`shop_id`,`created_at`),
  CONSTRAINT `fk_import_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Excel 导入批次（PS-32、AC-S24；同文件重复导入幂等）';

CREATE TABLE IF NOT EXISTS `import_row` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `batch_id`    BIGINT UNSIGNED NOT NULL,
  `row_no`      INT UNSIGNED NOT NULL,
  `raw`         JSON NULL COMMENT '原始行（不含敏感列时使用）',
  `status`      ENUM('OK','WARN','ERROR','SKIPPED') NOT NULL DEFAULT 'OK',
  `message`     VARCHAR(300) NULL COMMENT '逐行原因，AC-S24 要求给出行号与原因',
  `target_type` VARCHAR(24) NULL,
  `target_id`   BIGINT UNSIGNED NULL,
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_import_row` (`batch_id`,`row_no`),
  CONSTRAINT `fk_importrow_batch` FOREIGN KEY (`batch_id`) REFERENCES `import_batch` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Excel 导入逐行校验结果';

-- =============================================================================
-- 域 I：AI 能力（6）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `ai_prompt_version` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `capability`      ENUM('AI-01','AI-02','AI-03','AI-04','AI-05','AI-06','AI-07','AI-08') NOT NULL,
  `version`         VARCHAR(20) NOT NULL COMMENT 'prompt 版本号，如 1.0.0',
  `provider`        VARCHAR(32) NOT NULL DEFAULT 'mock',
  `model`           VARCHAR(64) NOT NULL DEFAULT 'mock-v1',
  `prompt_template` MEDIUMTEXT NOT NULL,
  `input_schema`    JSON NULL COMMENT '结构化输入白名单（不接受前端自由 prompt）',
  `output_schema`   JSON NULL COMMENT '输出 schema，不符合视为失败（12.6）',
  `params`          JSON NULL COMMENT '温度/字数/图片张数等约束',
  `status`          ENUM('DRAFT','ACTIVE','RETIRED') NOT NULL DEFAULT 'DRAFT',
  `activated_at`    DATETIME NULL,
  `retired_at`      DATETIME NULL,
  `created_by`      BIGINT UNSIGNED NULL,
  `created_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prompt_version` (`capability`,`version`),
  KEY `idx_prompt_active` (`capability`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='AI 提示词与 schema 版本（12.7；模型升级需固定回归样例集）';

CREATE TABLE IF NOT EXISTS `ai_request_log` (
  `id`                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `request_id`            VARCHAR(64) NOT NULL COMMENT '幂等键，重试不重复计费（12.6）',
  `capability`            ENUM('AI-01','AI-02','AI-03','AI-04','AI-05','AI-06','AI-07','AI-08') NOT NULL,
  `shop_id`               BIGINT UNSIGNED NULL,
  `theme_id`              BIGINT UNSIGNED NULL,
  `slot_id`               BIGINT UNSIGNED NULL,
  `order_id`              BIGINT UNSIGNED NULL,
  `wx_user_id`            BIGINT UNSIGNED NULL,
  `actor_type`            ENUM('PLAYER','SHOP','OPS','SYSTEM') NOT NULL DEFAULT 'SYSTEM',
  `actor_id`              BIGINT UNSIGNED NULL,
  `app_source`            ENUM('MINI','STORE','OPS','STAFF','SYSTEM') NOT NULL DEFAULT 'SYSTEM',
  `status`                ENUM('QUEUED','RUNNING','SUCCEEDED','FAILED','REJECTED','DEGRADED') NOT NULL DEFAULT 'QUEUED',
  `degrade_reason`        VARCHAR(64) NULL COMMENT 'TIMEOUT/BUDGET/MODEL_ERROR/MODERATION/NO_LICENSE',
  `provider`              VARCHAR(32) NULL,
  `model`                 VARCHAR(64) NULL,
  `prompt_version`        VARCHAR(20) NULL,
  `input_summary`         JSON NULL COMMENT '仅结构化字段摘要，不存自由 prompt/剧本原文',
  `output_schema_version` VARCHAR(20) NULL,
  `moderation_input`      ENUM('PASS','REJECT','SKIPPED') NOT NULL DEFAULT 'SKIPPED',
  `moderation_output`     ENUM('PASS','REJECT','SKIPPED') NOT NULL DEFAULT 'SKIPPED',
  `moderation_hit`        VARCHAR(200) NULL,
  `latency_ms`            INT UNSIGNED NULL,
  `tokens_in`             INT UNSIGNED NULL,
  `tokens_out`            INT UNSIGNED NULL,
  `image_count`           TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `cost_fen`              INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '本次估算成本（分）',
  `error_code`            VARCHAR(32) NULL,
  `error_message`         VARCHAR(200) NULL,
  `trace_id`              VARCHAR(64) NULL,
  `created_at`            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `finished_at`           DATETIME NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ai_request` (`request_id`),
  KEY `idx_ai_cap` (`capability`,`created_at`),
  KEY `idx_ai_shop` (`shop_id`,`created_at`),
  KEY `idx_ai_status` (`status`,`created_at`),
  KEY `idx_ai_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='AI 请求日志（12.11 请求/模型/用量/成本/审核/降级；保留 180 天，按 request_id 可追溯）';

CREATE TABLE IF NOT EXISTS `ai_asset` (
  `id`                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `asset_no`          VARCHAR(32) NOT NULL COMMENT '对外生成物 ID',
  `ai_request_id`     BIGINT UNSIGNED NULL,
  `request_id`        VARCHAR(64) NULL COMMENT '冗余 requestId，日志清理后仍可追溯',
  `capability`        ENUM('AI-01','AI-02','AI-03','AI-04','AI-05','AI-06','AI-07','AI-08') NOT NULL,
  `shop_id`           BIGINT UNSIGNED NULL,
  `theme_id`          BIGINT UNSIGNED NULL,
  `owner_type`        ENUM('PLAYER','SHOP','PLATFORM') NOT NULL DEFAULT 'SHOP',
  `owner_wx_user_id`  BIGINT UNSIGNED NULL,
  `owner_user_id`     BIGINT UNSIGNED NULL,
  `asset_type`        ENUM('IMAGE','TEXT','DOC') NOT NULL,
  `asset_role`        ENUM('INPUT','OUTPUT') NOT NULL DEFAULT 'OUTPUT' COMMENT 'INPUT=用户上传原图（7 天删除）；OUTPUT=生成物',
  `url`               VARCHAR(500) NULL COMMENT '对象存储 URL（不存二进制）',
  `thumb_url`         VARCHAR(500) NULL,
  `storage_key`       VARCHAR(300) NULL COMMENT '删除时用于对象存储清理',
  `mime`              VARCHAR(40) NULL,
  `width`             SMALLINT UNSIGNED NULL,
  `height`            SMALLINT UNSIGNED NULL,
  `size_bytes`        INT UNSIGNED NULL,
  `content_hash`      CHAR(64) NULL COMMENT '去重/缓存命中',
  `result_json`       JSON NULL COMMENT '结构化结果（AI-07 物料原文等）',
  `schema_version`    VARCHAR(20) NULL,
  `moderation_status` ENUM('PENDING','PASS','REJECT') NOT NULL DEFAULT 'PENDING',
  `ai_label`          TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '1=带「AI 生成」标识（AC-AI-05）',
  `status`            ENUM('DRAFT','ADOPTED','PUBLISHED','DISCARDED','DELETED') NOT NULL DEFAULT 'DRAFT',
  `version_no`        INT UNSIGNED NOT NULL DEFAULT 1 COMMENT '同主题同能力版本序号（可对比/回滚）',
  `adopted_by`        BIGINT UNSIGNED NULL,
  `adopted_at`        DATETIME NULL,
  `published_at`      DATETIME NULL,
  `expire_at`         DATETIME NULL COMMENT '玩家 AI-01 原图/生成图 7 天过期（AC-AI-06）',
  `deleted_at`        DATETIME NULL,
  `created_at`        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_asset_no` (`asset_no`),
  KEY `idx_asset_owner` (`owner_wx_user_id`,`created_at`),
  KEY `idx_asset_shop` (`shop_id`,`capability`,`created_at`),
  KEY `idx_asset_theme` (`theme_id`,`capability`,`version_no`),
  KEY `idx_asset_expire` (`status`,`expire_at`),
  CONSTRAINT `fk_aiasset_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_aiasset_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='AI 生成物（图/文/文档；草稿→采用→发布，人工确认后才可对外，AC-AI-08）';

CREATE TABLE IF NOT EXISTS `ai_material_item` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `asset_id`        BIGINT UNSIGNED NOT NULL,
  `item_type`       ENUM('ROLE_CARD','CLUE_CARD','DM_MANUAL','RISK_NOTE') NOT NULL,
  `act_no`          TINYINT UNSIGNED NULL COMMENT '线索卡所属幕',
  `seq_no`          SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `title`           VARCHAR(80) NULL,
  `content`         TEXT NOT NULL COMMENT '生成原文',
  `content_revised` TEXT NULL COMMENT '人工修改后文本（保留差异）',
  `status`          ENUM('DRAFT','ADOPTED','DISCARDED') NOT NULL DEFAULT 'DRAFT',
  `print_ready`     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `adopted_by`      BIGINT UNSIGNED NULL,
  `adopted_at`      DATETIME NULL,
  `note`            VARCHAR(200) NULL,
  `created_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_material_asset` (`asset_id`,`item_type`,`seq_no`),
  KEY `idx_material_status` (`status`,`updated_at`),
  CONSTRAINT `fk_material_asset` FOREIGN KEY (`asset_id`) REFERENCES `ai_asset` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='AI-07 物料条目：角色卡/线索卡/DM 手册/风险提示，逐条采用或废弃（PS-34）';

CREATE TABLE IF NOT EXISTS `ai_quota` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`       BIGINT UNSIGNED NOT NULL,
  `period`        CHAR(7) NOT NULL COMMENT 'YYYY-MM',
  `asset_kind`    ENUM('TEXT','IMAGE') NOT NULL COMMENT '图像与文本分开计（12.10）',
  `quota_limit`   INT UNSIGNED NOT NULL DEFAULT 0,
  `used_count`    INT UNSIGNED NOT NULL DEFAULT 0,
  `extra_count`   INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '加油包追加次数',
  `status`        ENUM('ACTIVE','EXHAUSTED','FROZEN') NOT NULL DEFAULT 'ACTIVE',
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_quota` (`shop_id`,`period`,`asset_kind`),
  KEY `idx_quota_status` (`status`,`period`),
  CONSTRAINT `fk_quota_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `ck_quota_period` CHECK (CHAR_LENGTH(`period`) = 7)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='AI 配额（按店/月/图文分计；原子扣减：UPDATE ... SET used_count=used_count+1 WHERE used_count+extra_count<quota_limit）';

CREATE TABLE IF NOT EXISTS `theme_review` (
  `id`                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `theme_id`             BIGINT UNSIGNED NOT NULL,
  `submit_no`            INT UNSIGNED NOT NULL COMMENT '同主题提交序号',
  `ai_request_id`        BIGINT UNSIGNED NULL COMMENT 'AI-08 预检请求；未预检为 NULL',
  `ai_risk_level`        ENUM('LOW','MEDIUM','HIGH','UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
  `snapshot`             JSON NULL COMMENT '提交时主题资料快照（简介/素材/文案）',
  `status`               ENUM('SUBMITTED','APPROVED','REJECTED','TAKEN_DOWN') NOT NULL DEFAULT 'SUBMITTED',
  `reviewer_ops_user_id` BIGINT UNSIGNED NULL,
  `review_note`          VARCHAR(500) NULL,
  `reject_reason`        VARCHAR(200) NULL,
  `submitted_by`         BIGINT UNSIGNED NULL,
  `submitted_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `reviewed_at`          DATETIME NULL,
  `created_at`           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_theme_review` (`theme_id`,`submit_no`),
  KEY `idx_review_status` (`status`,`submitted_at`),
  CONSTRAINT `fk_review_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`),
  CONSTRAINT `fk_review_ops` FOREIGN KEY (`reviewer_ops_user_id`) REFERENCES `ops_user` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='主题审核记录（PO-05/PS-35，AI 预检结果仅为辅助，人工结论优先）';

-- =============================================================================
-- 域 J：主题版本（V2.1 预留，1）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `theme_version` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `theme_id`     BIGINT UNSIGNED NOT NULL,
  `version_no`   VARCHAR(20) NOT NULL COMMENT '如 6人/120min',
  `name`         VARCHAR(40) NOT NULL,
  `min_players`  TINYINT UNSIGNED NOT NULL,
  `max_players`  TINYINT UNSIGNED NOT NULL,
  `duration_min` SMALLINT UNSIGNED NOT NULL,
  `source`       ENUM('MANUAL','AI_04','AI_05','AI_06') NOT NULL DEFAULT 'MANUAL',
  `ai_asset_id`  BIGINT UNSIGNED NULL,
  `diff_json`    JSON NULL COMMENT '与原版差异（角色/幕/时长）',
  `status`       ENUM('DRAFT','ACTIVE','RETIRED') NOT NULL DEFAULT 'DRAFT',
  `created_by`   BIGINT UNSIGNED NULL,
  `created_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_theme_version` (`theme_id`,`version_no`),
  KEY `idx_version_theme` (`theme_id`,`status`),
  CONSTRAINT `fk_version_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`),
  CONSTRAINT `ck_version_players` CHECK (`min_players` >= 1 AND `max_players` <= 30 AND `min_players` <= `max_players`),
  CONSTRAINT `ck_version_duration` CHECK (`duration_min` BETWEEN 60 AND 480)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='剧本版本：人数/时长适配（AI-05，V2.1 启用；V2.0 允许 NULL 场次版本）';

-- =============================================================================
-- 域 K：员工请假与微信绑定（2）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `staff_leave` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`      BIGINT UNSIGNED NOT NULL COMMENT '冗余门店，权限过滤',
  `staff_id`     BIGINT UNSIGNED NOT NULL,
  `start_at`     DATETIME NOT NULL,
  `end_at`       DATETIME NOT NULL,
  `reason_type`  ENUM('SICK','PERSONAL','OTHER') NOT NULL DEFAULT 'PERSONAL',
  `reason`       VARCHAR(200) NULL,
  `status`       ENUM('PENDING','APPROVED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `reviewed_by`  BIGINT UNSIGNED NULL,
  `reviewed_at`  DATETIME NULL,
  `created_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_leave_staff` (`staff_id`,`start_at`),
  KEY `idx_leave_shop` (`shop_id`,`status`,`start_at`),
  CONSTRAINT `fk_leave_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_leave_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `ck_leave_time` CHECK (`end_at` > `start_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='员工请假（PS-15/PE-05，P1；请假后门店端待改派）';

CREATE TABLE IF NOT EXISTS `staff_wechat_bind` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `staff_id`   BIGINT UNSIGNED NOT NULL,
  `app_id`     VARCHAR(32) NOT NULL DEFAULT 'staff_h5' COMMENT '公众号/服务通知 AppID 标识',
  `openid`     VARCHAR(64) NOT NULL,
  `unionid`    VARCHAR(64) NULL,
  `bound_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `expire_at`  DATETIME NULL COMMENT '7 天免登到期（PRD 11.1）',
  `status`     ENUM('ACTIVE','REVOKED') NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_staff_wx` (`app_id`,`openid`),
  KEY `idx_bind_staff` (`staff_id`,`status`),
  CONSTRAINT `fk_bind_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='员工微信绑定（员工助手 H5 免登与订阅消息触达；Q-19 渠道确认前预留）';

-- =============================================================================
-- 域 L：关键埋点（可选入库，1）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `track_event` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `event_code`  VARCHAR(40) NOT NULL COMMENT 'PRD 14.10 事件名，如 share_open/ai_generate',
  `app_source`  ENUM('MINI','STORE','OPS','STAFF','SYSTEM') NOT NULL,
  `shop_id`     BIGINT UNSIGNED NULL,
  `wx_user_id`  BIGINT UNSIGNED NULL,
  `staff_id`    BIGINT UNSIGNED NULL,
  `ops_user_id` BIGINT UNSIGNED NULL,
  `session_id`  CHAR(32) NULL,
  `object_type` VARCHAR(24) NULL,
  `object_id`   BIGINT UNSIGNED NULL,
  `props`       JSON NULL COMMENT '关键属性（slotId/shareId/capability/cost 等）',
  `occurred_at` DATETIME(3) NOT NULL,
  `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_event_code` (`event_code`,`occurred_at`),
  KEY `idx_event_shop` (`shop_id`,`event_code`,`occurred_at`),
  KEY `idx_event_user` (`wx_user_id`,`occurred_at`),
  KEY `idx_event_received` (`received_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='关键埋点（可选）：仅归因/验收所需事件入库，保留 90 天；完整埋点仍走分析平台（修订 V1 D13）';

-- =============================================================================
-- 域 M：支付对账（P1，2）
-- =============================================================================

CREATE TABLE IF NOT EXISTS `payment_reconcile` (
  `id`                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `reconcile_date`    DATE NOT NULL,
  `shop_id`           BIGINT UNSIGNED NOT NULL,
  `provider`          ENUM('WECHAT') NOT NULL DEFAULT 'WECHAT',
  `channel_total_fen` BIGINT NOT NULL DEFAULT 0 COMMENT '渠道账单合计（分）',
  `local_total_fen`   BIGINT NOT NULL DEFAULT 0 COMMENT '本地支付流水合计（分）',
  `diff_fen`          BIGINT NOT NULL DEFAULT 0,
  `diff_count`        INT UNSIGNED NOT NULL DEFAULT 0,
  `status`            ENUM('PENDING','MATCHED','DIFF','RESOLVED') NOT NULL DEFAULT 'PENDING',
  `file_url`          VARCHAR(500) NULL COMMENT '对账文件（对象存储）',
  `note`              VARCHAR(200) NULL,
  `created_at`        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_reconcile` (`reconcile_date`,`shop_id`,`provider`),
  KEY `idx_rec_status` (`status`,`reconcile_date`),
  CONSTRAINT `fk_rec_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='支付日对账批次（PO-07，P1）';

CREATE TABLE IF NOT EXISTS `payment_reconcile_diff` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `reconcile_id`    BIGINT UNSIGNED NOT NULL,
  `provider_txn_id` VARCHAR(64) NULL,
  `out_trade_no`    VARCHAR(32) NULL,
  `order_id`        BIGINT UNSIGNED NULL,
  `diff_type`       ENUM('MISSING_LOCAL','MISSING_PROVIDER','AMOUNT_MISMATCH','STATUS_MISMATCH') NOT NULL,
  `amount_fen`      INT NOT NULL DEFAULT 0,
  `status`          ENUM('OPEN','RESOLVED','IGNORED') NOT NULL DEFAULT 'OPEN',
  `note`            VARCHAR(200) NULL,
  `created_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_diff_rec` (`reconcile_id`,`status`),
  KEY `idx_diff_order` (`order_id`),
  CONSTRAINT `fk_diff_rec` FOREIGN KEY (`reconcile_id`) REFERENCES `payment_reconcile` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='支付对账差异清单（PO-07，P1）';

-- =============================================================================
-- §3 V1 表增量（字段 / 枚举 / 索引 / 外键）
-- =============================================================================

-- 3.1 默认商户：V1 门店全部挂到 id=1 的默认商户（PRD 13.5）
INSERT INTO `tenant` (`id`,`tenant_no`,`code`,`name`,`contact_name`,`contact_phone`,`status`,`note`)
VALUES (1,'T000001','DEFAULT','默认商户','V1 迁移','', 'ACTIVE','V1 数据迁移落点；新建门店必须由运营端显式指定租户')
ON DUPLICATE KEY UPDATE `name` = VALUES(`name`);

-- 3.2 shop：租户、运营状态、开业时间
CALL sp_v2_add_column('shop','tenant_id',
  "BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '所属租户；V1 门店默认挂默认商户' AFTER `id`");
CALL sp_v2_add_column('shop','ops_status',
  "ENUM('PENDING','ONBOARDING','READY','SUSPENDED') NOT NULL DEFAULT 'PENDING' COMMENT '运营开通状态：待开通/配置中/可营业/停用' AFTER `status`");
CALL sp_v2_add_column('shop','onboarded_at',
  "DATETIME NULL COMMENT '首次标记可营业时间' AFTER `ops_status`");
CALL sp_v2_add_column('shop','suspended_reason',
  "VARCHAR(200) NULL COMMENT '停用原因（租户/平台停用）' AFTER `onboarded_at`");
CALL sp_v2_add_index('shop','idx_shop_tenant','KEY `idx_shop_tenant` (`tenant_id`)');
CALL sp_v2_add_index('shop','idx_shop_ops_status','KEY `idx_shop_ops_status` (`ops_status`)');
CALL sp_v2_add_fk('shop','fk_shop_tenant','FOREIGN KEY (`tenant_id`) REFERENCES `tenant` (`id`)');

-- 3.3 shop_rule_config：今日可约、放行阈值、通知频率、核销码
CALL sp_v2_add_column('shop_rule_config','daily_offer_enabled',
  "TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '1=允许门店使用今日可约池' AFTER `refund_retry_limit`");
CALL sp_v2_add_column('shop_rule_config','promo_min_price_ratio',
  "DECIMAL(5,4) UNSIGNED NOT NULL DEFAULT 0.5000 COMMENT '特价下限比例（相对原价），PS-30 最低价保护' AFTER `daily_offer_enabled`");
CALL sp_v2_add_column('shop_rule_config','group_release_gap',
  "TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '手动放行允许的最大差额人数，R-07 可配 0/1' AFTER `promo_min_price_ratio`");
CALL sp_v2_add_column('shop_rule_config','weekly_report_enabled',
  "TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '1=每周一推送经营周报（门店可关闭，AC-S23）' AFTER `group_release_gap`");
CALL sp_v2_add_column('shop_rule_config','checkin_qr_ttl_minutes',
  "TINYINT UNSIGNED NOT NULL DEFAULT 5 COMMENT '动态二维码刷新周期（分钟），R-24' AFTER `weekly_report_enabled`");
CALL sp_v2_add_column('shop_rule_config','notify_max_per_order',
  "TINYINT UNSIGNED NOT NULL DEFAULT 6 COMMENT '单笔订单玩家通知上限，PRD 7.5=6' AFTER `checkin_qr_ttl_minutes`");
CALL sp_v2_add_column('shop_rule_config','notify_marketing_daily_limit',
  "TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '同一用户同店每日营销通知上限，PRD 7.5=1' AFTER `notify_max_per_order`");
CALL sp_v2_add_check('shop_rule_config','ck_ruleconfig_promo',
  "CHECK (`promo_min_price_ratio` BETWEEN 0 AND 1)");

-- 3.4 theme：恐怖度/难度/卖点/审核/上架/AI 开关/版权声明
CALL sp_v2_add_column('theme','horror_level',
  "TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '恐怖度 0-5，PL-03 展示' AFTER `age_min`");
CALL sp_v2_add_column('theme','difficulty_level',
  "TINYINT UNSIGNED NOT NULL DEFAULT 3 COMMENT '难度 1-5，PL-03 展示' AFTER `horror_level`");
CALL sp_v2_add_column('theme','selling_points',
  "VARCHAR(300) NULL COMMENT '一句话卖点/亮点（3 条以内）' AFTER `difficulty_level`");
CALL sp_v2_add_column('theme','review_status',
  "ENUM('DRAFT','PENDING','APPROVED','REJECTED','TAKEN_DOWN') NOT NULL DEFAULT 'DRAFT' COMMENT '上架审核状态：未通过不展示（R-26）' AFTER `content_review_status`");
CALL sp_v2_add_column('theme','reviewed_at',
  "DATETIME NULL COMMENT '最近审核时间' AFTER `review_status`");
CALL sp_v2_add_column('theme','published_at',
  "DATETIME NULL COMMENT '首次审核通过/上架时间' AFTER `reviewed_at`");
CALL sp_v2_add_column('theme','ai_enabled',
  "TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '1=允许该主题使用 AI 能力（灰度按主题）' AFTER `published_at`");
CALL sp_v2_add_column('theme','license_declared',
  "TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '1=门店已声明剧本/素材授权（AI-04/07 前置）' AFTER `ai_enabled`");
CALL sp_v2_add_column('theme','license_declared_at',
  "DATETIME NULL COMMENT '授权声明时间' AFTER `license_declared`");
CALL sp_v2_add_column('theme','license_note',
  "VARCHAR(200) NULL COMMENT '授权说明/凭证引用' AFTER `license_declared_at`");
CALL sp_v2_add_index('theme','idx_theme_review',
  'KEY `idx_theme_review` (`shop_id`,`review_status`,`updated_at`)');

-- 3.5 theme_asset：素材授权与审核
CALL sp_v2_add_column('theme_asset','ai_usable',
  "TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '1=可用于 AI 生成（需已声明授权）' AFTER `sort_no`");
CALL sp_v2_add_column('theme_asset','license_declared',
  "TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '1=门店声明该素材已获授权' AFTER `ai_usable`");
CALL sp_v2_add_column('theme_asset','moderation_status',
  "ENUM('PENDING','PASS','REJECT') NOT NULL DEFAULT 'PENDING' COMMENT '素材内容安全审核' AFTER `license_declared`");
CALL sp_v2_add_index('theme_asset','idx_asset_moderation',
  'KEY `idx_asset_moderation` (`theme_id`,`moderation_status`)');

-- 3.6 slot：小程序可见性、剧本版本
CALL sp_v2_add_column('slot','mini_visible',
  "TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '1=小程序可展示（不代表可售，售罄/截止由状态与余位判定）' AFTER `source`");
CALL sp_v2_add_column('slot','theme_version_id',
  "BIGINT UNSIGNED NULL COMMENT '剧本版本（V2.1 多版本；NULL=标准版）' AFTER `mini_visible`");
CALL sp_v2_add_index('slot','idx_slot_mini','KEY `idx_slot_mini` (`shop_id`,`mini_visible`,`start_at`)');
CALL sp_v2_add_index('slot','idx_slot_theme_version','KEY `idx_slot_theme_version` (`theme_version_id`)');
CALL sp_v2_add_fk('slot','fk_slot_theme_version','FOREIGN KEY (`theme_version_id`) REFERENCES `theme_version` (`id`)');

-- 3.7 booking_order：微信身份、来源归因、改签锁位、渠道枚举
ALTER TABLE `booking_order`
  MODIFY COLUMN `channel` ENUM('SELF','MEITUAN','DOUYIN','OFFLINE','MINI')
  NOT NULL DEFAULT 'SELF' COMMENT '下单渠道：SELF 旧H5/MEITUAN/DOUYIN/OFFLINE/MINI 小程序（只追加）';

CALL sp_v2_add_column('booking_order','contact_phone_last4',
  "CHAR(4) GENERATED ALWAYS AS (RIGHT(`contact_phone`,4)) VIRTUAL COMMENT '手机号后4位，供门店端全局搜索/订单池筛选（9.4）' AFTER `contact_phone`");
CALL sp_v2_add_column('booking_order','wx_user_id',
  "BIGINT UNSIGNED NULL COMMENT '下单微信身份；前台代下单/线下为 NULL' AFTER `user_id`");
CALL sp_v2_add_column('booking_order','source_channel',
  "ENUM('NATURAL','SHARE','QR_MATERIAL','OFFICIAL_ACCOUNT','MEITUAN','DOUYIN','OFFLINE') NOT NULL DEFAULT 'NATURAL' COMMENT '来源归因渠道（PRD 2.6）' AFTER `channel`");
CALL sp_v2_add_column('booking_order','share_link_id',
  "BIGINT UNSIGNED NULL COMMENT '分享归因；非分享下单为 NULL' AFTER `source_channel`");
CALL sp_v2_add_column('booking_order','qr_code_id',
  "BIGINT UNSIGNED NULL COMMENT '物料码归因；自然流量为 NULL' AFTER `share_link_id`");
CALL sp_v2_add_column('booking_order','campaign_code',
  "VARCHAR(32) NULL COMMENT '活动/主题季归因' AFTER `qr_code_id`");
CALL sp_v2_add_column('booking_order','reschedule_pending_slot_id',
  "BIGINT UNSIGNED NULL COMMENT '改签待补差价时锁定的新场次（15 分钟）' AFTER `parent_order_id`");
CALL sp_v2_add_column('booking_order','reschedule_expire_at',
  "DATETIME NULL COMMENT '改签锁位过期时间' AFTER `reschedule_pending_slot_id`");
CALL sp_v2_add_column('booking_order','reschedule_diff_fen',
  "INT NOT NULL DEFAULT 0 COMMENT '改签差价：正=补收/负=退差（分）' AFTER `reschedule_expire_at`");
CALL sp_v2_add_column('booking_order','last_rescheduled_at',
  "DATETIME NULL COMMENT '最近改签时间' AFTER `reschedule_diff_fen`");
CALL sp_v2_add_index('booking_order','idx_order_shop_status_created',
  'KEY `idx_order_shop_status_created` (`shop_id`,`status`,`created_at`)');
CALL sp_v2_add_index('booking_order','idx_order_wx_user_created',
  'KEY `idx_order_wx_user_created` (`wx_user_id`,`created_at`)');
CALL sp_v2_add_index('booking_order','idx_order_phone_last4',
  'KEY `idx_order_phone_last4` (`shop_id`,`contact_phone_last4`)');
CALL sp_v2_add_index('booking_order','idx_order_share_link',
  'KEY `idx_order_share_link` (`share_link_id`)');
CALL sp_v2_add_index('booking_order','idx_order_qr_code',
  'KEY `idx_order_qr_code` (`qr_code_id`)');
CALL sp_v2_add_index('booking_order','idx_order_reschedule_expire',
  'KEY `idx_order_reschedule_expire` (`status`,`reschedule_expire_at`)');
CALL sp_v2_add_fk('booking_order','fk_order_wx_user',
  'FOREIGN KEY (`wx_user_id`) REFERENCES `wx_user` (`id`)');

-- 3.8 refund_record：关联运营工单
CALL sp_v2_add_column('refund_record','ticket_id',
  "BIGINT UNSIGNED NULL COMMENT '退款异常工单（N-12/PO-06）' AFTER `approved_by`");
CALL sp_v2_add_index('refund_record','idx_refund_ticket','KEY `idx_refund_ticket` (`ticket_id`)');

-- 3.9 task：打卡来源与操作人
CALL sp_v2_add_column('task','checkin_by',
  "BIGINT UNSIGNED NULL COMMENT '打卡/代确认操作人 user_account.id' AFTER `checkin_at`");
CALL sp_v2_add_column('task','checkin_source',
  "ENUM('STAFF','FRONT','SYSTEM') NULL COMMENT '本人打卡/前台代确认/系统' AFTER `checkin_by`");

-- 3.10 audit_log：来源端（PRD 13.6）
CALL sp_v2_add_column('audit_log','app_source',
  "ENUM('MINI','STORE','OPS','STAFF','SYSTEM') NOT NULL DEFAULT 'STORE' COMMENT '操作来源端（AC-X04）' AFTER `actor_role`");
CALL sp_v2_add_index('audit_log','idx_audit_app_time','KEY `idx_audit_app_time` (`app_source`,`created_at`)');
CALL sp_v2_add_index('audit_log','idx_audit_time','KEY `idx_audit_time` (`created_at`)');

-- =============================================================================
-- §4 V1 数据回填（幂等；仅影响 @mig_cutoff 之前创建的记录）
-- =============================================================================

UPDATE `shop`
   SET `tenant_id` = 1
 WHERE `tenant_id` IS NULL OR `tenant_id` = 0;

UPDATE `shop`
   SET `ops_status` = 'READY',
       `onboarded_at` = COALESCE(`onboarded_at`, `created_at`)
 WHERE `created_at` < @mig_cutoff
   AND `ops_status` = 'PENDING';

UPDATE `theme`
   SET `review_status` = 'APPROVED',
       `reviewed_at`   = COALESCE(`reviewed_at`, `updated_at`),
       `published_at`  = COALESCE(`published_at`, `updated_at`)
 WHERE `created_at` < @mig_cutoff
   AND `review_status` = 'DRAFT'
   AND `content_review_status` <> 'REJECTED';

UPDATE `theme`
   SET `review_status` = 'PENDING'
 WHERE `created_at` < @mig_cutoff
   AND `review_status` = 'DRAFT'
   AND `content_review_status` = 'REJECTED';

UPDATE `theme_asset`
   SET `moderation_status` = 'PASS'
 WHERE `created_at` < @mig_cutoff
   AND `moderation_status` = 'PENDING';

UPDATE `booking_order`
   SET `source_channel` = CASE `channel`
         WHEN 'MEITUAN' THEN 'MEITUAN'
         WHEN 'DOUYIN'  THEN 'DOUYIN'
         WHEN 'OFFLINE' THEN 'OFFLINE'
         ELSE 'NATURAL' END
 WHERE `created_at` < @mig_cutoff
   AND `channel` <> 'SELF'
   AND `source_channel` = 'NATURAL';

-- 4.1 回填校验：V1 场次/订单应全部可读，抽查口径
-- SELECT COUNT(*) AS shop_without_tenant FROM shop WHERE tenant_id IS NULL;
-- SELECT COUNT(*) AS theme_unreviewed    FROM theme WHERE created_at < @mig_cutoff AND review_status = 'DRAFT';
-- SELECT COUNT(*) AS order_no_source     FROM booking_order WHERE source_channel IS NULL;

-- 4.2 【可选，仅当 Q-03=存在真实 V1 玩家订单时执行】
-- 历史订单不强制绑定微信身份，按手机号召回（PRD 13.5）。如确需映射，取消下面注释并先备份：
-- INSERT INTO `wx_user` (`app_id`,`openid`,`unionid`,`phone`,`phone_bound_at`,`nickname`,`status`,`created_at`)
-- SELECT 'mini', u.`wechat_openid`, u.`wechat_unionid`, u.`phone`, u.`created_at`, u.`nickname`, 'ACTIVE', u.`created_at`
--   FROM `user_account` u
--  WHERE u.`account_type` = 'PLAYER' AND u.`wechat_openid` IS NOT NULL
--    AND NOT EXISTS (SELECT 1 FROM `wx_user` w WHERE w.`app_id`='mini' AND w.`openid`=u.`wechat_openid`);
-- UPDATE `booking_order` o
--   JOIN `user_account` u ON u.`id` = o.`user_id`
--   JOIN `wx_user` w ON w.`app_id`='mini' AND w.`openid` = u.`wechat_openid`
--    SET o.`wx_user_id` = w.`id`
--  WHERE o.`wx_user_id` IS NULL AND o.`created_at` < @mig_cutoff;

-- =============================================================================
-- §5 视图（新增 4 个 + 扩展 1 个；全部 CREATE OR REPLACE，不锁表）
-- =============================================================================

-- 5.1 场次售卖视图：在 V1 基础上追加"还差人数/售卖进度"，原列不变（向后兼容）
CREATE OR REPLACE VIEW `v_slot_occupancy` AS
SELECT
  s.`id`                                   AS `slot_id`,
  s.`shop_id`,
  s.`theme_id`,
  s.`room_id`,
  s.`start_at`,
  s.`end_at`,
  s.`buffer_end_at`,
  s.`sale_mode`,
  s.`min_players`,
  s.`max_players`,
  s.`seat_price`,
  s.`package_price`,
  s.`group_deadline`,
  s.`status`,
  s.`sold_seats`,
  COALESCE(o.`order_seats`, 0)             AS `order_seats`,
  s.`sold_seats` - COALESCE(o.`order_seats`, 0) AS `seat_diff`,
  CASE WHEN s.`sold_seats` >= s.`max_players` THEN 0
       ELSE s.`max_players` - s.`sold_seats` END AS `remaining_seats`,
  COALESCE(o.`paid_order_count`, 0)        AS `paid_order_count`,
  GREATEST(s.`min_players` - s.`sold_seats`, 0) AS `min_gap`,
  CASE WHEN s.`max_players` = 0 THEN 0
       ELSE ROUND(s.`sold_seats` / s.`max_players`, 4) END AS `sell_progress`
FROM `slot` s
LEFT JOIN (
  SELECT `slot_id`, SUM(`seats`) AS `order_seats`, COUNT(*) AS `paid_order_count`
    FROM `booking_order`
   WHERE `status` NOT IN ('CANCELLED','REFUNDING','REFUNDED')
   GROUP BY `slot_id`
) o ON o.`slot_id` = s.`id`;

-- 5.2 玩家身份脱敏视图：openid/手机号默认不可见
CREATE OR REPLACE VIEW `v_wx_user_masked` AS
SELECT
  `id`            AS `wx_user_id`,
  `app_id`,
  CONCAT(LEFT(`openid`, 6), '***') AS `openid_masked`,
  (`unionid` IS NOT NULL)          AS `has_unionid`,
  `phone_masked`,
  `nickname`,
  `status`,
  `last_login_at`,
  `created_at`
FROM `wx_user`;

-- 5.3 订单归因视图：渠道 × 物料 × 分享人（看板"渠道×物料来源"）
CREATE OR REPLACE VIEW `v_order_attribution` AS
SELECT
  o.`id`               AS `order_id`,
  o.`order_no`,
  o.`shop_id`,
  o.`slot_id`,
  o.`channel`,
  o.`source_channel`,
  o.`status`,
  o.`paid_amount`,
  o.`refunded_amount`,
  s.`share_no`,
  s.`inviter_wx_user_id`,
  s.`share_type`,
  q.`material`,
  q.`channel`          AS `qr_channel`,
  COALESCE(o.`campaign_code`, q.`campaign_code`) AS `campaign_code`,
  o.`created_at`
FROM `booking_order` o
LEFT JOIN `share_link` s ON s.`id` = o.`share_link_id`
LEFT JOIN `qr_code`    q ON q.`id` = o.`qr_code_id`;

-- 5.4 营收台账视图：+支付 / −退款，按发生日切分（修正 OBS-02，R-27 实收口径）
CREATE OR REPLACE VIEW `v_revenue_ledger` AS
SELECT
  p.`order_id`,
  o.`shop_id`,
  DATE(p.`paid_at`)      AS `biz_date`,
  'PAY'                  AS `entry_type`,
  p.`id`                 AS `source_id`,
  CAST(p.`amount` AS SIGNED) AS `amount_fen`
FROM `payment_record` p
JOIN `booking_order` o ON o.`id` = p.`order_id`
WHERE p.`status` = 'SUCCESS' AND p.`paid_at` IS NOT NULL
UNION ALL
SELECT
  r.`order_id`,
  o.`shop_id`,
  DATE(r.`finished_at`)  AS `biz_date`,
  'REFUND'               AS `entry_type`,
  r.`id`                 AS `source_id`,
  -CAST(r.`amount` AS SIGNED) AS `amount_fen`
FROM `refund_record` r
JOIN `booking_order` o ON o.`id` = r.`order_id`
WHERE r.`status` = 'SUCCESS' AND r.`finished_at` IS NOT NULL;

-- 5.5 AI 成本/成功率日汇总（成本看板，12.10）
CREATE OR REPLACE VIEW `v_ai_cost_daily` AS
SELECT
  `shop_id`,
  DATE(`created_at`)                       AS `stat_date`,
  `capability`,
  COUNT(*)                                 AS `request_count`,
  SUM(CASE WHEN `status` = 'SUCCEEDED' THEN 1 ELSE 0 END) AS `success_count`,
  SUM(CASE WHEN `status` IN ('FAILED','REJECTED') THEN 1 ELSE 0 END) AS `fail_count`,
  SUM(`image_count`)                       AS `image_count`,
  SUM(`cost_fen`)                          AS `cost_fen`,
  ROUND(AVG(`latency_ms`), 0)              AS `avg_latency_ms`
FROM `ai_request_log`
GROUP BY `shop_id`, DATE(`created_at`), `capability`;

-- =============================================================================
-- §6 迁移台账 & 过程清理
-- =============================================================================

INSERT INTO `schema_migration` (`version`,`name`,`note`)
VALUES ('v2.0.0','V2 多应用重做增量','41 张新表；V1 表增量；通知/AI/归因/运营闭环')
ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `note` = VALUES(`note`);

DROP PROCEDURE IF EXISTS `sp_v2_add_column`;
DROP PROCEDURE IF EXISTS `sp_v2_add_index`;
DROP PROCEDURE IF EXISTS `sp_v2_add_fk`;
DROP PROCEDURE IF EXISTS `sp_v2_add_check`;

-- =============================================================================
-- §7 执行后验证（只读；期望值见 design.md §12）
-- =============================================================================
-- 表数量：V1 33 + V2 41 业务表 + 1 台账 = 75；视图 3 + 4 = 7
SELECT COUNT(*) AS base_tables
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE';
SELECT COUNT(*) AS views
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'VIEW';

-- 关键字段应存在
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, COLUMN_DEFAULT
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE()
   AND (TABLE_NAME, COLUMN_NAME) IN
       (('shop','tenant_id'),('shop','ops_status'),('theme','review_status'),
        ('booking_order','wx_user_id'),('booking_order','source_channel'),
        ('slot','mini_visible'),('audit_log','app_source'))
 ORDER BY TABLE_NAME, COLUMN_NAME;

-- 回填结果
SELECT 'shop_without_tenant' AS metric, COUNT(*) AS cnt FROM shop WHERE tenant_id IS NULL OR tenant_id = 0
UNION ALL SELECT 'theme_unreviewed', COUNT(*) FROM theme WHERE created_at < @mig_cutoff AND review_status = 'DRAFT'
UNION ALL SELECT 'orders_without_source', COUNT(*) FROM booking_order WHERE source_channel IS NULL;

-- 外键/索引数量
SELECT COUNT(*) AS fk_count
  FROM information_schema.TABLE_CONSTRAINTS
 WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'FOREIGN KEY';
SELECT COUNT(DISTINCT TABLE_NAME, INDEX_NAME) AS index_count
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = DATABASE();

-- =============================================================================
-- 结束：migration.sql（up）
-- =============================================================================
