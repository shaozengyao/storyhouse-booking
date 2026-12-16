-- =============================================================================
-- 应用账号最小权限（B0-4）
-- 用法：由 DBA 在目标库执行；__APP_DB_PASSWORD__ 由密钥管理替换，禁止入库。
-- 原则：不 GRANT ALL、不使用 '%'、审计/同意/核销流水只允许 SELECT+INSERT。
-- 旧账号保留一个发布周期灰度回退，确认无 1142 后再 DROP USER。
-- =============================================================================

CREATE USER IF NOT EXISTS 'sh_app'@'10.20.%' IDENTIFIED BY '__APP_DB_PASSWORD__';

-- 业务主数据：读写（无 DELETE）
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_rule_config TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_app_config TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.room TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.room_theme TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_tag TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_asset TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_role_requirement TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_review TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.slot TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.slot_role_requirement TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.slot_daily_offer TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.booking_order TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.order_participant TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.payment_record TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.refund_record TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.checkin_code TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.idempotency_record TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.notification_record TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.task TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_skill TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_shop TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_member TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.checklist_template TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.checklist_template_item TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.checklist_record TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.checklist_record_item TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.ai_quota TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.ai_request_log TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.ai_asset TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.ai_material_item TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.share_link TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.share_visit TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.wx_user TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.wx_user_shop TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.wx_user_contact TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.subscribe_grant TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.qr_code TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.notification_template TO 'sh_app'@'10.20.%';

-- B2 导入与周报：批次/逐行结果/周报快照均为读写（无 DELETE）
GRANT SELECT, INSERT, UPDATE ON storyhouse.import_batch TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.import_row TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_weekly_report TO 'sh_app'@'10.20.%';

-- 登录与成员关系：登录需更新 last_login_at，成员关系可维护
GRANT SELECT, INSERT, UPDATE ON storyhouse.user_account TO 'sh_app'@'10.20.%';

-- 只追加/证据表：禁止 UPDATE/DELETE
GRANT SELECT, INSERT ON storyhouse.audit_log TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT ON storyhouse.user_consent TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT ON storyhouse.checkin_record TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT ON storyhouse.order_change_log TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT ON storyhouse.track_event TO 'sh_app'@'10.20.%';

-- B2-1 员工自助：打卡点/打卡流水/补卡/请假/绑定均为读写（无 DELETE）
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_attendance_site TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_attendance TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_makeup_request TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_leave TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_wechat_bind TO 'sh_app'@'10.20.%';

-- B2-1 修复：唯一店长本人请假的平台确认工单（创建/关闭 + 处理留痕），仍无 DELETE
GRANT SELECT, INSERT, UPDATE ON storyhouse.ops_ticket TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT ON storyhouse.ops_ticket_action TO 'sh_app'@'10.20.%';

-- 统计视图：只读（B1-3 归因矩阵 / 看板实收同源）
GRANT SELECT ON storyhouse.v_slot_role_coverage TO 'sh_app'@'10.20.%';
GRANT SELECT ON storyhouse.v_order_attribution TO 'sh_app'@'10.20.%';
GRANT SELECT ON storyhouse.v_revenue_ledger TO 'sh_app'@'10.20.%';
GRANT SELECT ON storyhouse.v_staff_income TO 'sh_app'@'10.20.%';

-- 平台/运营：只读
GRANT SELECT ON storyhouse.tenant TO 'sh_app'@'10.20.%';
GRANT SELECT ON storyhouse.tenant_plan TO 'sh_app'@'10.20.%';
GRANT SELECT ON storyhouse.ops_user TO 'sh_app'@'10.20.%';

FLUSH PRIVILEGES;
