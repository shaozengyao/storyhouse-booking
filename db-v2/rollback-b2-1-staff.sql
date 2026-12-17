-- =============================================================================
-- B2-1 员工自助：回滚脚本（严格倒序，与 migration-b2-1-staff.sql 对应）
-- 警告：
--   1. 已产生考勤/补卡数据时，删表前必须先 mysqldump 三张表归档，否则考勤不可恢复。
--   2. staff_leave 删列不可逆：先导出 id, review_note, cancelled_by, cancelled_at,
--      conflict_task_ids, attachment_url。
--   3. 权限回收按 code 精确删，不得 DELETE 全表（会误删 SHOP_OWNER 授权）。
--   4. 前置守卫：仍存在 role_code='STAFF' 的门店成员时直接中止（shop_member.fk_member_role
--      外键会 1451），此时不做任何变更；请先把成员改为其他角色或删除成员再回滚。
-- =============================================================================

SET NAMES utf8mb4;

-- =============================================================================
-- R0 前置守卫：在任何变更之前检查，失败即中止，保证不出现"半回滚"
-- =============================================================================
DROP PROCEDURE IF EXISTS `sp_b2_1_rollback_guard`;

DELIMITER $$
CREATE PROCEDURE `sp_b2_1_rollback_guard`()
BEGIN
  DECLARE v_members INT DEFAULT 0;
  DECLARE v_ops_ref INT DEFAULT 0;
  DECLARE v_msg TEXT DEFAULT NULL;
  DECLARE v_has_ops INT DEFAULT 0;

  SELECT COUNT(*) INTO v_members FROM `shop_member` WHERE `role_code` = 'STAFF';
  IF v_members > 0 THEN
    SET v_msg = CONCAT('B2-1 回滚中止（未做任何变更）：shop_member 仍有 ', v_members,
                       ' 条 STAFF 成员，请先改为其他角色或删除成员后再回滚');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  -- 运营侧若已引用本次新增的权限点，删除 sys_permission 会触发 1451；同样提前拦下
  SELECT COUNT(*) INTO v_has_ops FROM information_schema.tables
   WHERE table_schema = DATABASE() AND table_name = 'ops_role_permission';
  IF v_has_ops > 0 THEN
    SELECT COUNT(*) INTO v_ops_ref FROM `ops_role_permission`
     WHERE `permission_code` IN ('staff.self.attendance','staff.self.leave','staff.income.self',
                                  'staff.attendance.approve','staff.leave.approve','staff.attendance.site_manage');
    IF v_ops_ref > 0 THEN
      SET v_msg = CONCAT('B2-1 回滚中止（未做任何变更）：ops_role_permission 仍引用 ', v_ops_ref,
                         ' 条 B2-1 权限点，请先清理后再回滚');
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
    END IF;
  END IF;
END$$
DELIMITER ;

CALL sp_b2_1_rollback_guard();
DROP PROCEDURE IF EXISTS `sp_b2_1_rollback_guard`;

-- =============================================================================
-- R7 权限回收（先角色后权限；同一事务，任一步失败整体回滚，不留半套权限）
-- =============================================================================
START TRANSACTION;

DELETE FROM `sys_role_permission`
 WHERE `role_code`='STAFF'
   AND `permission_code` IN ('staff.self.attendance','staff.self.leave','staff.income.self');
DELETE FROM `sys_role_permission`
 WHERE `role_code` IN ('SHOP_MANAGER','SHOP_OWNER')
   AND `permission_code` IN ('staff.attendance.approve','staff.leave.approve','staff.attendance.site_manage');
-- 先删角色：角色被 shop_member 引用时会在守卫外失败，此时权限点尚未删除
DELETE FROM `sys_role` WHERE `code`='STAFF';
DELETE FROM `sys_permission` WHERE `code` IN (
  'staff.self.attendance','staff.self.leave','staff.income.self',
  'staff.attendance.approve','staff.leave.approve','staff.attendance.site_manage');

COMMIT;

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
