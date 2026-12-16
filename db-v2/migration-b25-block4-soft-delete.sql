-- =============================================================================
-- B2.5 块 ④ 修复：theme_asset / room_theme 改为软删除
-- 背景：应用运行账号 sh_app 无 DELETE 权限（deploy/sql/least-privilege-grants.sql）。
--       块 ④ 的主题/场地保存原先用 DELETE 清空旧素材与场地主题关系，导致 1142。
-- 方案：两张表各加 deleted_at 软删标记；
--       写入改为 UPDATE ... SET deleted_at（不新增 DELETE 授权），
--       读取统一过滤 deleted_at IS NULL，保持「应用账号无 DELETE」的既有安全约束。
-- 说明：本文件为 db-v2/migration.sql 的增量补丁，可重复执行；不改既有列。
--       执行顺序：schema.sql → db-v2/migration.sql → 本文件 → 业务上线。
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b25_block4_soft_delete`;

DELIMITER $$
CREATE PROCEDURE `sp_b25_block4_soft_delete`()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'theme_asset'
       AND column_name = 'deleted_at'
  ) THEN
    ALTER TABLE `theme_asset`
      ADD COLUMN `deleted_at` DATETIME NULL DEFAULT NULL
        COMMENT '软删时间（NULL=有效；应用账号无 DELETE 权限）' AFTER `created_at`,
      ADD KEY `idx_asset_theme_alive` (`theme_id`, `asset_type`, `deleted_at`);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'room_theme'
       AND column_name = 'deleted_at'
  ) THEN
    ALTER TABLE `room_theme`
      ADD COLUMN `deleted_at` DATETIME NULL DEFAULT NULL
        COMMENT '软删时间（NULL=有效；应用账号无 DELETE 权限）' AFTER `created_at`,
      ADD KEY `idx_roomtheme_room_alive` (`room_id`, `deleted_at`);
  END IF;
END$$
DELIMITER ;

CALL `sp_b25_block4_soft_delete`();
DROP PROCEDURE IF EXISTS `sp_b25_block4_soft_delete`;
