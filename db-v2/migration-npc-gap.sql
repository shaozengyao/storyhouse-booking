-- =============================================================================
-- B2.5 ⑤ 门店 NPC 缺口 → 本店替补池 → 通知 → 出勤信用（最小闭环）
-- 依据：deepening/b2.6-phase2-b2.7-spec.md §4（AC-NPC-01～08）
-- 说明：
--   1. 本文件是 db-v2/migration.sql + migration-b2-1-*.sql + migration-npc-p0.sql
--      之后的补丁，可重复执行（幂等）；与 rollback-npc-gap.sql 成对，支持「回滚 → 重放」。
--   2. 不改既有主状态机：缺口只做读侧计算；接受邀请生成的是普通 task（CONFIRMED），
--      仅新增 is_substitute / gap_source 两个标记列用于追溯。
--   3. 应用账号 sh_app 无 DELETE：邀请记录与信用流水一律用状态位 + 唯一键收敛，不做物理删除。
--   4. 场景码 N-21（补位邀请）/ N-22（开场前缺口汇总）落 notification_record.scene_code，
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
-- 2. task：替补标记（AC-NPC-05 追溯「这一单来自缺口补位」）
--    仅加标记列，不改 task.status 的既有语义。
-- =============================================================================

CALL sp_npcgap_add_column('task','is_substitute',
  "TINYINT NOT NULL DEFAULT 0 COMMENT '1=由门店 NPC 缺口替补池邀请产生的单'");
CALL sp_npcgap_add_column('task','gap_source',
  "VARCHAR(20) NOT NULL DEFAULT '' COMMENT '缺口来源；NPC_GAP=本店替补池邀请，空=常规派单'");

CALL sp_npcgap_add_index('task','idx_task_slot_substitute','`slot_id`,`is_substitute`');

-- =============================================================================
-- 3. staff_credit：出勤信用（AC-NPC-03 / AC-NPC-07）
--    口径：接受 +1（上限 120）／拒绝 −2／爽约 −5／准时打卡 +2／迟到 −1；
--    仅用于候选排序与展示，不做自动惩罚（不封单、不扣钱、不改可用性）。
-- =============================================================================

CREATE TABLE IF NOT EXISTS `staff_credit` (
  `staff_id`      BIGINT UNSIGNED NOT NULL,
  `shop_id`       BIGINT UNSIGNED NOT NULL COMMENT '冗余：本店候选池排序与门店看板',
  `accept_count`  INT UNSIGNED NOT NULL DEFAULT 0,
  `decline_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `no_show_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `on_time_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `late_count`    INT UNSIGNED NOT NULL DEFAULT 0,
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
-- 4. staff_credit_log：信用变动流水（AC-NPC-07 每次变动写审计且可追溯到 task）
--    只追加：不 UPDATE 旧行，score_before/score_after 一次写全，应用账号只需 SELECT/INSERT。
--    唯一键 (ref_type, ref_id, event) 保证同一任务/同一邀请的同一事件只记一次，
--    爽约扫描、重复打卡等重放场景天然幂等。
-- =============================================================================

CREATE TABLE IF NOT EXISTS `staff_credit_log` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `staff_id`    BIGINT UNSIGNED NOT NULL,
  `shop_id`     BIGINT UNSIGNED NOT NULL,
  `task_id`     BIGINT UNSIGNED NULL COMMENT '可追溯到具体任务；邀请阶段可能为空',
  `ref_type`    ENUM('TASK','INVITE') NOT NULL COMMENT '事件来源：任务或补位邀请',
  `ref_id`      BIGINT UNSIGNED NOT NULL COMMENT 'ref_type 对应的主键',
  `event`       ENUM('ACCEPT','DECLINE','NO_SHOW','ON_TIME','LATE') NOT NULL,
  `delta`       INT NOT NULL COMMENT '本次变动值（正负）',
  `score_before` INT NOT NULL COMMENT '变动前信用分',
  `score_after` INT NOT NULL COMMENT '变动后信用分',
  `reason`      VARCHAR(200) NULL,
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_credit_ref_event` (`ref_type`,`ref_id`,`event`),
  KEY `idx_credit_log_staff` (`staff_id`,`created_at`),
  KEY `idx_credit_log_task` (`task_id`),
  CONSTRAINT `fk_credit_log_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='出勤信用变动流水（只追加；唯一键保证同一来源同一事件幂等）';

-- =============================================================================
-- 5. npc_gap_invite：补位邀请（N-21 落库 + 员工接受/拒绝）
--    同一场次同一角色对同一人只保留 1 条（唯一键），重复邀请只刷新时间不重复发通知；
--    拒绝后 24h 内不再邀请同一场次（服务层判断，记录保留用于追溯）。
-- =============================================================================

CREATE TABLE IF NOT EXISTS `npc_gap_invite` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`        BIGINT UNSIGNED NOT NULL,
  `slot_id`        BIGINT UNSIGNED NOT NULL,
  `role_type`      VARCHAR(16) NOT NULL COMMENT '缺口角色：DM/NPC/CONTROL/MAKEUP（与 slot_role_requirement 同口径）',
  `staff_id`       BIGINT UNSIGNED NOT NULL,
  `status`         ENUM('INVITED','ACCEPTED','DECLINED','EXPIRED','CANCELLED') NOT NULL DEFAULT 'INVITED',
  `task_id`        BIGINT UNSIGNED NULL COMMENT '接受后生成的任务',
  `decline_reason` VARCHAR(200) NULL,
  `invited_by`     BIGINT UNSIGNED NULL COMMENT '发起邀请的 user_account.id',
  `invited_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `responded_at`   DATETIME NULL,
  `expires_at`     DATETIME NOT NULL COMMENT '响应截止=场次开场时间',
  `created_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_gap_invite_slot_staff_role` (`slot_id`,`staff_id`,`role_type`),
  KEY `idx_gap_invite_staff` (`staff_id`,`status`,`invited_at`),
  KEY `idx_gap_invite_shop_slot` (`shop_id`,`slot_id`,`status`),
  KEY `idx_gap_invite_task` (`task_id`),
  CONSTRAINT `fk_gap_invite_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_gap_invite_slot` FOREIGN KEY (`slot_id`) REFERENCES `slot` (`id`),
  CONSTRAINT `fk_gap_invite_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='NPC 缺口补位邀请：邀请 → 员工接受（生成任务）/拒绝（回候选池）';

DROP PROCEDURE IF EXISTS `sp_npcgap_add_column`;
DROP PROCEDURE IF EXISTS `sp_npcgap_add_index`;

-- =============================================================================
-- 6. 权限种子：缺口看板与邀请（店长/前台），员工端沿用 staff 自助权限
-- =============================================================================

INSERT INTO `sys_permission` (`code`,`name`,`module`,`sort_no`) VALUES
('staff.gap.view','NPC 缺口看板','staff',257),
('staff.gap.invite','NPC 补位邀请','staff',258)
ON DUPLICATE KEY UPDATE `name`=VALUES(`name`),`module`=VALUES(`module`),`sort_no`=VALUES(`sort_no`);

INSERT INTO `sys_role_permission` (`role_code`,`permission_code`,`access_level`) VALUES
('SHOP_MANAGER','staff.gap.view','WRITE'),
('SHOP_MANAGER','staff.gap.invite','WRITE'),
('SHOP_OWNER','staff.gap.view','WRITE'),
('SHOP_OWNER','staff.gap.invite','WRITE'),
('FRONT_DESK','staff.gap.view','WRITE'),
('FRONT_DESK','staff.gap.invite','WRITE')
ON DUPLICATE KEY UPDATE `access_level`=VALUES(`access_level`);
