-- =============================================================================
-- npc-gap e2e 专用最小测试库（仅测试环境）
-- 用途：仓库不带生产 schema，本文件只建 npc-gap e2e 需要的表，列与后端 SQL 对齐。
-- 用法（MySQL 8）：
--   mysql -uroot -e "DROP DATABASE IF EXISTS storyhouse_test; CREATE DATABASE storyhouse_test DEFAULT CHARSET utf8mb4"
--   mysql -uroot storyhouse_test < apps/api/test/sql/npc-gap-schema.sql
--   mysql -uroot storyhouse_test < db-v2/migration-npc-gap.sql
--   mysql -uroot storyhouse_test < apps/api/test/sql/npc-gap-data.sql
-- 然后：
--   DB_DATABASE=storyhouse_test DB_PORT=3306 DB_USERNAME=sh_app DB_PASSWORD=... \
--   DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=... \
--   npx jest --config apps/api/test/jest-e2e.json --runInBand npc-gap
-- 说明：应用账号 sh_app 只需要 SELECT/INSERT/UPDATE（无 DELETE），清理走 DB_ADMIN_* 账号。
-- =============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS `sys_role_permission`;
DROP TABLE IF EXISTS `sys_permission`;
DROP TABLE IF EXISTS `shop_member`;
DROP TABLE IF EXISTS `user_account`;
DROP TABLE IF EXISTS `audit_log`;
DROP TABLE IF EXISTS `notification_record`;
DROP TABLE IF EXISTS `staff_leave`;
DROP TABLE IF EXISTS `staff_skill`;
DROP TABLE IF EXISTS `task`;
DROP TABLE IF EXISTS `slot_role_requirement`;
DROP TABLE IF EXISTS `slot`;
DROP TABLE IF EXISTS `room`;
DROP TABLE IF EXISTS `theme`;
DROP TABLE IF EXISTS `staff`;
DROP TABLE IF EXISTS `shop`;

CREATE TABLE `sys_permission` (
  `code` VARCHAR(64) NOT NULL,
  `name` VARCHAR(64) NOT NULL DEFAULT '',
  `module` VARCHAR(32) NOT NULL DEFAULT '',
  `sort_no` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `sys_role_permission` (
  `role_code` VARCHAR(32) NOT NULL,
  `permission_code` VARCHAR(64) NOT NULL,
  `access_level` VARCHAR(16) NOT NULL DEFAULT 'READ',
  PRIMARY KEY (`role_code`,`permission_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `shop` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(64) NOT NULL DEFAULT '',
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `theme` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id` BIGINT UNSIGNED NOT NULL DEFAULT 1,
  `name` VARCHAR(64) NOT NULL DEFAULT '',
  `status` VARCHAR(16) NOT NULL DEFAULT 'ON_SALE',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `room` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id` BIGINT UNSIGNED NOT NULL DEFAULT 1,
  `name` VARCHAR(64) NOT NULL DEFAULT '',
  `status` VARCHAR(16) NOT NULL DEFAULT 'AVAILABLE',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `slot` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id` BIGINT UNSIGNED NOT NULL,
  `theme_id` BIGINT UNSIGNED NOT NULL,
  `room_id` BIGINT UNSIGNED NOT NULL,
  `start_at` DATETIME NOT NULL,
  `end_at` DATETIME NOT NULL,
  `duration_min` INT NOT NULL DEFAULT 150,
  `buffer_min` INT NOT NULL DEFAULT 30,
  `buffer_end_at` DATETIME NULL,
  `sale_mode` VARCHAR(16) NOT NULL DEFAULT 'MIXED',
  `min_players` INT NOT NULL DEFAULT 4,
  `max_players` INT NOT NULL DEFAULT 8,
  `package_price` INT NOT NULL DEFAULT 0,
  `seat_price` INT NOT NULL DEFAULT 0,
  `deposit_type` VARCHAR(16) NOT NULL DEFAULT 'FIXED',
  `deposit_value` INT NOT NULL DEFAULT 0,
  `group_deadline` DATETIME NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'PUBLISHED',
  `source` VARCHAR(16) NOT NULL DEFAULT 'SELF',
  `note` VARCHAR(200) NULL,
  `published_at` DATETIME NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `slot_role_requirement` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `slot_id` BIGINT UNSIGNED NOT NULL,
  `role_type` VARCHAR(16) NOT NULL,
  `role_count` INT UNSIGNED NOT NULL DEFAULT 1,
  `difficulty` VARCHAR(4) NOT NULL DEFAULT 'B',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `staff` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NULL,
  `home_shop_id` BIGINT UNSIGNED NOT NULL,
  `name` VARCHAR(64) NOT NULL DEFAULT '',
  `phone` VARCHAR(20) NULL,
  `employment_type` VARCHAR(16) NOT NULL DEFAULT 'PART',
  `per_show_fee` INT UNSIGNED NOT NULL DEFAULT 0,
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `note` VARCHAR(200) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `staff_skill` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `staff_id` BIGINT UNSIGNED NOT NULL,
  `theme_id` BIGINT UNSIGNED NULL,
  `role_type` VARCHAR(16) NOT NULL,
  `difficulty` VARCHAR(4) NOT NULL DEFAULT 'B',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `staff_leave` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `staff_id` BIGINT UNSIGNED NOT NULL,
  `start_at` DATETIME NOT NULL,
  `end_at` DATETIME NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  `reason` VARCHAR(200) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `task` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id` BIGINT UNSIGNED NOT NULL,
  `slot_id` BIGINT UNSIGNED NOT NULL,
  `staff_id` BIGINT UNSIGNED NOT NULL,
  `role_type` VARCHAR(16) NOT NULL,
  `character_name` VARCHAR(64) NULL,
  `difficulty` VARCHAR(4) NOT NULL DEFAULT 'B',
  `fee_type` VARCHAR(16) NOT NULL DEFAULT 'PER_SHOW',
  `fee_amount` INT UNSIGNED NOT NULL DEFAULT 0,
  `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  `conflict_hold` VARCHAR(16) NOT NULL DEFAULT 'NONE',
  `hold_by_staff_id` BIGINT UNSIGNED NULL,
  `assigned_by` BIGINT UNSIGNED NOT NULL,
  `assigned_at` DATETIME NULL,
  `confirm_at` DATETIME NULL,
  `checkin_at` DATETIME NULL,
  `release_at` DATETIME NULL,
  `call_time` DATETIME NULL,
  `note` VARCHAR(200) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `notification_record` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `scene_code` VARCHAR(16) NOT NULL DEFAULT '',
  `channel` VARCHAR(16) NOT NULL DEFAULT 'IN_APP',
  `provider` VARCHAR(16) NOT NULL DEFAULT 'MOCK',
  `audience` VARCHAR(16) NOT NULL DEFAULT 'PLAYER',
  `receiver_type` VARCHAR(16) NOT NULL DEFAULT 'PLAYER',
  `receiver_id` BIGINT UNSIGNED NULL,
  `receiver_name` VARCHAR(64) NULL,
  `phone_masked` VARCHAR(20) NULL,
  `shop_id` BIGINT UNSIGNED NULL,
  `order_id` BIGINT UNSIGNED NULL,
  `slot_id` BIGINT UNSIGNED NULL,
  `task_id` BIGINT UNSIGNED NULL,
  `biz_key` VARCHAR(64) NULL,
  `dedup_key` VARCHAR(128) NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  `fail_code` VARCHAR(32) NULL,
  `sent_at` DATETIME NULL,
  `payload` JSON NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dedup_key` (`dedup_key`),
  KEY `idx_scene_slot` (`scene_code`,`slot_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `audit_log` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id` BIGINT UNSIGNED NULL,
  `actor_id` BIGINT UNSIGNED NULL,
  `actor_role` VARCHAR(32) NULL,
  `app_source` VARCHAR(16) NOT NULL DEFAULT 'STORE',
  `action` VARCHAR(48) NOT NULL,
  `object_type` VARCHAR(32) NOT NULL,
  `object_id` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `reason` VARCHAR(200) NULL,
  `before_data` JSON NULL,
  `after_data` JSON NULL,
  `ip` VARCHAR(45) NULL,
  `trace_id` VARCHAR(64) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_audit_object` (`object_type`,`object_id`),
  KEY `idx_audit_action` (`action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `user_account` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `phone` VARCHAR(20) NULL,
  `nickname` VARCHAR(64) NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `shop_member` (
  `shop_id` BIGINT UNSIGNED NOT NULL,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `role_code` VARCHAR(32) NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  PRIMARY KEY (`shop_id`,`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SET FOREIGN_KEY_CHECKS = 1;
