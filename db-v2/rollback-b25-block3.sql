-- =============================================================================
-- B2.5 块 ③ 回滚：撤销 customer_favorite 与 share_link 按店索引
-- 可重复执行；只回滚本块引入的对象。
-- =============================================================================

SET NAMES utf8mb4;

DROP TABLE IF EXISTS `customer_favorite`;

DROP PROCEDURE IF EXISTS `sp_b25_block3_rollback_share_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b25_block3_rollback_share_index`()
BEGIN
  -- fk_share_shop 需要一个以 shop_id 开头的索引；正片索引被 FK 复用时，
  -- 先补一个仅 shop_id 的索引再删除，避免 ERROR 1553
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE()
       AND table_name = 'share_link'
       AND index_name <> 'idx_share_shop_created'
       AND seq_in_index = 1
       AND column_name = 'shop_id'
  ) THEN
    ALTER TABLE `share_link` ADD KEY `idx_share_shop_fk` (`shop_id`);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE()
       AND table_name = 'share_link'
       AND index_name = 'idx_share_shop_created'
  ) THEN
    ALTER TABLE `share_link` DROP KEY `idx_share_shop_created`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25_block3_rollback_share_index`();
DROP PROCEDURE IF EXISTS `sp_b25_block3_rollback_share_index`;
