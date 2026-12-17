-- =============================================================================
-- B2.7-3 回滚：玩家线上预订加购（RESERVED 状态与预订字段）
-- 顺序说明（不能颠倒）：
--   1. 先把仍占用的 RESERVED 预订落为 CANCELLED + active_flag=NULL（保留历史行，
--      避免恢复枚举时被 MySQL 截断成空串）；容量由调用方另行核对，回滚脚本不写容量表；
--   2. 删除 B2.7-3 索引与列；
--   3. 恢复 status 枚举为 B2.7-1 的 6 态。
-- 幂等：列/索引存在性判断 + DROP INDEX IF EXISTS 不适用，统一走 information_schema。
-- 注意：回滚后线上预订能力消失，已预订未到店的项会被取消（不产生退款单，未收款）。
-- =============================================================================

SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 1. 收口 RESERVED：取消并释放占用标记（未收款，不生成退款单）
-- -----------------------------------------------------------------------------
UPDATE `order_addon`
   SET `status` = 'CANCELLED',
       `active_flag` = NULL,
       `cancel_reason` = CASE WHEN `cancel_reason` = '' THEN 'B2.7-3 回滚：线上预订关闭' ELSE `cancel_reason` END
 WHERE `status` = 'RESERVED';

-- -----------------------------------------------------------------------------
-- 2. 删索引与列（存在才删）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b27o_rollback`;

DELIMITER $$
CREATE PROCEDURE `sp_b27o_rollback`()
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = 'order_addon'
       AND index_name = 'idx_addon_reserved'
  ) THEN
    ALTER TABLE `order_addon` DROP INDEX `idx_addon_reserved`;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'order_addon' AND column_name = 'confirmed_by'
  ) THEN
    ALTER TABLE `order_addon` DROP COLUMN `confirmed_by`;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'order_addon' AND column_name = 'confirmed_at'
  ) THEN
    ALTER TABLE `order_addon` DROP COLUMN `confirmed_at`;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'order_addon' AND column_name = 'reserve_expire_at'
  ) THEN
    ALTER TABLE `order_addon` DROP COLUMN `reserve_expire_at`;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'order_addon' AND column_name = 'original_unit_price'
  ) THEN
    ALTER TABLE `order_addon` DROP COLUMN `original_unit_price`;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'order_addon' AND column_name = 'note'
  ) THEN
    ALTER TABLE `order_addon` DROP COLUMN `note`;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'order_addon' AND column_name = 'size'
  ) THEN
    ALTER TABLE `order_addon` DROP COLUMN `size`;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'order_addon' AND column_name = 'source'
  ) THEN
    ALTER TABLE `order_addon` DROP COLUMN `source`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b27o_rollback`();
DROP PROCEDURE IF EXISTS `sp_b27o_rollback`;

-- -----------------------------------------------------------------------------
-- 3. 恢复 B2.7-1 的 6 态枚举（此时已无 RESERVED 行）
-- -----------------------------------------------------------------------------
ALTER TABLE `order_addon`
  MODIFY COLUMN `status`
    ENUM('PENDING','PAID','IN_SERVICE','DONE','CANCELLED','REFUNDED')
    NOT NULL DEFAULT 'PENDING'
    COMMENT 'PENDING 待收款/PAID 已收款/IN_SERVICE 服务中/DONE 已完成/CANCELLED 已取消/REFUNDED 已退款';
