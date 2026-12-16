-- B3-2a 独立验收夹具：门店1 / 业务日 2026-12-05（与 e2e、seed 数据不重叠）
SET NAMES utf8mb4;
USE storyhouse_verify;

-- 第二门店（隔离测试用，不授予演示账号）
INSERT IGNORE INTO shop (id, name, city, address, phone, status)
VALUES (2, '星栖剧场·隔离店', '上海', '隔离路9号', '13900000000', 'ACTIVE');

-- 独立场次
INSERT INTO slot (id, shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, min_players, max_players, package_price, seat_price, status, source)
VALUES (9001, 1, 1, 1, '2026-12-05 19:00:00', '2026-12-05 21:00:00', 120, 30, 4, 8, 128800, 16800, 'CONFIRMED', 'SELF')
ON DUPLICATE KEY UPDATE start_at = VALUES(start_at);

INSERT INTO slot (id, shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, min_players, max_players, package_price, seat_price, status, source)
VALUES (9002, 2, 1, 1, '2026-12-05 19:00:00', '2026-12-05 21:00:00', 120, 30, 4, 8, 128800, 16800, 'CONFIRMED', 'SELF')
ON DUPLICATE KEY UPDATE start_at = VALUES(start_at);

-- 25 张订单：金额覆盖 0.01 / 0.99 / 1.00 / 1288.00 / 大额
INSERT INTO booking_order
  (order_no, shop_id, slot_id, mode, seats, contact_name, contact_phone, total_amount,
   deposit_amount, paid_amount, refunded_amount, extra_fee, status, channel, paid_at, created_at)
VALUES
  ('ACC-ORD-001', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 128800, 50000, 128800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 10:00:00', '2026-12-04 10:00:00'),
  ('ACC-ORD-002', 1, 9001, 'PACKAGE', 2, '验收乙', '13800002222', 1, 0, 1, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 10:05:00', '2026-12-04 10:05:00'),
  ('ACC-ORD-003', 1, 9001, 'PACKAGE', 3, '验收丙', '13800003333', 99, 0, 99, 0, 0, 'CONFIRMED', 'MEITUAN', '2026-12-05 10:10:00', '2026-12-04 10:10:00'),
  ('ACC-ORD-004', 1, 9001, 'GROUP', 4, '验收丁', '13800004444', 100, 0, 100, 0, 500, 'COMPLETED', 'DOUYIN', '2026-12-05 10:15:00', '2026-12-04 10:15:00'),
  ('ACC-ORD-005', 1, 9001, 'PACKAGE', 5, '验收戊', '13800005555', 123456, 12345, 123456, 1000, 0, 'REFUNDED', 'SELF', '2026-12-05 10:20:00', '2026-12-04 10:20:00'),
  ('ACC-ORD-006', 1, 9001, 'PACKAGE', 4, '验收己', '13800006666', 128800, 50000, 128800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 11:00:00', '2026-12-04 11:00:00'),
  ('ACC-ORD-007', 1, 9001, 'PACKAGE', 4, '验收庚', '13800007777', 128800, 50000, 128800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 11:10:00', '2026-12-04 11:10:00'),
  ('ACC-ORD-008', 1, 9001, 'PACKAGE', 4, '验收辛', '13800008888', 128800, 50000, 128800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 11:20:00', '2026-12-04 11:20:00'),
  ('ACC-ORD-009', 1, 9001, 'PACKAGE', 4, '验收壬', '13800009999', 128800, 50000, 128800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 11:30:00', '2026-12-04 11:30:00'),
  ('ACC-ORD-010', 1, 9001, 'PACKAGE', 4, '验收癸', '13800001010', 128800, 50000, 128800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 11:40:00', '2026-12-04 11:40:00'),
  ('ACC-ORD-011', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 12:00:00', '2026-12-04 12:00:00'),
  ('ACC-ORD-012', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 12:10:00', '2026-12-04 12:10:00'),
  ('ACC-ORD-013', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 12:20:00', '2026-12-04 12:20:00'),
  ('ACC-ORD-014', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 12:30:00', '2026-12-04 12:30:00'),
  ('ACC-ORD-015', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 12:40:00', '2026-12-04 12:40:00'),
  ('ACC-ORD-016', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 13:00:00', '2026-12-04 13:00:00'),
  ('ACC-ORD-017', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 13:10:00', '2026-12-04 13:10:00'),
  ('ACC-ORD-018', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 13:20:00', '2026-12-04 13:20:00'),
  ('ACC-ORD-019', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 13:30:00', '2026-12-04 13:30:00'),
  ('ACC-ORD-020', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 13:40:00', '2026-12-04 13:40:00'),
  ('ACC-ORD-021', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 14:00:00', '2026-12-04 14:00:00'),
  ('ACC-ORD-022', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 14:10:00', '2026-12-04 14:10:00'),
  ('ACC-ORD-023', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 14:20:00', '2026-12-04 14:20:00'),
  ('ACC-ORD-024', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 14:30:00', '2026-12-04 14:30:00'),
  ('ACC-ORD-025', 1, 9001, 'PACKAGE', 4, '验收甲', '13800001111', 18800, 0, 18800, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 14:40:00', '2026-12-04 14:40:00');

-- 门店2 隔离订单（不应出现在门店1 导出中）
INSERT INTO booking_order
  (order_no, shop_id, slot_id, mode, seats, contact_name, contact_phone, total_amount,
   deposit_amount, paid_amount, refunded_amount, extra_fee, status, channel, paid_at, created_at)
VALUES ('ACC-ORD-SHOP2', 2, 9002, 'PACKAGE', 4, '隔离用户', '13911112222', 99900, 0, 99900, 0, 0, 'CONFIRMED', 'OFFLINE', '2026-12-05 10:00:00', '2026-12-04 10:00:00');

-- 退款：1 单含票款+押金分项
INSERT INTO refund_record (order_id, refund_no, shop_id, amount, status, reason, requested_at, finished_at)
SELECT id, 'ACC-REF-001', 1, 1000, 'SUCCESS', '客户改期', '2026-12-05 09:00:00', '2026-12-05 15:00:00'
  FROM booking_order WHERE order_no = 'ACC-ORD-005';
INSERT INTO refund_item (shop_id, order_id, refund_id, item_type, item_name, status, amount, rule_code, rule_text)
SELECT 1, rr.order_id, rr.id, 'TICKET', '票款', 'SUCCESS', 1000, 'R7', '开场前7天可退'
  FROM refund_record rr WHERE rr.refund_no = 'ACC-REF-001';
INSERT INTO refund_item (shop_id, order_id, refund_id, item_type, item_name, status, amount, rule_code, rule_text)
SELECT 1, rr.order_id, rr.id, 'DEPOSIT', '租赁押金', 'EXCLUDED', 50000, 'DEP', '押金仅展示不计营收'
  FROM refund_record rr WHERE rr.refund_no = 'ACC-REF-001';

-- 加购：5 条不同状态
INSERT INTO order_addon
  (shop_id, order_id, slot_id, sku_id, sku_type, sku_name, qty, unit_price, original_unit_price,
   deposit_amount, amount, paid_amount, refunded_amount, status, service_start_at, service_end_at, created_at)
SELECT 1, o.id, 9001, 1, 'MAKEUP_LIGHT', '精妆', 2, 5800, 5800, 0, 11600, 11600, 0, 'PAID',
       '2026-12-05 18:00:00', '2026-12-05 19:00:00', '2026-12-05 09:00:00'
  FROM booking_order o WHERE o.order_no = 'ACC-ORD-001';
INSERT INTO order_addon
  (shop_id, order_id, slot_id, sku_id, sku_type, sku_name, qty, unit_price, original_unit_price,
   deposit_amount, amount, paid_amount, refunded_amount, status, service_start_at, service_end_at, created_at)
SELECT 1, o.id, 9001, 3, 'PHOTO_SHOOT', '开场跟拍', 1, 19900, 19900, 0, 19900, 19900, 0, 'IN_SERVICE',
       '2026-12-05 18:30:00', '2026-12-05 21:00:00', '2026-12-05 09:30:00'
  FROM booking_order o WHERE o.order_no = 'ACC-ORD-002';
INSERT INTO order_addon
  (shop_id, order_id, slot_id, sku_id, sku_type, sku_name, qty, unit_price, original_unit_price,
   deposit_amount, amount, paid_amount, refunded_amount, status, service_start_at, service_end_at, created_at)
SELECT 1, o.id, 9001, 4, 'COSTUME_RENTAL', '主题服装租赁', 1, 8800, 8800, 8800, 8800, 8800, 0, 'DONE',
       '2026-12-05 18:00:00', '2026-12-05 21:00:00', '2026-12-05 08:00:00'
  FROM booking_order o WHERE o.order_no = 'ACC-ORD-003';
INSERT INTO order_addon
  (shop_id, order_id, slot_id, sku_id, sku_type, sku_name, qty, unit_price, original_unit_price,
   deposit_amount, amount, paid_amount, refunded_amount, status, created_at)
SELECT 1, o.id, 9001, 2, 'MAKEUP_FULL', '主题全妆', 1, 10900, 10900, 0, 10900, 0, 0, 'PENDING',
       '2026-12-05 08:30:00'
  FROM booking_order o WHERE o.order_no = 'ACC-ORD-004';
INSERT INTO order_addon
  (shop_id, order_id, slot_id, sku_id, sku_type, sku_name, qty, unit_price, original_unit_price,
   deposit_amount, amount, paid_amount, refunded_amount, status, created_at)
SELECT 1, o.id, 9001, 1, 'MAKEUP_LIGHT', '精妆', 1, 5800, 5800, 0, 5800, 0, 0, 'CANCELLED',
       '2026-12-05 08:40:00'
  FROM booking_order o WHERE o.order_no = 'ACC-ORD-006';

-- 员工任务：4 条
INSERT INTO task (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount, status, assigned_at, confirm_at, checkin_at, checkout_at)
VALUES (1, 9001, 1, 'DM', '领航员', 3, 'PER_SHOW', 30000, 'CONFIRMED', '2026-12-04 20:00:00', '2026-12-04 20:05:00', NULL, NULL),
       (1, 9001, 2, 'NPC', '老板娘', 2, 'PER_SHOW', 18000, 'DONE', '2026-12-04 20:10:00', '2026-12-04 20:15:00', '2026-12-05 18:40:00', '2026-12-05 21:10:00'),
       (1, 9001, 3, 'CONTROL', '场控', 1, 'HOURLY', 8000, 'CHECKED_IN', '2026-12-04 20:20:00', '2026-12-04 20:25:00', '2026-12-05 18:30:00', NULL),
       (1, 9001, 2, 'MAKEUP', '妆造', 2, 'PER_SHOW', 12000, 'OPEN', NULL, NULL, NULL, NULL);
