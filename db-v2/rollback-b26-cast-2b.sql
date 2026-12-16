-- =============================================================================
-- B2.6 二期 2b 回滚：删除 N-20 推送时间与更换拒绝原因两列
-- 幂等：按 information_schema 判断列是否存在，可重复执行。
-- 前置：先停止新版本 API（避免运行中仍写这两列）。
-- =============================================================================

SET NAMES utf8mb4;

DROP PROCEDURE IF EXISTS `sp_b26_cast_2b_rollback`;

DELIMITER $$
CREATE PROCEDURE `sp_b26_cast_2b_rollback`()
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'slot_character_cast'
       AND column_name = 'notified_at'
  ) THEN
    ALTER TABLE `slot_character_cast` DROP COLUMN `notified_at`;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'slot_character_cast'
       AND column_name = 'change_reject_reason'
  ) THEN
    ALTER TABLE `slot_character_cast` DROP COLUMN `change_reject_reason`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b26_cast_2b_rollback`();
DROP PROCEDURE IF EXISTS `sp_b26_cast_2b_rollback`;

-- 场景码还原：把仅由本批迁移到 N-23 的退款结果改回 N-20。
UPDATE `notification_record`
   SET `scene_code` = 'N-20'
 WHERE `scene_code` = 'N-23'
   AND JSON_UNQUOTE(JSON_EXTRACT(`payload`, '$.template')) = 'REFUND_RESULT_B25';
