-- =============================================================================
-- 应用账号最小权限（B0-4）
-- 用法：由 DBA 在目标库执行；__APP_DB_PASSWORD__ 由密钥管理替换，禁止入库。
-- 原则：不 GRANT ALL、不使用 '%'、审计/同意/核销流水只允许 SELECT+INSERT。
-- 顺序：本脚本必须在 db-v2/migration.sql、migration-b0-notification.sql、
--       migration-b2-1-staff.sql、migration-b2-1-fix.sql、migration-b25-block1.sql、
--       migration-npc-p0.sql、migration-npc-gap.sql、migration-b26-role.sql、
--       migration-b26-cast.sql、migration-b27-addon.sql、migration-b27-refund.sql
--       、migration-b3-2-finance.sql、migration-p1-role-card.sql
--       全部执行完之后运行（v_finance_daily 由 migration-b25-block1.sql 创建，
--       并在 migration-b27-addon.sql 中被视图替换为「票款 + 加购应收」口径）。
--       MySQL 对不存在的表执行 GRANT 会报 1146 并中断，导致后面的授权整段丢失
--       （历史上因此出现过 B2-1 五张表零授权、应用侧 1142）。脚本开头有前置守卫，
--       缺表时直接中止且不做任何授权，执行尾部有自检查询（返回 0 行才算通过）。
-- 旧账号保留一个发布周期灰度回退，确认无 1142 后再 DROP USER。
-- =============================================================================

CREATE USER IF NOT EXISTS 'sh_app'@'10.20.%' IDENTIFIED BY '__APP_DB_PASSWORD__';

-- 本脚本所有对象都硬编码 storyhouse 库；显式选库，避免 DBA 直接按 README 执行时
-- 因未带库名在 DROP PROCEDURE / GRANT 处报 1046。
USE storyhouse;

-- -----------------------------------------------------------------------------
-- 0. 前置守卫：B2-1 依赖表与 B2.5 对账视图必须已由迁移创建，否则立即中止（不留半授权状态）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_grant_preflight`;

DELIMITER $$
CREATE PROCEDURE `sp_grant_preflight`()
BEGIN
  DECLARE v_missing TEXT DEFAULT NULL;
  DECLARE v_msg TEXT DEFAULT NULL;
  DECLARE v_count INT DEFAULT 0;
  SELECT GROUP_CONCAT(t.name ORDER BY t.name SEPARATOR ',') INTO v_missing
    FROM (SELECT 'shop_attendance_site' AS name
          UNION ALL SELECT 'staff_attendance'
          UNION ALL SELECT 'staff_makeup_request'
          UNION ALL SELECT 'staff_leave'
          UNION ALL SELECT 'staff_wechat_bind'
          UNION ALL SELECT 'ops_ticket'
          UNION ALL SELECT 'ops_ticket_action'
          UNION ALL SELECT 'task_time_log'
          UNION ALL SELECT 'staff_shift_request'
          UNION ALL SELECT 'staff_credit'
          UNION ALL SELECT 'staff_credit_log'
          UNION ALL SELECT 'gap_invite'
          UNION ALL SELECT 'v_finance_daily') t
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'storyhouse' AND table_name = t.name
   );
  IF v_missing IS NOT NULL THEN
    -- MESSAGE_TEXT 上限 128 字节：缺多张表时先单独输出名单，再用短消息中止（避免 1648 丢名单）
    SET v_count = CHAR_LENGTH(v_missing) - CHAR_LENGTH(REPLACE(v_missing, ',', '')) + 1;
    SELECT v_missing AS missing_grant_objects;
    SET v_msg = CONCAT('授权中止（未授权）：缺 ', v_count, ' 个表/视图，名单见上一行');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$
DELIMITER ;

CALL sp_grant_preflight();
DROP PROCEDURE IF EXISTS `sp_grant_preflight`;


-- -----------------------------------------------------------------------------
-- 0.1 前置守卫：B2.6 角色/服装/选角意愿 3 张表必须已由迁移创建，
--     否则在任何 GRANT 之前中止（避免发布后公开主题详情 1142）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b26`;

DELIMITER $$
CREATE PROCEDURE `sp_grant_preflight_b26`()
BEGIN
  DECLARE v_missing TEXT DEFAULT NULL;
  DECLARE v_msg TEXT DEFAULT NULL;
  DECLARE v_count INT DEFAULT 0;
  SELECT GROUP_CONCAT(t.name ORDER BY t.name SEPARATOR ',') INTO v_missing
    FROM (SELECT 'theme_character' AS name
          UNION ALL SELECT 'theme_costume'
          UNION ALL SELECT 'theme_character_intent') t
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'storyhouse' AND table_name = t.name
   );
  IF v_missing IS NOT NULL THEN
    SET v_count = CHAR_LENGTH(v_missing) - CHAR_LENGTH(REPLACE(v_missing, ',', '')) + 1;
    SELECT v_missing AS missing_b26_tables;
    SET v_msg = CONCAT('B2.6 授权中止（未授权）：缺 ', v_count, ' 张表，名单见上一行');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  -- 表在但列缺失同样是半迁移：公开主题详情会查 costume_included
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'storyhouse'
       AND table_name = 'shop_rule_config'
       AND column_name = 'costume_included'
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'B2.6 授权中止（未授权）：shop_rule_config 缺 costume_included 列';
  END IF;
END$$
DELIMITER ;

CALL sp_grant_preflight_b26();
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b26`;


-- -----------------------------------------------------------------------------
-- 0.2 前置守卫：B2.6 二期「场次角色分配」表必须已由迁移创建，
--     否则在任何 GRANT 之前中止（避免选角工作台 1142）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b26_cast`;

DELIMITER $$
CREATE PROCEDURE `sp_grant_preflight_b26_cast`()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'storyhouse' AND table_name = 'slot_character_cast'
  ) THEN
    SELECT 'slot_character_cast' AS missing_b26_cast_tables;
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'B2.6 二期授权中止（未授权）：缺 slot_character_cast，请先执行 migration-b26-cast.sql';
  END IF;
END$$
DELIMITER ;

CALL sp_grant_preflight_b26_cast();
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b26_cast`;


-- -----------------------------------------------------------------------------
-- 0.2b 前置守卫：P1 角色卡发放表必须已由 migration-p1-role-card.sql 创建，
--      否则在任何 GRANT 之前中止（避免道具箱 1142）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_grant_preflight_p1_card`;

DELIMITER $$
CREATE PROCEDURE `sp_grant_preflight_p1_card`()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'storyhouse' AND table_name = 'order_role_card'
  ) THEN
    SELECT 'order_role_card' AS missing_p1_card_tables;
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'P1 授权中止（未授权）：缺 order_role_card，请先执行 migration-p1-role-card.sql';
  END IF;
END$$
DELIMITER ;

CALL sp_grant_preflight_p1_card();
DROP PROCEDURE IF EXISTS `sp_grant_preflight_p1_card`;


-- -----------------------------------------------------------------------------
-- 0.3 前置守卫：B2.7-1 加购 6 张表 + booking_order.addon_amount 必须已由迁移创建，
--     否则在任何 GRANT 之前中止（避免收银台加购 / 主题详情 1142）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b27`;

DELIMITER $$
CREATE PROCEDURE `sp_grant_preflight_b27`()
BEGIN
  DECLARE v_missing TEXT DEFAULT NULL;
  DECLARE v_msg TEXT DEFAULT NULL;
  DECLARE v_count INT DEFAULT 0;
  SELECT GROUP_CONCAT(t.name ORDER BY t.name SEPARATOR ',') INTO v_missing
    FROM (SELECT 'addon_sku' AS name
          UNION ALL SELECT 'addon_resource'
          UNION ALL SELECT 'addon_slot_capacity'
          UNION ALL SELECT 'addon_resource_capacity'
          UNION ALL SELECT 'order_addon'
          UNION ALL SELECT 'addon_payment') t
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'storyhouse' AND table_name = t.name
   );
  IF v_missing IS NOT NULL THEN
    SET v_count = CHAR_LENGTH(v_missing) - CHAR_LENGTH(REPLACE(v_missing, ',', '')) + 1;
    SELECT v_missing AS missing_b27_tables;
    SET v_msg = CONCAT('B2.7-1 授权中止（未授权）：缺 ', v_count, ' 张表，名单见上一行');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  -- 表在但列缺失同样是半迁移：加购应收口径会读 booking_order.addon_amount
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'storyhouse'
       AND table_name = 'booking_order'
       AND column_name = 'addon_amount'
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'B2.7-1 授权中止（未授权）：booking_order 缺 addon_amount 列';
  END IF;
END$$
DELIMITER ;

CALL sp_grant_preflight_b27();
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b27`;


-- -----------------------------------------------------------------------------
-- 0.4 前置守卫：B2.7-2 分项退款（refund_item + refund_record 两列）必须已由迁移创建，
--     否则在任何 GRANT 之前中止（避免退款队列 1142）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b27_2`;

DELIMITER $$
CREATE PROCEDURE `sp_grant_preflight_b27_2`()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'storyhouse' AND table_name = 'refund_item'
  ) THEN
    SELECT 'refund_item' AS missing_b27_2_tables;
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'B2.7-2 授权中止（未授权）：缺 refund_item，请先执行 migration-b27-refund.sql';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'storyhouse'
       AND table_name = 'refund_record'
       AND column_name = 'item_mode'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'storyhouse'
       AND table_name = 'refund_record'
       AND column_name = 'refunded_amount'
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'B2.7-2 授权中止（未授权）：refund_record 缺 item_mode/refunded_amount 列';
  END IF;
END$$
DELIMITER ;

CALL sp_grant_preflight_b27_2();
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b27_2`;


-- -----------------------------------------------------------------------------
-- 0.6 前置守卫：B3-1 平台运营身份/巡检/运营位表必须已由基线迁移创建，
--     否则在任何 GRANT 之前中止（避免平台登录 1142）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b31`;

DELIMITER $$
CREATE PROCEDURE `sp_grant_preflight_b31`()
BEGIN
  DECLARE v_missing TEXT DEFAULT NULL;
  DECLARE v_msg TEXT DEFAULT NULL;
  DECLARE v_count INT DEFAULT 0;
  SELECT GROUP_CONCAT(t.name ORDER BY t.name SEPARATOR ',') INTO v_missing
    FROM (SELECT 'ops_user' AS name
          UNION ALL SELECT 'ops_role'
          UNION ALL SELECT 'ops_role_permission'
          UNION ALL SELECT 'sys_permission'
          UNION ALL SELECT 'shop_inspection'
          UNION ALL SELECT 'shop_inspection_item'
          UNION ALL SELECT 'promo_banner') t
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'storyhouse' AND table_name = t.name
   );
  IF v_missing IS NOT NULL THEN
    SET v_count = CHAR_LENGTH(v_missing) - CHAR_LENGTH(REPLACE(v_missing, ',', '')) + 1;
    SELECT v_missing AS missing_b31_tables;
    SET v_msg = CONCAT('B3-1 授权中止（未授权）：缺 ', v_count, ' 张表，名单见上一行');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
END$$
DELIMITER ;

CALL sp_grant_preflight_b31();
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b31`;


-- -----------------------------------------------------------------------------
-- 0.7 前置守卫：B3-2 账实一致（export_task + 复用 payment_reconcile*）必须已由迁移创建，
--     否则在任何 GRANT 之前中止（避免导出中心 / 日终对账 1142）
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b32`;

DELIMITER $$
CREATE PROCEDURE `sp_grant_preflight_b32`()
BEGIN
  DECLARE v_missing TEXT DEFAULT NULL;
  DECLARE v_msg TEXT DEFAULT NULL;
  DECLARE v_count INT DEFAULT 0;
  SELECT GROUP_CONCAT(t.name ORDER BY t.name SEPARATOR ',') INTO v_missing
    FROM (SELECT 'export_task' AS name
          UNION ALL SELECT 'payment_reconcile'
          UNION ALL SELECT 'payment_reconcile_diff') t
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'storyhouse' AND table_name = t.name
   );
  IF v_missing IS NOT NULL THEN
    SET v_count = CHAR_LENGTH(v_missing) - CHAR_LENGTH(REPLACE(v_missing, ',', '')) + 1;
    SELECT v_missing AS missing_b32_tables;
    SET v_msg = CONCAT('B3-2 授权中止（未授权）：缺 ', v_count, ' 张表，名单见上一行');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  -- 表在但列缺失同样是半迁移：日终对账会读新指标列，退款导出按 shop_id 过滤
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'storyhouse'
       AND table_name = 'payment_reconcile'
       AND column_name = 'ticket_fen'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'storyhouse'
       AND table_name = 'refund_record'
       AND column_name = 'shop_id'
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'B3-2 授权中止（未授权）：payment_reconcile 缺 ticket_fen 或 refund_record 缺 shop_id';
  END IF;
END$$
DELIMITER ;

CALL sp_grant_preflight_b32();
DROP PROCEDURE IF EXISTS `sp_grant_preflight_b32`;


-- 业务主数据：读写（无 DELETE）
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_rule_config TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.shop_app_config TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.room TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.room_theme TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_tag TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_asset TO 'sh_app'@'10.20.%';
-- 注：theme_asset / room_theme 的「替换式保存」用 deleted_at 软删
--     （db-v2/migration-b25-block4-soft-delete.sql），读取过滤 deleted_at IS NULL，
--     因此这两张表保持无 DELETE；不要为业务便利放开 DELETE。
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_role_requirement TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_review TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.slot TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.slot_role_requirement TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.slot_daily_offer TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.booking_order TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.order_participant TO 'sh_app'@'10.20.%';
-- P1 角色卡：只允许查询/发放/作废（UPDATE status），不授予 DELETE
GRANT SELECT, INSERT, UPDATE ON storyhouse.order_role_card TO 'sh_app'@'10.20.%';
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
-- B2.5 块 ③：关注用软删除（removed_at），仍不授予 DELETE
GRANT SELECT, INSERT, UPDATE ON storyhouse.customer_favorite TO 'sh_app'@'10.20.%';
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

-- B2-1 员工自助：打卡/补卡/请假/绑定为读写（无 DELETE）；
-- 打卡点当前仅被读取（无管理接口），按实际查询只给 SELECT。
GRANT SELECT ON storyhouse.shop_attendance_site TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_attendance TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_makeup_request TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_leave TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_wechat_bind TO 'sh_app'@'10.20.%';

-- B2-1 修复：唯一店长本人请假的平台确认工单（创建/关闭 + 处理留痕），仍无 DELETE
GRANT SELECT, INSERT, UPDATE ON storyhouse.ops_ticket TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT ON storyhouse.ops_ticket_action TO 'sh_app'@'10.20.%';

-- NPC 工作台 P0：时间轴事件流只追加（补卡/更正也是新增事件，不 UPDATE）；
-- 换班申请需要状态流转，给读写；两张表均无 DELETE。
GRANT SELECT, INSERT ON storyhouse.task_time_log TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_shift_request TO 'sh_app'@'10.20.%';

-- B2.5 ⑤ NPC 缺口（规格 v1.2）：信用分需要累加更新，给读写；信用流水只追加（不 UPDATE）；
-- 补位邀请需要状态流转（SENT→ACCEPTED/DECLINED/EXPIRED）与冷却写入，给读写。三张表均无 DELETE。
GRANT SELECT, INSERT, UPDATE ON storyhouse.staff_credit TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT ON storyhouse.staff_credit_log TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.gap_invite TO 'sh_app'@'10.20.%';

-- B2.6 角色 / 服装 / 选角意愿：读写（无 DELETE）
-- 角色与服装的「移除」= 保存时置 status=OFFLINE；选角意愿的「改选」= 旧行置 CANCELLED，
-- 均不物理删除，因此这里不放开 DELETE。
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_character TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_costume TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.theme_character_intent TO 'sh_app'@'10.20.%';

-- B2.6 二期：场次角色分配。释放 = status='RELEASED' + active_flag=NULL，不物理删除，
-- 因此同样不放开 DELETE（唯一键靠 active_flag 的 NULL 复用）。
GRANT SELECT, INSERT, UPDATE ON storyhouse.slot_character_cast TO 'sh_app'@'10.20.%';

-- B2.7-1 加购：SKU/资源位/容量计数/加购项/加购收款关联，读写（无 DELETE）。
-- 下架 = status；取消/退款 = status + active_flag=NULL；容量计数只做 UPDATE，
-- 因此这里同样不放开 DELETE。押金与分项退款执行留 B2.7-2/B2.7-5。
GRANT SELECT, INSERT, UPDATE ON storyhouse.addon_sku TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.addon_resource TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.addon_slot_capacity TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.addon_resource_capacity TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.order_addon TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.addon_payment TO 'sh_app'@'10.20.%';

-- B2.7-2 分项退款：逐项审批/执行只做状态流转（status），不物理删除，
-- 因此只给 SELECT / INSERT / UPDATE，不放开 DELETE。
GRANT SELECT, INSERT, UPDATE ON storyhouse.refund_item TO 'sh_app'@'10.20.%';

-- 统计视图：只读（B1-3 归因矩阵 / 看板实收同源）
GRANT SELECT ON storyhouse.v_slot_role_coverage TO 'sh_app'@'10.20.%';
GRANT SELECT ON storyhouse.v_order_attribution TO 'sh_app'@'10.20.%';
GRANT SELECT ON storyhouse.v_revenue_ledger TO 'sh_app'@'10.20.%';
GRANT SELECT ON storyhouse.v_staff_income TO 'sh_app'@'10.20.%';
-- B2.5 块① 对账视图：只读；缺这个授权会让 /store/finance/reconciliation 直接 1142→500
GRANT SELECT ON storyhouse.v_finance_daily TO 'sh_app'@'10.20.%';

-- 平台/运营：只读
GRANT SELECT ON storyhouse.tenant TO 'sh_app'@'10.20.%';
GRANT SELECT ON storyhouse.tenant_plan TO 'sh_app'@'10.20.%';
-- B3-1 平台登录：ops_user 需 UPDATE 记 last_login_at / 改密（历史仅 SELECT 会导致 1142）；
-- B3-1b 平台账号页（OPS-07）需 INSERT 新建账号，仍不授予 DELETE
GRANT SELECT, INSERT, UPDATE ON storyhouse.ops_user TO 'sh_app'@'10.20.%';
-- 平台角色与权限码：登录时解析 ops_role_permission，只读
GRANT SELECT ON storyhouse.ops_role TO 'sh_app'@'10.20.%';
GRANT SELECT ON storyhouse.ops_role_permission TO 'sh_app'@'10.20.%';
-- 门店巡检：只看新增，不允许改历史结论（无 UPDATE/DELETE）
GRANT SELECT, INSERT ON storyhouse.shop_inspection TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT ON storyhouse.shop_inspection_item TO 'sh_app'@'10.20.%';
-- 运营位：新建/编辑/发布走状态流转，不物理删除
GRANT SELECT, INSERT, UPDATE ON storyhouse.promo_banner TO 'sh_app'@'10.20.%';
-- B3-1b 巡检模板：读 dict_item(inspection_item) 的 12 项文案；历史上该表零授权会导致 1142
GRANT SELECT ON storyhouse.dict_item TO 'sh_app'@'10.20.%';

-- B3-2 账实一致：导出任务需要状态流转（PENDING→RUNNING→SUCCESS/PARTIAL/FAILED/EXPIRED），
-- 对账批次与差异队列需要结案写回；三类表均无 DELETE（证据只追加/改状态，不物理删除）。
GRANT SELECT, INSERT, UPDATE ON storyhouse.export_task TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.payment_reconcile TO 'sh_app'@'10.20.%';
GRANT SELECT, INSERT, UPDATE ON storyhouse.payment_reconcile_diff TO 'sh_app'@'10.20.%';

FLUSH PRIVILEGES;

-- -----------------------------------------------------------------------------
-- 尾置自检：以下查询应返回 0 行；有输出即为缺授权的表（按表名核对上面 GRANT）
-- -----------------------------------------------------------------------------
SELECT t.table_name AS missing_table
  FROM information_schema.tables t
 WHERE t.table_schema = 'storyhouse'
   AND t.table_name IN ('shop_attendance_site','staff_attendance','staff_makeup_request',
                        'staff_leave','staff_wechat_bind','ops_ticket','ops_ticket_action',
                        'task_time_log','staff_shift_request','v_finance_daily',
                        'staff_credit','staff_credit_log','gap_invite')
   AND NOT EXISTS (
     SELECT 1 FROM information_schema.table_privileges p
      WHERE p.table_schema = t.table_schema
        AND p.table_name = t.table_name
        AND p.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
        AND p.privilege_type = 'SELECT'
   );

-- B2.6 自检 1：3 张表必须同时具备 SELECT / INSERT / UPDATE，返回 0 行才算通过
SELECT t.table_name AS b26_table, p.privilege_type AS missing_privilege
  FROM information_schema.tables t
  JOIN (SELECT 'SELECT' AS privilege_type
        UNION ALL SELECT 'INSERT'
        UNION ALL SELECT 'UPDATE') p
 WHERE t.table_schema = 'storyhouse'
   AND t.table_name IN ('theme_character','theme_costume','theme_character_intent')
   AND NOT EXISTS (
     SELECT 1 FROM information_schema.table_privileges tp
      WHERE tp.table_schema = t.table_schema
        AND tp.table_name = t.table_name
        AND tp.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
        AND tp.privilege_type = p.privilege_type
   );

-- B2.6 自检 2：不得出现多授的 DELETE，返回 0 行才算通过
SELECT p.table_name AS b26_unexpected_delete
  FROM information_schema.table_privileges p
 WHERE p.table_schema = 'storyhouse'
   AND p.table_name IN ('theme_character','theme_costume','theme_character_intent')
   AND p.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
   AND p.privilege_type = 'DELETE';

-- B2.6 二期自检：slot_character_cast 必须同时具备 SELECT / INSERT / UPDATE，返回 0 行才算通过
SELECT t.table_name AS b26_cast_table, p.privilege_type AS missing_privilege
  FROM information_schema.tables t
  JOIN (SELECT 'SELECT' AS privilege_type
        UNION ALL SELECT 'INSERT'
        UNION ALL SELECT 'UPDATE') p
 WHERE t.table_schema = 'storyhouse'
   AND t.table_name = 'slot_character_cast'
   AND NOT EXISTS (
     SELECT 1 FROM information_schema.table_privileges tp
      WHERE tp.table_schema = t.table_schema
        AND tp.table_name = t.table_name
        AND tp.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
        AND tp.privilege_type = p.privilege_type
   );

-- B2.6 二期自检：slot_character_cast 不得有 DELETE，返回 0 行才算通过
SELECT p.table_name AS b26_cast_unexpected_delete
  FROM information_schema.table_privileges p
 WHERE p.table_schema = 'storyhouse'
   AND p.table_name = 'slot_character_cast'
   AND p.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
   AND p.privilege_type = 'DELETE';

-- B2.7-1 自检 1：6 张加购表必须同时具备 SELECT / INSERT / UPDATE，返回 0 行才算通过
SELECT t.table_name AS b27_table, p.privilege_type AS missing_privilege
  FROM information_schema.tables t
  JOIN (SELECT 'SELECT' AS privilege_type
        UNION ALL SELECT 'INSERT'
        UNION ALL SELECT 'UPDATE') p
 WHERE t.table_schema = 'storyhouse'
   AND t.table_name IN ('addon_sku','addon_resource','addon_slot_capacity',
                        'addon_resource_capacity','order_addon','addon_payment')
   AND NOT EXISTS (
     SELECT 1 FROM information_schema.table_privileges tp
      WHERE tp.table_schema = t.table_schema
        AND tp.table_name = t.table_name
        AND tp.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
        AND tp.privilege_type = p.privilege_type
   );

-- B2.7-1 自检 2：6 张加购表不得出现 DELETE，返回 0 行才算通过
SELECT p.table_name AS b27_unexpected_delete, p.privilege_type
  FROM information_schema.table_privileges p
 WHERE p.table_schema = 'storyhouse'
   AND p.table_name IN ('addon_sku','addon_resource','addon_slot_capacity',
                        'addon_resource_capacity','order_addon','addon_payment')
   AND p.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
   AND p.privilege_type = 'DELETE';

-- B2.7-2 自检 1：refund_item 必须同时具备 SELECT / INSERT / UPDATE，返回 0 行才算通过
SELECT t.table_name AS b27_2_table, p.privilege_type AS missing_privilege
  FROM information_schema.tables t
  JOIN (SELECT 'SELECT' AS privilege_type
        UNION ALL SELECT 'INSERT'
        UNION ALL SELECT 'UPDATE') p
 WHERE t.table_schema = 'storyhouse'
   AND t.table_name = 'refund_item'
   AND NOT EXISTS (
     SELECT 1 FROM information_schema.table_privileges tp
      WHERE tp.table_schema = t.table_schema
        AND tp.table_name = t.table_name
        AND tp.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
        AND tp.privilege_type = p.privilege_type
   );

-- B2.7-2 自检 2：refund_item 不得出现 DELETE，返回 0 行才算通过
SELECT p.table_name AS b27_2_unexpected_delete, p.privilege_type
  FROM information_schema.table_privileges p
 WHERE p.table_schema = 'storyhouse'
   AND p.table_name = 'refund_item'
   AND p.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
   AND p.privilege_type = 'DELETE';

-- B3-1 自检 1：平台登录/巡检/运营位必须的权限，返回 0 行才算通过
SELECT t.table_name AS b31_table, p.privilege_type AS missing_privilege
  FROM information_schema.tables t
  JOIN (SELECT 'ops_user' AS table_name, 'SELECT' AS privilege_type
        UNION ALL SELECT 'ops_user', 'INSERT'
        UNION ALL SELECT 'ops_user', 'UPDATE'
        UNION ALL SELECT 'ops_role', 'SELECT'
        UNION ALL SELECT 'ops_role_permission', 'SELECT'
        UNION ALL SELECT 'shop_inspection', 'SELECT'
        UNION ALL SELECT 'shop_inspection', 'INSERT'
        UNION ALL SELECT 'shop_inspection_item', 'SELECT'
        UNION ALL SELECT 'shop_inspection_item', 'INSERT'
        UNION ALL SELECT 'promo_banner', 'SELECT'
        UNION ALL SELECT 'promo_banner', 'INSERT'
        UNION ALL SELECT 'promo_banner', 'UPDATE'
        UNION ALL SELECT 'dict_item', 'SELECT') p
 WHERE t.table_schema = 'storyhouse'
   AND t.table_name = p.table_name
   AND NOT EXISTS (
     SELECT 1 FROM information_schema.table_privileges tp
      WHERE tp.table_schema = t.table_schema
        AND tp.table_name = t.table_name
        AND tp.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
        AND tp.privilege_type = p.privilege_type
   );

-- B3-1 自检 2：巡检/运营位/身份表不得出现 DELETE，返回 0 行才算通过
SELECT p.table_name AS b31_unexpected_delete, p.privilege_type
  FROM information_schema.table_privileges p
 WHERE p.table_schema = 'storyhouse'
   AND p.table_name IN ('ops_user','ops_role','ops_role_permission','shop_inspection',
                        'shop_inspection_item','promo_banner','dict_item')
   AND p.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
   AND p.privilege_type = 'DELETE';

-- B3-2 自检 1：导出/对账三表必须同时具备 SELECT / INSERT / UPDATE，返回 0 行才算通过
SELECT t.table_name AS b32_table, p.privilege_type AS missing_privilege
  FROM information_schema.tables t
  JOIN (SELECT 'export_task' AS table_name, 'SELECT' AS privilege_type
        UNION ALL SELECT 'export_task', 'INSERT'
        UNION ALL SELECT 'export_task', 'UPDATE'
        UNION ALL SELECT 'payment_reconcile', 'SELECT'
        UNION ALL SELECT 'payment_reconcile', 'INSERT'
        UNION ALL SELECT 'payment_reconcile', 'UPDATE'
        UNION ALL SELECT 'payment_reconcile_diff', 'SELECT'
        UNION ALL SELECT 'payment_reconcile_diff', 'INSERT'
        UNION ALL SELECT 'payment_reconcile_diff', 'UPDATE') p
 WHERE t.table_schema = 'storyhouse'
   AND t.table_name = p.table_name
   AND NOT EXISTS (
     SELECT 1 FROM information_schema.table_privileges tp
      WHERE tp.table_schema = t.table_schema
        AND tp.table_name = t.table_name
        AND tp.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
        AND tp.privilege_type = p.privilege_type
   );

-- B3-2 自检 2：导出/对账三表不得出现 DELETE，返回 0 行才算通过
SELECT p.table_name AS b32_unexpected_delete, p.privilege_type
  FROM information_schema.table_privileges p
 WHERE p.table_schema = 'storyhouse'
   AND p.table_name IN ('export_task','payment_reconcile','payment_reconcile_diff')
   AND p.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
   AND p.privilege_type = 'DELETE';

-- P1 自检：order_role_card 必须具备 SELECT / INSERT / UPDATE，且不得出现 DELETE，返回 0 行才算通过
SELECT t.table_name AS p1_table, p.privilege_type AS missing_privilege
  FROM information_schema.tables t
  JOIN (SELECT 'order_role_card' AS table_name, 'SELECT' AS privilege_type
        UNION ALL SELECT 'order_role_card', 'INSERT'
        UNION ALL SELECT 'order_role_card', 'UPDATE') p
 WHERE t.table_schema = 'storyhouse'
   AND t.table_name = p.table_name
   AND NOT EXISTS (
     SELECT 1 FROM information_schema.table_privileges tp
      WHERE tp.table_schema = t.table_schema
        AND tp.table_name = t.table_name
        AND tp.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
        AND tp.privilege_type = p.privilege_type
   );

SELECT p.table_name AS p1_unexpected_delete, p.privilege_type
  FROM information_schema.table_privileges p
 WHERE p.table_schema = 'storyhouse'
   AND p.table_name = 'order_role_card'
   AND p.grantee = CONCAT(QUOTE('sh_app'), '@', QUOTE('10.20.%'))
   AND p.privilege_type = 'DELETE';
