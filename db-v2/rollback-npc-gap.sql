-- =============================================================================
-- 门店 NPC 缺口最小闭环回滚：与 migration-npc-gap.sql 成对（严格倒序）
-- 规格：deepening/b2.6-phase2-b2.7-spec.md §4.2（v1.2）
-- 警告：
--   1. gap_invite / staff_credit_log / staff_credit 删除不可逆：
--      先 mysqldump 三张表归档（尤其是 staff_credit.score 与邀请响应/冷却记录）。
--   2. task.is_substitute / gap_source / attendance_status 删除不可逆：先导出
--      id, is_substitute, gap_source, attendance_status，便于重放后恢复。
--   3. 权限回收按 code 精确删，不得 DELETE 全表（会误删其他授权）。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- =============================================================================
-- R6 权限回收
-- =============================================================================

START TRANSACTION;

DELETE FROM `sys_role_permission`
 WHERE `role_code` IN ('SHOP_MANAGER','SHOP_OWNER','FRONT_DESK')
   AND `permission_code` IN ('staff.gap.view','staff.gap.invite','staff.attendance.record');

DELETE FROM `sys_permission`
 WHERE `code` IN ('staff.gap.view','staff.gap.invite','staff.attendance.record');

COMMIT;

-- =============================================================================
-- R5/R4/R3 删表（先子后父）
-- =============================================================================

DROP TABLE IF EXISTS `gap_invite`;
DROP TABLE IF EXISTS `staff_credit_log`;
DROP TABLE IF EXISTS `staff_credit`;

-- =============================================================================
-- R2/R1 task 索引与补列
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_npcgap_drop_column`;

DELIMITER $$
CREATE PROCEDURE `sp_npcgap_drop_column`(IN p_table VARCHAR(64), IN p_column VARCHAR(64))
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @npcgap_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP COLUMN `', p_column, '`');
    PREPARE npcgap_stmt FROM @npcgap_ddl;
    EXECUTE npcgap_stmt;
    DEALLOCATE PREPARE npcgap_stmt;
  END IF;
END$$
DELIMITER ;

DROP PROCEDURE IF EXISTS `sp_npcgap_drop_index`;

DELIMITER $$
CREATE PROCEDURE `sp_npcgap_drop_index`(IN p_table VARCHAR(64), IN p_index VARCHAR(64))
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SET @npcgap_idx = CONCAT('ALTER TABLE `', p_table, '` DROP INDEX `', p_index, '`');
    PREPARE npcgap_stmt FROM @npcgap_idx;
    EXECUTE npcgap_stmt;
    DEALLOCATE PREPARE npcgap_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_npcgap_drop_index('task','idx_task_attendance');
CALL sp_npcgap_drop_index('task','idx_task_slot_substitute');

CALL sp_npcgap_drop_column('task','attendance_status');
CALL sp_npcgap_drop_column('task','gap_source');
CALL sp_npcgap_drop_column('task','is_substitute');

DROP PROCEDURE IF EXISTS `sp_npcgap_drop_index`;
DROP PROCEDURE IF EXISTS `sp_npcgap_drop_column`;
