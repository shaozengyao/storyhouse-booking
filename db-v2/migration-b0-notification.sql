-- =============================================================================
-- B0-5：notification_record 增加 MOCK_SENT 与 provider
-- 目的：mock 通道成功只能写 MOCK_SENT；真实渠道有回执才允许 SENT。
-- 说明：本文件为 DBA 交付的 db-v2/migration.sql 的增量补丁，可重复执行。
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b0_notification_mock_sent`;

DELIMITER $$
CREATE PROCEDURE `sp_b0_notification_mock_sent`()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'notification_record'
       AND column_name = 'provider'
  ) THEN
    ALTER TABLE `notification_record`
      ADD COLUMN `provider` VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN'
        COMMENT 'MOCK/WECHAT/SMS/INBOX；MOCK 不得写 SENT' AFTER `channel`;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'notification_record'
       AND column_name = 'status'
       AND column_type LIKE '%MOCK_SENT%'
  ) THEN
    ALTER TABLE `notification_record`
      MODIFY COLUMN `status`
        ENUM('PENDING','MOCK_SENT','SENT','DELIVERED','READ','CLICKED','FAILED','CANCELLED')
        NOT NULL DEFAULT 'PENDING';
  END IF;
END$$
DELIMITER ;

CALL `sp_b0_notification_mock_sent`();
DROP PROCEDURE IF EXISTS `sp_b0_notification_mock_sent`;
