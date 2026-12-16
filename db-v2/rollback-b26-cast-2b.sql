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

-- P2-1 回滚：N-23 退款结果站内信恢复为账号维度收件人（与旧代码一致）。
-- 回滚后玩家消息中心不再可见这些历史站内信，属于回滚旧行为的预期结果。
UPDATE `notification_record` n
  JOIN `booking_order` o ON o.id = n.`order_id`
   SET n.`receiver_type` = 'USER_ACCOUNT',
       n.`receiver_id` = o.`user_id`
 WHERE n.`scene_code` = 'N-23'
   AND n.`channel` = 'INBOX'
   AND n.`audience` = 'PLAYER'
   AND n.`receiver_type` = 'WX_USER'
   AND o.`user_id` IS NOT NULL;

-- 场景码还原：把仅由本批迁移到 N-23 的退款结果改回 N-20。
UPDATE `notification_record`
   SET `scene_code` = 'N-20'
 WHERE `scene_code` = 'N-23'
   AND JSON_UNQUOTE(JSON_EXTRACT(`payload`, '$.template')) = 'REFUND_RESULT_B25';
