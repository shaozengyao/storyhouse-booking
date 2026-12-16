-- =============================================================================
-- B2.5 块 ①：真实成交与退款底座（C-01 / C-02 / C-03）
-- 范围（仅本块）：
--   1. payment_record 收款方式扩枚举 + 线下收款登记人/备注（C-01）；
--   2. refund_record 退款子状态扩 REQUESTED/REJECTED + 审批/驳回/申请来源（C-03/C-04 共用）；
--   3. 对账索引与只读视图 v_finance_daily（C-02）；
-- 约束：
--   - 只加值/加列，不改订单主状态机，不删既有列；
--   - 可重复执行（列/索引先查 information_schema，视图用 OR REPLACE）；
--   - 回滚见 db-v2/rollback-b25-block1.sql（存在新枚举值时必须先归并再回滚）。
-- =============================================================================

SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 1. 加列工具（MySQL 8 不支持 ADD COLUMN IF NOT EXISTS）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b25b1_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b25b1_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b25b1_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE b25b1_stmt FROM @b25b1_ddl;
    EXECUTE b25b1_stmt;
    DEALLOCATE PREPARE b25b1_stmt;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25b1_add_column`(
  'payment_record',
  'collected_by',
  'BIGINT UNSIGNED NULL COMMENT ''线下收款登记人 user_account.id（C-01）'' AFTER `status`'
);
CALL `sp_b25b1_add_column`(
  'payment_record',
  'collected_note',
  'VARCHAR(100) NULL COMMENT ''线下收款备注/券号（C-01）'' AFTER `collected_by`'
);

CALL `sp_b25b1_add_column`(
  'refund_record',
  'approved_at',
  'DATETIME NULL COMMENT ''审批通过时间（C-03）'' AFTER `approved_by`'
);
CALL `sp_b25b1_add_column`(
  'refund_record',
  'reject_reason',
  'VARCHAR(200) NULL COMMENT ''审批驳回原因（C-03/C-04）'' AFTER `approved_at`'
);
CALL `sp_b25b1_add_column`(
  'refund_record',
  'request_source',
  'ENUM(''PLAYER'',''SHOP'',''SYSTEM'') NOT NULL DEFAULT ''SHOP'' COMMENT ''申请来源，历史数据默认 SHOP'' AFTER `reject_reason`'
);

DROP PROCEDURE IF EXISTS `sp_b25b1_add_column`;

-- -----------------------------------------------------------------------------
-- 2. 枚举扩展：只加值不删值
-- -----------------------------------------------------------------------------
ALTER TABLE `payment_record`
  MODIFY COLUMN `provider`
    ENUM('WECHAT','CASH','OFFLINE_TRANSFER','GROUPON','OTHER')
    NOT NULL DEFAULT 'WECHAT'
    COMMENT '收款方式：微信/现金/线下转账/团购/其他（C-01）';

ALTER TABLE `refund_record`
  MODIFY COLUMN `status`
    ENUM('REQUESTED','PENDING','PROCESSING','SUCCESS','FAILED','REJECTED')
    NOT NULL DEFAULT 'PENDING'
    COMMENT '退款子状态：申请/待执行/渠道处理中/成功/失败/驳回（C-03）';

-- -----------------------------------------------------------------------------
-- 3. 索引（对账与退款队列）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b25b1_add_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b25b1_add_index`(
  IN p_table VARCHAR(64),
  IN p_index VARCHAR(64),
  IN p_columns VARCHAR(200)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SET @b25b1_idx = CONCAT('ALTER TABLE `', p_table, '` ADD INDEX `', p_index, '` (', p_columns, ')');
    PREPARE b25b1_stmt FROM @b25b1_idx;
    EXECUTE b25b1_stmt;
    DEALLOCATE PREPARE b25b1_stmt;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25b1_add_index`('refund_record', 'idx_refund_waiting', '`status`,`requested_at`');
CALL `sp_b25b1_add_index`('payment_record', 'idx_pay_status_paid', '`status`,`paid_at`');

DROP PROCEDURE IF EXISTS `sp_b25b1_add_index`;

-- -----------------------------------------------------------------------------
-- 4. 对账视图（只读，页面不得临时算口径）
--    应收：按订单创建日；订单实收：按 paid_at（现状口径）；
--    流水实收：支付成功按 paid_at，退款成功按 finished_at（跨日退款会形成差异）。
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW `v_finance_daily` AS
SELECT
  d.`shop_id`                        AS `shop_id`,
  d.`biz_date`                       AS `biz_date`,
  SUM(d.`should_receive`)            AS `should_receive`,
  SUM(d.`order_net`)                 AS `order_net`,
  SUM(d.`flow_net`)                  AS `flow_net`,
  SUM(d.`order_net`) - SUM(d.`flow_net`) AS `diff_amount`
FROM (
  SELECT `shop_id`, DATE(`created_at`) AS `biz_date`,
         SUM(`total_amount`) AS `should_receive`, 0 AS `order_net`, 0 AS `flow_net`
    FROM `booking_order`
   GROUP BY `shop_id`, DATE(`created_at`)

  UNION ALL

  SELECT `shop_id`, DATE(`paid_at`) AS `biz_date`,
         0, SUM(`paid_amount` - `refunded_amount`), 0
    FROM `booking_order`
   WHERE `paid_at` IS NOT NULL
   GROUP BY `shop_id`, DATE(`paid_at`)

  UNION ALL

  SELECT `shop_id`, `biz_date`, 0, 0, SUM(`net`)
    FROM (
      SELECT o.`shop_id` AS `shop_id`, DATE(p.`paid_at`) AS `biz_date`, SUM(p.`amount`) AS `net`
        FROM `payment_record` p
        JOIN `booking_order` o ON o.`id` = p.`order_id`
       WHERE p.`status` = 'SUCCESS' AND p.`paid_at` IS NOT NULL
       GROUP BY o.`shop_id`, DATE(p.`paid_at`)

      UNION ALL

      SELECT o.`shop_id`, DATE(r.`finished_at`), -SUM(r.`amount`)
        FROM `refund_record` r
        JOIN `booking_order` o ON o.`id` = r.`order_id`
       WHERE r.`status` = 'SUCCESS' AND r.`finished_at` IS NOT NULL
       GROUP BY o.`shop_id`, DATE(r.`finished_at`)
    ) f
   GROUP BY `shop_id`, `biz_date`
) d
GROUP BY d.`shop_id`, d.`biz_date`;
