-- =============================================================================
-- P1 玩家角色卡发放记录（固定发放）
-- 背景：道具箱的角色卡需要有独立的发放记录：卡号、发放时点、资产快照。
--      现有 slot_character_cast 只描述「本场谁演谁」，释放/更换后无法保证玩家仍可带走角色卡；
--      因此新增 order_role_card，一单一张，核销成功时在同一事务内幂等写入。
-- 约束：不新增 DELETE 授权；作废用 status='VOID' + voided_at。
-- 幂等：CREATE TABLE IF NOT EXISTS；回填使用 INSERT IGNORE + UNIQUE(order_id)。
-- 回滚：db-v2/rollback-p1-role-card.sql
-- =============================================================================

CREATE TABLE IF NOT EXISTS `order_role_card` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id`     BIGINT UNSIGNED NOT NULL COMMENT '订单 ID，一单一张角色卡',
  `slot_id`      BIGINT UNSIGNED NOT NULL COMMENT '场次 ID，便于按场统计发放率',
  `shop_id`      BIGINT UNSIGNED NOT NULL COMMENT '冗余门店 ID，权限与报表按店过滤',
  `character_id` BIGINT UNSIGNED NOT NULL COMMENT '发放时的角色 ID（固定发放，不随机）',
  `card_no`      VARCHAR(16) NOT NULL COMMENT '卡面编号，如 03/06（角色序号/本主题在线角色数）',
  `asset_url`    VARCHAR(512) NULL COMMENT '发放时的角色立绘快照；NULL 表示无立绘，前端走文字卡',
  `status`       ENUM('ISSUED','VOID') NOT NULL DEFAULT 'ISSUED' COMMENT 'ISSUED=已发放；VOID=核销撤回后作废',
  `issued_at`    DATETIME NOT NULL COMMENT '发放时点（核销成功时间）',
  `voided_at`    DATETIME NULL COMMENT '作废时点（核销撤回）',
  `created_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_role_card_order` (`order_id`),
  KEY `idx_order_role_card_slot` (`slot_id`),
  KEY `idx_order_role_card_character` (`character_id`),
  KEY `idx_order_role_card_shop_status` (`shop_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='玩家角色卡发放记录（P1 道具箱，固定发放，不抽卡）';

-- 老库回填：仅对「已核销且仍有生效角色分配」的历史订单补卡，数据全部来自现有表。
-- INSERT IGNORE + UNIQUE(order_id) 保证重复执行不产生第二张卡；无生效角色时不回填，不编造。
INSERT IGNORE INTO `order_role_card`
  (`order_id`, `slot_id`, `shop_id`, `character_id`, `card_no`, `asset_url`, `status`, `issued_at`)
SELECT
  o.id,
  o.slot_id,
  o.shop_id,
  c.character_id,
  CONCAT(
    LPAD(LEAST(COALESCE(NULLIF(ch.sort_no, 0), 0) + 1, total.cnt), 2, '0'),
    '/',
    LPAD(total.cnt, 2, '0')
  ),
  ch.portrait_url,
  'ISSUED',
  COALESCE(o.checked_in_at, o.updated_at)
FROM `booking_order` o
JOIN `slot_character_cast` c
  ON c.order_id = o.id AND c.active_flag = 1 AND c.status = 'ASSIGNED'
JOIN `theme_character` ch
  ON ch.id = c.character_id
JOIN (
  SELECT theme_id, COUNT(*) AS cnt
    FROM `theme_character`
   WHERE status = 'ONLINE'
   GROUP BY theme_id
) total ON total.theme_id = ch.theme_id
WHERE o.checked_in_at IS NOT NULL
  AND o.status IN ('CHECKED_IN', 'IN_PROGRESS', 'COMPLETED');
