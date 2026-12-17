-- =============================================================================
-- NPC 工作台 P0 回滚：与 migration-npc-p0.sql 成对（严格倒序）
-- 警告：
--   1. task_time_log / staff_shift_request 删除不可逆：先 mysqldump 两张表归档。
--   2. task 的新增列（call_time/fee_*）删除不可逆：先导出
--      id, call_time, makeup_min, release_at, costume_note, fee_base, fee_makeup, fee_wait, fee_transport。
--   3. 权限回收按 code 精确删，不得 DELETE 全表（会误删 SHOP_OWNER 其他授权）。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- =============================================================================
-- R6 权限回收
-- =============================================================================

START TRANSACTION;

DELETE FROM `sys_role_permission`
 WHERE `role_code` IN ('SHOP_MANAGER','SHOP_OWNER')
   AND `permission_code` = 'staff.shift.approve';

DELETE FROM `sys_permission` WHERE `code` = 'staff.shift.approve';

COMMIT;

-- =============================================================================
-- R5/R4 删表（先子后父）
-- =============================================================================

DROP TABLE IF EXISTS `staff_shift_request`;
DROP TABLE IF EXISTS `task_time_log`;

-- =============================================================================
-- R3 shop_rule_config 补列
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_npcp0_drop_column`;

DELIMITER $$
CREATE PROCEDURE `sp_npcp0_drop_column`(IN p_table VARCHAR(64), IN p_column VARCHAR(64))
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @npcp0_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP COLUMN `', p_column, '`');
    PREPARE npcp0_stmt FROM @npcp0_ddl;
    EXECUTE npcp0_stmt;
    DEALLOCATE PREPARE npcp0_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_npcp0_drop_column('shop_rule_config','standby_rate');

-- =============================================================================
-- R2 task 索引与补列
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_npcp0_drop_index`;

DELIMITER $$
CREATE PROCEDURE `sp_npcp0_drop_index`(IN p_table VARCHAR(64), IN p_index VARCHAR(64))
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SET @npcp0_idx = CONCAT('ALTER TABLE `', p_table, '` DROP INDEX `', p_index, '`');
    PREPARE npcp0_stmt FROM @npcp0_idx;
    EXECUTE npcp0_stmt;
    DEALLOCATE PREPARE npcp0_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_npcp0_drop_index('task','idx_task_shop_call');
CALL sp_npcp0_drop_index('task','idx_task_staff_call');

CALL sp_npcp0_drop_column('task','fee_transport');
CALL sp_npcp0_drop_column('task','fee_wait');
CALL sp_npcp0_drop_column('task','fee_makeup');
CALL sp_npcp0_drop_column('task','fee_base');
CALL sp_npcp0_drop_column('task','costume_note');
CALL sp_npcp0_drop_column('task','release_at');
CALL sp_npcp0_drop_column('task','makeup_min');
CALL sp_npcp0_drop_column('task','call_time');

DROP PROCEDURE IF EXISTS `sp_npcp0_drop_index`;
DROP PROCEDURE IF EXISTS `sp_npcp0_drop_column`;
