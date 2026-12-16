-- =============================================================================
-- B2-1 员工自助：打卡点 / 打卡流水 / 补卡 + 请假补列 + 收入视图 + 角色权限种子
-- 依据：review/dba-b2-2/dba-b2-2-design.md（3 表 + staff_leave 补列 + 1 视图 + 角色权限）
-- 说明：
--   1. 本文件是 db-v2/migration.sql 的增量补丁，可重复执行（IF NOT EXISTS / 过程幂等）。
--   2. 只加列不删列、只建视图不建结算表；不含任何业务数据。
--   3. 门店码不落明文：打卡码由服务端按「门店 + 日期」派生（HMAC），库里只存打卡点配置。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- =============================================================================
-- 1. 打卡点：一店多点，坐标与半径可配置
-- =============================================================================

CREATE TABLE IF NOT EXISTS `shop_attendance_site` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`      BIGINT UNSIGNED NOT NULL,
  `name`         VARCHAR(40) NOT NULL COMMENT '打卡点名称，如 前台/后台/A 厅入口',
  `site_type`    ENUM('FRONT','BACK','VENUE','OTHER') NOT NULL DEFAULT 'FRONT',
  `geo_lat`      DECIMAL(9,6) NULL COMMENT '纬度；为空表示该点不支持定位打卡',
  `geo_lng`      DECIMAL(9,6) NULL COMMENT '经度',
  `radius_m`     SMALLINT UNSIGNED NOT NULL DEFAULT 200 COMMENT '允许半径（米），门店可配 100-500',
  `require_code` TINYINT(1) NOT NULL DEFAULT 1 COMMENT '是否必须扫门店码',
  `require_geo`  TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否必须定位命中',
  `status`       ENUM('ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE',
  `created_by`   BIGINT UNSIGNED NULL,
  `created_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_site_shop_status` (`shop_id`,`status`),
  CONSTRAINT `fk_site_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `ck_site_geo` CHECK (
    (`require_geo` = 0) OR (`geo_lat` IS NOT NULL AND `geo_lng` IS NOT NULL)),
  CONSTRAINT `ck_site_lat` CHECK (`geo_lat` IS NULL OR `geo_lat` BETWEEN -90 AND 90),
  CONSTRAINT `ck_site_lng` CHECK (`geo_lng` IS NULL OR `geo_lng` BETWEEN -180 AND 180),
  CONSTRAINT `ck_site_radius` CHECK (`radius_m` BETWEEN 50 AND 2000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='员工打卡点：坐标 + 半径（门店码为服务端派生，不落库）';

-- =============================================================================
-- 2. 打卡流水：只追加，纠错走 status=REVOKED / 补卡
-- =============================================================================

CREATE TABLE IF NOT EXISTS `staff_attendance` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`          BIGINT UNSIGNED NOT NULL COMMENT '冗余，权限过滤与报表',
  `staff_id`         BIGINT UNSIGNED NOT NULL,
  `biz_date`         DATE NOT NULL COMMENT '营业日（跨天班按开场日归属）',
  `attendance_type`  ENUM('IN','OUT') NOT NULL COMMENT '上班/下班',
  `punch_at`         DATETIME(3) NOT NULL COMMENT '服务端时间，客户端时间不采信',
  `source`           ENUM('SHOP_CODE','GEO','CODE_GEO','FRONT_DESK','MAKEUP','SYSTEM')
                     NOT NULL COMMENT '扫码/定位/两者/前台代打/补卡/系统',
  `site_id`          BIGINT UNSIGNED NULL,
  `geo_lat`          DECIMAL(9,6) NULL,
  `geo_lng`          DECIMAL(9,6) NULL,
  `geo_distance_m`   SMALLINT UNSIGNED NULL COMMENT '与打卡点距离，越界也留证',
  `task_id`          BIGINT UNSIGNED NULL COMMENT '命中当日任务时回填',
  `slot_id`          BIGINT UNSIGNED NULL COMMENT '冗余，便于按场次汇总',
  `late_flag`        TINYINT(1) NOT NULL DEFAULT 0,
  `late_minutes`     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `early_leave_flag` TINYINT(1) NOT NULL DEFAULT 0,
  `status`           ENUM('VALID','PENDING','REJECTED','REVOKED') NOT NULL DEFAULT 'VALID',
  `remark`           VARCHAR(200) NULL,
  `approved_by`      BIGINT UNSIGNED NULL,
  `approved_at`      DATETIME NULL,
  `ip`               VARCHAR(45) NULL,
  `device_fingerprint` VARCHAR(64) NULL,
  `trace_id`         VARCHAR(64) NULL,
  `created_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `task_key`         BIGINT UNSIGNED GENERATED ALWAYS AS (IFNULL(`task_id`, 0)) STORED
                     COMMENT '派生：让无任务的打卡也能参与唯一键',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_att_dedup` (`staff_id`,`biz_date`,`attendance_type`,`task_key`),
  KEY `idx_att_staff_date` (`staff_id`,`biz_date`),
  KEY `idx_att_shop_date` (`shop_id`,`biz_date`,`status`),
  KEY `idx_att_task` (`task_id`),
  KEY `idx_att_site` (`site_id`,`biz_date`),
  CONSTRAINT `fk_att_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_att_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `fk_att_task` FOREIGN KEY (`task_id`) REFERENCES `task` (`id`),
  CONSTRAINT `fk_att_site` FOREIGN KEY (`site_id`) REFERENCES `shop_attendance_site` (`id`),
  CONSTRAINT `ck_att_geo` CHECK (`geo_lat` IS NULL OR `geo_lat` BETWEEN -90 AND 90)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='员工打卡流水（只追加，状态可撤）';

-- =============================================================================
-- 3. 补卡申请：审批通过后生成打卡流水
-- =============================================================================

CREATE TABLE IF NOT EXISTS `staff_makeup_request` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`         BIGINT UNSIGNED NOT NULL,
  `staff_id`        BIGINT UNSIGNED NOT NULL,
  `biz_date`        DATE NOT NULL,
  `attendance_type` ENUM('IN','OUT') NOT NULL,
  `target_at`       DATETIME NOT NULL COMMENT '申请补的打卡时刻',
  `task_id`         BIGINT UNSIGNED NULL,
  `slot_id`         BIGINT UNSIGNED NULL,
  `reason`          VARCHAR(200) NOT NULL,
  `evidence_url`    VARCHAR(500) NULL COMMENT '截图/证明（对象存储）',
  `status`          ENUM('PENDING','APPROVED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `reviewed_by`     BIGINT UNSIGNED NULL,
  `reviewed_at`     DATETIME NULL,
  `review_note`     VARCHAR(200) NULL,
  `attendance_id`   BIGINT UNSIGNED NULL COMMENT '审批通过后生成的打卡记录',
  `created_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `active_flag`     TINYINT GENERATED ALWAYS AS
                    (CASE WHEN `status` IN ('PENDING','APPROVED') THEN 1 ELSE NULL END) STORED
                    COMMENT '派生：拒绝/撤销后允许重新申请',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_makeup_active` (`staff_id`,`biz_date`,`attendance_type`,`active_flag`),
  KEY `idx_makeup_shop_status` (`shop_id`,`status`,`created_at`),
  KEY `idx_makeup_staff` (`staff_id`,`biz_date`),
  KEY `idx_makeup_att` (`attendance_id`),
  CONSTRAINT `fk_makeup_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_makeup_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `fk_makeup_att` FOREIGN KEY (`attendance_id`) REFERENCES `staff_attendance` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='补卡申请：一次申请一条，审批通过后生成打卡流水';

-- =============================================================================
-- 4. staff_leave 补列（复用现有请假表，不建新表）
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b2_1_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b2_1_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b21_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE b21_stmt FROM @b21_ddl;
    EXECUTE b21_stmt;
    DEALLOCATE PREPARE b21_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_b2_1_add_column('staff_leave','review_note',
  "VARCHAR(200) NULL COMMENT '审批意见/驳回理由' AFTER `reviewed_at`");
CALL sp_b2_1_add_column('staff_leave','cancelled_by',
  "BIGINT UNSIGNED NULL COMMENT '撤回人（员工本人/店长）' AFTER `review_note`");
CALL sp_b2_1_add_column('staff_leave','cancelled_at',
  "DATETIME NULL AFTER `cancelled_by`");
CALL sp_b2_1_add_column('staff_leave','conflict_task_ids',
  "JSON NULL COMMENT '审批时快照：与该请假重叠的任务ID列表' AFTER `cancelled_at`");
CALL sp_b2_1_add_column('staff_leave','attachment_url',
  "VARCHAR(500) NULL COMMENT '病假证明等附件' AFTER `conflict_task_ids`");

DROP PROCEDURE IF EXISTS `sp_b2_1_add_column`;

-- =============================================================================
-- 5. staff_wechat_bind 补列（绑定门店、来源、操作人）
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_b2_1_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b2_1_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b21_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE b21_stmt FROM @b21_ddl;
    EXECUTE b21_stmt;
    DEALLOCATE PREPARE b21_stmt;
  END IF;
END$$
DELIMITER ;

CALL sp_b2_1_add_column('staff_wechat_bind','shop_id',
  "BIGINT UNSIGNED NULL COMMENT '绑定门店' AFTER `staff_id`");
CALL sp_b2_1_add_column('staff_wechat_bind','bind_source',
  "ENUM('QR','CODE') NOT NULL DEFAULT 'QR' COMMENT '绑定来源' AFTER `expire_at`");
CALL sp_b2_1_add_column('staff_wechat_bind','operator',
  "BIGINT UNSIGNED NULL COMMENT '操作人 user_account.id（店长解绑时）' AFTER `bind_source`");

DROP PROCEDURE IF EXISTS `sp_b2_1_add_column`;

-- =============================================================================
-- 6. 我的收入视图（只读聚合；收入以 task 为唯一事实源）
-- =============================================================================

CREATE OR REPLACE VIEW `v_staff_income` AS
SELECT t.staff_id,
       t.shop_id,
       DATE_FORMAT(s.start_at, '%Y-%m')                        AS `period`,
       COUNT(DISTINCT t.slot_id)                               AS show_count,
       SUM(CASE WHEN t.status = 'DONE'     THEN 1 ELSE 0 END)   AS done_tasks,
       SUM(CASE WHEN t.status = 'ABSENT'   THEN 1 ELSE 0 END)   AS absent_tasks,
       SUM(CASE WHEN t.status = 'SETTLED'  THEN 1 ELSE 0 END)   AS settled_tasks,
       SUM(CASE WHEN t.status IN ('DONE','SETTLING','SETTLED')
                THEN t.fee_amount ELSE 0 END)                   AS earned_fen,
       SUM(CASE WHEN t.status = 'SETTLING' THEN t.fee_amount ELSE 0 END) AS settling_fen,
       SUM(CASE WHEN t.status = 'SETTLED'  THEN t.fee_amount ELSE 0 END) AS settled_fen,
       MAX(CASE WHEN t.status = 'SETTLED' THEN t.updated_at END) AS last_settled_at
  FROM task t
  JOIN slot s ON s.id = t.slot_id
 WHERE t.status IN ('DONE','ABSENT','SETTLING','SETTLED')
 GROUP BY t.staff_id, t.shop_id, DATE_FORMAT(s.start_at, '%Y-%m');

-- =============================================================================
-- 7. 角色与权限种子（STAFF 仅本人 + 店长审批）
-- =============================================================================

INSERT INTO `sys_role` (`code`,`name`,`data_scope`,`description`,`sort_no`,`status`) VALUES
('STAFF','员工','SELF','员工自助：打卡、请假、我的收入（仅本人数据）',60,'ACTIVE')
ON DUPLICATE KEY UPDATE `name`=VALUES(`name`),`data_scope`=VALUES(`data_scope`),
  `description`=VALUES(`description`),`sort_no`=VALUES(`sort_no`);

INSERT INTO `sys_permission` (`code`,`name`,`module`,`sort_no`) VALUES
('staff.self.attendance','员工打卡',              'staff',250),
('staff.self.leave',     '员工请假',              'staff',251),
('staff.income.self',    '我的收入',              'staff',252),
('staff.attendance.approve','打卡/补卡审批',      'staff',253),
('staff.leave.approve',  '请假审批',              'staff',254),
('staff.attendance.site_manage','打卡点与门店码管理','staff',255)
ON DUPLICATE KEY UPDATE `name`=VALUES(`name`),`module`=VALUES(`module`),`sort_no`=VALUES(`sort_no`);

INSERT INTO `sys_role_permission` (`role_code`,`permission_code`,`access_level`) VALUES
('STAFF','staff.self.attendance','SELF'),
('STAFF','staff.self.leave','SELF'),
('STAFF','staff.income.self','SELF'),
('SHOP_MANAGER','staff.attendance.approve','APPROVAL'),
('SHOP_MANAGER','staff.leave.approve','APPROVAL'),
('SHOP_MANAGER','staff.attendance.site_manage','WRITE'),
('SHOP_OWNER','staff.attendance.approve','APPROVAL'),
('SHOP_OWNER','staff.leave.approve','APPROVAL'),
('SHOP_OWNER','staff.attendance.site_manage','WRITE')
ON DUPLICATE KEY UPDATE `access_level`=VALUES(`access_level`);
