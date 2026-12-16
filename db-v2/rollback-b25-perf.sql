-- =============================================================================
-- storyhouse-booking B2.5 性能索引补丁（down / 回滚）
-- 对应：db-v2/migration-b25-perf.sql
--
-- 回滚范围（只删本补丁新增的 3 个索引，不动任何数据/表结构/既有索引）：
--   1. checkin_code.idx_checkin_shop_code6
--   2. notification_record.idx_notify_slot_aud
--   3. slot.idx_slot_start
--
-- 安全守卫：
--   - 索引不存在 → 输出 SKIP，继续，exit 0（可重复执行）；
--   - 索引存在但列顺序与预期不一致 → SIGNAL 中止，绝不误删同名他人索引；
--   - 表不存在 → 输出 SKIP（对象已不在，无需回滚）。
--
-- 执行方式：
--   mysql -h <host> -P <port> -u <dba> -p storyhouse < db-v2/rollback-b25-perf.sql
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';
SET SESSION lock_wait_timeout = 30;

USE `storyhouse`;

DROP PROCEDURE IF EXISTS `sp_b25perf_drop_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b25perf_drop_index`(
  IN p_table   VARCHAR(64),
  IN p_index   VARCHAR(64),
  IN p_columns VARCHAR(255)   -- 期望的列顺序签名
)
BEGIN
  DECLARE v_table_exists INT DEFAULT 0;
  DECLARE v_index_exists INT DEFAULT 0;
  DECLARE v_columns     VARCHAR(255) DEFAULT NULL;
  DECLARE v_ddl         VARCHAR(1000);

  SELECT COUNT(*) INTO v_table_exists
    FROM information_schema.tables
   WHERE table_schema = DATABASE() AND table_name = p_table;

  IF v_table_exists = 0 THEN
    SELECT CONCAT('SKIP  ', p_table, '.', p_index, ' : table not found') AS result;
  ELSE
    SELECT COUNT(*) INTO v_index_exists
      FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index;

    IF v_index_exists = 0 THEN
      SELECT CONCAT('SKIP  ', p_table, '.', p_index, ' : index not found') AS result;
    ELSE
      SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',')
        INTO v_columns
        FROM information_schema.statistics
       WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index;

      IF v_columns <> p_columns THEN
        SIGNAL SQLSTATE '45000'
          SET MESSAGE_TEXT = 'rollback-b25-perf: index column signature mismatch, refuse to drop';
      END IF;

      SET v_ddl = CONCAT('ALTER TABLE `', p_table, '` DROP INDEX `', p_index,
                         '`, ALGORITHM=INPLACE, LOCK=NONE');
      SET @b25perf_ddl = v_ddl;
      PREPARE b25perf_stmt FROM @b25perf_ddl;
      EXECUTE b25perf_stmt;
      DEALLOCATE PREPARE b25perf_stmt;
      SELECT CONCAT('DROPPED ', p_table, '.', p_index) AS result;
    END IF;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25perf_drop_index`('checkin_code',        'idx_checkin_shop_code6', 'shop_id,code6');
CALL `sp_b25perf_drop_index`('notification_record', 'idx_notify_slot_aud',    'slot_id,audience,channel,id');
CALL `sp_b25perf_drop_index`('slot',                'idx_slot_start',         'start_at');

DROP PROCEDURE IF EXISTS `sp_b25perf_drop_index`;

-- 自检：回滚后应为 0 行
SELECT table_name, index_name, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns_in_order
  FROM information_schema.statistics
 WHERE table_schema = DATABASE()
   AND index_name IN ('idx_checkin_shop_code6','idx_notify_slot_aud','idx_slot_start')
 GROUP BY table_name, index_name;
