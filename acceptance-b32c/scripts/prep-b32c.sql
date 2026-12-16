-- B3-2c 独立验收：数据准备（在干净库 storyhouse_b32c_ui 上执行）
-- 1) 造审计行：actor 1（演示店长/13800000000）5 条 B32C_TEST + 1 条 B32C_OTHER；
--    actor 2（前台小周/13800000002）2 条 B32C_TEST；用于验证按 ID/手机号/姓名检索与分页 total。
-- 2) 把已确认订单（id=1）的 paid_at 移到「昨天 12:00」，另一单保持今天，
--    用于验证省略 from/to 时默认导出「昨天单日」。
SET time_zone = '+08:00';

DELETE FROM audit_log WHERE object_type LIKE 'B32C%';

SET @yesterday := DATE_FORMAT(NOW() - INTERVAL 1 DAY, '%Y-%m-%d');

INSERT INTO audit_log (shop_id, actor_id, actor_role, action, object_type, object_id, reason, ip, created_at) VALUES
  (1, 1, 'SHOP_MANAGER', 'ABB32C', 'B32C_TEST', 9001, 'B3-2c 审计检索验证 1/5', '127.0.0.1', NOW() - INTERVAL 50 MINUTE),
  (1, 1, 'SHOP_MANAGER', 'ABB32C', 'B32C_TEST', 9002, 'B3-2c 审计检索验证 2/5', '127.0.0.1', NOW() - INTERVAL 40 MINUTE),
  (1, 1, 'SHOP_MANAGER', 'ABB32C', 'B32C_TEST', 9003, 'B3-2c 审计检索验证 3/5', '127.0.0.1', NOW() - INTERVAL 30 MINUTE),
  (1, 1, 'SHOP_MANAGER', 'ABB32C', 'B32C_TEST', 9004, 'B3-2c 审计检索验证 4/5', '127.0.0.1', NOW() - INTERVAL 20 MINUTE),
  (1, 1, 'SHOP_MANAGER', 'ABB32C', 'B32C_TEST', 9005, 'B3-2c 审计检索验证 5/5', '127.0.0.1', NOW() - INTERVAL 10 MINUTE),
  (1, 1, 'SHOP_MANAGER', 'ABB32C', 'B32C_OTHER', 9101, 'B3-2c 审计检索验证-其他对象', '127.0.0.1', NOW() - INTERVAL 5 MINUTE),
  (1, 2, 'FRONT_DESK', 'ABB32C', 'B32C_TEST', 9201, 'B3-2c 审计检索验证-前台 1/2', '127.0.0.1', NOW() - INTERVAL 8 MINUTE),
  (1, 2, 'FRONT_DESK', 'ABB32C', 'B32C_TEST', 9202, 'B3-2c 审计检索验证-前台 2/2', '127.0.0.1', NOW() - INTERVAL 6 MINUTE);

-- 订单 1 移到昨天正午；订单 2 保持今天（paid_at 由 seed 写入今天 12:10）
UPDATE booking_order SET paid_at = CONCAT(@yesterday, ' 12:00:00') WHERE id = 1;

SELECT @yesterday AS yesterday, (SELECT COUNT(*) FROM audit_log WHERE object_type LIKE 'B32C%') AS audit_rows;
