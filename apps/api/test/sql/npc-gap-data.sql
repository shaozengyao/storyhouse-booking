-- npc-gap e2e 种子（配合 npc-gap-schema.sql + db-v2/migration-npc-gap.sql）：
--   mysql -uroot storyhouse_test < apps/api/test/sql/npc-gap-data.sql
SET NAMES utf8mb4;

INSERT INTO `shop` (`id`,`name`,`status`) VALUES
  (1,'雾港沉浸剧场','ACTIVE'), (2,'外滩另一家店','ACTIVE');

INSERT INTO `theme` (`id`,`shop_id`,`name`,`status`) VALUES (1,1,'雾港谜案','ON_SALE');
INSERT INTO `room` (`id`,`shop_id`,`name`,`status`) VALUES (1,1,'A厅·雾港','AVAILABLE');

-- 本店在职演员：staff 2 / 3 / 4 都有 theme 1 的 NPC 技能；staff 5 只有 CONTROL
INSERT INTO `staff` (`id`,`home_shop_id`,`name`,`phone`,`employment_type`,`per_show_fee`,`status`) VALUES
  (2,1,'阿杰','13800000002','PART',20000,'ACTIVE'),
  (3,1,'苏芮','13800000003','PART',20000,'ACTIVE'),
  (4,1,'老周','13800000004','PART',22000,'ACTIVE'),
  (5,1,'小林','13800000005','PART',18000,'ACTIVE'),
  (6,2,'外店阿豪','13800000006','PART',20000,'ACTIVE');

INSERT INTO `staff_skill` (`staff_id`,`theme_id`,`role_type`,`difficulty`) VALUES
  (2,1,'NPC','B'), (3,1,'NPC','B'), (4,1,'NPC','B'), (5,1,'CONTROL','B'), (6,1,'NPC','B');

-- 店长账号（N-22 汇总通知的接收人）
INSERT INTO `user_account` (`id`,`phone`,`nickname`,`status`) VALUES
  (1,'13800000000','林经理','ACTIVE'), (2,'13800000001','外店店长','ACTIVE');
INSERT INTO `shop_member` (`shop_id`,`user_id`,`role_code`,`status`) VALUES
  (1,1,'SHOP_MANAGER','ACTIVE'), (2,2,'SHOP_MANAGER','ACTIVE');
