-- =============================================================================
-- storyhouse-booking V2.0 数据库增量迁移（down / 回滚）
-- 目标库：MySQL 8.0.36+
--
-- ！！！危险：本脚本会删除 V2 新增表、字段与索引，并丢失 V2 业务数据 ！！！
-- 适用场景：
--   1. 迁移后、V2 开始写入前的验证失败回滚；
--   2. 预发环境重建。
-- 不适用：
--   1. 已有小程序订单（channel=MINI）——脚本会主动报错中止；
--   2. 已有 AI 生成物/分享/通知等 V2 数据——执行前必须备份，且数据只前滚不回滚（PRD 13.5）。
--
-- 执行：mysql -h <host> -P <port> -u <dba> -p < rollback.sql
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';
USE `storyhouse`;

-- -----------------------------------------------------------------------------
-- §0 前置守卫：存在 V2 资金数据时禁止回滚
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_v2_down_guard`;
DELIMITER $$
CREATE PROCEDURE `sp_v2_down_guard`()
BEGIN
  IF (SELECT COUNT(*) FROM `booking_order` WHERE `channel` = 'MINI') > 0 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = '存在 channel=MINI 的订单，禁止回滚 schema：数据只前滚不回滚';
  END IF;
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'refund_record' AND COLUMN_NAME = 'ticket_id') > 0 THEN
    SET @v2_ticket_cnt = (SELECT COUNT(*) FROM `refund_record` WHERE `ticket_id` IS NOT NULL);
    IF @v2_ticket_cnt > 0 THEN
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = '存在关联运营工单的退款记录，禁止回滚 schema';
    END IF;
  END IF;
END$$
DELIMITER ;
CALL `sp_v2_down_guard`();
DROP PROCEDURE IF EXISTS `sp_v2_down_guard`;

-- -----------------------------------------------------------------------------
-- §1 回滚工具过程
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_v2_drop_fk`;
DROP PROCEDURE IF EXISTS `sp_v2_drop_index`;
DROP PROCEDURE IF EXISTS `sp_v2_drop_column`;
DROP PROCEDURE IF EXISTS `sp_v2_drop_check`;

DELIMITER $$
CREATE PROCEDURE `sp_v2_drop_fk`(IN p_table VARCHAR(64), IN p_fk VARCHAR(64))
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = p_table
         AND CONSTRAINT_NAME = p_fk AND CONSTRAINT_TYPE = 'FOREIGN KEY') > 0 THEN
    SET @v2_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP FOREIGN KEY `', p_fk, '`');
    PREPARE v2_stmt FROM @v2_ddl; EXECUTE v2_stmt; DEALLOCATE PREPARE v2_stmt;
  END IF;
END$$

CREATE PROCEDURE `sp_v2_drop_index`(IN p_table VARCHAR(64), IN p_index VARCHAR(64))
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND INDEX_NAME = p_index) > 0 THEN
    SET @v2_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP INDEX `', p_index, '`');
    PREPARE v2_stmt FROM @v2_ddl; EXECUTE v2_stmt; DEALLOCATE PREPARE v2_stmt;
  END IF;
END$$

CREATE PROCEDURE `sp_v2_drop_column`(IN p_table VARCHAR(64), IN p_column VARCHAR(64))
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND COLUMN_NAME = p_column) > 0 THEN
    SET @v2_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP COLUMN `', p_column, '`');
    PREPARE v2_stmt FROM @v2_ddl; EXECUTE v2_stmt; DEALLOCATE PREPARE v2_stmt;
  END IF;
END$$

CREATE PROCEDURE `sp_v2_drop_check`(IN p_table VARCHAR(64), IN p_check VARCHAR(64))
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = p_table
         AND CONSTRAINT_NAME = p_check AND CONSTRAINT_TYPE = 'CHECK') > 0 THEN
    SET @v2_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP CHECK `', p_check, '`');
    PREPARE v2_stmt FROM @v2_ddl; EXECUTE v2_stmt; DEALLOCATE PREPARE v2_stmt;
  END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- §2 撤销 V1 表增量（先外键、再索引、再字段）
-- -----------------------------------------------------------------------------

-- 2.1 booking_order
CALL sp_v2_drop_fk('booking_order','fk_order_wx_user');
CALL sp_v2_drop_index('booking_order','idx_order_reschedule_expire');
CALL sp_v2_drop_index('booking_order','idx_order_qr_code');
CALL sp_v2_drop_index('booking_order','idx_order_share_link');
CALL sp_v2_drop_index('booking_order','idx_order_phone_last4');
CALL sp_v2_drop_index('booking_order','idx_order_wx_user_created');
CALL sp_v2_drop_index('booking_order','idx_order_shop_status_created');
CALL sp_v2_drop_column('booking_order','last_rescheduled_at');
CALL sp_v2_drop_column('booking_order','reschedule_diff_fen');
CALL sp_v2_drop_column('booking_order','reschedule_expire_at');
CALL sp_v2_drop_column('booking_order','reschedule_pending_slot_id');
CALL sp_v2_drop_column('booking_order','campaign_code');
CALL sp_v2_drop_column('booking_order','qr_code_id');
CALL sp_v2_drop_column('booking_order','share_link_id');
CALL sp_v2_drop_column('booking_order','source_channel');
CALL sp_v2_drop_column('booking_order','wx_user_id');
CALL sp_v2_drop_column('booking_order','contact_phone_last4');
ALTER TABLE `booking_order`
  MODIFY COLUMN `channel` ENUM('SELF','MEITUAN','DOUYIN','OFFLINE')
  NOT NULL DEFAULT 'SELF' COMMENT '场次来源渠道';

-- 2.2 slot
CALL sp_v2_drop_fk('slot','fk_slot_theme_version');
CALL sp_v2_drop_index('slot','idx_slot_theme_version');
CALL sp_v2_drop_index('slot','idx_slot_mini');
CALL sp_v2_drop_column('slot','theme_version_id');
CALL sp_v2_drop_column('slot','mini_visible');

-- 2.3 theme
CALL sp_v2_drop_index('theme','idx_theme_review');
CALL sp_v2_drop_column('theme','license_note');
CALL sp_v2_drop_column('theme','license_declared_at');
CALL sp_v2_drop_column('theme','license_declared');
CALL sp_v2_drop_column('theme','ai_enabled');
CALL sp_v2_drop_column('theme','published_at');
CALL sp_v2_drop_column('theme','reviewed_at');
CALL sp_v2_drop_column('theme','review_status');
CALL sp_v2_drop_column('theme','selling_points');
CALL sp_v2_drop_column('theme','difficulty_level');
CALL sp_v2_drop_column('theme','horror_level');

-- 2.4 theme_asset
CALL sp_v2_drop_index('theme_asset','idx_asset_moderation');
CALL sp_v2_drop_column('theme_asset','moderation_status');
CALL sp_v2_drop_column('theme_asset','license_declared');
CALL sp_v2_drop_column('theme_asset','ai_usable');

-- 2.5 shop_rule_config
CALL sp_v2_drop_check('shop_rule_config','ck_ruleconfig_promo');
CALL sp_v2_drop_column('shop_rule_config','notify_marketing_daily_limit');
CALL sp_v2_drop_column('shop_rule_config','notify_max_per_order');
CALL sp_v2_drop_column('shop_rule_config','checkin_qr_ttl_minutes');
CALL sp_v2_drop_column('shop_rule_config','weekly_report_enabled');
CALL sp_v2_drop_column('shop_rule_config','group_release_gap');
CALL sp_v2_drop_column('shop_rule_config','promo_min_price_ratio');
CALL sp_v2_drop_column('shop_rule_config','daily_offer_enabled');

-- 2.6 shop
CALL sp_v2_drop_fk('shop','fk_shop_tenant');
CALL sp_v2_drop_index('shop','idx_shop_ops_status');
CALL sp_v2_drop_index('shop','idx_shop_tenant');
CALL sp_v2_drop_column('shop','suspended_reason');
CALL sp_v2_drop_column('shop','onboarded_at');
CALL sp_v2_drop_column('shop','ops_status');
CALL sp_v2_drop_column('shop','tenant_id');

-- 2.7 refund_record / task / audit_log
CALL sp_v2_drop_index('refund_record','idx_refund_ticket');
CALL sp_v2_drop_column('refund_record','ticket_id');
CALL sp_v2_drop_column('task','checkin_source');
CALL sp_v2_drop_column('task','checkin_by');
CALL sp_v2_drop_index('audit_log','idx_audit_time');
CALL sp_v2_drop_index('audit_log','idx_audit_app_time');
CALL sp_v2_drop_column('audit_log','app_source');

-- -----------------------------------------------------------------------------
-- §3 视图回滚
-- -----------------------------------------------------------------------------
DROP VIEW IF EXISTS `v_ai_cost_daily`;
DROP VIEW IF EXISTS `v_revenue_ledger`;
DROP VIEW IF EXISTS `v_order_attribution`;
DROP VIEW IF EXISTS `v_wx_user_masked`;

-- 恢复 V1 的 v_slot_occupancy（原列不变）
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
  SELECT `slot_id`, SUM(`seats`) AS `order_seats`, COUNT(*) AS `paid_order_count`
    FROM `booking_order`
   WHERE `status` NOT IN ('CANCELLED','REFUNDING','REFUNDED')
   GROUP BY `slot_id`
) o ON o.`slot_id` = s.`id`;

-- -----------------------------------------------------------------------------
-- §4 删除 V2 新增表（关闭外键检查，按依赖逆序）
-- -----------------------------------------------------------------------------
SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS `payment_reconcile_diff`;
DROP TABLE IF EXISTS `payment_reconcile`;
DROP TABLE IF EXISTS `track_event`;
DROP TABLE IF EXISTS `staff_wechat_bind`;
DROP TABLE IF EXISTS `staff_leave`;
DROP TABLE IF EXISTS `theme_version`;
DROP TABLE IF EXISTS `theme_review`;
DROP TABLE IF EXISTS `ai_quota`;
DROP TABLE IF EXISTS `ai_material_item`;
DROP TABLE IF EXISTS `ai_asset`;
DROP TABLE IF EXISTS `ai_request_log`;
DROP TABLE IF EXISTS `ai_prompt_version`;
DROP TABLE IF EXISTS `import_row`;
DROP TABLE IF EXISTS `import_batch`;
DROP TABLE IF EXISTS `shop_weekly_report`;
DROP TABLE IF EXISTS `slot_daily_offer`;
DROP TABLE IF EXISTS `checkin_record`;
DROP TABLE IF EXISTS `checkin_code`;
DROP TABLE IF EXISTS `order_change_log`;
DROP TABLE IF EXISTS `consistency_check`;
DROP TABLE IF EXISTS `ops_ticket_action`;
DROP TABLE IF EXISTS `ops_ticket`;
DROP TABLE IF EXISTS `shop_inspection_item`;
DROP TABLE IF EXISTS `shop_inspection`;
DROP TABLE IF EXISTS `notification_record`;
DROP TABLE IF EXISTS `notification_template`;
DROP TABLE IF EXISTS `share_visit`;
DROP TABLE IF EXISTS `share_link`;
DROP TABLE IF EXISTS `qr_code`;
DROP TABLE IF EXISTS `promo_banner`;
DROP TABLE IF EXISTS `shop_app_config`;
DROP TABLE IF EXISTS `user_consent`;
DROP TABLE IF EXISTS `subscribe_grant`;
DROP TABLE IF EXISTS `wx_user_contact`;
DROP TABLE IF EXISTS `wx_user_shop`;
DROP TABLE IF EXISTS `wx_user`;
DROP TABLE IF EXISTS `ops_role_permission`;
DROP TABLE IF EXISTS `ops_user`;
DROP TABLE IF EXISTS `ops_role`;
DROP TABLE IF EXISTS `tenant_plan`;
DROP TABLE IF EXISTS `tenant`;
DROP TABLE IF EXISTS `schema_migration`;

SET FOREIGN_KEY_CHECKS = 1;

-- -----------------------------------------------------------------------------
-- §5 清理 seed 数据（可选；确认无引用后再执行）
-- 注意：若已产生 shop_member 引用 SHOP_OWNER、或 notification_record 引用模板，
--       请保留对应行，避免破坏历史审计。
-- -----------------------------------------------------------------------------
-- DELETE FROM `ops_role_permission` WHERE `permission_code` LIKE 'ops.%';
-- DELETE FROM `sys_role_permission` WHERE `permission_code` IN
--   ('staff.manage','audit.view','slot.daily_offer','report.weekly','import.excel',
--    'theme.ai_generate','theme.submit_review','notify.template','ai.quota.manage');
-- DELETE FROM `sys_permission` WHERE `code` LIKE 'ops.%' OR `code` IN
--   ('staff.manage','audit.view','slot.daily_offer','report.weekly','import.excel',
--    'theme.ai_generate','theme.submit_review','notify.template','ai.quota.manage');
-- DELETE FROM `sys_role` WHERE `code` = 'SHOP_OWNER';
-- DELETE FROM `dict_item` WHERE `dict_code` IN
--   ('notify_channel','notify_status','notify_scene','audience','ticket_type','ticket_status','ticket_priority',
--    'ai_capability','ai_request_status','ai_asset_status','ai_risk_level','share_type','share_status',
--    'source_channel','review_status','ops_status','import_type','import_status','leave_status','consent_type',
--    'daily_offer_status','checkin_channel','checkin_result','inspection_result','inspection_item',
--    'weekly_push_status','reconcile_status','consistency_status','event_code');
-- DELETE FROM `dict_type` WHERE `code` IN ( ... 同上 ... );

-- -----------------------------------------------------------------------------
-- §6 清理过程
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_v2_drop_fk`;
DROP PROCEDURE IF EXISTS `sp_v2_drop_index`;
DROP PROCEDURE IF EXISTS `sp_v2_drop_column`;
DROP PROCEDURE IF EXISTS `sp_v2_drop_check`;

SELECT COUNT(*) AS base_tables_after_rollback
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE';
-- 期望：33（V1 基线）
