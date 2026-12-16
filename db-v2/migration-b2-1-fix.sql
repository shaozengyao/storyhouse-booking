-- =============================================================================
-- B2-1 验收修复：冲突挂起子态 / 缺下班卡 / 唯一店长请假平台工单
-- 依据：review/b2-1-acceptance.md（P1-01/03/04）、review/b2-1-employee-spec.md §4.2
-- 说明：
--   1. 本文件是 db-v2/migration.sql + migration-b2-1-staff.sql 的增量补丁，可重复执行。
--   2. 只加列/扩枚举，不改主状态机：冲突挂起是 OPEN 上的子态（conflict_hold）。
--   3. 与 rollback-b2-1-fix.sql 成对，支持「回滚 → 重放」往返。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- =============================================================================
-- 1. task：冲突挂起子态（不新增主状态，仍为 OPEN）
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b21f_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b21f_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b21f_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE b21f_stmt FROM @b21f_ddl;
    EXECUTE b21f_stmt;
    DEALLOCATE PREPARE b21f_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_b21f_add_column('task','conflict_hold',
  "ENUM('NONE','PENDING','RELEASED') NOT NULL DEFAULT 'NONE' COMMENT '冲突挂起子态：NONE/PENDING(待店长确认)/RELEASED(释放)' AFTER `substitute_for_task_id`");
CALL sp_b21f_add_column('task','hold_by_staff_id',
  "BIGINT UNSIGNED NULL COMMENT '发起冲突接单的员工（占位人，非承接人）' AFTER `conflict_hold`");
CALL sp_b21f_add_column('task','conflict_with_task_id',
  "BIGINT UNSIGNED NULL COMMENT '冲突的那条任务（同员工同段已 ACCEPTED）' AFTER `hold_by_staff_id`");
CALL sp_b21f_add_column('task','hold_at',
  "DATETIME NULL COMMENT '挂起时间' AFTER `conflict_with_task_id`");
CALL sp_b21f_add_column('task','hold_expires_at',
  "DATETIME NULL COMMENT '挂起到期：开场前 60 分钟（slot.start_at - 60min）' AFTER `hold_at`");

DROP PROCEDURE IF EXISTS `sp_b21f_add_column`;

DROP PROCEDURE IF EXISTS `sp_b21f_add_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b21f_add_index`(
  IN p_table VARCHAR(64),
  IN p_index VARCHAR(64),
  IN p_columns VARCHAR(200)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SET @b21f_idx = CONCAT('ALTER TABLE `', p_table, '` ADD INDEX `', p_index, '` (', p_columns, ')');
    PREPARE b21f_stmt FROM @b21f_idx;
    EXECUTE b21f_stmt;
    DEALLOCATE PREPARE b21f_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_b21f_add_index('task','idx_task_conflict_hold','`conflict_hold`,`hold_expires_at`');
CALL sp_b21f_add_index('task','idx_task_hold_staff','`hold_by_staff_id`,`conflict_hold`');

DROP PROCEDURE IF EXISTS `sp_b21f_add_index`;

-- =============================================================================
-- 2. staff_attendance.status 扩 MISSING_OUT（缺下班卡，由日结写入）
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b21f_ensure_enum`;

DELIMITER $$
CREATE PROCEDURE `sp_b21f_ensure_enum`(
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
  IF v_type IS NOT NULL AND LOCATE(CONCAT('''', p_value, ''''), v_type) = 0 THEN
    SET @b21f_enum = CONCAT('ALTER TABLE `', p_table, '` MODIFY COLUMN `', p_column, '` ', p_definition);
    PREPARE b21f_stmt FROM @b21f_enum;
    EXECUTE b21f_stmt;
    DEALLOCATE PREPARE b21f_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_b21f_ensure_enum('staff_attendance','status','MISSING_OUT',
  "ENUM('VALID','PENDING','REJECTED','REVOKED','MISSING_OUT') NOT NULL DEFAULT 'VALID' COMMENT '缺下班卡由日结置 MISSING_OUT，补卡通过后回 VALID'");

-- =============================================================================
-- 3. staff_leave：平台工单号（唯一店长本人请假的出口）
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b21f_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b21f_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b21f_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE b21f_stmt FROM @b21f_ddl;
    EXECUTE b21f_stmt;
    DEALLOCATE PREPARE b21f_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_b21f_add_column('staff_leave','platform_ticket_no',
  "VARCHAR(24) NULL COMMENT '唯一店长本人请假生成的平台工单号（ops_ticket.ticket_no）' AFTER `review_note`");

DROP PROCEDURE IF EXISTS `sp_b21f_add_column`;

-- 请假类型扩「调休」（UI S-04 四类：事假/病假/调休/其他）
CALL sp_b21f_ensure_enum('staff_leave','reason_type','COMPENSATORY',
  "ENUM('SICK','PERSONAL','COMPENSATORY','OTHER') NOT NULL DEFAULT 'PERSONAL'");

CALL sp_b21f_ensure_enum('ops_ticket','type','LEAVE_PLATFORM_CONFIRM',
  "ENUM('REFUND_FAIL','SUPPORT','INSPECTION','CONSISTENCY','THEME_REVIEW','LEAVE_PLATFORM_CONFIRM') NOT NULL");

DROP PROCEDURE IF EXISTS `sp_b21f_ensure_enum`;
