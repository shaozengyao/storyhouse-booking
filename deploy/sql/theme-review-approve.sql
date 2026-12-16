-- =============================================================================
-- 【已停用】主题审核放行（V1 受控脚本，不做运营工作台）
-- B2.5 块④ 起：审核通过/驳回/下线统一走运营端 /ops/themes/reviews 与
--   /ops/themes/:themeId/take-down，本文件仅为应急回退保留（30 天后移除），
--   禁止在新流程中执行。
-- 执行前设置：
--   SET @theme_id = 1; SET @submit_no = 1; SET @ops_user_id = 1; SET @review_note = '资料齐全';
-- 仅允许 PENDING -> APPROVED；重复执行 affectedRows=0，不产生第二条审计。
-- =============================================================================

SET @theme_id = IFNULL(@theme_id, 0);
SET @submit_no = IFNULL(@submit_no, 0);
SET @ops_user_id = IFNULL(@ops_user_id, NULL);
SET @review_note = IFNULL(@review_note, '审核通过');

START TRANSACTION;

UPDATE theme_review
   SET status = 'APPROVED', reviewer_ops_user_id = @ops_user_id,
       review_note = @review_note, reviewed_at = NOW()
 WHERE theme_id = @theme_id AND submit_no = @submit_no AND status = 'SUBMITTED';

UPDATE theme
   SET review_status = 'APPROVED', reviewed_at = NOW()
 WHERE id = @theme_id AND review_status = 'PENDING';

INSERT INTO audit_log
  (shop_id, actor_id, actor_role, app_source, action, object_type, object_id, reason, after_data)
SELECT t.shop_id, @ops_user_id, 'OPS', 'OPS', 'THEME_REVIEW_APPROVE', 'theme', t.id,
       @review_note, JSON_OBJECT('from', 'PENDING', 'to', 'APPROVED', 'submitNo', @submit_no)
  FROM theme t
 WHERE t.id = @theme_id AND t.review_status = 'APPROVED'
   AND EXISTS (
     SELECT 1 FROM theme_review r
      WHERE r.theme_id = @theme_id AND r.submit_no = @submit_no
        AND r.status = 'APPROVED' AND r.reviewed_at >= DATE_SUB(NOW(), INTERVAL 5 SECOND));

COMMIT;
