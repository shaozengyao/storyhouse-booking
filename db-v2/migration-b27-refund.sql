-- =============================================================================
-- B2.7-2：分项退款（票款 / 加购项 / 押金）
-- 范围（仅本期）：
--   1. refund_item 退款分项：退款单 ↔ 票款 / 加购项 / 押金；
--   2. refund_record 汇总口径：item_mode（整单/加购/退差/历史）+ refunded_amount（已执行分项合计）。
-- 约束与口径：
--   - 不改 booking_order.status 主状态机：分项退款只回写金额与退款子状态；
--   - 应用账号 sh_app 无 DELETE：分项一律 status 流转，不物理删除；
--   - 规则码（与 addon_sku.refund_rule_code 同一套，另加押金）：
--       R_TICKET  随票款规则       R_24H     开场前 24h 免费退
--       R_48H     开场前 48h 免费退 R_AFTER_DELIVERY 交付后不退
--       R_RENTAL  取件前 24h 免费退 R_NO_REFUND 已履约不退
--       R_DEPOSIT 押金线下单独办理（仅展示，不参与退款执行）
--   - 唯一键 uk_refund_item(refund_id,item_type,ref_id) 保证同一退款单内同一分项只有一条，
--     重复退款/超额退款由执行期的条件更新挡住（影响 0 行 → 422），不依赖 DELETE；
--   - 金额单位分，本地时间 Asia/Shanghai；
--   - 可重复执行（CREATE TABLE IF NOT EXISTS + information_schema 判列）。
-- 回滚见 db-v2/rollback-b27-refund.sql。
-- =============================================================================

SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 0. 加列工具（MySQL 8 不支持 ADD COLUMN IF NOT EXISTS，与 b25-block1 同一写法）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b27r_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b27r_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b27r_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE b27r_stmt FROM @b27r_ddl;
    EXECUTE b27r_stmt;
    DEALLOCATE PREPARE b27r_stmt;
  END IF;
END$$
DELIMITER ;

-- 退款单口径：FULL=整单（票款 + 可退加购）/ ADDON=只退加购 / DIFF=改签退差 /
-- LEGACY=改造前的历史退款单（无分项，按整单金额结算）
CALL `sp_b27r_add_column`(
  'refund_record',
  'item_mode',
  'ENUM(''FULL'',''ADDON'',''DIFF'',''LEGACY'') NOT NULL DEFAULT ''LEGACY'' COMMENT ''B2.7-2 退款口径：整单/加购/退差/历史'' AFTER `request_source`'
);

-- 已执行分项合计（与 booking_order.refunded_amount 口径一致：已退金额，不含押金）
CALL `sp_b27r_add_column`(
  'refund_record',
  'refunded_amount',
  'INT UNSIGNED NOT NULL DEFAULT 0 COMMENT ''已执行分项合计（分），B2.7-2'' AFTER `amount`'
);

DROP PROCEDURE IF EXISTS `sp_b27r_add_column`;

-- -----------------------------------------------------------------------------
-- 1. 退款分项：一张退款单拆成票款 / 加购 / 押金多条，按项审批与执行
--    TICKET  ref_id=0，item_name=「票款」；
--    ADDON   ref_id=order_addon.id，sku_type 与 item_name 取加购项快照；
--    DEPOSIT ref_id=order_addon.id（租赁押金），amount=0、status=EXCLUDED，仅展示。
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `refund_item` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`       BIGINT UNSIGNED NOT NULL COMMENT '冗余门店 ID，退款队列按店过滤',
  `order_id`      BIGINT UNSIGNED NOT NULL,
  `refund_id`     BIGINT UNSIGNED NOT NULL COMMENT 'refund_record.id',
  `item_type`     ENUM('TICKET','ADDON','DEPOSIT') NOT NULL
                  COMMENT '票款 / 加购项 / 押金（押金只展示不执行）',
  `ref_id`        BIGINT UNSIGNED NOT NULL DEFAULT 0
                  COMMENT 'TICKET=0；ADDON/DEPOSIT=order_addon.id',
  `sku_type`      VARCHAR(24) NOT NULL DEFAULT ''
                  COMMENT '加购类型快照，票款/押金为空',
  `item_name`     VARCHAR(50) NOT NULL DEFAULT '' COMMENT '玩家端可读名称：票款 / 加购名 / 押金',
  `rule_code`     VARCHAR(24) NOT NULL DEFAULT 'R_TICKET' COMMENT '退款规则码',
  `rule_text`     VARCHAR(120) NOT NULL DEFAULT '' COMMENT '规则中文说明（玩家可见）',
  `base_amount`   INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '可退基数（已收 − 已退）',
  `amount`        INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '本次应退金额（分）',
  `status`        ENUM('REQUESTED','APPROVED','REJECTED','SUCCESS','FAILED','EXCLUDED')
                  NOT NULL DEFAULT 'REQUESTED'
                  COMMENT '待审批/已批准/已驳回/已退成功/退款失败/不可退（规则算出 0）',
  `reject_reason` VARCHAR(200) NULL COMMENT '驳回原因（玩家可见）',
  `fail_reason`   VARCHAR(200) NULL COMMENT '退款失败原因',
  `approved_by`   BIGINT UNSIGNED NULL,
  `approved_at`   DATETIME NULL,
  `finished_at`   DATETIME NULL,
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refund_item` (`refund_id`,`item_type`,`ref_id`),
  KEY `idx_refund_item_order` (`order_id`,`item_type`,`ref_id`,`status`),
  KEY `idx_refund_item_status` (`refund_id`,`status`),
  KEY `idx_refund_item_shop` (`shop_id`,`created_at`),
  CONSTRAINT `fk_refund_item_refund` FOREIGN KEY (`refund_id`) REFERENCES `refund_record` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_refund_item_order` FOREIGN KEY (`order_id`) REFERENCES `booking_order` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='B2.7-2 退款分项：票款/加购/押金可逐项审批与退款，不改订单主状态机';
