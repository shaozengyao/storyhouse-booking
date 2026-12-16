-- =============================================================================
-- B2.5 块 ③：玩家增长、口碑与上架合规
-- 范围（仅本块）：
--   1. 新表 customer_favorite（关注门店/主题，重复关注幂等）；
--   2. share_link 按门店 + 创建时间索引（分享漏斗按店查询）。
-- 约束：
--   - 不修改块 ④ 的 theme_review，不改任何既有列；
--   - 可重复执行（表用 IF NOT EXISTS，索引用 information_schema 判断）；
--   - 回滚见 db-v2/rollback-b25-block3.sql。
-- =============================================================================

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS `customer_favorite` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `wx_user_id`  BIGINT UNSIGNED NOT NULL COMMENT '玩家 wx_user.id',
  `target_type` ENUM('SHOP','THEME') NOT NULL DEFAULT 'SHOP' COMMENT '关注对象类型，V1 只用 SHOP',
  `target_id`   BIGINT UNSIGNED NOT NULL COMMENT '门店/主题 ID',
  `shop_id`     BIGINT UNSIGNED NOT NULL COMMENT '冗余门店 ID，便于按店统计',
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `removed_at`  DATETIME NULL COMMENT '取消关注时间（软删除：应用账号无 DELETE 权限，取消=置位）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_fav` (`wx_user_id`,`target_type`,`target_id`),
  KEY `idx_fav_wx` (`wx_user_id`,`created_at`),
  KEY `idx_fav_shop` (`shop_id`,`target_type`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='玩家关注（门店/主题）：重复关注幂等；注销时软清空；不建外键以便保留历史统计';

DROP PROCEDURE IF EXISTS `sp_b25_block3_share_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b25_block3_share_index`()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE()
       AND table_name = 'share_link'
       AND index_name = 'idx_share_shop_created'
  ) THEN
    ALTER TABLE `share_link`
      ADD KEY `idx_share_shop_created` (`shop_id`,`created_at`);
  END IF;

  -- 回滚脚本补的仅 shop_id 索引在新索引生效后是冗余的，顺手清掉
  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE()
       AND table_name = 'share_link'
       AND index_name = 'idx_share_shop_fk'
  ) THEN
    ALTER TABLE `share_link` DROP KEY `idx_share_shop_fk`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25_block3_share_index`();
DROP PROCEDURE IF EXISTS `sp_b25_block3_share_index`;
