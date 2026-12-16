-- =============================================================================
-- B2-1 员工自助：回滚脚本（严格倒序，与 migration-b2-1-staff.sql 对应）
-- 警告：
--   1. 已产生考勤/补卡数据时，删表前必须先 mysqldump 三张表归档，否则考勤不可恢复。
--   2. staff_leave 删列不可逆：先导出 id, review_note, cancelled_by, cancelled_at,
--      conflict_task_ids, attachment_url。
--   3. 权限回收按 code 精确删，不得 DELETE 全表（会误删 SHOP_OWNER 授权）。
-- =============================================================================

SET NAMES utf8mb4;

-- R7 权限回收
DELETE FROM `sys_role_permission`
 WHERE `role_code`='STAFF'
   AND `permission_code` IN ('staff.self.attendance','staff.self.leave','staff.income.self');
DELETE FROM `sys_role_permission`
 WHERE `role_code` IN ('SHOP_MANAGER','SHOP_OWNER')
   AND `permission_code` IN ('staff.attendance.approve','staff.leave.approve','staff.attendance.site_manage');
DELETE FROM `sys_permission` WHERE `code` IN (
  'staff.self.attendance','staff.self.leave','staff.income.self',
  'staff.attendance.approve','staff.leave.approve','staff.attendance.site_manage');
DELETE FROM `sys_role` WHERE `code`='STAFF';

-- R6 视图
DROP VIEW IF EXISTS `v_staff_income`;

-- R5 staff_wechat_bind 补列
DROP PROCEDURE IF EXISTS `sp_b2_1_drop_column`;
DELIMITER $$
CREATE PROCEDURE `sp_b2_1_drop_column`(IN p_table VARCHAR(64), IN p_column VARCHAR(64))
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b21_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP COLUMN `', p_column, '`');
    PREPARE b21_stmt FROM @b21_ddl;
    EXECUTE b21_stmt;
    DEALLOCATE PREPARE b21_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_b2_1_drop_column('staff_wechat_bind','operator');
CALL sp_b2_1_drop_column('staff_wechat_bind','bind_source');
CALL sp_b2_1_drop_column('staff_wechat_bind','shop_id');

-- R4 staff_leave 补列
CALL sp_b2_1_drop_column('staff_leave','attachment_url');
CALL sp_b2_1_drop_column('staff_leave','conflict_task_ids');
CALL sp_b2_1_drop_column('staff_leave','cancelled_at');
CALL sp_b2_1_drop_column('staff_leave','cancelled_by');
CALL sp_b2_1_drop_column('staff_leave','review_note');

DROP PROCEDURE IF EXISTS `sp_b2_1_drop_column`;

-- R3/R2/R1 删表（先子后父）
DROP TABLE IF EXISTS `staff_makeup_request`;
DROP TABLE IF EXISTS `staff_attendance`;
DROP TABLE IF EXISTS `shop_attendance_site`;
