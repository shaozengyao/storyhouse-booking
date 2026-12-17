-- =============================================================================
-- storyhouse-booking B3-2 账实一致（导出 / 日终对账 / 审计查询）数据层
-- 目标库：MySQL 8.0 / 8.4（InnoDB / utf8mb4_0900_ai_ci）
-- 依据：deepening/b3-execution-spec.md §5（B3-2）、§9.1、§9.4、§9.5
--
-- 变更范围（只加对象/列/索引，不改既有口径）：
--   1. 新表 export_task：订单/退款(含分项)/加购/员工任务 四类 CSV 异步导出任务（PS-21）；
--   2. 复用 payment_reconcile / payment_reconcile_diff（**不新建第二套账**）：
--      追加日终对账所需的业务流笔数/金额、运行态、触发方式与结案结论列；
--      旧列（channel_total_fen/local_total_fen 等）与旧枚举值保持原义不动；
--   3. refund_record 增冗余 shop_id（触发器从 booking_order 回填，历史行一次性回填）
--      + (shop_id, finished_at) 组合索引；
--   4. 索引：booking_order(shop_id,paid_at)、refund_record(shop_id,finished_at)、
--      order_addon(order_id,status)；已存在同列同序索引则跳过（不重复建）。
--
-- 明确不改（口径风险 R-M6）：
--   - v_finance_daily 与 v_revenue_ledger 的定义、字段与口径一律不动；
--     对账新增需求只落到 payment_reconcile*，不新增金额中间表、不复制台账；
--   - 不建第二套账：对账结果只保存"比对快照 + 差异明细"，金额真值仍以业务表与台账为准；
--   - 金额单位一律分（INT/BIGINT），业务日切统一 Asia/Shanghai，查询用半开区间
--     [from, to)，禁止 DATE(column) 包裹（历史 19 处不可走索引）。
--
-- 幂等：
--   - 所有 DDL 先查 information_schema；列/索引/枚举/触发器均按存在性判断；
--   - 回填只更新 shop_id IS NULL 的行；
--   - 可重复执行，第 2 次起输出 SKIP，对象数不漂移。
--
-- 执行方式（须用 mysql 命令行客户端，脚本含 DELIMITER）：
--   mysql -h <host> -P <port> -u <dba> -p storyhouse < db-v2/migration-b3-2-finance.sql
-- 回滚：
--   mysql -h <host> -P <port> -u <dba> -p storyhouse < db-v2/rollback-b3-finance.sql
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';
SET SESSION lock_wait_timeout = 30;   -- 拿不到 MDL 时快速失败，避免阻塞业务

USE `storyhouse`;

-- -----------------------------------------------------------------------------
-- 0. 幂等助手：加列 / 加索引 / 扩枚举
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b32_add_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b32_add_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name = p_table
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'migration-b3-2-finance: 目标表不存在，请确认 USE 到 storyhouse 库';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b32_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE b32_stmt FROM @b32_ddl;
    EXECUTE b32_stmt;
    DEALLOCATE PREPARE b32_stmt;
    SELECT CONCAT('ADDED  ', p_table, '.', p_column) AS result;
  ELSE
    SELECT CONCAT('SKIP   ', p_table, '.', p_column, ' : column already exists') AS result;
  END IF;
END$$
DELIMITER ;

DROP PROCEDURE IF EXISTS `sp_b32_add_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b32_add_index`(
  IN p_table    VARCHAR(64),
  IN p_index    VARCHAR(64),
  IN p_columns  VARCHAR(255)   -- 逗号分隔、按索引顺序，如 'shop_id,paid_at'
)
BEGIN
  DECLARE v_same_idx INT DEFAULT 0;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name = p_table
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'migration-b3-2-finance: 目标表不存在，请确认 USE 到 storyhouse 库';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SELECT CONCAT('SKIP   ', p_table, '.', p_index, ' : index already exists') AS result;
  ELSE
    -- 列顺序签名判重：已有同列同序索引（不同名）也跳过，绝不重复建
    SELECT COUNT(*) INTO v_same_idx
      FROM (
        SELECT index_name
          FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = p_table
         GROUP BY index_name
        HAVING GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') = p_columns
      ) AS same_idx;

    IF v_same_idx > 0 THEN
      SELECT CONCAT('SKIP   ', p_table, '.', p_index,
                    ' : equivalent index on (', p_columns, ') already exists') AS result;
    ELSE
      SET @b32_idx = CONCAT('ALTER TABLE `', p_table, '` ADD INDEX `', p_index,
                            '` (', p_columns, '), ALGORITHM=INPLACE, LOCK=NONE');
      PREPARE b32_stmt FROM @b32_idx;
      EXECUTE b32_stmt;
      DEALLOCATE PREPARE b32_stmt;
      SELECT CONCAT('ADDED  ', p_table, '.', p_index, ' (', p_columns, ')') AS result;
    END IF;
  END IF;
END$$
DELIMITER ;

DROP PROCEDURE IF EXISTS `sp_b32_ensure_enum`;

DELIMITER $$
CREATE PROCEDURE `sp_b32_ensure_enum`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_value VARCHAR(64),
  IN p_definition VARCHAR(1000)
)
BEGIN
  DECLARE v_type LONGTEXT;
  SELECT column_type INTO v_type
    FROM information_schema.columns
   WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
   LIMIT 1;
  IF v_type IS NULL THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'migration-b3-2-finance: 待扩枚举的列不存在';
  END IF;
  IF LOCATE(CONCAT('''', p_value, ''''), v_type) = 0 THEN
    SET @b32_enum = CONCAT('ALTER TABLE `', p_table, '` MODIFY COLUMN `', p_column, '` ', p_definition);
    PREPARE b32_stmt FROM @b32_enum;
    EXECUTE b32_stmt;
    DEALLOCATE PREPARE b32_stmt;
    SELECT CONCAT('ADDED  enum ', p_table, '.', p_column, ' += ', p_value) AS result;
  ELSE
    SELECT CONCAT('SKIP   ', p_table, '.', p_column, ' : enum ', p_value, ' already exists') AS result;
  END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- 1. 导出任务 export_task（PS-21：列表 + 生成 + 下载 + 过期）
--    - 超过阈值转异步：PENDING → RUNNING → SUCCESS / PARTIAL / FAILED；
--    - 单店失败不影响其他店：多店导出整体 PARTIAL，失败门店见 error_message（AC-B32-08）；
--    - 文件过期由日终任务置 EXPIRED，文件由对象存储生命周期回收；
--    - 脱敏默认开（masked=1）；明文导出需二次确认并单独审计（AC-B32-03）。
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `export_task` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `task_no`          VARCHAR(32)     NOT NULL COMMENT '导出任务号 EXyyyyMMddNNNNNN',
  `shop_id`          BIGINT UNSIGNED NULL     COMMENT '门店 ID；NULL=平台跨店导出',
  `export_type`      ENUM('ORDER','REFUND','ADDON','STAFF_TASK') NOT NULL
                     COMMENT '导出类型：订单/退款(含分项)/加购/员工任务（AC-B32-01）',
  `status`           ENUM('PENDING','RUNNING','SUCCESS','PARTIAL','FAILED','EXPIRED')
                     NOT NULL DEFAULT 'PENDING'
                     COMMENT '待执行/执行中/成功/部分失败(多店)/失败/已过期',
  `masked`           TINYINT UNSIGNED NOT NULL DEFAULT 1
                     COMMENT '1=手机号中间 4 位脱敏、不含 openid/地址；0=明文（二次确认+单独审计）',
  `filter_json`      JSON            NULL     COMMENT '查询条件快照：半开区间 [from,to)，时间均为 Asia/Shanghai',
  `row_count`        INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '导出行数（重试覆盖，不累加）',
  `file_name`        VARCHAR(200)    NULL     COMMENT '下载文件名（带生成时间与操作人）',
  `file_url`         VARCHAR(500)    NULL     COMMENT '对象存储地址（不落明文敏感数据）',
  `file_size`        BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '文件字节数',
  `requested_by`     BIGINT UNSIGNED NULL     COMMENT '发起人 user_account.id；系统任务为空',
  `idempotency_key`  VARCHAR(64)     NULL     COMMENT '同人同键重复提交返回原任务，不重复计数',
  `error_message`    VARCHAR(500)    NULL     COMMENT '失败/部分失败原因（含失败门店清单）',
  `started_at`       DATETIME        NULL,
  `finished_at`      DATETIME        NULL,
  `expires_at`       DATETIME        NULL     COMMENT '文件过期时间；到期置 EXPIRED',
  `created_at`       DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`       DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_export_task_no` (`task_no`),
  UNIQUE KEY `uk_export_idem` (`requested_by`,`idempotency_key`),
  KEY `idx_export_shop_created` (`shop_id`,`created_at`),
  KEY `idx_export_status_created` (`status`,`created_at`),
  KEY `idx_export_user_created` (`requested_by`,`created_at`),
  KEY `idx_export_expire` (`status`,`expires_at`),
  CONSTRAINT `fk_export_shop` FOREIGN KEY (`shop_id`) REFERENCES `shop` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='B3-2 导出任务（PS-21）：四类 CSV 异步生成、状态可查、过期回收';

-- -----------------------------------------------------------------------------
-- 2. 复用 payment_reconcile 作为 reconcile_run（不新建第二套账）
--    评估结论：基线表已有 shop_id / reconcile_date / UNIQUE(reconcile_date,shop_id,provider)
--    / diff_fen / diff_count / status / file_url，可直接承担"门店 × 日"批次与幂等；
--    缺的是：分业务流的笔数金额、运行态与触发方式，故只扩列 + 扩枚举，不建新表。
--    旧列 channel_total_fen / local_total_fen 仍归线上渠道对账（provider=WECHAT）使用，
--    B3-2 线下日终只读写下列新列，两套列互不覆盖，避免口径混用。
-- -----------------------------------------------------------------------------
CALL `sp_b32_add_column`('payment_reconcile','timezone',
  "VARCHAR(40) NOT NULL DEFAULT 'Asia/Shanghai' COMMENT '业务日切时区（B3-2 固定 Asia/Shanghai）' AFTER `provider`");
CALL `sp_b32_add_column`('payment_reconcile','trigger_type',
  "ENUM('MANUAL','CRON') NOT NULL DEFAULT 'MANUAL' COMMENT '触发方式：手工执行/日终定时任务' AFTER `note`");
CALL `sp_b32_add_column`('payment_reconcile','operator_id',
  "BIGINT UNSIGNED NULL COMMENT '发起人 user_account.id；CRON 为空' AFTER `trigger_type`");
CALL `sp_b32_add_column`('payment_reconcile','ticket_count',
  "INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '票款支付成功笔数（payment_record.pay_type=DEPOSIT/FULL）' AFTER `operator_id`");
CALL `sp_b32_add_column`('payment_reconcile','ticket_fen',
  "BIGINT NOT NULL DEFAULT 0 COMMENT '票款实收（分）' AFTER `ticket_count`");
CALL `sp_b32_add_column`('payment_reconcile','addon_count',
  "INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '加购收款笔数（payment_record.pay_type=EXTRA，加购实收侧）' AFTER `ticket_fen`");
CALL `sp_b32_add_column`('payment_reconcile','addon_fen',
  "BIGINT NOT NULL DEFAULT 0 COMMENT '加购实收（分）' AFTER `addon_count`");
CALL `sp_b32_add_column`('payment_reconcile','refund_count',
  "INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '退款成功笔数（refund_record.status=SUCCESS）' AFTER `addon_fen`");
CALL `sp_b32_add_column`('payment_reconcile','refund_fen',
  "BIGINT NOT NULL DEFAULT 0 COMMENT '退款成功金额（分，正数记录；计算净额时相减）' AFTER `refund_count`");
CALL `sp_b32_add_column`('payment_reconcile','ledger_count',
  "INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '台账笔数（v_revenue_ledger 当日行数）' AFTER `refund_fen`");
CALL `sp_b32_add_column`('payment_reconcile','ledger_fen',
  "BIGINT NOT NULL DEFAULT 0 COMMENT '台账净额（分，v_revenue_ledger.amount_fen 求和，退款为负）' AFTER `ledger_count`");
CALL `sp_b32_add_column`('payment_reconcile','started_at',
  "DATETIME NULL COMMENT '批次开始时间' AFTER `updated_at`");
CALL `sp_b32_add_column`('payment_reconcile','finished_at',
  "DATETIME NULL COMMENT '批次结束时间' AFTER `started_at`");
CALL `sp_b32_add_column`('payment_reconcile','fail_reason',
  "VARCHAR(500) NULL COMMENT '执行失败原因（含失败门店），成功/部分失败为空或列门店' AFTER `finished_at`");

-- 枚举只加值不删值，且一律追加在末尾，保证既有数值序号不变
CALL `sp_b32_ensure_enum`('payment_reconcile','provider','OFFLINE',
  "ENUM('WECHAT','OFFLINE') NOT NULL DEFAULT 'WECHAT' COMMENT '对账来源：WECHAT=线上渠道账单；OFFLINE=线下登记口径（B3-2，AC-B32-11）'");
CALL `sp_b32_ensure_enum`('payment_reconcile','status','RUNNING',
  "ENUM('PENDING','MATCHED','DIFF','RESOLVED','RUNNING','PARTIAL','FAILED') NOT NULL DEFAULT 'PENDING' COMMENT '待执行/一致/有差异/已结案/执行中/部分失败/执行失败'");

-- -----------------------------------------------------------------------------
-- 3. 复用 payment_reconcile_diff 作为 reconcile_diff（差异必须落明细）
--    评估结论：基线已有 reconcile_id / diff_type / order_id / provider_txn_id /
--    out_trade_no / amount_fen / status / note，可承载"哪几笔、差多少、是否结案"；
--    缺的是业务流归属、双方金额、结案结论与幂等键，故只扩列 + 加唯一键。
--    diff_type 枚举沿用：
--      MISSING_LOCAL   = 台账有、业务无（漏记）
--      MISSING_PROVIDER= 业务有、台账无（多记/未入账）
--      AMOUNT_MISMATCH = 双方都有但金额不等
--      STATUS_MISMATCH = 状态不一致（如退款成功但订单未回写）
--    amount_fen 保留（=ABS(delta_fen)），delta_fen 为带符号差额（业务 − 台账）。
-- -----------------------------------------------------------------------------
CALL `sp_b32_add_column`('payment_reconcile_diff','biz_type',
  "ENUM('PAYMENT','ADDON','REFUND') NULL COMMENT '差异所属业务流；NULL=历史线上渠道对账行' AFTER `diff_type`");
CALL `sp_b32_add_column`('payment_reconcile_diff','biz_key',
  "VARCHAR(64) NOT NULL DEFAULT '' COMMENT '业务键：order_no / refund_no / order_addon.id；汇总行填 __SUMMARY__' AFTER `biz_type`");
CALL `sp_b32_add_column`('payment_reconcile_diff','biz_fen',
  "BIGINT NULL COMMENT '业务侧金额（分）；仅计数差异时为 NULL' AFTER `biz_key`");
CALL `sp_b32_add_column`('payment_reconcile_diff','ledger_fen',
  "BIGINT NULL COMMENT '台账侧金额（分）；仅计数差异时为 NULL' AFTER `biz_fen`");
CALL `sp_b32_add_column`('payment_reconcile_diff','delta_fen',
  "BIGINT NULL COMMENT '带符号差额（分）= 业务 − 台账' AFTER `ledger_fen`");
CALL `sp_b32_add_column`('payment_reconcile_diff','resolution_code',
  "ENUM('SUPPLEMENT','SUSPEND','IGNORE') NULL COMMENT '结案结论：补录/挂账/忽略（AC-B32-07）' AFTER `status`");
CALL `sp_b32_add_column`('payment_reconcile_diff','resolved_by',
  "BIGINT UNSIGNED NULL COMMENT '结案人 user_account.id' AFTER `resolution_code`");
CALL `sp_b32_add_column`('payment_reconcile_diff','resolved_at',
  "DATETIME NULL COMMENT '结案时间' AFTER `resolved_by`");

-- 幂等入队：同一批次 × 业务流 × 业务键 × 差异类型 只允许一条（重复执行不重复入队）
CALL `sp_b32_add_index`('payment_reconcile_diff','uk_diff_biz',
  'reconcile_id,biz_type,biz_key,diff_type');

-- -----------------------------------------------------------------------------
-- 4. refund_record.shop_id：基线只有 order_id，(shop_id, finished_at) 索引无法直接建。
--    处理：加可空冗余列 + 历史回填 + BEFORE INSERT 触发器兜底（B3-1 现有 INSERT 不含
--    shop_id，加 NOT NULL 会直接打断线上退款；触发器保证新旧写入都能按店检索）。
--    业务侧后续可显式写入 shop_id，显式值优先，触发器只在 NULL 时补。
-- -----------------------------------------------------------------------------
CALL `sp_b32_add_column`('refund_record','shop_id',
  "BIGINT UNSIGNED NULL COMMENT '冗余门店 ID（B3-2 按店×日对账/导出）；触发器从 booking_order 回填' AFTER `order_id`");

-- 历史回填：只更新 NULL 行，可重复执行。大表（>100 万行）建议在低峰执行，
-- 或按 id 分批：UPDATE ... WHERE r.shop_id IS NULL AND r.id BETWEEN ? AND ?。
UPDATE `refund_record` r
  JOIN `booking_order` o ON o.`id` = r.`order_id`
   SET r.`shop_id` = o.`shop_id`
 WHERE r.`shop_id` IS NULL;

DROP TRIGGER IF EXISTS `trg_refund_record_shop_bi`;

DELIMITER $$
CREATE TRIGGER `trg_refund_record_shop_bi`
BEFORE INSERT ON `refund_record`
FOR EACH ROW
BEGIN
  IF NEW.`shop_id` IS NULL THEN
    SET NEW.`shop_id` = (
      SELECT `shop_id` FROM `booking_order` WHERE `id` = NEW.`order_id`
    );
  END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- 5. 报表/对账索引（已存在同列同序索引则跳过）
--    - booking_order(shop_id, paid_at)：订单导出、按店×支付日汇总（半开区间）
--    - refund_record(shop_id, finished_at)：退款导出、按店×退款完成日汇总
--    - order_addon(order_id, status)：订单详情导出按单取加购（基线 idx_addon_order 已覆盖，
--      本步按列签名判重后输出 SKIP，不重复建）
-- -----------------------------------------------------------------------------
CALL `sp_b32_add_index`('booking_order','idx_order_shop_paid','shop_id,paid_at');
CALL `sp_b32_add_index`('refund_record','idx_refund_shop_finished','shop_id,finished_at');
CALL `sp_b32_add_index`('order_addon','idx_addon_order_status','order_id,status');

DROP PROCEDURE IF EXISTS `sp_b32_add_column`;
DROP PROCEDURE IF EXISTS `sp_b32_add_index`;
DROP PROCEDURE IF EXISTS `sp_b32_ensure_enum`;

-- -----------------------------------------------------------------------------
-- 6. 尾置自检（以下查询应返回 0 行）
-- -----------------------------------------------------------------------------
SELECT 'B3-2 缺对象：export_task/payment_reconcile/payment_reconcile_diff' AS check_name,
       m.name AS missing_object
  FROM (SELECT 'export_task' AS name
        UNION ALL SELECT 'payment_reconcile'
        UNION ALL SELECT 'payment_reconcile_diff') m
 WHERE NOT EXISTS (
   SELECT 1 FROM information_schema.tables t
    WHERE t.table_schema = DATABASE() AND t.table_name = m.name
 );

SELECT 'B3-2 缺列' AS check_name, CONCAT(m.tbl, '.', m.col) AS missing_column
  FROM (SELECT 'export_task' AS tbl, 'export_type' AS col
        UNION ALL SELECT 'export_task', 'status'
        UNION ALL SELECT 'export_task', 'filter_json'
        UNION ALL SELECT 'payment_reconcile', 'ticket_fen'
        UNION ALL SELECT 'payment_reconcile', 'addon_fen'
        UNION ALL SELECT 'payment_reconcile', 'refund_fen'
        UNION ALL SELECT 'payment_reconcile', 'ledger_fen'
        UNION ALL SELECT 'payment_reconcile', 'trigger_type'
        UNION ALL SELECT 'payment_reconcile_diff', 'biz_type'
        UNION ALL SELECT 'payment_reconcile_diff', 'delta_fen'
        UNION ALL SELECT 'payment_reconcile_diff', 'resolution_code'
        UNION ALL SELECT 'refund_record', 'shop_id') m
 WHERE NOT EXISTS (
   SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = DATABASE() AND c.table_name = m.tbl AND c.column_name = m.col
 );

SELECT 'B3-2 缺索引' AS check_name, CONCAT(m.tbl, '.', m.idx) AS missing_index
  FROM (SELECT 'booking_order' AS tbl, 'idx_order_shop_paid' AS idx
        UNION ALL SELECT 'refund_record', 'idx_refund_shop_finished'
        UNION ALL SELECT 'payment_reconcile_diff', 'uk_diff_biz') m
 WHERE NOT EXISTS (
   SELECT 1 FROM information_schema.statistics s
    WHERE s.table_schema = DATABASE() AND s.table_name = m.tbl AND s.index_name = m.idx
 );

SELECT 'B3-2 缺触发器：trg_refund_record_shop_bi' AS check_name
 WHERE NOT EXISTS (
   SELECT 1 FROM information_schema.triggers
    WHERE trigger_schema = DATABASE() AND trigger_name = 'trg_refund_record_shop_bi'
 );

-- 回填完整性：有订单但 shop_id 仍为 NULL 的退款行（应为 0）
SELECT 'B3-2 退款行 shop_id 未回填' AS check_name, COUNT(*) AS null_shop_rows
  FROM `refund_record` r
  JOIN `booking_order` o ON o.`id` = r.`order_id`
 WHERE r.`shop_id` IS NULL
HAVING COUNT(*) > 0;

-- 枚举自检：缺值才输出行
SELECT 'B3-2 枚举缺值' AS check_name, 'payment_reconcile.status' AS col, 'PARTIAL' AS missing_value
 WHERE (SELECT column_type FROM information_schema.columns
         WHERE table_schema = DATABASE() AND table_name = 'payment_reconcile' AND column_name = 'status')
       NOT LIKE '%PARTIAL%'
UNION ALL
SELECT 'B3-2 枚举缺值', 'payment_reconcile.provider', 'OFFLINE'
 WHERE (SELECT column_type FROM information_schema.columns
         WHERE table_schema = DATABASE() AND table_name = 'payment_reconcile' AND column_name = 'provider')
       NOT LIKE '%OFFLINE%';
