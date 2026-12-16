-- =============================================================================
-- storyhouse-booking V1 数据库初始化脚本
-- 目标库：MySQL 8.0.36+（InnoDB / utf8mb4_0900_ai_ci）
-- 依据：prd-v1.md v1.0（2026-12-14）
-- 约定：
--   1. 金额统一用「分」，INT UNSIGNED；比例用 DECIMAL(5,4)。
--   2. 所有业务时间用 DATETIME 存 Asia/Shanghai 本地时间（单城 V1，见 db-design.md 决策 D4）。
--   3. 表名/字段名 snake_case，表名用单数；order 为保留字，订单表命名 booking_order。
--   4. 只对"离开父记录即无意义"的关系建外键；操作人/审计类字段不建外键（历史须可长期保留）。
--   5. 本脚本用于首次初始化；后续变更走独立迁移脚本，不在本文件追加 ALTER。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';

CREATE DATABASE IF NOT EXISTS `storyhouse`
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_0900_ai_ci;

USE `storyhouse`;

-- =============================================================================
-- 一、门店与规则配置
-- =============================================================================

CREATE TABLE `shop` (
  `id`                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '门店ID',
  `name`                 VARCHAR(40)     NOT NULL                COMMENT '门店名，1-40字',
  `city`                 VARCHAR(32)     NOT NULL                COMMENT '城市，V1 单城',
  `address`              VARCHAR(200)    NOT NULL                COMMENT '详细地址',
  `phone`                VARCHAR(20)     NOT NULL                COMMENT '11位手机号或座机',
  `timezone`             VARCHAR(40)     NOT NULL DEFAULT 'Asia/Shanghai' COMMENT '时区',
  `business_open_time`   TIME            NOT NULL DEFAULT '10:00:00' COMMENT '营业开始',
  `business_close_time`  TIME            NOT NULL DEFAULT '22:00:00' COMMENT '营业结束；小于开始时间表示跨天',
  `status`               ENUM('ACTIVE','SUSPENDED') NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE 营业/SUSPENDED 停用',
  `created_at`           DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`           DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_shop_city_name` (`city`, `name`),
  KEY `idx_shop_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='门店';

CREATE TABLE `shop_rule_config` (
  `shop_id`                      BIGINT UNSIGNED NOT NULL COMMENT '门店ID（1:1）',
  `deposit_rate`                 DECIMAL(5,4) UNSIGNED NOT NULL DEFAULT 0.3000 COMMENT '默认定金比例，PRD H2=30%',
  `min_deposit_per_person`       INT UNSIGNED NOT NULL DEFAULT 5000 COMMENT '定金下限（分/人），PRD=50元',
  `group_deadline_minutes`       SMALLINT UNSIGNED NOT NULL DEFAULT 120 COMMENT '拼场截止：开场前N分钟，PRD=120',
  `pay_timeout_minutes`          SMALLINT UNSIGNED NOT NULL DEFAULT 15  COMMENT '支付超时取消，PRD=15',
  `reschedule_limit_minutes`     SMALLINT UNSIGNED NOT NULL DEFAULT 240 COMMENT '改签/自助取消截止：开场前N分钟，PRD=240',
  `checkin_early_minutes`        SMALLINT UNSIGNED NOT NULL DEFAULT 30  COMMENT '核销窗口提前量，PRD=30',
  `checkin_late_minutes`         SMALLINT UNSIGNED NOT NULL DEFAULT 30  COMMENT '核销窗口延后量，PRD=30',
  `no_show_minutes`              SMALLINT UNSIGNED NOT NULL DEFAULT 30  COMMENT '开场后N分钟未核销可标记NO_SHOW',
  `overtime_unit_minutes`        SMALLINT UNSIGNED NOT NULL DEFAULT 30  COMMENT '加时计费单位，PRD=30',
  `overtime_max_minutes`         SMALLINT UNSIGNED NOT NULL DEFAULT 120 COMMENT '加时封顶，PRD=120',
  `overtime_unit_price`          INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '每加时单位加收金额（分）',
  `default_buffer_min`           SMALLINT UNSIGNED NOT NULL DEFAULT 30 COMMENT '默认复位缓冲，PRD=30',
  `refund_retry_limit`           TINYINT UNSIGNED NOT NULL DEFAULT 3 COMMENT '退款失败重试次数，PRD R10=3（服务层读取）',
  `updated_at`                   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`shop_id`),
  CONSTRAINT `fk_ruleconfig_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `ck_ruleconfig_deposit_rate` CHECK (`deposit_rate` >= 0 AND `deposit_rate` <= 1),
  CONSTRAINT `ck_ruleconfig_buffer` CHECK (`default_buffer_min` BETWEEN 0 AND 120),
  CONSTRAINT `ck_ruleconfig_overtime` CHECK (`overtime_max_minutes` >= `overtime_unit_minutes`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='门店规则配置（可配项集中在此，避免散落成魔法数）';

-- =============================================================================
-- 二、账号、角色与权限（RBAC + 数据范围）
-- =============================================================================

CREATE TABLE `sys_role` (
  `code`        VARCHAR(32) NOT NULL COMMENT '角色编码',
  `name`        VARCHAR(40) NOT NULL COMMENT '角色名',
  `data_scope`  ENUM('PUBLIC','SELF','SELF_SHOP','AUTH_SHOPS','ALL_SHOPS') NOT NULL
                COMMENT '数据范围：公开/仅本人/本店/授权门店/全部门店',
  `description` VARCHAR(200) NULL,
  `sort_no`     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `status`      ENUM('ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE',
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='角色字典（PRD 3.1）';

CREATE TABLE `sys_permission` (
  `code`        VARCHAR(48) NOT NULL COMMENT '权限点编码，module.action',
  `name`        VARCHAR(40) NOT NULL COMMENT '功能名（对应 PRD 3.2 行）',
  `module`      VARCHAR(32) NOT NULL COMMENT '模块',
  `sort_no`     SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '与 PRD 权限矩阵顺序一致',
  PRIMARY KEY (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='权限点字典（PRD 3.2 每一行）';

CREATE TABLE `sys_role_permission` (
  `role_code`       VARCHAR(32) NOT NULL,
  `permission_code` VARCHAR(48) NOT NULL,
  `access_level`    ENUM('WRITE','READ','APPROVAL','SELF') NOT NULL
                    COMMENT 'WRITE=● / READ=○ / APPROVAL=△需审批 / SELF=△仅本人',
  `created_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`role_code`,`permission_code`),
  KEY `idx_rp_permission` (`permission_code`),
  CONSTRAINT `fk_rp_role` FOREIGN KEY (`role_code`) REFERENCES `sys_role` (`code`),
  CONSTRAINT `fk_rp_permission` FOREIGN KEY (`permission_code`) REFERENCES `sys_permission` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='角色-权限映射（PRD 3.2 权限矩阵落表）';

CREATE TABLE `user_account` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '账号ID',
  `phone`         VARCHAR(20)  NULL COMMENT '手机号，唯一（允许多个NULL用于仅微信登录）',
  `wechat_openid` VARCHAR(64)  NULL COMMENT '公众号 openid',
  `wechat_unionid` VARCHAR(64) NULL,
  `nickname`      VARCHAR(40)  NULL COMMENT '昵称',
  `password_hash` VARCHAR(100) NULL COMMENT 'Web 端密码哈希（bcrypt），纯微信登录为NULL',
  `account_type`  ENUM('PLAYER','STAFF') NOT NULL DEFAULT 'PLAYER' COMMENT '玩家/员工',
  `last_login_at` DATETIME NULL,
  `status`        ENUM('ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE',
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_phone` (`phone`),
  UNIQUE KEY `uk_user_openid` (`wechat_openid`),
  KEY `idx_user_unionid` (`wechat_unionid`),
  KEY `idx_user_type_status` (`account_type`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='登录账号（玩家与店员共用，靠 shop_member 区分店员身份）';

CREATE TABLE `shop_member` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`    BIGINT UNSIGNED NOT NULL COMMENT '门店',
  `user_id`    BIGINT UNSIGNED NOT NULL COMMENT '账号',
  `role_code`  VARCHAR(32) NOT NULL COMMENT '角色；一人可多角色，多行',
  `status`     ENUM('ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE',
  `granted_by` BIGINT UNSIGNED NULL COMMENT '授权人 user_account.id',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_shop_user_role` (`shop_id`,`user_id`,`role_code`),
  KEY `idx_member_user` (`user_id`,`status`),
  KEY `idx_member_shop_role` (`shop_id`,`role_code`,`status`),
  CONSTRAINT `fk_member_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_member_user` FOREIGN KEY (`user_id`) REFERENCES `user_account` (`id`),
  CONSTRAINT `fk_member_role` FOREIGN KEY (`role_code`) REFERENCES `sys_role` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='店员-门店-角色（数据隔离的唯一依据；区域运营授权门店也是多行）';

-- =============================================================================
-- 三、主题与场地
-- =============================================================================

CREATE TABLE `theme` (
  `id`                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '主题ID',
  `shop_id`               BIGINT UNSIGNED NOT NULL,
  `name`                  VARCHAR(40) NOT NULL,
  `type`                  ENUM('SCRIPT','ESCAPE','NPC_HALL') NOT NULL COMMENT '剧本杀/剧情密室/NPC互动馆',
  `duration_min`          SMALLINT UNSIGNED NOT NULL COMMENT '时长（分钟），60-480',
  `buffer_min`            SMALLINT UNSIGNED NOT NULL DEFAULT 30 COMMENT '复位缓冲，0-120',
  `min_players`           TINYINT UNSIGNED NOT NULL COMMENT '成局最小人数',
  `max_players`           TINYINT UNSIGNED NOT NULL COMMENT '最大人数，<=30',
  `age_min`               TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '适龄下限 0-18',
  `price_package`         INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '包场价（分）',
  `price_seat`            INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '人均价（分）',
  `deposit_type`          ENUM('RATE','FIXED') NOT NULL DEFAULT 'RATE',
  `deposit_value`         DECIMAL(8,4) NOT NULL DEFAULT 0.3000 COMMENT 'RATE=比例；FIXED=每单固定定金（分）',
  `min_deposit_per_person` INT UNSIGNED NOT NULL DEFAULT 5000 COMMENT '定金下限（分/人）',
  `description`           TEXT NOT NULL COMMENT '简介 200-2000字（长度属产品校验，放服务层）',
  `age_notice`            VARCHAR(200) NULL COMMENT '适龄/未成年人提示文案，PRD R17',
  `filing_status`         ENUM('NOT_FILED','FILED','PENDING') NOT NULL DEFAULT 'NOT_FILED' COMMENT '备案状态',
  `filing_no`             VARCHAR(64) NULL COMMENT '备案编号',
  `content_review_status` ENUM('PENDING','PASSED','REJECTED') NOT NULL DEFAULT 'PENDING' COMMENT '内容自审状态',
  `status`               ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE 可售/INACTIVE 停售',
  `created_at`            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_theme_shop_name` (`shop_id`,`name`),
  KEY `idx_theme_shop_status` (`shop_id`,`status`,`type`),
  CONSTRAINT `fk_theme_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `ck_theme_duration` CHECK (`duration_min` BETWEEN 60 AND 480),
  CONSTRAINT `ck_theme_buffer` CHECK (`buffer_min` BETWEEN 0 AND 120),
  CONSTRAINT `ck_theme_players` CHECK (`min_players` >= 1 AND `max_players` <= 30 AND `min_players` <= `max_players`),
  CONSTRAINT `ck_theme_age` CHECK (`age_min` BETWEEN 0 AND 18),
  CONSTRAINT `ck_theme_deposit_rate` CHECK (`deposit_type` <> 'RATE' OR (`deposit_value` >= 0 AND `deposit_value` <= 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='主题（含适龄、备案、自审、定金规则）';

CREATE TABLE `theme_tag` (
  `theme_id`   BIGINT UNSIGNED NOT NULL,
  `tag`        VARCHAR(20) NOT NULL COMMENT '情感/恐怖/机制/古风',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`theme_id`,`tag`),
  KEY `idx_tag` (`tag`),
  CONSTRAINT `fk_themetag_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='主题标签（供筛选，替代 JSON 数组）';

CREATE TABLE `theme_asset` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `theme_id`   BIGINT UNSIGNED NOT NULL,
  `asset_type` ENUM('COVER','GALLERY','COSTUME','OTHER') NOT NULL COMMENT 'COSTUME=V1 预留的 AI 试装素材',
  `url`        VARCHAR(500) NOT NULL,
  `sort_no`    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_asset_theme` (`theme_id`,`asset_type`,`sort_no`),
  CONSTRAINT `fk_asset_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='主题素材（封面/图集/服装造型，PRD 6.2 与 AI 占位）';

CREATE TABLE `theme_role_requirement` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `theme_id`   BIGINT UNSIGNED NOT NULL,
  `role_type`  ENUM('DM','NPC','CONTROL','MAKEUP') NOT NULL,
  `role_count` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `difficulty` ENUM('A','B','C') NOT NULL DEFAULT 'B',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_theme_role` (`theme_id`,`role_type`,`difficulty`),
  CONSTRAINT `fk_themerole_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`),
  CONSTRAINT `ck_themerole_count` CHECK (`role_count` >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='主题角色需求模板（建场时复制到 slot_role_requirement）';

CREATE TABLE `checklist_template` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`    BIGINT UNSIGNED NOT NULL,
  `name`       VARCHAR(60) NOT NULL,
  `type`       ENUM('OPEN','RESET','SAFETY') NOT NULL COMMENT '开场/复位/安全',
  `status`     ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tpl_shop_name` (`shop_id`,`name`),
  KEY `idx_tpl_shop_type` (`shop_id`,`type`,`status`),
  CONSTRAINT `fk_tpl_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='检查清单模板';

CREATE TABLE `checklist_template_item` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `template_id` BIGINT UNSIGNED NOT NULL,
  `item_key`    VARCHAR(40) NOT NULL COMMENT '稳定键，用于前端顺序与埋点',
  `label`       VARCHAR(100) NOT NULL,
  `group_name`  VARCHAR(40) NULL COMMENT '分组：场地与安全/道具与服装/人员准备/玩家接待',
  `required`    TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '1=必检',
  `sort_no`     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tplitem_key` (`template_id`,`item_key`),
  KEY `idx_tplitem_sort` (`template_id`,`sort_no`),
  CONSTRAINT `fk_tplitem_tpl` FOREIGN KEY (`template_id`) REFERENCES `checklist_template` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='检查清单模板项';

CREATE TABLE `room` (
  `id`                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '场地ID',
  `shop_id`               BIGINT UNSIGNED NOT NULL,
  `name`                  VARCHAR(40) NOT NULL COMMENT '如 A厅·民国',
  `capacity`              TINYINT UNSIGNED NOT NULL COMMENT '容量 1-30',
  `buffer_min`            SMALLINT UNSIGNED NOT NULL DEFAULT 30 COMMENT '复位缓冲',
  `status`                ENUM('IDLE','OCCUPIED','RESETTING','MAINTENANCE') NOT NULL DEFAULT 'IDLE' COMMENT 'PRD 4.3 场地状态机',
  `checklist_template_id` BIGINT UNSIGNED NULL COMMENT '默认开场检查模板',
  `note`                  VARCHAR(200) NULL,
  `created_at`            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_room_shop_name` (`shop_id`,`name`),
  KEY `idx_room_shop_status` (`shop_id`,`status`),
  CONSTRAINT `fk_room_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_room_tpl` FOREIGN KEY (`checklist_template_id`) REFERENCES `checklist_template` (`id`),
  CONSTRAINT `ck_room_capacity` CHECK (`capacity` BETWEEN 1 AND 30),
  CONSTRAINT `ck_room_buffer` CHECK (`buffer_min` BETWEEN 0 AND 120)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='场地/房间（状态由开场与复位流程驱动）';

CREATE TABLE `room_theme` (
  `room_id`    BIGINT UNSIGNED NOT NULL,
  `theme_id`   BIGINT UNSIGNED NOT NULL COMMENT '可承载主题（PRD room.themeIds）',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`room_id`,`theme_id`),
  KEY `idx_roomtheme_theme` (`theme_id`),
  CONSTRAINT `fk_roomtheme_room` FOREIGN KEY (`room_id`) REFERENCES `room` (`id`),
  CONSTRAINT `fk_roomtheme_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='场地可承载主题';

-- =============================================================================
-- 四、人员（DM / NPC / 场地）与技能
-- =============================================================================

CREATE TABLE `staff` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '人员ID',
  `user_id`         BIGINT UNSIGNED NULL COMMENT 'H5 登录账号；未开通账号时为NULL',
  `home_shop_id`    BIGINT UNSIGNED NOT NULL COMMENT '归属门店（派单只在本店，PRD H8）',
  `name`            VARCHAR(40) NOT NULL,
  `phone`           VARCHAR(20) NULL,
  `employment_type` ENUM('FULL','PART') NOT NULL DEFAULT 'PART' COMMENT '全职/兼职',
  `per_show_fee`    INT UNSIGNED NULL COMMENT '默认按场费用（分）',
  `status`          ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `note`            VARCHAR(200) NULL,
  `created_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_staff_user` (`user_id`),
  KEY `idx_staff_home_shop` (`home_shop_id`,`status`),
  KEY `idx_staff_phone` (`phone`),
  CONSTRAINT `fk_staff_shop` FOREIGN KEY (`home_shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_staff_user` FOREIGN KEY (`user_id`) REFERENCES `user_account` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='人员档案（DM/NPC/场控/妆造），与账号分离：无账号也能被派单';

CREATE TABLE `staff_shop` (
  `staff_id`   BIGINT UNSIGNED NOT NULL,
  `shop_id`    BIGINT UNSIGNED NOT NULL COMMENT '可服务门店（PRD staff.shopIds）',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`staff_id`,`shop_id`),
  KEY `idx_staffshop_shop` (`shop_id`),
  CONSTRAINT `fk_staffshop_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `fk_staffshop_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='人员可服务门店（多店人员；V1 派单仍只在本店）';

CREATE TABLE `staff_skill` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `staff_id`   BIGINT UNSIGNED NOT NULL,
  `theme_id`   BIGINT UNSIGNED NULL COMMENT '可开主题；NULL=通用（不绑主题）',
  `role_type`  ENUM('DM','NPC','CONTROL','MAKEUP') NOT NULL,
  `difficulty` ENUM('A','B','C') NULL COMMENT '可胜任难度上限',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_staff_skill` (`staff_id`,`role_type`,`theme_id`),
  KEY `idx_skill_theme_role` (`theme_id`,`role_type`,`difficulty`),
  CONSTRAINT `fk_skill_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `fk_skill_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='人员技能（可演角色/可开主题）；注意：theme_id 为NULL的"通用"行不受唯一索引约束，去重由服务层保证';

CREATE TABLE `staff_availability` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `staff_id`   BIGINT UNSIGNED NOT NULL,
  `weekday`    TINYINT UNSIGNED NOT NULL COMMENT '1=周一 … 7=周日（ISO）',
  `start_time` TIME NOT NULL,
  `end_time`   TIME NOT NULL COMMENT '小于开始时间表示跨天',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_staff_avail` (`staff_id`,`weekday`,`start_time`,`end_time`),
  CONSTRAINT `fk_avail_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `ck_avail_weekday` CHECK (`weekday` BETWEEN 1 AND 7)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='人员常规可排时间（PRD availableWindows）';

-- =============================================================================
-- 五、场次（Slot）
-- =============================================================================

CREATE TABLE `slot` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '场次ID',
  `shop_id`          BIGINT UNSIGNED NOT NULL,
  `theme_id`         BIGINT UNSIGNED NOT NULL,
  `room_id`          BIGINT UNSIGNED NOT NULL,
  `start_at`         DATETIME NOT NULL COMMENT '开场时间',
  `end_at`           DATETIME NOT NULL COMMENT '结束时间',
  `duration_min`     SMALLINT UNSIGNED NOT NULL COMMENT '本场时长，取主题时长，可覆盖',
  `buffer_min`       SMALLINT UNSIGNED NOT NULL DEFAULT 30 COMMENT '本场复位缓冲',
  `extension_min`    SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已加时分钟（PRD R14），影响下一场冲突判断',
  `buffer_end_at`    DATETIME GENERATED ALWAYS AS (DATE_ADD(`end_at`, INTERVAL (`buffer_min` + `extension_min`) MINUTE)) STORED
                     COMMENT '含缓冲的占用结束时间（派生列，用于冲突检测）',
  `sale_mode`        ENUM('PACKAGE','GROUP','MIXED') NOT NULL DEFAULT 'MIXED' COMMENT '包场/拼场/混合',
  `min_players`      TINYINT UNSIGNED NOT NULL,
  `max_players`      TINYINT UNSIGNED NOT NULL,
  `package_price`    INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '整场价（分）',
  `seat_price`       INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '人均价（分）',
  `deposit_type`     ENUM('RATE','FIXED') NOT NULL DEFAULT 'RATE',
  `deposit_value`    DECIMAL(8,4) NOT NULL DEFAULT 0.3000 COMMENT 'RATE=比例；FIXED=固定金额（分）',
  `group_deadline`   DATETIME NULL COMMENT '拼场截止时间，必须早于 start_at',
  `sold_seats`       TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已售名额（原子扣减的并发闸门，见 db-design.md 8.1）',
  `status`           ENUM('DRAFT','PUBLISHED','LOCKED','CONFIRMED','IN_PROGRESS','RESETTING','DONE','CANCELLED','CONFLICT')
                     NOT NULL DEFAULT 'DRAFT' COMMENT 'PRD 4.3 场次状态机',
  `conflict_reason`  VARCHAR(200) NULL COMMENT 'CONFLICT 状态原因',
  `source`           ENUM('SELF','MEITUAN','DOUYIN','OFFLINE') NOT NULL DEFAULT 'SELF' COMMENT '场次来源渠道',
  `note`             VARCHAR(200) NULL,
  `version`          INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '乐观锁版本号',
  `published_at`     DATETIME NULL,
  `started_at`       DATETIME NULL,
  `ended_at`         DATETIME NULL,
  `cancelled_at`     DATETIME NULL,
  `cancel_reason`    VARCHAR(200) NULL,
  `created_by`       BIGINT UNSIGNED NULL COMMENT '创建人 user_account.id',
  `created_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_slot_room_start` (`room_id`,`start_at`),
  KEY `idx_slot_shop_start` (`shop_id`,`start_at`),
  KEY `idx_slot_theme_start` (`theme_id`,`start_at`),
  KEY `idx_slot_room_buffer` (`room_id`,`buffer_end_at`),
  KEY `idx_slot_status_start` (`status`,`start_at`),
  KEY `idx_slot_group_deadline` (`status`,`group_deadline`),
  CONSTRAINT `fk_slot_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_slot_theme` FOREIGN KEY (`theme_id`) REFERENCES `theme` (`id`),
  CONSTRAINT `fk_slot_room` FOREIGN KEY (`room_id`) REFERENCES `room` (`id`),
  CONSTRAINT `ck_slot_time` CHECK (`end_at` > `start_at`),
  CONSTRAINT `ck_slot_deadline` CHECK (`group_deadline` IS NULL OR `group_deadline` < `start_at`),
  CONSTRAINT `ck_slot_players` CHECK (`min_players` >= 1 AND `max_players` <= 30 AND `min_players` <= `max_players`),
  CONSTRAINT `ck_slot_sold_seats` CHECK (`sold_seats` <= `max_players`),
  CONSTRAINT `ck_slot_mixed_price` CHECK (`sale_mode` <> 'MIXED' OR (`package_price` > 0 AND `seat_price` > 0)),
  CONSTRAINT `ck_slot_deposit_rate` CHECK (`deposit_type` <> 'RATE' OR (`deposit_value` >= 0 AND `deposit_value` <= 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='场次：一排期单元；同房间时间不重叠由服务层加锁校验，DB 兜底同房间同开场时间唯一';

CREATE TABLE `slot_role_requirement` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `slot_id`    BIGINT UNSIGNED NOT NULL,
  `role_type`  ENUM('DM','NPC','CONTROL','MAKEUP') NOT NULL,
  `role_count` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `difficulty` ENUM('A','B','C') NOT NULL DEFAULT 'B',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_slot_role` (`slot_id`,`role_type`,`difficulty`),
  CONSTRAINT `fk_slotrole_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`),
  CONSTRAINT `ck_slotrole_count` CHECK (`role_count` >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='场次角色需求（开场守卫 R03 的判定基础）';

-- =============================================================================
-- 六、订单、支付与退款
-- =============================================================================

CREATE TABLE `booking_order` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '订单ID',
  `order_no`         VARCHAR(24) NOT NULL COMMENT '对外单号 SHyyyyMMddNNNN',
  `shop_id`          BIGINT UNSIGNED NOT NULL COMMENT '冗余门店，用于数据权限过滤与报表',
  `slot_id`          BIGINT UNSIGNED NOT NULL,
  `user_id`          BIGINT UNSIGNED NULL COMMENT '下单玩家账号；前台代下单可为NULL',
  `mode`             ENUM('PACKAGE','GROUP') NOT NULL COMMENT '包场/拼场',
  `seats`            TINYINT UNSIGNED NOT NULL COMMENT '人数',
  `contact_name`     VARCHAR(20) NOT NULL,
  `contact_phone`    VARCHAR(20) NOT NULL,
  `total_amount`     INT UNSIGNED NOT NULL COMMENT '订单总额（分）',
  `deposit_amount`   INT UNSIGNED NOT NULL COMMENT '定金（分），≤ total_amount',
  `paid_amount`      INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已付金额（分）',
  `refunded_amount`  INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已退金额（分）',
  `extra_fee`        INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '加时/补付金额（分）',
  `status`           ENUM('PENDING_PAY','PENDING_GROUP','CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED','NO_SHOW','CANCELLED','REFUNDING','REFUNDED')
                     NOT NULL DEFAULT 'PENDING_PAY' COMMENT 'PRD 4.3 订单状态机',
  `refund_status`    ENUM('NONE','PENDING','PROCESSING','SUCCESS','FAILED') NOT NULL DEFAULT 'NONE' COMMENT '退款汇总（明细见 refund_record）',
  `channel`          ENUM('SELF','MEITUAN','DOUYIN','OFFLINE') NOT NULL DEFAULT 'SELF',
  `group_deadline`   DATETIME NULL COMMENT '拼场截止（快照自场次）',
  `pay_expire_at`    DATETIME NULL COMMENT '支付超时时间 = 创建 + 15 分钟',
  `paid_at`          DATETIME NULL,
  `checked_in_at`    DATETIME NULL,
  `checked_in_by`    BIGINT UNSIGNED NULL COMMENT '核销人 user_account.id',
  `cancelled_at`     DATETIME NULL,
  `cancel_reason`    VARCHAR(200) NULL,
  `cancel_by`        ENUM('PLAYER','SHOP','SYSTEM') NULL,
  `reschedule_count` TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '改签次数，PRD R11 上限1',
  `parent_order_id`  BIGINT UNSIGNED NULL COMMENT '改签生成的新单指向原单',
  `idempotency_key`  VARCHAR(64) NULL COMMENT '幂等键，唯一',
  `version`          INT UNSIGNED NOT NULL DEFAULT 0,
  `remark`           VARCHAR(200) NULL,
  `created_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  UNIQUE KEY `uk_order_idem` (`idempotency_key`),
  KEY `idx_order_slot_status` (`slot_id`,`status`),
  KEY `idx_order_shop_created` (`shop_id`,`created_at`),
  KEY `idx_order_user_created` (`user_id`,`created_at`),
  KEY `idx_order_status_expire` (`status`,`pay_expire_at`),
  KEY `idx_order_phone` (`contact_phone`),
  KEY `idx_order_group_deadline` (`status`,`group_deadline`),
  KEY `idx_order_parent` (`parent_order_id`),
  CONSTRAINT `fk_order_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_order_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`),
  CONSTRAINT `fk_order_user` FOREIGN KEY (`user_id`) REFERENCES `user_account` (`id`),
  CONSTRAINT `ck_order_seats` CHECK (`seats` >= 1),
  CONSTRAINT `ck_order_amount` CHECK (`deposit_amount` <= `total_amount`),
  CONSTRAINT `ck_order_refund` CHECK (`refunded_amount` <= `paid_amount`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='订单';

CREATE TABLE `order_participant` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id`      BIGINT UNSIGNED NOT NULL,
  `name`          VARCHAR(40) NOT NULL COMMENT '昵称/姓名',
  `phone_masked`  VARCHAR(20) NULL COMMENT '仅存脱敏手机号，不落明文',
  `is_lead`       TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '1=联系人',
  `checked_in_at` DATETIME NULL,
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_participant_order` (`order_id`),
  CONSTRAINT `fk_participant_order` FOREIGN KEY (`order_id`) REFERENCES `booking_order` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='参与人（P3 选填昵称；手机号默认脱敏入库）';

CREATE TABLE `payment_record` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id`        BIGINT UNSIGNED NOT NULL,
  `out_trade_no`    VARCHAR(32) NOT NULL COMMENT '商户单号（支付渠道维度唯一）',
  `pay_type`        ENUM('DEPOSIT','FULL','EXTRA') NOT NULL DEFAULT 'DEPOSIT',
  `provider`        ENUM('WECHAT') NOT NULL DEFAULT 'WECHAT',
  `provider_txn_id` VARCHAR(64) NULL COMMENT '微信支付交易号，回调唯一依据',
  `prepay_id`       VARCHAR(64) NULL,
  `amount`          INT UNSIGNED NOT NULL COMMENT '本次支付金额（分）',
  `status`          ENUM('INIT','SUCCESS','FAILED','CLOSED') NOT NULL DEFAULT 'INIT',
  `paid_at`         DATETIME NULL,
  `fail_reason`     VARCHAR(200) NULL,
  `raw_callback`    JSON NULL COMMENT '回调原文，用于对账与排障',
  `created_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pay_out_trade_no` (`out_trade_no`),
  UNIQUE KEY `uk_pay_txn` (`provider_txn_id`),
  KEY `idx_pay_order_status` (`order_id`,`status`),
  KEY `idx_pay_status_created` (`status`,`created_at`),
  CONSTRAINT `fk_pay_order` FOREIGN KEY (`order_id`) REFERENCES `booking_order` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='支付流水（回调幂等靠 out_trade_no / provider_txn_id 唯一索引）';

CREATE TABLE `refund_record` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id`           BIGINT UNSIGNED NOT NULL,
  `refund_no`          VARCHAR(32) NOT NULL COMMENT '退款单号',
  `amount`             INT UNSIGNED NOT NULL COMMENT '退款金额（分）',
  `reason`             VARCHAR(200) NULL,
  `status`             ENUM('PENDING','PROCESSING','SUCCESS','FAILED') NOT NULL DEFAULT 'PENDING',
  `provider_refund_id` VARCHAR(64) NULL,
  `fail_reason`        VARCHAR(200) NULL,
  `retry_count`        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `next_retry_at`      DATETIME NULL COMMENT '失败重试时间，供定时任务扫描',
  `requested_by`       BIGINT UNSIGNED NULL,
  `approved_by`        BIGINT UNSIGNED NULL COMMENT '审批人（财务/店长）',
  `requested_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `finished_at`        DATETIME NULL,
  `created_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refund_no` (`refund_no`),
  KEY `idx_refund_order` (`order_id`,`status`),
  KEY `idx_refund_retry` (`status`,`next_retry_at`),
  CONSTRAINT `fk_refund_order` FOREIGN KEY (`order_id`) REFERENCES `booking_order` (`id`),
  CONSTRAINT `ck_refund_amount` CHECK (`amount` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='退款记录（失败进人工队列：status=FAILED 且 idx_refund_retry）';

-- =============================================================================
-- 七、派单任务
-- =============================================================================

CREATE TABLE `task` (
  `id`                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '任务ID',
  `shop_id`              BIGINT UNSIGNED NOT NULL COMMENT '冗余门店，权限与统计用',
  `slot_id`              BIGINT UNSIGNED NOT NULL,
  `staff_id`             BIGINT UNSIGNED NOT NULL,
  `role_type`            ENUM('DM','NPC','CONTROL','MAKEUP') NOT NULL,
  `character_name`       VARCHAR(40) NULL COMMENT '饰演角色',
  `difficulty`           ENUM('A','B','C') NOT NULL DEFAULT 'B',
  `fee_type`             ENUM('PER_SHOW','HOURLY') NOT NULL DEFAULT 'PER_SHOW',
  `fee_amount`           INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '费用（分）',
  `status`               ENUM('OPEN','PENDING','CONFIRMED','DECLINED','CHECKED_IN','DONE','ABSENT','REPLACED','SETTLING','SETTLED')
                         NOT NULL DEFAULT 'PENDING' COMMENT 'PRD 4.3 任务状态机（含 PENDING=待接单）',
  `assigned_by`          BIGINT UNSIGNED NULL,
  `assigned_at`          DATETIME NULL,
  `confirm_at`           DATETIME NULL COMMENT '接单时间',
  `checkin_at`           DATETIME NULL COMMENT '到场时间',
  `checkout_at`          DATETIME NULL,
  `decline_reason`       VARCHAR(200) NULL,
  `note`                 VARCHAR(200) NULL,
  `substitute_for_task_id` BIGINT UNSIGNED NULL COMMENT '替补的原任务',
  `active_staff_id`      BIGINT UNSIGNED GENERATED ALWAYS AS
                         (CASE WHEN `status` IN ('DECLINED','REPLACED') THEN NULL ELSE `staff_id` END) STORED
                         COMMENT '派生列：有效指派人员，用于"同一场次同一人只能有一条有效任务"',
  `created_at`           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_task_slot_staff` (`slot_id`,`active_staff_id`),
  KEY `idx_task_staff_status` (`staff_id`,`status`),
  KEY `idx_task_slot_role` (`slot_id`,`role_type`,`status`),
  KEY `idx_task_shop_status` (`shop_id`,`status`),
  CONSTRAINT `fk_task_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_task_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`),
  CONSTRAINT `fk_task_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='派单任务：同一场次同一人只能有一条有效任务（DECLINED/REPLACED 不占位，允许补派）';

-- =============================================================================
-- 八、检查记录与结算
-- =============================================================================

CREATE TABLE `checklist_record` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `slot_id`      BIGINT UNSIGNED NOT NULL,
  `room_id`      BIGINT UNSIGNED NOT NULL,
  `type`         ENUM('OPEN','RESET','SAFETY') NOT NULL,
  `template_id`  BIGINT UNSIGNED NOT NULL,
  `status`       ENUM('DRAFT','COMPLETED','REOPENED') NOT NULL DEFAULT 'DRAFT',
  `operator_id`  BIGINT UNSIGNED NULL COMMENT '最近操作人 user_account.id',
  `completed_at` DATETIME NULL,
  `created_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_record_slot_type` (`slot_id`,`type`),
  KEY `idx_record_room_type` (`room_id`,`type`,`status`),
  CONSTRAINT `fk_record_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`),
  CONSTRAINT `fk_record_room` FOREIGN KEY (`room_id`) REFERENCES `room` (`id`),
  CONSTRAINT `fk_record_tpl` FOREIGN KEY (`template_id`) REFERENCES `checklist_template` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='场次检查记录（一场次每种类型一条，重开走 REOPENED 状态）';

CREATE TABLE `checklist_record_item` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `record_id`  BIGINT UNSIGNED NOT NULL,
  `item_key`   VARCHAR(40) NOT NULL,
  `label`      VARCHAR(100) NOT NULL COMMENT '快照模板文案，模板改动不影响历史',
  `group_name` VARCHAR(40) NULL,
  `required`   TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `checked`    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `checked_by` BIGINT UNSIGNED NULL,
  `checked_at` DATETIME NULL,
  `photo_url`  VARCHAR(500) NULL,
  `note`       VARCHAR(200) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_recorditem_key` (`record_id`,`item_key`),
  CONSTRAINT `fk_recorditem_record` FOREIGN KEY (`record_id`) REFERENCES `checklist_record` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='检查项明细（含操作人与时间留痕，PRD S-06）';

CREATE TABLE `settlement_record` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `task_id`      BIGINT UNSIGNED NOT NULL,
  `staff_id`     BIGINT UNSIGNED NOT NULL,
  `shop_id`      BIGINT UNSIGNED NOT NULL,
  `amount`       INT UNSIGNED NOT NULL COMMENT '结算金额（分）',
  `status`       ENUM('PENDING','CONFIRMED') NOT NULL DEFAULT 'PENDING',
  `period`       VARCHAR(10) NOT NULL COMMENT '结算周期 YYYY-MM',
  `note`         VARCHAR(200) NULL,
  `confirmed_by` BIGINT UNSIGNED NULL,
  `confirmed_at` DATETIME NULL,
  `created_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_settlement_task` (`task_id`),
  KEY `idx_settlement_staff` (`staff_id`,`period`,`status`),
  KEY `idx_settlement_shop` (`shop_id`,`period`,`status`),
  CONSTRAINT `fk_settlement_task` FOREIGN KEY (`task_id`) REFERENCES `task` (`id`),
  CONSTRAINT `fk_settlement_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `fk_settlement_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `ck_settlement_amount` CHECK (`amount` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='人员费用结算记录（V1 人工确认）';

-- =============================================================================
-- 九、审计与幂等
-- =============================================================================

CREATE TABLE `audit_log` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`     BIGINT UNSIGNED NULL,
  `actor_id`    BIGINT UNSIGNED NULL COMMENT '操作人 user_account.id',
  `actor_role`  VARCHAR(32) NULL COMMENT '操作时角色快照',
  `action`      VARCHAR(64) NOT NULL COMMENT 'SLOT_PRICE_CHANGE/ORDER_CANCEL/REFUND_APPROVE/GROUP_FORCE_CONFIRM/TASK_REASSIGN...',
  `object_type` VARCHAR(32) NOT NULL COMMENT 'slot/order/task/theme/room/staff',
  `object_id`   BIGINT UNSIGNED NOT NULL,
  `reason`      VARCHAR(200) NULL COMMENT 'PRD R07/R12 要求必填原因',
  `before_data` JSON NULL,
  `after_data`  JSON NULL,
  `ip`          VARCHAR(45) NULL,
  `trace_id`    VARCHAR(64) NULL,
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_audit_object` (`object_type`,`object_id`,`created_at`),
  KEY `idx_audit_shop_time` (`shop_id`,`created_at`),
  KEY `idx_audit_actor` (`actor_id`,`created_at`),
  KEY `idx_audit_action` (`action`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='审计日志：只允许 INSERT，禁止 UPDATE/DELETE（由账号权限保证）';

CREATE TABLE `idempotency_record` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `request_scope`  VARCHAR(64) NOT NULL COMMENT '接口标识，如 POST:/api/orders',
  `idempotency_key` VARCHAR(64) NOT NULL COMMENT '客户端传入 Idempotency-Key',
  `request_hash`   CHAR(64) NULL COMMENT '请求体 sha256，用于识别同键不同体',
  `status`         ENUM('PROCESSING','SUCCESS','FAILED') NOT NULL DEFAULT 'PROCESSING',
  `resource_type`  VARCHAR(32) NULL,
  `resource_id`    BIGINT UNSIGNED NULL,
  `response_code`  INT NULL,
  `response_body`  JSON NULL,
  `expire_at`      DATETIME NOT NULL COMMENT '过期清理时间，建议 24-72h',
  `created_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_idem_scope_key` (`request_scope`,`idempotency_key`),
  KEY `idx_idem_expire` (`expire_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='通用写接口幂等表（PRD R19：所有写接口支持 idempotencyKey）';

-- =============================================================================
-- 十、前端字典（仅用于展示：标签文案与颜色；枚举权威值在 ENUM 定义中）
-- =============================================================================

CREATE TABLE `dict_type` (
  `code`   VARCHAR(32) NOT NULL,
  `name`   VARCHAR(40) NOT NULL,
  `remark` VARCHAR(200) NULL,
  PRIMARY KEY (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='字典类型';

CREATE TABLE `dict_item` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `dict_code`  VARCHAR(32) NOT NULL,
  `item_value` VARCHAR(32) NOT NULL,
  `item_label` VARCHAR(40) NOT NULL,
  `tag_type`   VARCHAR(20) NULL COMMENT 'Element UI/Plus tag 类型：primary/success/info/warning/danger',
  `sort_no`    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `status`     ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dict_item` (`dict_code`,`item_value`),
  KEY `idx_dict_sort` (`dict_code`,`sort_no`),
  CONSTRAINT `fk_dictitem_type` FOREIGN KEY (`dict_code`) REFERENCES `dict_type` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='字典项（状态标签文案/配色，供前端 Element UI tag 直接渲染）';

-- =============================================================================
-- 十一、视图（把高频派生口径固化，避免各端各写一套 SQL）
-- =============================================================================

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
  COALESCE(o.`paid_order_count`, 0)        AS `paid_order_count`
FROM `slot` s
LEFT JOIN (
  SELECT
    `slot_id`,
    SUM(`seats`) AS `order_seats`,
    COUNT(*)     AS `paid_order_count`
  FROM `booking_order`
  WHERE `status` NOT IN ('CANCELLED','REFUNDING','REFUNDED')
  GROUP BY `slot_id`
) o ON o.`slot_id` = s.`id`;

CREATE OR REPLACE VIEW `v_slot_role_coverage` AS
SELECT
  r.`slot_id`,
  r.`role_type`,
  r.`difficulty`,
  r.`required_count`,
  COALESCE(t.`confirmed_count`, 0) AS `confirmed_count`,
  GREATEST(r.`required_count` - COALESCE(t.`confirmed_count`, 0), 0) AS `gap_count`
FROM (
  SELECT `slot_id`, `role_type`, `difficulty`, SUM(`role_count`) AS `required_count`
  FROM `slot_role_requirement`
  GROUP BY `slot_id`, `role_type`, `difficulty`
) r
LEFT JOIN (
  SELECT `slot_id`, `role_type`, `difficulty`, COUNT(*) AS `confirmed_count`
  FROM `task`
  WHERE `status` IN ('CONFIRMED','CHECKED_IN','DONE','SETTLING','SETTLED')
  GROUP BY `slot_id`, `role_type`, `difficulty`
) t ON t.`slot_id` = r.`slot_id` AND t.`role_type` = r.`role_type` AND t.`difficulty` = r.`difficulty`;

CREATE OR REPLACE VIEW `v_order_masked` AS
SELECT
  o.`id`            AS `order_id`,
  o.`order_no`,
  o.`shop_id`,
  o.`slot_id`,
  o.`mode`,
  o.`seats`,
  o.`contact_name`,
  CONCAT(LEFT(o.`contact_phone`, 3), '****', RIGHT(o.`contact_phone`, 4)) AS `contact_phone_masked`,
  o.`total_amount`,
  o.`deposit_amount`,
  o.`paid_amount`,
  o.`status`,
  o.`channel`,
  o.`created_at`
FROM `booking_order` o;

-- =============================================================================
-- 十二、初始化基础数据
-- =============================================================================

-- 12.1 角色（PRD 3.1；data_scope 决定数据可见范围的实现层）
INSERT INTO `sys_role` (`code`,`name`,`data_scope`,`description`,`sort_no`) VALUES
('PLAYER',        '玩家',         'SELF',       'H5 浏览、下单、查看自己的订单',                     10),
('SHOP_MANAGER',  '店长/主理人',  'SELF_SHOP',  '建场、定价、发布、派单、取消、报表、配置',           20),
('FRONT_DESK',    '前台/客服',    'SELF_SHOP',  '接单、拼场处理、改签、核销、退款申请',               30),
('DM',            'DM/主持人',    'SELF',       '查看自己的场次、接单/拒单、查看玩家昵称与人数',       40),
('NPC',           'NPC/演员',     'SELF',       '查看任务、接单/拒单、查看角色与费用',                50),
('VENUE',         '场地/道具管理员','SELF_SHOP', '开场/复位检查、房间状态、异常上报',                 60),
('FINANCE',       '财务',         'SELF_SHOP',  '订单金额、退款审核、结算记录',                      70),
('REGIONAL_OPS',  '区域运营',     'AUTH_SHOPS', '多店查看、跨店人员查看（V1 只读）',                  80),
('WRITER',        '编剧/内容负责人','SELF_SHOP', 'V1 仅维护主题资料与适龄/备案字段（只读为主）',        90);

-- 12.2 权限点（与 PRD 3.2 权限矩阵的行一一对应，sort_no 即矩阵行序）
INSERT INTO `sys_permission` (`code`,`name`,`module`,`sort_no`) VALUES
('shop.config',          '门店/主题/场地配置',   'config',   10),
('slot.schedule',        '排期建场/发布/取消',   'schedule', 20),
('slot.price',           '场次改价',             'schedule', 30),
('order.view',           '订单查看',             'order',    40),
('order.create_offline', '创建线下订单',         'order',    50),
('order.reschedule',     '改签/取消订单',        'order',    60),
('refund.approve',       '退款审批',             'order',    70),
('order.checkin',        '核销',                 'order',    80),
('task.dispatch',        '派单/改派',            'dispatch', 90),
('task.accept',          '接单/拒单',            'dispatch', 100),
('slot.operate',         '开场/复位',            'onsite',   110),
('checklist.operate',    '检查清单',             'onsite',   120),
('report.view',          '经营报表',             'report',   130),
('staff.fee',            '人员费用记录',         'finance',  140),
('order.phone',          '玩家手机号',           'order',    150);

-- 12.3 角色-权限（PRD 3.2：●=WRITE ○=READ △需审批=APPROVAL △仅本人=SELF —=不插入）
INSERT INTO `sys_role_permission` (`role_code`,`permission_code`,`access_level`) VALUES
-- 店长
('SHOP_MANAGER','shop.config','WRITE'),
('SHOP_MANAGER','slot.schedule','WRITE'),
('SHOP_MANAGER','slot.price','WRITE'),
('SHOP_MANAGER','order.view','WRITE'),
('SHOP_MANAGER','order.create_offline','WRITE'),
('SHOP_MANAGER','order.reschedule','WRITE'),
('SHOP_MANAGER','refund.approve','WRITE'),
('SHOP_MANAGER','order.checkin','WRITE'),
('SHOP_MANAGER','task.dispatch','WRITE'),
('SHOP_MANAGER','slot.operate','WRITE'),
('SHOP_MANAGER','checklist.operate','WRITE'),
('SHOP_MANAGER','report.view','WRITE'),
('SHOP_MANAGER','staff.fee','WRITE'),
('SHOP_MANAGER','order.phone','WRITE'),
-- 前台
('FRONT_DESK','shop.config','READ'),
('FRONT_DESK','slot.schedule','READ'),
('FRONT_DESK','slot.price','APPROVAL'),
('FRONT_DESK','order.view','WRITE'),
('FRONT_DESK','order.create_offline','WRITE'),
('FRONT_DESK','order.reschedule','WRITE'),
('FRONT_DESK','refund.approve','APPROVAL'),
('FRONT_DESK','order.checkin','WRITE'),
('FRONT_DESK','task.dispatch','WRITE'),
('FRONT_DESK','slot.operate','WRITE'),
('FRONT_DESK','checklist.operate','WRITE'),
('FRONT_DESK','report.view','READ'),
('FRONT_DESK','order.phone','WRITE'),
-- DM
('DM','order.view','SELF'),
('DM','task.accept','SELF'),
('DM','checklist.operate','READ'),
('DM','staff.fee','SELF'),
-- NPC
('NPC','order.view','SELF'),
('NPC','task.accept','SELF'),
('NPC','checklist.operate','READ'),
('NPC','staff.fee','SELF'),
-- 场地/道具管理员
('VENUE','shop.config','READ'),
('VENUE','slot.operate','WRITE'),
('VENUE','checklist.operate','WRITE'),
-- 财务
('FINANCE','order.view','WRITE'),
('FINANCE','order.reschedule','APPROVAL'),
('FINANCE','refund.approve','WRITE'),
('FINANCE','report.view','READ'),
('FINANCE','staff.fee','WRITE'),
('FINANCE','order.phone','READ'),
-- 区域运营
('REGIONAL_OPS','shop.config','READ'),
('REGIONAL_OPS','slot.schedule','READ'),
('REGIONAL_OPS','order.view','READ'),
('REGIONAL_OPS','task.dispatch','READ'),
('REGIONAL_OPS','report.view','WRITE'),
('REGIONAL_OPS','staff.fee','READ'),
-- 编剧/内容负责人
('WRITER','shop.config','READ'),
-- 玩家
('PLAYER','order.view','SELF'),
('PLAYER','order.reschedule','SELF'),
('PLAYER','order.phone','SELF');

-- 12.4 字典类型
INSERT INTO `dict_type` (`code`,`name`,`remark`) VALUES
('slot_status',       '场次状态', 'PRD 4.3'),
('order_status',      '订单状态', 'PRD 4.3'),
('task_status',       '任务状态', 'PRD 4.3'),
('room_status',       '场地状态', 'PRD 4.3'),
('payment_status',    '支付状态', 'payment_record.status'),
('refund_status',     '退款状态', 'refund_record.status'),
('checklist_type',    '检查类型', 'OPEN/RESET/SAFETY'),
('checklist_status',  '检查状态', 'checklist_record.status'),
('settlement_status', '结算状态', 'settlement_record.status'),
('sale_mode',         '售卖模式', '场次'),
('order_mode',        '订单模式', '订单'),
('channel',           '渠道',     '订单/场次来源'),
('task_role_type',    '任务角色', 'DM/NPC/CONTROL/MAKEUP'),
('difficulty',        '角色难度', 'A/B/C'),
('employment_type',   '用工类型', '全职/兼职'),
('theme_type',        '主题类型', '剧本杀/密室/NPC馆'),
('filing_status',     '备案状态', '主题备案'),
('deposit_type',      '定金类型', 'RATE/FIXED'),
('member_status',     '账号状态', 'ACTIVE/DISABLED'),
('cancel_by',         '取消方',   'PLAYER/SHOP/SYSTEM');

-- 12.5 字典项（tag_type 供 Element UI/Plus 直接渲染，避免前端硬编码颜色映射）
INSERT INTO `dict_item` (`dict_code`,`item_value`,`item_label`,`tag_type`,`sort_no`) VALUES
('slot_status','DRAFT','草稿','info',10),
('slot_status','PUBLISHED','可约','primary',20),
('slot_status','LOCKED','待成局','warning',30),
('slot_status','CONFIRMED','已成局','success',40),
('slot_status','IN_PROGRESS','进行中','success',50),
('slot_status','RESETTING','待复位','info',60),
('slot_status','DONE','已完成','info',70),
('slot_status','CANCELLED','已取消','info',80),
('slot_status','CONFLICT','冲突','danger',90),

('order_status','PENDING_PAY','待支付','warning',10),
('order_status','PENDING_GROUP','待成局','warning',20),
('order_status','CONFIRMED','已成局','primary',30),
('order_status','CHECKED_IN','已核销','success',40),
('order_status','IN_PROGRESS','进行中','success',50),
('order_status','COMPLETED','已完成','info',60),
('order_status','NO_SHOW','未到店','danger',70),
('order_status','CANCELLED','已取消','info',80),
('order_status','REFUNDING','退款中','warning',90),
('order_status','REFUNDED','已退款','info',100),

('task_status','OPEN','待派单','info',10),
('task_status','PENDING','待确认','warning',20),
('task_status','CONFIRMED','已确认','primary',30),
('task_status','DECLINED','已拒单','danger',40),
('task_status','CHECKED_IN','已到场','success',50),
('task_status','DONE','已完成','info',60),
('task_status','ABSENT','缺席','danger',70),
('task_status','REPLACED','已换人','info',80),
('task_status','SETTLING','待结算','warning',90),
('task_status','SETTLED','已结算','success',100),

('room_status','IDLE','空闲','success',10),
('room_status','OCCUPIED','进行中','primary',20),
('room_status','RESETTING','待复位','warning',30),
('room_status','MAINTENANCE','维护中','danger',40),

('payment_status','INIT','待支付','warning',10),
('payment_status','SUCCESS','支付成功','success',20),
('payment_status','FAILED','支付失败','danger',30),
('payment_status','CLOSED','已关闭','info',40),

('refund_status','NONE','无需退款','info',10),
('refund_status','PENDING','待退款','warning',20),
('refund_status','PROCESSING','退款中','warning',30),
('refund_status','SUCCESS','已退款','success',40),
('refund_status','FAILED','退款失败','danger',50),

('checklist_type','OPEN','开场检查','primary',10),
('checklist_type','RESET','复位检查','warning',20),
('checklist_type','SAFETY','安全检查','danger',30),

('checklist_status','DRAFT','未完成','warning',10),
('checklist_status','COMPLETED','已完成','success',20),
('checklist_status','REOPENED','已重开','danger',30),

('settlement_status','PENDING','待确认','warning',10),
('settlement_status','CONFIRMED','已确认','success',20),

('sale_mode','PACKAGE','仅包场','primary',10),
('sale_mode','GROUP','仅拼场','success',20),
('sale_mode','MIXED','拼场+包场','info',30),

('order_mode','PACKAGE','包场','primary',10),
('order_mode','GROUP','拼场','success',20),

('channel','SELF','自营线上','primary',10),
('channel','MEITUAN','美团','warning',20),
('channel','DOUYIN','抖音','danger',30),
('channel','OFFLINE','线下','info',40),

('task_role_type','DM','主持人','primary',10),
('task_role_type','NPC','演员','success',20),
('task_role_type','CONTROL','场控','info',30),
('task_role_type','MAKEUP','妆造','warning',40),

('difficulty','A','A-核心高难度','danger',10),
('difficulty','B','B-常规','primary',20),
('difficulty','C','C-氛围/群演','info',30),

('employment_type','FULL','全职','primary',10),
('employment_type','PART','兼职','info',20),

('theme_type','SCRIPT','剧本杀','primary',10),
('theme_type','ESCAPE','剧情密室','success',20),
('theme_type','NPC_HALL','NPC互动馆','warning',30),

('filing_status','NOT_FILED','未备案','info',10),
('filing_status','PENDING','备案中','warning',20),
('filing_status','FILED','已备案','success',30),

('deposit_type','RATE','按比例','primary',10),
('deposit_type','FIXED','固定金额','info',20),

('member_status','ACTIVE','启用','success',10),
('member_status','DISABLED','停用','info',20),

('cancel_by','PLAYER','玩家取消','info',10),
('cancel_by','SHOP','门店取消','warning',20),
('cancel_by','SYSTEM','系统取消','danger',30);

-- =============================================================================
-- 十三、账号权限基线（在 MySQL 内按最小权限原则建应用账号；密码由 DBA 线下设定）
-- =============================================================================
-- 说明：以下语句需要高权限账号执行，应用账号密码不入库文件，执行时替换 <PASSWORD>。
-- CREATE USER 'sh_app'@'10.%' IDENTIFIED BY '<PASSWORD>';
-- GRANT SELECT, INSERT, UPDATE ON storyhouse.* TO 'sh_app'@'10.%';
-- GRANT DELETE ON storyhouse.idempotency_record TO 'sh_app'@'10.%';
-- GRANT DELETE ON storyhouse.order_participant TO 'sh_app'@'10.%';
-- -- 审计表只允许追加，禁止改删
-- REVOKE UPDATE, DELETE ON storyhouse.audit_log FROM 'sh_app'@'10.%';
-- -- 报表只读账号
-- CREATE USER 'sh_ro'@'10.%' IDENTIFIED BY '<PASSWORD>';
-- GRANT SELECT ON storyhouse.* TO 'sh_ro'@'10.%';
-- FLUSH PRIVILEGES;
