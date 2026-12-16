-- =============================================================================
-- NPC 工作台 P0（B2.5 ⑤ 独立批次）：我的场次 / 时间轴事件 / 换班 / 按场结算
-- 依据：npc-workforce-product.md §5.3、§7.1 P0；已拍板 Q-NPC-01/03/04/12
-- 说明：
--   1. 本文件是 db-v2/migration.sql + B2-1 增量之后的补丁，可重复执行（幂等）。
--   2. 只加表/列，不改既有主状态机：到场/妆造/等戏/开演/收工写 task_time_log 事件流，
--      task.status 仍是 PENDING/CONFIRMED/CHECKED_IN/DONE（换班沿用 REPLACED）。
--   3. 等戏按 Q-NPC-03 默认不计费：shop_rule_config.standby_rate 只用于展示参考，
--      MVP 不结算、不扣费。
--   4. 与 rollback-npc-p0.sql 成对，支持「回滚 → 重放」往返。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- =============================================================================
-- 1. 幂等辅助过程：加列 / 加索引
-- =============================================================================

DROP PROCEDURE IF EXISTS `sp_npcp0_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_npcp0_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @npcp0_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE npcp0_stmt FROM @npcp0_ddl;
    EXECUTE npcp0_stmt;
    DEALLOCATE PREPARE npcp0_stmt;
  END IF;
END$$
DELIMITER ;

DROP PROCEDURE IF EXISTS `sp_npcp0_add_index`;

DELIMITER $$
CREATE PROCEDURE `sp_npcp0_add_index`(
  IN p_table VARCHAR(64),
  IN p_index VARCHAR(64),
  IN p_columns VARCHAR(200)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SET @npcp0_idx = CONCAT('ALTER TABLE `', p_table, '` ADD INDEX `', p_index, '` (', p_columns, ')');
    PREPARE npcp0_stmt FROM @npcp0_idx;
    EXECUTE npcp0_stmt;
    DEALLOCATE PREPARE npcp0_stmt;
  END IF;
END$$
DELIMITER ;

-- =============================================================================
-- 2. task：call time / 妆造 / 收工 / 服装提示 / 按场费用快照
--    金额单位一律整数分；fee_base 回填自 fee_amount，不改变既有金额口径。
-- =============================================================================

CALL sp_npcp0_add_column('task','call_time',
  "DATETIME NULL COMMENT '到场时间（call time）；空=按开场前 30 分钟推导'");
CALL sp_npcp0_add_column('task','makeup_min',
  "SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '妆造分钟；0=按默认 30 分钟展示'");
CALL sp_npcp0_add_column('task','release_at',
  "DATETIME NULL COMMENT '预计收工时间；空=场次结束时间'");
CALL sp_npcp0_add_column('task','costume_note',
  "VARCHAR(200) NULL COMMENT '服装/妆造提示，如：自带黑色皮鞋'");
CALL sp_npcp0_add_column('task','fee_base',
  "INT UNSIGNED NULL COMMENT '场费快照（分）；回填自 fee_amount'");
CALL sp_npcp0_add_column('task','fee_makeup',
  "INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '妆造费快照（分）'");
CALL sp_npcp0_add_column('task','fee_wait',
  "INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '等戏费快照（分）；Q-NPC-03 默认 0=不计费'");
CALL sp_npcp0_add_column('task','fee_transport',
  "INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '交通补贴快照（分）'");

CALL sp_npcp0_add_index('task','idx_task_staff_call','`staff_id`,`call_time`');
CALL sp_npcp0_add_index('task','idx_task_shop_call','`shop_id`,`call_time`');

-- 回填：场费 = 既有每场费；call time 缺省 = 开场前 30 分钟（Q-NPC-06 默认口径）
UPDATE `task` SET `fee_base` = `fee_amount` WHERE `fee_base` IS NULL AND `fee_amount` IS NOT NULL;

UPDATE `task` k
  JOIN `slot` s ON s.id = k.slot_id
   SET k.call_time = DATE_SUB(s.start_at, INTERVAL 30 MINUTE)
 WHERE k.call_time IS NULL;

-- =============================================================================
-- 3. shop_rule_config：等戏费率（分/小时）；0 表示不计费（MVP 只展示，不结算）
-- =============================================================================

CALL sp_npcp0_add_column('shop_rule_config','standby_rate',
  "INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '等戏参考费率（分/小时）；0=不计费，MVP 只展示不结算'");

-- =============================================================================
-- 4. task_time_log：到场/妆造/就绪/等戏/开演/收工事件流（只追加）
--    同一任务同一事件同一分钟只允许一条（minute_key 由服务端生成），重放幂等。
-- =============================================================================

CREATE TABLE IF NOT EXISTS `task_time_log` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `task_id`     BIGINT UNSIGNED NOT NULL,
  `shop_id`     BIGINT UNSIGNED NOT NULL COMMENT '冗余：门店隔离与报表',
  `staff_id`    BIGINT UNSIGNED NOT NULL COMMENT '冗余：本人过滤',
  `event`       ENUM('ARRIVED','MAKEUP_START','READY','STANDBY_START','STANDBY_END',
                     'SHOW_START','SHOW_END','RELEASED') NOT NULL,
  `occurred_at` DATETIME(3) NOT NULL COMMENT '事件时刻（服务端时间，不采信客户端）',
  `minute_key`  CHAR(16) NOT NULL COMMENT '幂等键 YYYY-MM-DD HH:mm，同分钟同事件只写一条',
  `actor_type`  ENUM('STAFF','STORE','SYSTEM') NOT NULL DEFAULT 'STAFF',
  `actor_id`    BIGINT UNSIGNED NULL COMMENT 'staff.id 或 user_account.id',
  `note`        VARCHAR(200) NULL,
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_log_event_minute` (`task_id`,`event`,`minute_key`),
  KEY `idx_log_task` (`task_id`,`occurred_at`),
  KEY `idx_log_staff` (`staff_id`,`occurred_at`),
  KEY `idx_log_shop` (`shop_id`,`event`,`occurred_at`),
  CONSTRAINT `fk_log_task` FOREIGN KEY (`task_id`) REFERENCES `task` (`id`),
  CONSTRAINT `fk_log_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='NPC 场次时间轴事件流（只追加，不改主状态）';

-- =============================================================================
-- 5. staff_shift_request：员工间换班申请 + 店长审批
--    一个任务同一时间只允许一条进行中的申请（active_flag 兜底）。
-- =============================================================================

CREATE TABLE IF NOT EXISTS `staff_shift_request` (
  `id`                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `shop_id`             BIGINT UNSIGNED NOT NULL,
  `task_id`             BIGINT UNSIGNED NOT NULL,
  `from_staff_id`       BIGINT UNSIGNED NOT NULL COMMENT '发起人（原承接人）',
  `to_staff_id`         BIGINT UNSIGNED NULL COMMENT '指定替班人；空=等店长安排',
  `reason`              ENUM('TEMPORARY','SICK','TRANSPORT','OTHER') NOT NULL,
  `note`                VARCHAR(200) NULL,
  `status`              ENUM('PENDING','TARGET_ACCEPTED','APPROVED','REJECTED','EXPIRED','CANCELLED')
                        NOT NULL DEFAULT 'PENDING',
  `target_responded_at` DATETIME NULL COMMENT '替班人接受/拒绝时间',
  `approver_id`         BIGINT UNSIGNED NULL COMMENT '审批人 user_account.id',
  `approved_at`         DATETIME NULL,
  `review_note`         VARCHAR(200) NULL,
  `expires_at`          DATETIME NOT NULL COMMENT '发起截止：call time - 2h',
  `new_task_id`         BIGINT UNSIGNED NULL COMMENT '审批通过后生成的新任务',
  `created_at`          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `active_flag`         TINYINT GENERATED ALWAYS AS
                        (CASE WHEN `status` IN ('PENDING','TARGET_ACCEPTED') THEN 1 ELSE NULL END) STORED
                        COMMENT '派生：进行中唯一，终止后可再次发起',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_shift_active_task` (`task_id`,`active_flag`),
  KEY `idx_shift_shop_status` (`shop_id`,`status`,`created_at`),
  KEY `idx_shift_from` (`from_staff_id`,`status`),
  KEY `idx_shift_to` (`to_staff_id`,`status`),
  KEY `idx_shift_new_task` (`new_task_id`),
  CONSTRAINT `fk_shift_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`),
  CONSTRAINT `fk_shift_task` FOREIGN KEY (`task_id`) REFERENCES `task` (`id`),
  CONSTRAINT `fk_shift_from` FOREIGN KEY (`from_staff_id`) REFERENCES `staff` (`id`),
  CONSTRAINT `fk_shift_to` FOREIGN KEY (`to_staff_id`) REFERENCES `staff` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='员工间换班申请：发起 → 替班人接受 → 店长审批 → 原子改派';

DROP PROCEDURE IF EXISTS `sp_npcp0_add_column`;
DROP PROCEDURE IF EXISTS `sp_npcp0_add_index`;

-- =============================================================================
-- 6. 权限种子：换班审批沿用店长审批权限（不新增角色）
-- =============================================================================

INSERT INTO `sys_permission` (`code`,`name`,`module`,`sort_no`) VALUES
('staff.shift.approve','换班审批','staff',256)
ON DUPLICATE KEY UPDATE `name`=VALUES(`name`),`module`=VALUES(`module`),`sort_no`=VALUES(`sort_no`);

INSERT INTO `sys_role_permission` (`role_code`,`permission_code`,`access_level`) VALUES
('SHOP_MANAGER','staff.shift.approve','APPROVAL'),
('SHOP_OWNER','staff.shift.approve','APPROVAL')
ON DUPLICATE KEY UPDATE `access_level`=VALUES(`access_level`);
