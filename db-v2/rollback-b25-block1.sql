-- =============================================================================
-- B2.5 块 ① 回滚：真实成交与退款底座
-- 顺序：守卫（存在 REQUESTED/REJECTED 时必须先归并）→ 删视图 → 删索引 → 删列 → 收枚举
-- 可重复执行：所有对象先查 information_schema，不存在则跳过。
-- 归并口径（手工执行，本脚本不代办数据迁移）：
--   UPDATE refund_record SET status='PENDING' WHERE status='REQUESTED';
--   UPDATE refund_record SET status='FAILED', fail_reason=CONCAT('驳回：', COALESCE(reject_reason,''))
--    WHERE status='REJECTED';
-- =============================================================================

SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 1. 守卫：ENUM 收窄会失败于新值行，先明确中终止
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b25b1_rollback_guard`;

DELIMITER $$
CREATE PROCEDURE `sp_b25b1_rollback_guard`()
BEGIN
  IF EXISTS (SELECT 1 FROM `refund_record` WHERE `status` IN ('REQUESTED','REJECTED')) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = '存在 REQUESTED/REJECTED 退款单：请先按脚本头部口径归并并留档，再执行回滚';
  END IF;
END$$
DELIMITER ;

CALL `sp_b25b1_rollback_guard`();
DROP PROCEDURE IF EXISTS `sp_b25b1_rollback_guard`;

-- -----------------------------------------------------------------------------
-- 2. 视图
-- -----------------------------------------------------------------------------
DROP VIEW IF EXISTS `v_finance_daily`;

-- -----------------------------------------------------------------------------
-- 3. 索引
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b25b1_drop_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b25b1_drop_index`(IN p_table VARCHAR(64), IN p_index VARCHAR(64))
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SET @b25b1_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP INDEX `', p_index, '`');
    PREPARE b25b1_stmt FROM @b25b1_ddl;
    EXECUTE b25b1_stmt;
    DEALLOCATE PREPARE b25b1_stmt;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25b1_drop_index`('refund_record', 'idx_refund_waiting');
CALL `sp_b25b1_drop_index`('payment_record', 'idx_pay_status_paid');

DROP PROCEDURE IF EXISTS `sp_b25b1_drop_index`;

-- -----------------------------------------------------------------------------
-- 4. 列
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b25b1_drop_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b25b1_drop_column`(IN p_table VARCHAR(64), IN p_column VARCHAR(64))
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b25b1_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP COLUMN `', p_column, '`');
    PREPARE b25b1_stmt FROM @b25b1_ddl;
    EXECUTE b25b1_stmt;
    DEALLOCATE PREPARE b25b1_stmt;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25b1_drop_column`('refund_record', 'request_source');
CALL `sp_b25b1_drop_column`('refund_record', 'reject_reason');
CALL `sp_b25b1_drop_column`('refund_record', 'approved_at');
CALL `sp_b25b1_drop_column`('payment_record', 'collected_note');
CALL `sp_b25b1_drop_column`('payment_record', 'collected_by');

DROP PROCEDURE IF EXISTS `sp_b25b1_drop_column`;

-- -----------------------------------------------------------------------------
-- 5. 枚举收窄（守卫已保证无新值）
-- -----------------------------------------------------------------------------
ALTER TABLE `refund_record`
  MODIFY COLUMN `status`
    ENUM('PENDING','PROCESSING','SUCCESS','FAILED')
    NOT NULL DEFAULT 'PENDING';

ALTER TABLE `payment_record`
  MODIFY COLUMN `provider`
    ENUM('WECHAT')
    NOT NULL DEFAULT 'WECHAT';
