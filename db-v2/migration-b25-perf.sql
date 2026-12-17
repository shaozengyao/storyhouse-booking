-- =============================================================================
-- storyhouse-booking B2.5 性能索引补丁（up）
-- 目标库：MySQL 8.0.43（8.0.12+ 均适用；InnoDB / utf8mb4_0900_ai_ci）
-- 依据：deepening/dba-health.md §4.2 / §4.4；本轮在 82 表库 + 压测数据上复核
--
-- 变更范围（只加 3 个二级索引，不改表结构、不改数据、不改业务查询）：
--   1. checkin_code      (shop_id, code6)                       -- 核销台 6 位码检索
--   2. notification_record (slot_id, audience, channel, id)     -- 小程序单场/多场消息流
--   3. slot              (start_at)                             -- 派单列表按日期跨店检索
--
-- 明确不加（复核后收益不成立，见报告 §4）：
--   - slot(shop_id)：与既有 idx_slot_shop_start(shop_id,start_at) 前缀重复，优化器不选；
--   - booking_order(shop_id,created_at,id)：id 为 InnoDB 二级索引隐式后缀，
--     既有 idx_order_shop_created 已覆盖 keyset 分页；
--   - notification_record(receiver_type,receiver_id,channel,id)：现有 idx_notify_inbox
--     已把小程序收件箱稳定在 1.3ms 内，新增索引写放大不划算。
--
-- 幂等约定：
--   - 每个索引先查 information_schema.statistics；同名索引存在则跳过；
--   - 再按"列顺序签名"判重，已有同列同序索引（不同名）也跳过，绝不重复建；
--   - 表不存在直接 SIGNAL 中止，避免在错误库上执行；
--   - 可重复执行：第 2 次起全部输出 SKIP，exit 0。
--
-- 执行方式（须用 mysql 命令行客户端，脚本含 DELIMITER）：
--   mysql -h <host> -P <port> -u <dba> -p storyhouse < db-v2/migration-b25-perf.sql
-- 回滚：
--   mysql -h <host> -P <port> -u <dba> -p storyhouse < db-v2/rollback-b25-perf.sql
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';
SET SESSION lock_wait_timeout = 30;   -- 拿不到 MDL 时快速失败，避免阻塞业务

USE `storyhouse`;

DROP PROCEDURE IF EXISTS `sp_b25perf_add_index`;

DELIMITER $$
CREATE PROCEDURE `sp_b25perf_add_index`(
  IN p_table   VARCHAR(64),
  IN p_index   VARCHAR(64),
  IN p_columns VARCHAR(255)   -- 逗号分隔、按索引顺序，如 'shop_id,code6'
)
BEGIN
  DECLARE v_table_exists  INT DEFAULT 0;
  DECLARE v_index_exists  INT DEFAULT 0;
  DECLARE v_same_idx     INT DEFAULT 0;
  DECLARE v_ddl          VARCHAR(1000);

  SELECT COUNT(*) INTO v_table_exists
    FROM information_schema.tables
   WHERE table_schema = DATABASE() AND table_name = p_table;

  IF v_table_exists = 0 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'migration-b25-perf: target table not found, check USE storyhouse';
  END IF;

  SELECT COUNT(*) INTO v_index_exists
    FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_index;

  IF v_index_exists > 0 THEN
    SELECT CONCAT('SKIP  ', p_table, '.', p_index, ' : index already exists') AS result;
  ELSE
    -- 列顺序签名判重：避免"同列不同名"的重复索引
    SELECT COUNT(*) INTO v_same_idx
      FROM (
        SELECT index_name
          FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = p_table
         GROUP BY index_name
        HAVING GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') = p_columns
      ) AS same_idx;

    IF v_same_idx > 0 THEN
      SELECT CONCAT('SKIP  ', p_table, '.', p_index,
                    ' : equivalent index on (', p_columns, ') already exists') AS result;
    ELSE
      SET v_ddl = CONCAT('ALTER TABLE `', p_table, '` ADD INDEX `', p_index,
                         '` (', p_columns, '), ALGORITHM=INPLACE, LOCK=NONE');
      SET @b25perf_ddl = v_ddl;
      PREPARE b25perf_stmt FROM @b25perf_ddl;
      EXECUTE b25perf_stmt;
      DEALLOCATE PREPARE b25perf_stmt;
      SELECT CONCAT('ADDED ', p_table, '.', p_index, ' (', p_columns, ')') AS result;
    END IF;
  END IF;
END$$
DELIMITER ;

CALL `sp_b25perf_add_index`('checkin_code',        'idx_checkin_shop_code6', 'shop_id,code6');
CALL `sp_b25perf_add_index`('notification_record', 'idx_notify_slot_aud',    'slot_id,audience,channel,id');
CALL `sp_b25perf_add_index`('slot',                'idx_slot_start',         'start_at');

DROP PROCEDURE IF EXISTS `sp_b25perf_add_index`;

-- 自检：应输出 3 行，Non_unique=1
SELECT table_name, index_name, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns_in_order
  FROM information_schema.statistics
 WHERE table_schema = DATABASE()
   AND index_name IN ('idx_checkin_shop_code6','idx_notify_slot_aud','idx_slot_start')
 GROUP BY table_name, index_name
 ORDER BY table_name, index_name;
