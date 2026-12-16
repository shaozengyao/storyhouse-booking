-- =============================================================================
-- 应用账号最小权限（B0-4）
-- 用法：由 DBA 执行；口令不写在本文件，由 deploy/sql/apply-grants.sh 渲染注入。
-- 原则：不 GRANT ALL、不使用 '%'、审计/同意/核销流水只允许 SELECT+INSERT。
-- 旧账号保留一个发布周期灰度回退，确认无 1142 后再 DROP USER。
-- =============================================================================

CREATE USER IF NOT EXISTS '__APP_DB_USER__'@'__APP_DB_HOST__' IDENTIFIED BY '__APP_DB_PASSWORD__';

-- 业务主数据：读写（无 DELETE）
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_rule_config TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_app_config TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.room TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.room_theme TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_tag TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_asset TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_role_requirement TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_review TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.slot TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.slot_role_requirement TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.slot_daily_offer TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.booking_order TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.order_participant TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.payment_record TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.refund_record TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.checkin_code TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.idempotency_record TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.notification_record TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.task TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_skill TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_shop TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_member TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.checklist_template TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.checklist_template_item TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.checklist_record TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.checklist_record_item TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.ai_quota TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.ai_request_log TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.ai_asset TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.ai_material_item TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.share_link TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.share_visit TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.wx_user TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.wx_user_shop TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.wx_user_contact TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.subscribe_grant TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.qr_code TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.notification_template TO '__APP_DB_USER__'@'__APP_DB_HOST__';

-- B2 导入与周报：批次/逐行结果/周报快照均为读写（无 DELETE）
GRANT SELECT, INSERT, UPDATE ON storyhouse.import_batch TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.import_row TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_weekly_report TO '__APP_DB_USER__'@'__APP_DB_HOST__';

-- 登录与成员关系：登录需更新 last_login_at，成员关系可维护
GRANT SELECT, INSERT, UPDATE ON storyhouse.user_account TO '__APP_DB_USER__'@'__APP_DB_HOST__';

-- 只追加/证据表：禁止 UPDATE/DELETE
GRANT SELECT, INSERT ON storyhouse.audit_log TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT ON storyhouse.user_consent TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT ON storyhouse.checkin_record TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT ON storyhouse.order_change_log TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT, INSERT ON storyhouse.track_event TO '__APP_DB_USER__'@'__APP_DB_HOST__';

-- 统计视图：只读（B1-3 归因矩阵 / 看板实收同源）
GRANT SELECT ON storyhouse.v_slot_role_coverage TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT ON storyhouse.v_order_attribution TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT ON storyhouse.v_revenue_ledger TO '__APP_DB_USER__'@'__APP_DB_HOST__';

-- 平台/运营：只读
GRANT SELECT ON storyhouse.tenant TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT ON storyhouse.tenant_plan TO '__APP_DB_USER__'@'__APP_DB_HOST__';
GRANT SELECT ON storyhouse.ops_user TO '__APP_DB_USER__'@'__APP_DB_HOST__';

FLUSH PRIVILEGES;
