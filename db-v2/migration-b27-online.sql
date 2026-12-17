-- =============================================================================
-- B2.7-3：玩家线上预订加购、到店付款（C 路径）
-- 范围（仅本期）：
--   1. order_addon.status 增加 RESERVED（已预订 / 待到店付款），仍不改订单主状态机；
--   2. order_addon 增加来源、尺码、玩家备注、预订过期时间、门店确认信息；
--   3. shop_rule_config.addon_online_enabled 由 B2.7-1 预埋（默认 0），本期开放门店开关；
--   4. 预订占用容量沿用 addon_slot_capacity / addon_resource_capacity 双闸门，
--      超时/未到店/取消由订单事务或调度清扫释放（不依赖 DELETE 权限）。
-- 约束与口径：
--   - 线上只做「预订 + 到店付款」，不接真实支付、不做线上预付/自动退款；
--   - 未收款预订取消不生成退款单；已到店收款后按 B2.7-2 分项退款规则执行；
--   - 应用账号 sh_app 无 DELETE：取消 = status + active_flag=NULL；
--   - 金额单位分，本地时间 Asia/Shanghai；
--   - 可重复执行（枚举 MODIFY 幂等、加列/加索引前查 information_schema）。
-- 回滚见 db-v2/rollback-b27-online.sql（先把 RESERVED 落为 CANCELLED 再恢复枚举）。
-- =============================================================================

SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 0. 加列 / 加索引工具（MySQL 8 不支持 ADD COLUMN IF NOT EXISTS）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b27o_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b27o_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b27o_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE b27o_stmt FROM @b27o_ddl;
    EXECUTE b27o_stmt;
    DEALLOCATE PREPARE b27o_stmt;
  END IF;
END$$
DELIMITER ;

DROP PROCEDURE IF EXISTS `sp_b27o_add_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b27o_add_index`(
  IN p_table VARCHAR(64),
  IN p_index VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SET @b27o_idx = CONCAT('ALTER TABLE `', p_table, '` ADD INDEX `', p_index, '` ', p_definition);
    PREPARE b27o_stmt FROM @b27o_idx;
    EXECUTE b27o_stmt;
    DEALLOCATE PREPARE b27o_stmt;
  END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- 1. 状态枚举：新增 RESERVED（玩家线上预订、未付款、待门店确认/收款）
--    保留原有 6 态不变，避免历史数据语义漂移。
-- -----------------------------------------------------------------------------
ALTER TABLE `order_addon`
  MODIFY COLUMN `status`
    ENUM('RESERVED','PENDING','PAID','IN_SERVICE','DONE','CANCELLED','REFUNDED')
    NOT NULL DEFAULT 'PENDING'
    COMMENT 'RESERVED 线上预订待确认/PENDING 待收款/PAID 已收款/IN_SERVICE 服务中/DONE 已完成/CANCELLED 已取消/REFUNDED 已退款';

-- 来源：区分玩家线上预订与门店到店加购，便于门店面板与对账追溯
CALL `sp_b27o_add_column`(
  'order_addon',
  'source',
  'ENUM(''ONSITE'',''ONLINE'') NOT NULL DEFAULT ''ONSITE'' COMMENT ''加购来源：ONSITE 到店加购 / ONLINE 玩家线上预订（B2.7-3）'' AFTER `status`'
);

-- 玩家选择的尺码（服装租赁等），无尺码服务为空串
CALL `sp_b27o_add_column`(
  'order_addon',
  'size',
  'VARCHAR(20) NOT NULL DEFAULT '''' COMMENT ''玩家选择的尺码（B2.7-3），无尺码服务为空'' AFTER `qty`'
);

-- 改价基准快照：开单/预订时的原单价，后续每次改价都按原价 50%–120% 校验，避免连续改价复利
CALL `sp_b27o_add_column`(
  'order_addon',
  'original_unit_price',
  'INT NOT NULL DEFAULT 0 COMMENT ''改价基准原单价（分，B2.7-3），0 表示未回填'' AFTER `unit_price`'
);

-- 玩家备注（到店沟通用，门店可见）
CALL `sp_b27o_add_column`(
  'order_addon',
  'note',
  'VARCHAR(100) NOT NULL DEFAULT '''' COMMENT ''玩家备注（B2.7-3）'' AFTER `size`'
);

-- 预订保留截止：默认开场 + 30 分钟；超过仍未到店/未确认，调度清扫释放容量
CALL `sp_b27o_add_column`(
  'order_addon',
  'reserve_expire_at',
  'DATETIME NULL COMMENT ''预订保留截止（B2.7-3）= 开场 + 30 分钟宽限，过期未确认按未到店释放'' AFTER `service_end_at`'
);

-- 门店确认：RESERVED → PENDING（待收款）时写入
CALL `sp_b27o_add_column`(
  'order_addon',
  'confirmed_at',
  'DATETIME NULL COMMENT ''门店确认预订时间（B2.7-3）'' AFTER `reserve_expire_at`'
);
CALL `sp_b27o_add_column`(
  'order_addon',
  'confirmed_by',
  'BIGINT UNSIGNED NULL COMMENT ''确认操作人 user_account.id（B2.7-3）'' AFTER `confirmed_at`'
);

-- 清扫索引：按状态 + 过期时间扫描待释放预订
CALL `sp_b27o_add_index`(
  'order_addon',
  'idx_addon_reserved',
  '(`status`,`reserve_expire_at`)'
);

DROP PROCEDURE IF EXISTS `sp_b27o_add_column`;
DROP PROCEDURE IF EXISTS `sp_b27o_add_index`;

-- 历史数据回填：原价基准取 addon_sku.price（开单时的服务原价），不能用 order_addon.unit_price，
-- 否则上线前已改过价的数据会把「改后价」当成原价，抬高后续 50%–120% 校验基准。
-- 仅回填 original_unit_price = 0 的行，重复执行不覆盖已有值。
UPDATE `order_addon` a
  JOIN `addon_sku` s ON s.id = a.sku_id
   SET a.`original_unit_price` = s.`price`
 WHERE a.`original_unit_price` = 0;

-- 极端兜底：历史行找不到对应 SKU（正常受外键保护不应出现）时回退当前单价，并输出告警便于 DBA 复核。
SELECT CONCAT('WARN b27-3: order_addon 无对应 SKU，回退当前单价 ', COUNT(*), ' 行，请人工复核')
       AS b27_3_backfill_warning
  FROM `order_addon` a
  LEFT JOIN `addon_sku` s ON s.id = a.sku_id
 WHERE a.`original_unit_price` = 0 AND s.id IS NULL;

UPDATE `order_addon` a
  LEFT JOIN `addon_sku` s ON s.id = a.sku_id
   SET a.`original_unit_price` = a.`unit_price`
 WHERE a.`original_unit_price` = 0 AND s.id IS NULL;

-- -----------------------------------------------------------------------------
-- 2. 自检：状态枚举必须已含 RESERVED，开关字段必须存在（返回 0 行才算通过）
-- -----------------------------------------------------------------------------
SELECT 'order_addon.status missing RESERVED' AS b27_3_check
 WHERE NOT EXISTS (
   SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'order_addon'
      AND column_name = 'status' AND column_type LIKE '%RESERVED%'
 );

SELECT 'shop_rule_config.addon_online_enabled missing' AS b27_3_check
 WHERE NOT EXISTS (
   SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'shop_rule_config'
      AND column_name = 'addon_online_enabled'
 );
