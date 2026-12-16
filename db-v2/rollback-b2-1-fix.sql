-- =============================================================================
-- B2-1 验收修复 回滚：与 migration-b2-1-fix.sql 成对
-- 目标：回到 migration-b2-1-staff.sql 执行后的结构（无 conflict_hold、无 MISSING_OUT、
--       无 platform_ticket_no、ops_ticket.type 无 LEAVE_PLATFORM_CONFIRM）
-- 说明：可重复执行；枚举回退前先归一化存量数据，避免截断报错。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- =============================================================================
-- 1. 枚举回退前先归一化数据
-- =============================================================================

UPDATE `staff_attendance` SET `status` = 'VALID' WHERE `status` = 'MISSING_OUT';
UPDATE `ops_ticket` SET `type` = 'SUPPORT' WHERE `type` = 'LEAVE_PLATFORM_CONFIRM';
UPDATE `staff_leave` SET `reason_type` = 'OTHER' WHERE `reason_type` = 'COMPENSATORY';

-- =============================================================================
-- 2. 枚举回退
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b21f_drop_enum`;

DELIMITER $$
CREATE PROCEDURE `sp_b21f_drop_enum`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_value VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  DECLARE v_type LONGTEXT;
  SELECT column_type INTO v_type
    FROM information_schema.columns
   WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
   LIMIT 1;
  IF v_type IS NOT NULL AND LOCATE(CONCAT('''', p_value, ''''), v_type) > 0 THEN
    SET @b21f_enum = CONCAT('ALTER TABLE `', p_table, '` MODIFY COLUMN `', p_column, '` ', p_definition);
    PREPARE b21f_stmt FROM @b21f_enum;
    EXECUTE b21f_stmt;
    DEALLOCATE PREPARE b21f_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_b21f_drop_enum('staff_attendance','status','MISSING_OUT',
  "ENUM('VALID','PENDING','REJECTED','REVOKED') NOT NULL DEFAULT 'VALID'");

CALL sp_b21f_drop_enum('ops_ticket','type','LEAVE_PLATFORM_CONFIRM',
  "ENUM('REFUND_FAIL','SUPPORT','INSPECTION','CONSISTENCY','THEME_REVIEW') NOT NULL");

CALL sp_b21f_drop_enum('staff_leave','reason_type','COMPENSATORY',
  "ENUM('SICK','PERSONAL','OTHER') NOT NULL DEFAULT 'PERSONAL'");

DROP PROCEDURE IF EXISTS `sp_b21f_drop_enum`;

-- =============================================================================
-- 3. 删列（先删引用到的索引）
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b21f_drop_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b21f_drop_index`(IN p_table VARCHAR(64), IN p_index VARCHAR(64))
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SET @b21f_idx = CONCAT('ALTER TABLE `', p_table, '` DROP INDEX `', p_index, '`');
    PREPARE b21f_stmt FROM @b21f_idx;
    EXECUTE b21f_stmt;
    DEALLOCATE PREPARE b21f_stmt;
  END IF;
END$$
DELIMITER ;

DROP PROCEDURE IF EXISTS `sp_b21f_drop_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b21f_drop_column`(IN p_table VARCHAR(64), IN p_column VARCHAR(64))
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b21f_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP COLUMN `', p_column, '`');
    PREPARE b21f_stmt FROM @b21f_ddl;
    EXECUTE b21f_stmt;
    DEALLOCATE PREPARE b21f_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_b21f_drop_index('task','idx_task_conflict_hold');
CALL sp_b21f_drop_index('task','idx_task_hold_staff');

CALL sp_b21f_drop_column('task','hold_expires_at');
CALL sp_b21f_drop_column('task','hold_at');
CALL sp_b21f_drop_column('task','conflict_with_task_id');
CALL sp_b21f_drop_column('task','hold_by_staff_id');
CALL sp_b21f_drop_column('task','conflict_hold');
CALL sp_b21f_drop_column('staff_leave','platform_ticket_no');

DROP PROCEDURE IF EXISTS `sp_b21f_drop_index`;
DROP PROCEDURE IF EXISTS `sp_b21f_drop_column`;
