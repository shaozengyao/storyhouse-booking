-- =============================================================================
-- B2.7-2 回滚：分项退款（refund_item + refund_record 两列）
-- 顺序说明：
--   1. 先删 refund_item（外键指向 refund_record / booking_order，必须先删）；
--   2. 再删 refund_record.item_mode / refunded_amount 两列。
-- 前置：先回退 deploy/sql/least-privilege-grants.sql 中 refund_item 的授权。
-- 幂等：DROP TABLE IF EXISTS + 列存在性判断，可重复执行。
-- 注意：回滚会丢失已产生的分项记录（退款单本身保留，历史行按 item_mode=LEGACY 结算）。
-- =============================================================================

SET NAMES utf8mb4;

DROP TABLE IF EXISTS `refund_item`;

DROP PROCEDURE IF EXISTS `sp_b27r_drop_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b27r_drop_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64)
)
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b27r_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP COLUMN `', p_column, '`');
    PREPARE b27r_stmt FROM @b27r_ddl;
    EXECUTE b27r_stmt;
    DEALLOCATE PREPARE b27r_stmt;
  END IF;
END$$
DELIMITER ;

CALL `sp_b27r_drop_column`('refund_record', 'refunded_amount');
CALL `sp_b27r_drop_column`('refund_record', 'item_mode');

DROP PROCEDURE IF EXISTS `sp_b27r_drop_column`;
