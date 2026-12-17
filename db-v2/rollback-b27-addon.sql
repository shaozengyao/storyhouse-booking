-- =============================================================================
-- B2.7-1 回滚：加购 SKU / 资源容量 / 订单加购项 / 加购收款关联
-- 顺序说明（不能颠倒）：
--   1. 先还原对账视图 v_finance_daily（去掉 addon_amount，否则删列会被视图依赖挡住）；
--   2. 再删 booking_order.addon_amount 列；
--   3. 最后按外键反序删表（addon_payment → order_addon → addon_resource_capacity →
--      addon_slot_capacity → addon_sku / addon_resource）。
-- 前置：先回退 deploy/sql/least-privilege-grants.sql 中 6 个新表的授权，
--       否则 sh_app 会持有指向已删表的权限（不影响运行，但不符合最小权限）。
-- 幂等：DROP TABLE IF EXISTS + 列存在性判断，可重复执行。
-- 注意：回滚会丢失已有加购数据（本期为功能上线前批次，允许）。
-- =============================================================================

SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 1. 还原对账视图（b25-block1 原始定义：应收只算票款 total_amount）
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

-- -----------------------------------------------------------------------------
-- 2. 删列（存在才删）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b27_drop_addon_amount`;

DELIMITER $$
CREATE PROCEDURE `sp_b27_drop_addon_amount`()
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'booking_order'
       AND column_name = 'addon_amount'
  ) THEN
    ALTER TABLE `booking_order` DROP COLUMN `addon_amount`;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'shop_rule_config'
       AND column_name = 'addon_online_enabled'
  ) THEN
    ALTER TABLE `shop_rule_config` DROP COLUMN `addon_online_enabled`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b27_drop_addon_amount`();
DROP PROCEDURE IF EXISTS `sp_b27_drop_addon_amount`;

-- -----------------------------------------------------------------------------
-- 3. 删表（外键反序）
-- -----------------------------------------------------------------------------
DROP TABLE IF EXISTS `addon_payment`;
DROP TABLE IF EXISTS `order_addon`;
DROP TABLE IF EXISTS `addon_resource_capacity`;
DROP TABLE IF EXISTS `addon_slot_capacity`;
DROP TABLE IF EXISTS `addon_sku`;
DROP TABLE IF EXISTS `addon_resource`;
