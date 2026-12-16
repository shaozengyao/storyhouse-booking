-- =============================================================================
-- B2.5 块 ④ 回滚：移除 theme_review.reviewer_user_id
-- 注意：回滚会丢失运营审核人留痕；audit_log 中的 THEME_REVIEW_DECIDE 记录仍保留。
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b25_block4_rollback`;

DELIMITER $$
CREATE PROCEDURE `sp_b25_block4_rollback`()
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'theme_review'
       AND column_name = 'reviewer_user_id'
  ) THEN
    ALTER TABLE `theme_review` DROP COLUMN `reviewer_user_id`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25_block4_rollback`();
DROP PROCEDURE IF EXISTS `sp_b25_block4_rollback`;
