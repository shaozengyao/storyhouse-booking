-- =============================================================================
-- B2.7-1：妆造 / 摄影 / 服装租赁 加购（SKU + 资源容量 + 门店配置 + 到店加购）
-- 范围（仅本期）：
--   1. addon_sku             门店可售加购项（妆造 / 摄影 / 服装租赁），含退款规则码；
--   2. addon_resource        门店资源位（化妆位 / 摄影位 / 换装间）；
--   3. addon_slot_capacity   每场每 SKU 售出计数（并发条件更新，防超卖的主闸门）；
--   4. addon_resource_capacity 每场每资源类型占用计数（资源位维度的兜底闸门）；
--   5. order_addon           订单加购项（含退款规则快照、已收金额、状态位）；
--   6. addon_payment         加购收款关联（payment_record ↔ order_addon，支撑后续分项退款）；
--   7. booking_order.addon_amount 加购应收合计（票款 total_amount 口径不动）。
-- 约束与口径：
--   - 不改 booking_order.status 主状态机：加购是订单子项，不产生新订单态；
--   - 应用账号 sh_app 无 DELETE：
--       * SKU 下架 = status='OFFLINE'；
--       * 加购项取消/退款 = status + active_flag=NULL（唯一键复用，历史行留痕）；
--       * 所有「删除」语义都不依赖 DELETE；
--   - 唯一键：
--       uk_addon_order_active (order_id, sku_id, active_flag) 一单同 SKU 只有 1 条占用行，
--         重复加购走数量累加而不是新增行；
--       uk_addon_slot_sku (slot_id, sku_id) 与 uk_addon_resource_slot (slot_id, resource_type)
--         保证每场每 SKU / 每资源只有一行计数，超卖靠条件更新兜底；
--   - 金额单位分，时间 Asia/Shanghai 本地时间（与既有表一致）；
--   - 可重复执行（CREATE TABLE IF NOT EXISTS / 加列前查 information_schema）。
-- 回滚见 db-v2/rollback-b27-addon.sql（先还原对账视图，再删列与表）。
-- =============================================================================

SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 0. 加列工具（MySQL 8 不支持 ADD COLUMN IF NOT EXISTS，与 b25-block1 同一写法）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b27_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b27_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b27_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE b27_stmt FROM @b27_ddl;
    EXECUTE b27_stmt;
    DEALLOCATE PREPARE b27_stmt;
  END IF;
END$$
DELIMITER ;

-- 加购应收合计：与票款 total_amount 分列，避免把加购金额混进票款口径；
-- 对账视图 v_finance_daily 的应收同步改为 total_amount + addon_amount（见 §7）。
CALL `sp_b27_add_column`(
  'booking_order',
  'addon_amount',
  'INT UNSIGNED NOT NULL DEFAULT 0 COMMENT ''加购应收合计（分），票款仍记 total_amount（B2.7-1）'' AFTER `extra_fee`'
);

-- 线上加购总开关：B2.7-1 固定为 0（只做到店加购），不提供开启入口。
-- 字段先落库，B2.7-3 接入支付通道后再放开，避免门店提前打开而没有支付能力。
CALL `sp_b27_add_column`(
  'shop_rule_config',
  'addon_online_enabled',
  'TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT ''线上加购开关：B2.7-1 固定 0，仅落字段'' AFTER `costume_included`'
);

DROP PROCEDURE IF EXISTS `sp_b27_add_column`;

-- -----------------------------------------------------------------------------
-- 1. 加购 SKU（门店可售项；theme_id 为空表示全店通用）
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `addon_sku` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`            BIGINT UNSIGNED NOT NULL COMMENT '门店 ID，配置与权限按店隔离',
  `theme_id`           BIGINT UNSIGNED NULL COMMENT '绑定主题；NULL=全店通用（如通用妆造）',
  `sku_type`           ENUM('COSTUME_BASIC','MAKEUP_LIGHT','MAKEUP_FULL','MAKEUP_PRO',
                            'PHOTO_SHOOT','PHOTO_RETOUCH','COSTUME_RENTAL') NOT NULL
                       COMMENT '服务类型：基础换装/精妆/主题全妆/coser 妆造/跟拍/精修/服装租赁',
  `name`               VARCHAR(30) NOT NULL COMMENT '玩家可见名称',
  `subtitle`           VARCHAR(40) NOT NULL DEFAULT '' COMMENT '一句价值说明（≤14 字，不堆形容词）',
  `price`              INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '单价（分）',
  `deposit_amount`     INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '押金（分）；本期只落字段，押金收款留 B2.7-5',
  `duration_min`       SMALLINT UNSIGNED NOT NULL DEFAULT 30 COMMENT '服务时长（分钟）',
  `buffer_min`         SMALLINT UNSIGNED NOT NULL DEFAULT 20 COMMENT '建议缓冲（分钟），用于建议到场时间',
  `capacity_per_slot`  SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '每场最多可服务数量（0=本场不可售）',
  `resource_type`      ENUM('MAKEUP_CHAIR','PHOTOGRAPHER','FITTING_ROOM') NULL
                       COMMENT '关联资源类型；空=不占资源位（如精修、服装租赁按件）',
  `refund_rule_code`   ENUM('R_TICKET','R_24H','R_48H','R_AFTER_DELIVERY','R_RENTAL','R_NO_REFUND')
                       NOT NULL DEFAULT 'R_TICKET' COMMENT '退款规则码，退款执行留 B2.7-2',
  `lead_minutes`       SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '建议提前到场分钟（妆造用）',
  `sizes`              JSON NULL COMMENT '可租尺码数组，如 ["S","M","L","XL"]',
  `photos_included`    SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '跟拍含精修张数',
  `status`             ENUM('ONLINE','OFFLINE') NOT NULL DEFAULT 'ONLINE' COMMENT '上下架；下架不物理删除',
  `sort_no`            INT NOT NULL DEFAULT 0,
  `created_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_addon_sku_shop` (`shop_id`,`status`,`sort_no`),
  KEY `idx_addon_sku_theme` (`theme_id`,`status`),
  CONSTRAINT `fk_addon_sku_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='B2.7-1 加购 SKU：妆造/摄影/服装租赁，门店级配置';

-- -----------------------------------------------------------------------------
-- 2. 资源位（化妆位 / 摄影位 / 换装间）
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `addon_resource` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`        BIGINT UNSIGNED NOT NULL,
  `resource_type`  ENUM('MAKEUP_CHAIR','PHOTOGRAPHER','FITTING_ROOM') NOT NULL,
  `name`           VARCHAR(30) NOT NULL COMMENT '资源名，玩家端显示为「化妆间 A」这类可读名',
  `capacity`       SMALLINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '同时可用工位/机位数量',
  `status`         ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `sort_no`        INT NOT NULL DEFAULT 0,
  `created_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_addon_resource` (`shop_id`,`resource_type`,`name`),
  KEY `idx_addon_resource_shop` (`shop_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='B2.7-1 门店资源位：化妆位/摄影位/换装间';

-- -----------------------------------------------------------------------------
-- 3. 每场每 SKU 售出计数（防超卖主闸门）
--    sold 只由「加购成功 +」与「取消/退款 −」两组条件更新维护，
--    加购时用 UPDATE ... WHERE sold + ? <= capacity，影响 0 行即超卖 → 40900。
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `addon_slot_capacity` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`     BIGINT UNSIGNED NOT NULL,
  `slot_id`     BIGINT UNSIGNED NOT NULL,
  `sku_id`      BIGINT UNSIGNED NOT NULL,
  `capacity`    SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '写入时的每场容量快照（门店改配置时同步刷新）',
  `sold`        SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已占用量（含待收款、已收款、服务中、已完成）',
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_addon_slot_sku` (`slot_id`,`sku_id`),
  KEY `idx_addon_cap_shop` (`shop_id`,`slot_id`),
  CONSTRAINT `fk_addon_cap_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`),
  CONSTRAINT `fk_addon_cap_sku` FOREIGN KEY (`sku_id`) REFERENCES `addon_sku` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='B2.7-1 每场每 SKU 容量占用；并发下靠条件更新保证不超卖';

-- -----------------------------------------------------------------------------
-- 4. 每场每资源类型占用计数（资源位兜底闸门）
--    容量口径（写死，不各自发挥）：
--      MAKEUP_CHAIR  每场每工位 2 人次（90 分钟妆造窗 ÷ 45 分钟一档）
--      PHOTOGRAPHER  每场每机位 floor((场次时长 + 30) / 30) 单（30 分钟一单）
--      FITTING_ROOM  每场每间 2 人次
--    门店配置 SKU 时校验「同资源类型 ONLINE SKU 容量之和 ≤ 资源上限」，避免两闸门口径互相打架。
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `addon_resource_capacity` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`        BIGINT UNSIGNED NOT NULL,
  `slot_id`        BIGINT UNSIGNED NOT NULL,
  `resource_type`  ENUM('MAKEUP_CHAIR','PHOTOGRAPHER','FITTING_ROOM') NOT NULL,
  `capacity`       SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '写入时按资源位与场次时长算出的上限快照',
  `sold`           SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `created_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_addon_resource_slot` (`slot_id`,`resource_type`),
  KEY `idx_addon_res_cap_shop` (`shop_id`,`slot_id`),
  CONSTRAINT `fk_addon_res_cap_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='B2.7-1 每场每资源类型容量占用；资源位维度的超卖兜底';

-- -----------------------------------------------------------------------------
-- 5. 订单加购项
--    唯一键 uk_addon_order_active：一单同 SKU 只有 1 条占用行（重复加购累加 qty），
--    取消/退款把 active_flag 置 NULL，历史行保留供分项退款与审计追溯。
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `order_addon` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`          BIGINT UNSIGNED NOT NULL,
  `order_id`         BIGINT UNSIGNED NOT NULL,
  `slot_id`          BIGINT UNSIGNED NOT NULL COMMENT '场次 ID：容量按场次校验',
  `sku_id`           BIGINT UNSIGNED NOT NULL,
  `sku_type`         ENUM('COSTUME_BASIC','MAKEUP_LIGHT','MAKEUP_FULL','MAKEUP_PRO',
                          'PHOTO_SHOOT','PHOTO_RETOUCH','COSTUME_RENTAL') NOT NULL
                     COMMENT '下单时 SKU 类型快照，SKU 下架/改名不影响历史订单',
  `sku_name`         VARCHAR(30) NOT NULL COMMENT '下单时名称快照',
  `qty`              SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  `unit_price`       INT UNSIGNED NOT NULL COMMENT '下单时单价（分）',
  `deposit_amount`   INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '押金（分），不计入营收实收',
  `amount`           INT UNSIGNED NOT NULL COMMENT '应收 = unit_price × qty（分），押金另计',
  `paid_amount`      INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已收（分），分项退款按此计算上限',
  `refunded_amount`  INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已退（分），本期只落字段（B2.7-2 执行）',
  `refund_rule_code` ENUM('R_TICKET','R_24H','R_48H','R_AFTER_DELIVERY','R_RENTAL','R_NO_REFUND')
                     NOT NULL DEFAULT 'R_TICKET' COMMENT '退款规则码快照',
  `status`           ENUM('PENDING','PAID','IN_SERVICE','DONE','CANCELLED','REFUNDED') NOT NULL DEFAULT 'PENDING'
                     COMMENT 'PENDING 待收款/PAID 已收款/IN_SERVICE 服务中/DONE 已完成/CANCELLED 已取消/REFUNDED 已退款',
  `active_flag`      TINYINT NULL DEFAULT 1 COMMENT '1=占用容量；NULL=已取消或已退（无 DELETE 权限下复用唯一键）',
  `service_start_at` DATETIME NULL COMMENT '折算后的服务开始时间',
  `service_end_at`   DATETIME NULL COMMENT '折算后的服务结束时间',
  `resource_id`      BIGINT UNSIGNED NULL COMMENT '分配到的资源位 addon_resource.id，可为空',
  `cancel_reason`    VARCHAR(200) NOT NULL DEFAULT '',
  `fulfilled_by`     BIGINT UNSIGNED NULL COMMENT '标记服务完成的操作人',
  `fulfilled_at`     DATETIME NULL,
  `created_by`       BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '0=玩家/系统，其余为收银员 user_account.id',
  `created_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_addon_order_active` (`order_id`,`sku_id`,`active_flag`),
  KEY `idx_addon_order` (`order_id`,`status`),
  KEY `idx_addon_slot_sku` (`slot_id`,`sku_id`),
  KEY `idx_addon_shop_created` (`shop_id`,`created_at`),
  CONSTRAINT `fk_addon_order_order` FOREIGN KEY (`order_id`) REFERENCES `booking_order` (`id`),
  CONSTRAINT `fk_addon_order_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`),
  CONSTRAINT `fk_addon_order_sku` FOREIGN KEY (`sku_id`) REFERENCES `addon_sku` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='B2.7-1 订单加购项：到店加购 + 收款 + 履约状态，支撑后续分项退款';

-- -----------------------------------------------------------------------------
-- 6. 加购收款关联：一笔 payment_record 可覆盖多个加购项
--    加购收款写 payment_record（pay_type=EXTRA）+ 本表分摊，订单 paid_amount 同步增加；
--    押金不计入本表金额（AC-CP-14 实收口径）。
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `addon_payment` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`        BIGINT UNSIGNED NOT NULL,
  `order_id`       BIGINT UNSIGNED NOT NULL,
  `payment_id`     BIGINT UNSIGNED NOT NULL COMMENT 'payment_record.id',
  `order_addon_id` BIGINT UNSIGNED NOT NULL COMMENT 'order_addon.id',
  `amount`         INT UNSIGNED NOT NULL COMMENT '本次分摊到该加购项的金额（分）',
  `created_by`     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `created_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_addon_payment` (`payment_id`,`order_addon_id`),
  KEY `idx_addon_pay_order` (`order_id`),
  KEY `idx_addon_pay_addon` (`order_addon_id`),
  CONSTRAINT `fk_addon_pay_order` FOREIGN KEY (`order_id`) REFERENCES `booking_order` (`id`),
  CONSTRAINT `fk_addon_pay_payment` FOREIGN KEY (`payment_id`) REFERENCES `payment_record` (`id`),
  CONSTRAINT `fk_addon_pay_addon` FOREIGN KEY (`order_addon_id`) REFERENCES `order_addon` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='B2.7-1 加购收款关联：支撑订单加购收款明细与后续分项退款';

-- -----------------------------------------------------------------------------
-- 7. 对账口径同步：应收改为 票款 + 加购应收
--    加购收款进 payment_record（实收侧），若不把 addon_amount 计入应收，
--    对账会长期出现「实收 > 应收」的假差异；订单无加购时 addon_amount=0，口径与改造前一致。
--    回滚脚本会还原为 b25-block1 的原始定义。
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
         SUM(`total_amount` + `addon_amount`) AS `should_receive`, 0 AS `order_net`, 0 AS `flow_net`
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
