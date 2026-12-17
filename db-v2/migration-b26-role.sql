-- =============================================================================
-- B2.6 第一阶段：角色、服装、选角意愿（不含真人照片与 AI 生成）
-- 范围（仅本阶段）：
--   1. theme_character       玩家角色卡（姓名/定位/难度/适配标签/定妆图）
--   2. theme_costume         1 角色 N 套服装（尺码/可租/加价/上下架）
--   3. theme_character_intent 订单选角意愿（只登记，不锁座、不改订单主状态）
--   4. shop_rule_config.costume_included 门店级「基础换装是否含票价」开关，默认 0
-- 约束：
--   - 不改订单、支付、退款、场次任何表结构；
--   - 应用账号 sh_app 无 DELETE 权限：角色/服装/意愿一律用 status 位的上下架/取消；
--   - 可重复执行（表用 IF NOT EXISTS，加列前查 information_schema）；
--   - 回滚见 db-v2/rollback-b26-role.sql。
-- =============================================================================

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS `theme_character` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `theme_id`         BIGINT UNSIGNED NOT NULL COMMENT '主题 ID',
  `shop_id`          BIGINT UNSIGNED NOT NULL COMMENT '冗余门店 ID，便于按店查询',
  `name`             VARCHAR(40) NOT NULL COMMENT '角色名（玩家可见）',
  `gender_hint`      ENUM('MALE','FEMALE','ANY') NOT NULL DEFAULT 'ANY' COMMENT '性别提示，不代表限制',
  `archetype`        VARCHAR(40) NOT NULL DEFAULT '' COMMENT '定位，如「港务稽查」「报社记者」',
  `summary`          VARCHAR(120) NOT NULL DEFAULT '' COMMENT '一句话介绍（≤40 字，不剧透）',
  `bio`              VARCHAR(600) NOT NULL DEFAULT '' COMMENT '身份/性格/关系，不含剧情走向',
  `difficulty`       TINYINT UNSIGNED NOT NULL DEFAULT 3 COMMENT '扮演难度 1-5',
  `fit_tags`         VARCHAR(200) NOT NULL DEFAULT '' COMMENT '适配标签，用 | 分隔',
  `is_cross_gender`  TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否允许反串',
  `emotional_line`   ENUM('NONE','LIGHT','HEAVY') NOT NULL DEFAULT 'NONE' COMMENT '情感线强度',
  `intimacy_level`   TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '互动/接触强度 0-3',
  `portrait_url`     VARCHAR(500) NULL COMMENT '角色立绘/定妆图，门店实拍或授权素材',
  `sort_no`          INT NOT NULL DEFAULT 0 COMMENT '排序，越小越靠前',
  `status`           ENUM('ONLINE','OFFLINE') NOT NULL DEFAULT 'ONLINE' COMMENT '上下架（不物理删除）',
  `created_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_character_theme` (`theme_id`,`status`,`sort_no`),
  KEY `idx_character_shop` (`shop_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='玩家角色卡（B2.6）：不含剧透；与员工排班 theme_role_requirement 分开口径';

CREATE TABLE IF NOT EXISTS `theme_costume` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `theme_id`      BIGINT UNSIGNED NOT NULL COMMENT '主题 ID',
  `character_id`  BIGINT UNSIGNED NOT NULL COMMENT '所属角色 ID',
  `shop_id`       BIGINT UNSIGNED NOT NULL COMMENT '冗余门店 ID',
  `name`          VARCHAR(60) NOT NULL COMMENT '服装名，如「墨绿暗纹旗袍」',
  `image_url`     VARCHAR(500) NULL COMMENT '门店实拍图；禁止 AI 生成冒充',
  `rentable`      TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否可租',
  `sizes`         VARCHAR(100) NOT NULL DEFAULT '' COMMENT '尺码范围，如「S/M/L」',
  `price_delta`   INT NOT NULL DEFAULT 0 COMMENT '门店加价（分），0 表示不加价；线上不售卖',
  `sort_no`       INT NOT NULL DEFAULT 0 COMMENT '排序，越小越靠前',
  `status`        ENUM('ONLINE','OFFLINE') NOT NULL DEFAULT 'ONLINE' COMMENT '上下架（不物理删除）',
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_costume_character` (`character_id`,`status`,`sort_no`),
  KEY `idx_costume_theme` (`theme_id`,`status`),
  KEY `idx_costume_shop` (`shop_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='角色服装（B2.6）：1 角色 N 套；价格仅到店口径，不做线上加购';

CREATE TABLE IF NOT EXISTS `theme_character_intent` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id`      BIGINT UNSIGNED NOT NULL COMMENT '订单 ID（只读关联，不改订单状态）',
  `wx_user_id`    BIGINT UNSIGNED NULL COMMENT '玩家 wx_user.id，便于「我的角色」聚合',
  `theme_id`      BIGINT UNSIGNED NOT NULL COMMENT '主题 ID',
  `slot_id`       BIGINT UNSIGNED NOT NULL COMMENT '场次 ID，用于开场前 4 小时改选校验',
  `character_id`  BIGINT UNSIGNED NOT NULL COMMENT '角色 ID',
  `rank_no`       TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '意愿顺位 1-3',
  `status`        ENUM('REGISTERED','CANCELLED') NOT NULL DEFAULT 'REGISTERED' COMMENT '已登记/已取消',
  `edit_no`       TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '第几次提交：1 首次，2 已用掉唯一一次修改',
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_intent_order_character` (`order_id`,`character_id`),
  KEY `idx_intent_order` (`order_id`,`status`),
  KEY `idx_intent_wx` (`wx_user_id`,`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='选角意愿（B2.6）：只登记不锁座；门店未确认时玩家端只显示「已登记」';

DROP PROCEDURE IF EXISTS `sp_b26_role_costume_included`;

DELIMITER $$
CREATE PROCEDURE `sp_b26_role_costume_included`()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'shop_rule_config'
       AND column_name = 'costume_included'
  ) THEN
    ALTER TABLE `shop_rule_config`
      ADD COLUMN `costume_included` TINYINT(1) NOT NULL DEFAULT 0
      COMMENT '基础换装是否含票价（Q-10）：默认 0，页面不承诺含服装';
  END IF;
END$$
DELIMITER ;

CALL `sp_b26_role_costume_included`();
DROP PROCEDURE IF EXISTS `sp_b26_role_costume_included`;
