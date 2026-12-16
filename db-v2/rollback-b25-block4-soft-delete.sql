-- =============================================================================
-- B2.5 块 ④ 修复回滚：移除 theme_asset / room_theme 的软删标记
-- 注意：回滚会物理丢弃已软删的历史素材与场地主题关系（无法还原）。
--       回滚需与代码回退同步执行，旧代码不做 deleted_at 过滤。
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b25_block4_soft_delete_rollback`;

DELIMITER $$
CREATE PROCEDURE `sp_b25_block4_soft_delete_rollback`()
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE()
       AND table_name = 'theme_asset'
       AND index_name = 'idx_asset_theme_alive'
  ) THEN
    ALTER TABLE `theme_asset` DROP KEY `idx_asset_theme_alive`;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'theme_asset'
       AND column_name = 'deleted_at'
  ) THEN
    ALTER TABLE `theme_asset` DROP COLUMN `deleted_at`;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE()
       AND table_name = 'room_theme'
       AND index_name = 'idx_roomtheme_room_alive'
  ) THEN
    ALTER TABLE `room_theme` DROP KEY `idx_roomtheme_room_alive`;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'room_theme'
       AND column_name = 'deleted_at'
  ) THEN
    ALTER TABLE `room_theme` DROP COLUMN `deleted_at`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25_block4_soft_delete_rollback`();
DROP PROCEDURE IF EXISTS `sp_b25_block4_soft_delete_rollback`;
