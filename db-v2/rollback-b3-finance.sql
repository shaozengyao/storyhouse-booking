-- =============================================================================
-- storyhouse-booking B3-2 账实一致数据层回滚（与 migration-b3-2-finance.sql 成对）
-- 目标库：MySQL 8.0 / 8.4（InnoDB / utf8mb4_0900_ai_ci）
--
-- 原则：
--   1. 只撤销 migration-b3-2-finance.sql 新建的对象/列/索引/触发器，
--      不触碰基线既有列、既有索引（order_addon 的 idx_addon_order 保留）与视图口径；
--   2. 含业务数据时先导出留档再回滚（§9.5）：export_task 有行、
--      payment_reconcile 已写入 B3-2 指标、payment_reconcile_diff 已入队差异时，
--      脚本直接中止并提示，不静默丢数据；
--   3. 幂等：对象不存在则跳过；可重复执行。
--
-- 执行：
--   mysql -h <host> -P <port> -u <dba> -p --database=<目标库> < db-v2/rollback-b3-finance.sql
--   目标库由连接默认库（--database / 客户端选库）决定，脚本不再写死 USE `storyhouse`；
--   未选择默认库时首条语句会以 "No database selected" 失败退出，不会误改其他库。
-- 回滚后重新升级：
--   db-v2/bootstrap.sh（第 2~21 步幂等，会重新建表/加列/加索引/授权）
--
-- 注意：
--   - 表级授权不在此撤销：payment_reconcile* 在回滚后仍存在，授权无副作用；
--     下次升级由 least-privilege-grants.sql 幂等重授。export_task 被 DROP 时其授权由
--     MySQL 自动清理。
--   - 回滚后 sh_app 对 refund_record 的 INSERT 不再有触发器兜底，但 B3-1 现有 INSERT
--     本就不写 shop_id，行为与升级前一致。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';
SET SESSION lock_wait_timeout = 30;

-- 库名不写死：由连接默认库指定；下方所有 DDL/校验均用 DATABASE() 定位当前库。

-- -----------------------------------------------------------------------------
-- 0. 数据留存守卫：有业务数据即中止，避免回滚丢证据
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b32r_guard`;

DELIMITER $$
CREATE PROCEDURE `sp_b32r_guard`()
BEGIN
  DECLARE v_exists INT DEFAULT 0;
  DECLARE v_rows   BIGINT DEFAULT 0;

  -- 0.1 export_task 有行 → 中止
  SELECT COUNT(*) INTO v_exists
    FROM information_schema.tables
   WHERE table_schema = DATABASE() AND table_name = 'export_task';
  IF v_exists > 0 THEN
    SET @b32r_sql = 'SELECT COUNT(*) INTO @b32r_n FROM export_task';
    PREPARE b32r_stmt FROM @b32r_sql;
    EXECUTE b32r_stmt;
    DEALLOCATE PREPARE b32r_stmt;
    SET v_rows = @b32r_n;
    IF v_rows > 0 THEN
      SELECT v_rows AS export_task_rows;
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = '回滚中止：export_task 有数据，请先导出留档（b3-execution-spec §9.5）';
    END IF;
  END IF;

  -- 0.2 payment_reconcile 已写入 B3-2 指标/运行态/线下来源 → 中止
  SELECT COUNT(*) INTO v_exists
    FROM information_schema.columns
   WHERE table_schema = DATABASE() AND table_name = 'payment_reconcile' AND column_name = 'ticket_fen';
  IF v_exists > 0 THEN
    SET @b32r_sql = CONCAT(
      'SELECT COUNT(*) INTO @b32r_n FROM payment_reconcile WHERE ',
      'ticket_count > 0 OR addon_count > 0 OR refund_count > 0 OR ledger_count > 0 ',
      'OR started_at IS NOT NULL OR status IN (''RUNNING'',''PARTIAL'',''FAILED'') ',
      'OR provider = ', QUOTE('OFFLINE'));
    PREPARE b32r_stmt FROM @b32r_sql;
    EXECUTE b32r_stmt;
    DEALLOCATE PREPARE b32r_stmt;
    SET v_rows = @b32r_n;
    IF v_rows > 0 THEN
      SELECT v_rows AS b32_reconcile_rows;
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = '回滚中止：payment_reconcile 已有 B3-2 对账数据，请先导出留档';
    END IF;
  END IF;

  -- 0.3 payment_reconcile_diff 已写入 B3-2 差异 → 中止
  SELECT COUNT(*) INTO v_exists
    FROM information_schema.columns
   WHERE table_schema = DATABASE() AND table_name = 'payment_reconcile_diff' AND column_name = 'biz_type';
  IF v_exists > 0 THEN
    SET @b32r_sql = 'SELECT COUNT(*) INTO @b32r_n FROM payment_reconcile_diff WHERE biz_type IS NOT NULL';
    PREPARE b32r_stmt FROM @b32r_sql;
    EXECUTE b32r_stmt;
    DEALLOCATE PREPARE b32r_stmt;
    SET v_rows = @b32r_n;
    IF v_rows > 0 THEN
      SELECT v_rows AS b32_diff_rows;
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = '回滚中止：payment_reconcile_diff 已有 B3-2 差异队列，请先导出留档';
    END IF;
  END IF;
END$$
DELIMITER ;

CALL `sp_b32r_guard`();
DROP PROCEDURE IF EXISTS `sp_b32r_guard`;

-- -----------------------------------------------------------------------------
-- 1. 幂等助手：删索引 / 删列
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_b32r_drop_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b32r_drop_index`(
  IN p_table VARCHAR(64),
  IN p_index VARCHAR(64)
)
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index
  ) THEN
    SET @b32r_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP INDEX `', p_index, '`');
    PREPARE b32r_stmt FROM @b32r_ddl;
    EXECUTE b32r_stmt;
    DEALLOCATE PREPARE b32r_stmt;
    SELECT CONCAT('DROP   INDEX ', p_table, '.', p_index) AS result;
  ELSE
    SELECT CONCAT('SKIP   ', p_table, '.', p_index, ' : index not exists') AS result;
  END IF;
END$$
DELIMITER ;

DROP PROCEDURE IF EXISTS `sp_b32r_drop_column`;

DELIMITER $$
CREATE PROCEDURE `sp_b32r_drop_column`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64)
)
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = p_table AND column_name = p_column
  ) THEN
    SET @b32r_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP COLUMN `', p_column, '`');
    PREPARE b32r_stmt FROM @b32r_ddl;
    EXECUTE b32r_stmt;
    DEALLOCATE PREPARE b32r_stmt;
    SELECT CONCAT('DROP   COLUMN ', p_table, '.', p_column) AS result;
  ELSE
    SELECT CONCAT('SKIP   ', p_table, '.', p_column, ' : column not exists') AS result;
  END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- 2. 撤销 refund_record 冗余列 / 触发器 / 索引（触发器先删，避免回填新行）
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS `trg_refund_record_shop_bi`;
CALL `sp_b32r_drop_index`('refund_record', 'idx_refund_shop_finished');
CALL `sp_b32r_drop_index`('booking_order',  'idx_order_shop_paid');
CALL `sp_b32r_drop_column`('refund_record', 'shop_id');

-- -----------------------------------------------------------------------------
-- 3. 撤销 payment_reconcile_diff 扩列（先删唯一键，再删列）
-- -----------------------------------------------------------------------------
CALL `sp_b32r_drop_index`('payment_reconcile_diff', 'uk_diff_biz');
CALL `sp_b32r_drop_column`('payment_reconcile_diff', 'resolved_at');
CALL `sp_b32r_drop_column`('payment_reconcile_diff', 'resolved_by');
CALL `sp_b32r_drop_column`('payment_reconcile_diff', 'resolution_code');
CALL `sp_b32r_drop_column`('payment_reconcile_diff', 'delta_fen');
CALL `sp_b32r_drop_column`('payment_reconcile_diff', 'ledger_fen');
CALL `sp_b32r_drop_column`('payment_reconcile_diff', 'biz_fen');
CALL `sp_b32r_drop_column`('payment_reconcile_diff', 'biz_key');
CALL `sp_b32r_drop_column`('payment_reconcile_diff', 'biz_type');

-- -----------------------------------------------------------------------------
-- 4. 撤销 payment_reconcile 扩列，并把枚举还原为基线定义
--    （守卫已保证不存在 RUNNING/PARTIAL/FAILED/OFFLINE 数据，缩小枚举不会丢值）
-- -----------------------------------------------------------------------------
ALTER TABLE `payment_reconcile`
  MODIFY COLUMN `provider` ENUM('WECHAT') NOT NULL DEFAULT 'WECHAT';
ALTER TABLE `payment_reconcile`
  MODIFY COLUMN `status` ENUM('PENDING','MATCHED','DIFF','RESOLVED') NOT NULL DEFAULT 'PENDING';

CALL `sp_b32r_drop_column`('payment_reconcile', 'fail_reason');
CALL `sp_b32r_drop_column`('payment_reconcile', 'finished_at');
CALL `sp_b32r_drop_column`('payment_reconcile', 'started_at');
CALL `sp_b32r_drop_column`('payment_reconcile', 'ledger_fen');
CALL `sp_b32r_drop_column`('payment_reconcile', 'ledger_count');
CALL `sp_b32r_drop_column`('payment_reconcile', 'refund_fen');
CALL `sp_b32r_drop_column`('payment_reconcile', 'refund_count');
CALL `sp_b32r_drop_column`('payment_reconcile', 'addon_fen');
CALL `sp_b32r_drop_column`('payment_reconcile', 'addon_count');
CALL `sp_b32r_drop_column`('payment_reconcile', 'ticket_fen');
CALL `sp_b32r_drop_column`('payment_reconcile', 'ticket_count');
CALL `sp_b32r_drop_column`('payment_reconcile', 'operator_id');
CALL `sp_b32r_drop_column`('payment_reconcile', 'trigger_type');
CALL `sp_b32r_drop_column`('payment_reconcile', 'timezone');

-- -----------------------------------------------------------------------------
-- 5. 删除 export_task（守卫已保证无数据）
-- -----------------------------------------------------------------------------
DROP TABLE IF EXISTS `export_task`;

DROP PROCEDURE IF EXISTS `sp_b32r_drop_index`;
DROP PROCEDURE IF EXISTS `sp_b32r_drop_column`;

-- -----------------------------------------------------------------------------
-- 6. 尾置自检（以下查询应返回 0 行）
-- -----------------------------------------------------------------------------
SELECT 'B3-2 回滚残留对象' AS check_name, 'export_task' AS leftover_object
 WHERE EXISTS (
   SELECT 1 FROM information_schema.tables
    WHERE table_schema = DATABASE() AND table_name = 'export_task'
 );

SELECT 'B3-2 回滚残留列' AS check_name, CONCAT(m.tbl, '.', m.col) AS leftover_column
  FROM (SELECT 'refund_record' AS tbl, 'shop_id' AS col
        UNION ALL SELECT 'payment_reconcile', 'ticket_fen'
        UNION ALL SELECT 'payment_reconcile', 'addon_fen'
        UNION ALL SELECT 'payment_reconcile', 'refund_fen'
        UNION ALL SELECT 'payment_reconcile', 'ledger_fen'
        UNION ALL SELECT 'payment_reconcile', 'trigger_type'
        UNION ALL SELECT 'payment_reconcile_diff', 'biz_type'
        UNION ALL SELECT 'payment_reconcile_diff', 'resolution_code') m
 WHERE EXISTS (
   SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = DATABASE() AND c.table_name = m.tbl AND c.column_name = m.col
 );

SELECT 'B3-2 回滚残留索引' AS check_name, CONCAT(m.tbl, '.', m.idx) AS leftover_index
  FROM (SELECT 'booking_order' AS tbl, 'idx_order_shop_paid' AS idx
        UNION ALL SELECT 'refund_record', 'idx_refund_shop_finished'
        UNION ALL SELECT 'payment_reconcile_diff', 'uk_diff_biz') m
 WHERE EXISTS (
   SELECT 1 FROM information_schema.statistics s
    WHERE s.table_schema = DATABASE() AND s.table_name = m.tbl AND s.index_name = m.idx
 );

SELECT 'B3-2 回滚残留触发器' AS check_name, 'trg_refund_record_shop_bi' AS leftover_trigger
 WHERE EXISTS (
   SELECT 1 FROM information_schema.triggers
    WHERE trigger_schema = DATABASE() AND trigger_name = 'trg_refund_record_shop_bi'
 );
