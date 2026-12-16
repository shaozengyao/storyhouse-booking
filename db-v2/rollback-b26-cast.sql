-- =============================================================================
-- B2.6 第二阶段 2a 回滚：删除场次角色分配表，并把意愿表 updated_at 还原为秒级
-- 前置：先回退 deploy/sql/least-privilege-grants.sql 中 slot_character_cast 的授权，
--       否则 sh_app 会持有指向已删表的权限（不影响运行，但不符合最小权限）。
-- 幂等：DROP TABLE IF EXISTS + 精度判断，可重复执行。
-- =============================================================================

SET NAMES utf8mb4;

DROP TABLE IF EXISTS `slot_character_cast`;

DROP PROCEDURE IF EXISTS `sp_b26_cast_intent_ms_rollback`;

DELIMITER $$
CREATE PROCEDURE `sp_b26_cast_intent_ms_rollback`()
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'theme_character_intent'
       AND column_name = 'updated_at'
       AND datetime_precision = 3
  ) THEN
    ALTER TABLE `theme_character_intent`
      MODIFY COLUMN `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP;
  END IF;
END$$
DELIMITER ;

CALL `sp_b26_cast_intent_ms_rollback`();
DROP PROCEDURE IF EXISTS `sp_b26_cast_intent_ms_rollback`;
