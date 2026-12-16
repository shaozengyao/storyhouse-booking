-- =============================================================================
-- B2.6 二期 2b：T-24h 角色确认（N-20）与「申请更换」门店处理
-- 范围（仅本阶段，均可重复执行）：
--   1. slot_character_cast.notified_at：N-20 已推送时间，幂等与对账用；
--   2. slot_character_cast.change_reject_reason：门店拒绝更换申请的原因，玩家可见。
-- 说明：
--   - 不新增表、不改状态机；change_requested 仍保留为「玩家已申请过」的幂等标记，
--     门店拒绝时只写 change_reject_reason、不清 change_requested，避免玩家重获更换机会；
--   - 应用账号 sh_app 无 DELETE，本脚本只加列，不影响既有授权。
-- 回滚见 db-v2/rollback-b26-cast-2b.sql。
-- =============================================================================

SET NAMES utf8mb4;

DROP PROCEDURE IF EXISTS `sp_b26_cast_2b`;

DELIMITER $$
CREATE PROCEDURE `sp_b26_cast_2b`()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'slot_character_cast'
       AND column_name = 'notified_at'
  ) THEN
    ALTER TABLE `slot_character_cast`
      ADD COLUMN `notified_at` DATETIME(3) NULL
        COMMENT 'N-20 已推送时间，幂等/对账用' AFTER `released_at`;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'slot_character_cast'
       AND column_name = 'change_reject_reason'
  ) THEN
    ALTER TABLE `slot_character_cast`
      ADD COLUMN `change_reject_reason` VARCHAR(200) NOT NULL DEFAULT ''
        COMMENT '门店拒绝更换申请的原因（≥5 字），玩家端可见' AFTER `change_reason`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b26_cast_2b`();
DROP PROCEDURE IF EXISTS `sp_b26_cast_2b`;

-- -----------------------------------------------------------------------------
-- 场景码对齐：历史 B2.5 退款结果曾占用 N-20，B2.6-2b 起 N-20 归「角色已定」，
-- 退款结果改用 N-23。只迁移 payload.template=REFUND_RESULT_B25 的旧行，
-- 不影响其他 N-20（正常不会有）。
-- -----------------------------------------------------------------------------
UPDATE `notification_record`
   SET `scene_code` = 'N-23'
 WHERE `scene_code` = 'N-20'
   AND JSON_UNQUOTE(JSON_EXTRACT(`payload`, '$.template')) = 'REFUND_RESULT_B25';

-- -----------------------------------------------------------------------------
-- P2-1 收件人回填：N-23 退款结果历史行曾把 receiver_id 写成 user_account.id，
-- 玩家消息中心按 wx_user.id 查询不到。这里只回填：
--   - INBOX / PLAYER / scene_code=N-23 / receiver_type=USER_ACCOUNT（枚举值，非 USER）
--   - 订单能映射到有效 wx_user_id 的行
-- SMS 等其它通道不动；无法映射的行保持原样，便于人工排查。
-- -----------------------------------------------------------------------------
UPDATE `notification_record` n
  JOIN `booking_order` o ON o.id = n.`order_id`
   SET n.`receiver_type` = 'WX_USER',
       n.`receiver_id` = o.`wx_user_id`
 WHERE n.`scene_code` = 'N-23'
   AND n.`channel` = 'INBOX'
   AND n.`audience` = 'PLAYER'
   AND n.`receiver_type` = 'USER_ACCOUNT'
   AND o.`wx_user_id` IS NOT NULL
   AND o.`wx_user_id` > 0;
