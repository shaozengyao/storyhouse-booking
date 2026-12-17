-- =============================================================================
-- B2.6 第一阶段回滚：撤销角色 / 服装 / 选角意愿与 costume_included
-- 可重复执行；只回滚本阶段引入的对象，不动订单、支付、退款、场次。
-- 注意：回滚会丢弃门店已录入的角色与服装内容，执行前先导出。
-- =============================================================================

SET NAMES utf8mb4;

DROP TABLE IF EXISTS `theme_character_intent`;
DROP TABLE IF EXISTS `theme_costume`;
DROP TABLE IF EXISTS `theme_character`;

DROP PROCEDURE IF EXISTS `sp_b26_role_rollback_costume_included`;

DELIMITER $$
CREATE PROCEDURE `sp_b26_role_rollback_costume_included`()
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'shop_rule_config'
       AND column_name = 'costume_included'
  ) THEN
    ALTER TABLE `shop_rule_config` DROP COLUMN `costume_included`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b26_role_rollback_costume_included`();
DROP PROCEDURE IF EXISTS `sp_b26_role_rollback_costume_included`;
