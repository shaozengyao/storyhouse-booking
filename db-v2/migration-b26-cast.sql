-- =============================================================================
-- B2.6 第二阶段 2a：场次角色分配（门店选角工作台的数据底座）
-- 范围（仅本阶段）：
--   1. slot_character_cast 分配结果：同场同角色唯一、一单一个角色
-- 约束：
--   - 不改 theme_character_intent 的枚举语义（仍只有 REGISTERED/CANCELLED），
--     分配结果全部落在本表；意愿表只作为「玩家想要什么」的记录；
--   - 不改订单主状态机，分配不锁座、不占库存；
--   - 应用账号 sh_app 无 DELETE：释放一律 active_flag=NULL + status='RELEASED'，
--     历史行保留供审计追溯；
--   - 两个唯一键都带 active_flag：
--       uk_cast_slot_character (slot_id, character_id, active_flag) 同场同角色只 1 条占用
--       uk_cast_order_active   (order_id, active_flag)               一单最多 1 个占用
--     MySQL 唯一键允许多个 NULL，因此释放后同一角色/同一订单可继续新增历史行；
--   - 可重复执行（CREATE TABLE IF NOT EXISTS）。
-- 回滚见 db-v2/rollback-b26-cast.sql。
-- =============================================================================

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS `slot_character_cast` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`          BIGINT UNSIGNED NOT NULL COMMENT '冗余门店 ID，权限与审计按店过滤',
  `slot_id`          BIGINT UNSIGNED NOT NULL COMMENT '场次 ID：角色只在本场次内唯一',
  `theme_id`         BIGINT UNSIGNED NOT NULL COMMENT '冗余主题 ID，便于按主题统计',
  `character_id`     BIGINT UNSIGNED NOT NULL COMMENT '被分配的角色 ID',
  `order_id`         BIGINT UNSIGNED NOT NULL COMMENT '承接角色的订单 ID',
  `wx_user_id`       BIGINT UNSIGNED NULL COMMENT '玩家 wx_user.id，便于「我的角色」聚合',
  `status`           ENUM('ASSIGNED','RELEASED','REJECTED') NOT NULL DEFAULT 'ASSIGNED'
                     COMMENT 'ASSIGNED=分配生效（B-01 采用 C：门店分配即生效）；RELEASED=已释放；REJECTED=拒绝且不分配（玩家端显示未匹配）',
  `active_flag`      TINYINT NULL DEFAULT 1
                     COMMENT '1=占用；NULL=已释放（无 DELETE 权限下复用唯一键的技巧）',
  `source`           ENUM('INTENT','MANUAL','ONSITE','AUTO') NOT NULL DEFAULT 'INTENT'
                     COMMENT '来自玩家意愿 / 店长手动指定 / 到店分配 / 一键按第一意愿自动分配（可撤销）',
  `auto_batch`       VARCHAR(32) NULL COMMENT '一键分配的批次号；仅 source=AUTO 写入，撤销按批次释放',
  `change_requested` TINYINT(1) NOT NULL DEFAULT 0
                     COMMENT '玩家是否已申请更换本角色（每单仅 1 次）',
  `change_reason`    VARCHAR(200) NOT NULL DEFAULT '' COMMENT '玩家申请更换的原因，门店可见',
  `release_cause`    ENUM('NONE','SHOP','CHANGE','ORDER','REASSIGN','REFUND') NOT NULL DEFAULT 'NONE'
                     COMMENT 'NONE=未释放；SHOP=门店释放；CHANGE=同意玩家更换后释放；ORDER=订单取消自动释放；REASSIGN=门店改派旧角色释放；REFUND=订单退款自动释放',
  `release_reason`   VARCHAR(200) NOT NULL DEFAULT '' COMMENT '释放原因，玩家可见',
  `reject_reason`    VARCHAR(200) NOT NULL DEFAULT '' COMMENT '拒绝原因（≥5 字），玩家端「未匹配」时原样可见',
  `rejected_by`      BIGINT UNSIGNED NULL COMMENT '拒绝操作人 user_account.id',
  `rejected_at`      DATETIME(3) NULL COMMENT '拒绝时间（毫秒，用于判定玩家是否已重新登记）',
  `assigned_by`      BIGINT UNSIGNED NOT NULL COMMENT '操作人 user_account.id（0 表示系统）',
  `assigned_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `released_by`      BIGINT UNSIGNED NULL,
  `released_at`      DATETIME(3) NULL,
  `created_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_cast_slot_character` (`slot_id`,`character_id`,`active_flag`),
  UNIQUE KEY `uk_cast_order_active` (`order_id`,`active_flag`),
  KEY `idx_cast_slot` (`slot_id`,`status`),
  KEY `idx_cast_order` (`order_id`,`id`),
  KEY `idx_cast_shop` (`shop_id`,`slot_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='B2.6 二期：场次角色分配结果。两个唯一键分别保证「同场同角色唯一」与「一单最多一个角色」';

-- -----------------------------------------------------------------------------
-- 精化一期意愿表的 updated_at 到毫秒：
-- 「已释放 → 重新登记」要靠 released_at 与 intent.updated_at 的先后判定，
-- 秒级精度在「释放后同秒内重新登记」或「申请更换后同秒释放」会误判，
-- 因此把两处时间统一到毫秒（DATETIME(3)），对比用严格大于。
-- 幂等：仅当当前精度为 0（秒）时执行一次。
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b26_cast_intent_ms`;

DELIMITER $$
CREATE PROCEDURE `sp_b26_cast_intent_ms`()
BEGIN
  -- 本表先建但列为秒级精度时（历史环境）同样升到毫秒
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'slot_character_cast'
       AND column_name = 'released_at'
       AND datetime_precision = 3
  ) THEN
    ALTER TABLE `slot_character_cast`
      MODIFY COLUMN `released_at` DATETIME(3) NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'theme_character_intent'
       AND column_name = 'updated_at'
       AND datetime_precision = 3
  ) THEN
    ALTER TABLE `theme_character_intent`
      MODIFY COLUMN `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        ON UPDATE CURRENT_TIMESTAMP(3);
  END IF;
END$$
DELIMITER ;

CALL `sp_b26_cast_intent_ms`();
DROP PROCEDURE IF EXISTS `sp_b26_cast_intent_ms`;

-- -----------------------------------------------------------------------------
-- 拒绝通道（AC-P2-04）与退款释放（AC-P2-12）的增量升级：
--   status 增 'REJECTED'、release_cause 增 'REFUND'，并补 reject_reason/rejected_by/rejected_at。
-- 幂等：按 INFORMATION_SCHEMA 判断当前定义，已升级的环境不会重复 ALTER。
-- 拒绝行不占用角色：active_flag=NULL + character_id=0（无 DELETE 权限下的历史留痕）。
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b26_cast_reject_upgrade`;

DELIMITER $$
CREATE PROCEDURE `sp_b26_cast_reject_upgrade`()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'slot_character_cast'
       AND column_name = 'status'
       AND column_type LIKE '%REJECTED%'
  ) THEN
    ALTER TABLE `slot_character_cast`
      MODIFY COLUMN `status` ENUM('ASSIGNED','RELEASED','REJECTED') NOT NULL DEFAULT 'ASSIGNED'
        COMMENT 'ASSIGNED=分配生效（B-01 采用 C）；RELEASED=已释放；REJECTED=拒绝且不分配（玩家端显示未匹配）';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'slot_character_cast'
       AND column_name = 'release_cause'
       AND column_type LIKE '%REFUND%'
  ) THEN
    ALTER TABLE `slot_character_cast`
      MODIFY COLUMN `release_cause`
        ENUM('NONE','SHOP','CHANGE','ORDER','REASSIGN','REFUND') NOT NULL DEFAULT 'NONE'
        COMMENT 'NONE=未释放；SHOP=门店释放；CHANGE=同意玩家更换；ORDER=订单取消自动释放；REASSIGN=门店改派；REFUND=订单退款自动释放';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'slot_character_cast'
       AND column_name = 'reject_reason'
  ) THEN
    ALTER TABLE `slot_character_cast`
      ADD COLUMN `reject_reason` VARCHAR(200) NOT NULL DEFAULT ''
        COMMENT '拒绝原因（≥5 字），玩家端「未匹配」时原样可见' AFTER `release_reason`,
      ADD COLUMN `rejected_by` BIGINT UNSIGNED NULL
        COMMENT '拒绝操作人 user_account.id' AFTER `reject_reason`,
      ADD COLUMN `rejected_at` DATETIME(3) NULL
        COMMENT '拒绝时间（毫秒，用于判定玩家是否已重新登记）' AFTER `rejected_by`;
  END IF;

  -- 一键分配（可撤销）：source 增 'AUTO'，并补批次号列
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'slot_character_cast'
       AND column_name = 'source'
       AND column_type LIKE '%AUTO%'
  ) THEN
    ALTER TABLE `slot_character_cast`
      MODIFY COLUMN `source` ENUM('INTENT','MANUAL','ONSITE','AUTO') NOT NULL DEFAULT 'INTENT'
        COMMENT '来自玩家意愿 / 店长手动指定 / 到店分配 / 一键按第一意愿自动分配（可撤销）';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'slot_character_cast'
       AND column_name = 'auto_batch'
  ) THEN
    ALTER TABLE `slot_character_cast`
      ADD COLUMN `auto_batch` VARCHAR(32) NULL
        COMMENT '一键分配的批次号；仅 source=AUTO 写入，撤销按批次释放' AFTER `source`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b26_cast_reject_upgrade`();
DROP PROCEDURE IF EXISTS `sp_b26_cast_reject_upgrade`;
