-- =============================================================================
-- B0-5 回滚：notification_record 移除 provider 与 MOCK_SENT
-- 注意：MOCK_SENT 无法等价恢复为 SENT（mock 未真实下发），回滚时置为 PENDING。
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b0_notification_rollback`;

DELIMITER $$
CREATE PROCEDURE `sp_b0_notification_rollback`()
BEGIN
  UPDATE `notification_record` SET `status` = 'PENDING' WHERE `status` = 'MOCK_SENT';

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'notification_record'
       AND column_name = 'status'
       AND column_type LIKE '%MOCK_SENT%'
  ) THEN
    ALTER TABLE `notification_record`
      MODIFY COLUMN `status`
        ENUM('PENDING','SENT','DELIVERED','READ','CLICKED','FAILED','CANCELLED')
        NOT NULL DEFAULT 'PENDING';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'notification_record'
       AND column_name = 'provider'
  ) THEN
    ALTER TABLE `notification_record` DROP COLUMN `provider`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b0_notification_rollback`();
DROP PROCEDURE IF EXISTS `sp_b0_notification_rollback`;
