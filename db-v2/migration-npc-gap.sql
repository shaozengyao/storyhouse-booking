-- =============================================================================
-- B2.5 ⑤ 门店 NPC 缺口 → 本店替补池 → 通知 → 出勤信用（最小闭环）
-- 依据：deepening/b2.6-phase2-b2.7-spec.md §4.1.1 / §4.2 / §4.3 / §4.4（v1.2 定稿）
--   规格关键行：L574-598（响应/信用规则）、L608-637（数据模型）、L647-674（R4-1～R4-3 + AC）
-- 说明：
--   1. 本文件是 db-v2/migration.sql + migration-b2-1-*.sql + migration-npc-p0.sql
--      之后的补丁，可重复执行（幂等）；与 rollback-npc-gap.sql 成对，支持「回滚 → 重放」。
--   2. 爽约只写 task.attendance_status 与信用流水，**不回写 task.status**（R4-1）；
--      缺口用 attendance_status 排除 ABSENT（R4-1a）。
--   3. 冷却维度 = (slot_id, staff_id)，不区分角色（R4-3），由 gap_invite 唯一键从数据层堵住。
--   4. 应用账号 sh_app 无 DELETE：邀请与流水一律状态位 + 唯一键收敛。
--   5. 场景码 N-21（补位邀请）/ N-22（开场前缺口汇总）落 notification_record.scene_code，
--      该列为 VARCHAR，无需 DDL。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- =============================================================================
-- 1. 幂等辅助过程：加列 / 加索引
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_npcgap_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_npcgap_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @npcgap_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE npcgap_stmt FROM @npcgap_ddl;
    EXECUTE npcgap_stmt;
    DEALLOCATE PREPARE npcgap_stmt;
  END IF;
END$$
DELIMITER ;

DROP PROCEDURE IF EXISTS `sp_npcgap_add_index`;

DELIMITER $$
CREATE PROCEDURE `sp_npcgap_add_index`(
  IN p_table VARCHAR(64),
  IN p_index VARCHAR(64),
  IN p_columns VARCHAR(200)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SET @npcgap_idx = CONCAT('ALTER TABLE `', p_table, '` ADD INDEX `', p_index, '` (', p_columns, ')');
    PREPARE npcgap_stmt FROM @npcgap_idx;
    EXECUTE npcgap_stmt;
    DEALLOCATE PREPARE npcgap_stmt;
  END IF;
END$$
DELIMITER ;

-- =============================================================================
-- 2. task：替补标记 + 出勤状态（§4.2 L628-631）
--    attendance_status 与 task.status 解耦：爽约只改前者（R4-1）。
-- =============================================================================

CALL sp_npcgap_add_column('task','is_substitute',
  "TINYINT NOT NULL DEFAULT 0 COMMENT '1=由门店 NPC 缺口替补池邀请产生的单'");
CALL sp_npcgap_add_column('task','gap_source',
  "VARCHAR(20) NOT NULL DEFAULT '' COMMENT '缺口来源；NPC_GAP=本店替补池邀请，空=常规派单'");
CALL sp_npcgap_add_column('task','attendance_status',
  "ENUM('UNKNOWN','PRESENT','LATE','ABSENT') NOT NULL DEFAULT 'UNKNOWN' COMMENT '出勤结果；与 status 解耦，缺口算法排除 ABSENT（R4-1a）'");

CALL sp_npcgap_add_index('task','idx_task_slot_substitute','`slot_id`,`is_substitute`');
CALL sp_npcgap_add_index('task','idx_task_attendance','`attendance_status`,`slot_id`');

-- =============================================================================
-- 3. staff_credit：出勤信用汇总（§4.1.1 L581-599）
--    6 类事件：ACCEPT +1 / ON_TIME +2 / LATE −1 / DECLINE −2 / NO_SHOW −5 / COMPLETE +1
--    单场净额 [−5, +4]，总分 [0, 120]；只用于排序，不做封禁或扣款。
-- =============================================================================

CREATE TABLE IF NOT EXISTS `staff_credit` (
  `staff_id`      BIGINT UNSIGNED NOT NULL,
  `shop_id`       BIGINT UNSIGNED NOT NULL COMMENT '冗余：本店候选池排序与门店看板',
  `accept_count`  INT UNSIGNED NOT NULL DEFAULT 0,
  `decline_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `no_show_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `on_time_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `late_count`    INT UNSIGNED NOT NULL DEFAULT 0,
  `complete_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `score`         INT NOT NULL DEFAULT 100 COMMENT '默认 100；区间 0–120',
  `last_attend_at` DATETIME NULL COMMENT '最近出勤（到岗打卡）时间，同分排序用',
  `updated_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`staff_id`),
  KEY `idx_credit_shop_score` (`shop_id`,`score`,`last_attend_at`),
  CONSTRAINT `fk_credit_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `fk_credit_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='员工出勤信用：只用于候选排序与展示，不参与派单硬校验';

-- 存量员工补 100 分基线，保证新人不因为「没有记录」排到最后（AC-NPC-03）
INSERT INTO `staff_credit` (`staff_id`, `shop_id`)
SELECT s.id, s.home_shop_id FROM `staff` s
 WHERE NOT EXISTS (SELECT 1 FROM `staff_credit` c WHERE c.staff_id = s.id);

-- =============================================================================
-- 4. staff_credit_log：信用变动流水（AC-NPC-07，只追加）
--    不 UPDATE 旧行：score_before / score_after 一次写全，应用账号只需 SELECT/INSERT。
--    唯一键 (ref_type, ref_id, event_code) 保证「同一 task/邀请的同一事件只记一次」，
--    额外 (task_id, event_code) 唯一键对齐规格 L614 的 uk_task_event。
-- =============================================================================

CREATE TABLE IF NOT EXISTS `staff_credit_log` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `staff_id`    BIGINT UNSIGNED NOT NULL,
  `shop_id`     BIGINT UNSIGNED NOT NULL,
  `slot_id`     BIGINT UNSIGNED NULL COMMENT '可追溯到具体场次',
  `task_id`     BIGINT UNSIGNED NULL COMMENT '可追溯到具体任务；邀请阶段可能为空',
  `ref_type`    ENUM('TASK','INVITE') NOT NULL COMMENT '事件来源：任务或补位邀请',
  `ref_id`      BIGINT UNSIGNED NOT NULL COMMENT 'ref_type 对应的主键',
  `event_code`  ENUM('ACCEPT','ON_TIME','LATE','DECLINE','NO_SHOW','COMPLETE') NOT NULL,
  `delta`       INT NOT NULL COMMENT '本次实际变动值（含日/场上限裁剪与迟到回滚）',
  `score_before` INT NOT NULL COMMENT '变动前信用分',
  `score_after` INT NOT NULL COMMENT '变动后信用分',
  `reason`      VARCHAR(200) NULL,
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_credit_ref_event` (`ref_type`,`ref_id`,`event_code`),
  UNIQUE KEY `uk_task_event` (`task_id`,`event_code`),
  KEY `idx_credit_log_staff` (`staff_id`,`created_at`),
  KEY `idx_credit_log_slot` (`slot_id`),
  CONSTRAINT `fk_credit_log_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='出勤信用变动流水（只追加；唯一键保证同一来源同一事件幂等）';

-- =============================================================================
-- 5. gap_invite：补位邀请（独立实体，冷却与响应都挂在邀请上）
--    冷却维度 UNIQUE(slot_id, staff_id)，不区分 required_role（R4-3 / AC-NPC-04/06）。
-- =============================================================================

CREATE TABLE IF NOT EXISTS `gap_invite` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`        BIGINT UNSIGNED NOT NULL,
  `slot_id`        BIGINT UNSIGNED NOT NULL,
  `staff_id`       BIGINT UNSIGNED NOT NULL,
  `required_role`  VARCHAR(16) NOT NULL COMMENT '缺口角色：DM/NPC/CONTROL/MAKEUP；不参与冷却判定',
  `status`         ENUM('SENT','ACCEPTED','DECLINED','EXPIRED') NOT NULL DEFAULT 'SENT',
  `task_id`        BIGINT UNSIGNED NULL COMMENT '接受后生成的任务',
  `decline_reason` VARCHAR(200) NOT NULL DEFAULT '',
  `cooldown_until` DATETIME NULL COMMENT '拒绝后 = now + 24h；冷却期内该场任何角色都不再邀请',
  `invited_by`     BIGINT UNSIGNED NULL COMMENT '发起邀请的 user_account.id',
  `invited_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '最近一次发送时间',
  `responded_at`   DATETIME NULL,
  `expires_at`     DATETIME NOT NULL COMMENT '响应截止=场次开场时间',
  `created_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_slot_staff` (`slot_id`,`staff_id`),
  KEY `idx_invite_staff` (`staff_id`,`cooldown_until`),
  KEY `idx_gap_invite_shop_slot` (`shop_id`,`slot_id`,`status`),
  KEY `idx_gap_invite_task` (`task_id`),
  CONSTRAINT `fk_gap_invite_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_gap_invite_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`),
  CONSTRAINT `fk_gap_invite_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='NPC 缺口补位邀请：邀请 → 员工接受（生成任务）/拒绝（进 24h 冷却）';

DROP PROCEDURE IF EXISTS `sp_npcgap_add_column`;
DROP PROCEDURE IF EXISTS `sp_npcgap_add_index`;

-- =============================================================================
-- 6. 权限种子：缺口看板与邀请（店长/前台），员工端沿用 staff 自助权限
-- =============================================================================

INSERT INTO `sys_permission` (`code`,`name`,`module`,`sort_no`) VALUES
('staff.gap.view','NPC 缺口看板','staff',257),
('staff.gap.invite','NPC 补位邀请','staff',258),
('staff.attendance.record','员工出勤登记','staff',259)
ON DUPLICATE KEY UPDATE `name`=VALUES(`name`),`module`=VALUES(`module`),`sort_no`=VALUES(`sort_no`);

INSERT INTO `sys_role_permission` (`role_code`,`permission_code`,`access_level`) VALUES
('SHOP_MANAGER','staff.gap.view','WRITE'),
('SHOP_MANAGER','staff.gap.invite','WRITE'),
('SHOP_MANAGER','staff.attendance.record','WRITE'),
('SHOP_OWNER','staff.gap.view','WRITE'),
('SHOP_OWNER','staff.gap.invite','WRITE'),
('SHOP_OWNER','staff.attendance.record','WRITE'),
('FRONT_DESK','staff.gap.view','WRITE'),
('FRONT_DESK','staff.gap.invite','WRITE'),
('FRONT_DESK','staff.attendance.record','WRITE')
ON DUPLICATE KEY UPDATE `access_level`=VALUES(`access_level`);
