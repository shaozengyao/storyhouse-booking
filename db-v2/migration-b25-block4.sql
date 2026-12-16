-- =============================================================================
-- B2.5 块 ④：供给上新线上化（主题审核工作台 + AI-08 + 放行下线）
-- 说明：本文件为 db-v2/migration.sql 的增量补丁，可重复执行。
-- 范围：仅新增 theme_review.reviewer_user_id；
--       不涉及 customer_favorite（归块 ③），不新增业务表、不改既有列。
--       （status, submitted_at）待审索引按需求边界暂不随本迁移添加。
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b25_block4_reviewer`;

DELIMITER $$
CREATE PROCEDURE `sp_b25_block4_reviewer`()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'theme_review'
       AND column_name = 'reviewer_user_id'
  ) THEN
    ALTER TABLE `theme_review`
      ADD COLUMN `reviewer_user_id` BIGINT UNSIGNED NULL
        COMMENT '审核人（user_account.id；运营账号现由 STAFF + REGIONAL_OPS 承担）'
        AFTER `reviewer_ops_user_id`;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25_block4_reviewer`();
DROP PROCEDURE IF EXISTS `sp_b25_block4_reviewer`;
