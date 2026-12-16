-- =============================================================================
-- storyhouse-booking V2.0 基础数据（seed，可重复执行）
-- 前置：已执行 migration.sql
-- 说明：
--   1. 业务内容类（通知模板、AI prompt）首次插入后不再覆盖，避免冲掉运营编辑。
--   2. 权限/字典类可重复执行，以本文件为准更新文案与排序。
--   3. 不写任何门店业务数据（主题/场次/订单），门店数据由运营端或导入向导产生。
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+08:00';
USE `storyhouse`;

-- =============================================================================
-- 1. 门店角色：新增主理人（V1 的 SHOP_MANAGER 继续表示店长）
-- =============================================================================

INSERT INTO `sys_role` (`code`,`name`,`data_scope`,`description`,`sort_no`,`status`) VALUES
('SHOP_OWNER','主理人','SELF_SHOP','门店全部权限 + 人员与权限 + 账务查看（PRD 5.1）',15,'ACTIVE')
ON DUPLICATE KEY UPDATE `name`=VALUES(`name`),`data_scope`=VALUES(`data_scope`),`description`=VALUES(`description`),`sort_no`=VALUES(`sort_no`);

-- =============================================================================
-- 2. 权限点（门店端新增 9 个；平台端 17 个，含 B3-1a ops.shop.read）
-- =============================================================================

INSERT INTO `sys_permission` (`code`,`name`,`module`,`sort_no`) VALUES
('staff.manage',        '人员与权限',           'staff',      160),
('audit.view',          '审计日志查询',         'audit',      170),
('slot.daily_offer',    '今日可约放量与特价',   'schedule',   180),
('report.weekly',       '经营周报',             'report',     190),
('import.excel',        'Excel 导入向导',       'config',     200),
('theme.ai_generate',   'AI 物料生成',          'theme',      210),
('theme.submit_review', '主题提交审核',         'theme',      220),
('notify.template',     '通知模板查看与门店开关','notify',    230),
('ai.quota.manage',     'AI 配额查看与申请',    'ai',         240),
('ops.tenant.manage',   '商户开通/停用',        'ops_tenant', 300),
('ops.tenant.read',     '商户查看',             'ops_tenant', 310),
('ops.plan.manage',     '套餐与账期记录',       'ops_tenant', 320),
('ops.shop.inspect',    '门店巡检',             'ops_shop',   330),
('ops.shop.force',      '门店强制干预',         'ops_shop',   340),
('ops.shop.read',       '门店只读查看',         'ops_shop',   345),
('ops.theme.review',    '主题审核',             'ops_content',350),
('ops.theme.force_offline','主题强制下架',      'ops_content',360),
('ops.banner.manage',   '运营位与公告',         'ops_content',370),
('ops.template.manage', '消息模板维护',         'ops_content',380),
('ops.ticket.handle',   '工单处理',             'ops_support',390),
('ops.refund.force',    '强制退款/财务复核',    'ops_trade',  400),
('ops.reconcile.view',  '支付对账',             'ops_trade',  410),
('ops.order.read',      '订单只读查询',         'ops_trade',  420),
('ops.data.view',       '平台数据看板',         'ops_data',   430),
('ops.audit.view',      '全量审计查询',         'ops_system', 440),
('ops.user.manage',     '平台账号与角色',       'ops_system', 450)
ON DUPLICATE KEY UPDATE `name`=VALUES(`name`),`module`=VALUES(`module`),`sort_no`=VALUES(`sort_no`);

-- 2.1 主理人：拥有全部门店侧权限（不含 ops.*）
INSERT IGNORE INTO `sys_role_permission` (`role_code`,`permission_code`,`access_level`)
SELECT 'SHOP_OWNER', `code`, 'WRITE'
  FROM `sys_permission`
 WHERE `module` NOT LIKE 'ops%';

-- 2.2 店长：新增权限（人员与权限为需审批，PRD 5.2）
INSERT INTO `sys_role_permission` (`role_code`,`permission_code`,`access_level`) VALUES
('SHOP_MANAGER','staff.manage','APPROVAL'),
('SHOP_MANAGER','audit.view','WRITE'),
('SHOP_MANAGER','slot.daily_offer','WRITE'),
('SHOP_MANAGER','report.weekly','WRITE'),
('SHOP_MANAGER','import.excel','WRITE'),
('SHOP_MANAGER','theme.ai_generate','WRITE'),
('SHOP_MANAGER','theme.submit_review','WRITE'),
('SHOP_MANAGER','notify.template','READ'),
('SHOP_MANAGER','ai.quota.manage','READ'),
('FRONT_DESK','slot.daily_offer','READ'),
('FRONT_DESK','report.weekly','READ'),
('FRONT_DESK','theme.ai_generate','READ'),
('FRONT_DESK','notify.template','READ'),
('FINANCE','report.weekly','READ'),
('FINANCE','audit.view','READ'),
('REGIONAL_OPS','slot.daily_offer','READ'),
('REGIONAL_OPS','report.weekly','READ'),
('REGIONAL_OPS','theme.submit_review','READ'),
('REGIONAL_OPS','audit.view','READ'),
('WRITER','theme.ai_generate','WRITE'),
('WRITER','theme.submit_review','WRITE'),
('WRITER','audit.view','READ')
ON DUPLICATE KEY UPDATE `access_level`=VALUES(`access_level`);

-- =============================================================================
-- 3. 平台角色与权限（PRD 5.3）
-- =============================================================================

INSERT INTO `ops_role` (`code`,`name`,`description`,`status`) VALUES
('PLATFORM_ADMIN','平台超管','账号、角色、租户开通、全局配置','ACTIVE'),
('PLATFORM_OPS','平台运营','商户/门店运营、运营位、活动、指标','ACTIVE'),
('CONTENT_REVIEWER','内容审核','主题备案与素材合规审核、下架','ACTIVE'),
('PLATFORM_CS','平台客服','工单、退款异常跟进、门店支持','ACTIVE'),
('PLATFORM_FINANCE','平台财务','对账、退款复核、账期记录（只读为主）','ACTIVE')
ON DUPLICATE KEY UPDATE `name`=VALUES(`name`),`description`=VALUES(`description`),`status`=VALUES(`status`);

INSERT IGNORE INTO `ops_role_permission` (`role_code`,`permission_code`,`access_level`)
SELECT 'PLATFORM_ADMIN', `code`, 'WRITE' FROM `sys_permission` WHERE `module` LIKE 'ops%';

INSERT IGNORE INTO `ops_role_permission` (`role_code`,`permission_code`,`access_level`) VALUES
('PLATFORM_OPS','ops.tenant.manage','APPROVAL'),
('PLATFORM_OPS','ops.tenant.read','WRITE'),
('PLATFORM_OPS','ops.plan.manage','WRITE'),
('PLATFORM_OPS','ops.shop.inspect','WRITE'),
('PLATFORM_OPS','ops.shop.force','APPROVAL'),
('PLATFORM_OPS','ops.shop.read','READ'),
('PLATFORM_OPS','ops.theme.review','APPROVAL'),
('PLATFORM_OPS','ops.theme.force_offline','APPROVAL'),
('PLATFORM_OPS','ops.banner.manage','WRITE'),
('PLATFORM_OPS','ops.template.manage','WRITE'),
('PLATFORM_OPS','ops.ticket.handle','READ'),
('PLATFORM_OPS','ops.reconcile.view','READ'),
('PLATFORM_OPS','ops.order.read','READ'),
('PLATFORM_OPS','ops.data.view','WRITE'),
('PLATFORM_OPS','ops.audit.view','READ'),
('CONTENT_REVIEWER','ops.theme.review','WRITE'),
('CONTENT_REVIEWER','ops.theme.force_offline','WRITE'),
('CONTENT_REVIEWER','ops.shop.inspect','READ'),
('CONTENT_REVIEWER','ops.shop.read','READ'),
('CONTENT_REVIEWER','ops.order.read','READ'),
('CONTENT_REVIEWER','ops.data.view','READ'),
('CONTENT_REVIEWER','ops.audit.view','READ'),
('PLATFORM_CS','ops.ticket.handle','WRITE'),
('PLATFORM_CS','ops.refund.force','APPROVAL'),
('PLATFORM_CS','ops.order.read','READ'),
('PLATFORM_CS','ops.shop.inspect','READ'),
('PLATFORM_CS','ops.shop.read','READ'),
('PLATFORM_CS','ops.tenant.read','READ'),
('PLATFORM_FINANCE','ops.refund.force','WRITE'),
('PLATFORM_FINANCE','ops.ticket.handle','WRITE'),
('PLATFORM_FINANCE','ops.reconcile.view','WRITE'),
('PLATFORM_FINANCE','ops.plan.manage','READ'),
('PLATFORM_FINANCE','ops.shop.read','READ'),
('PLATFORM_FINANCE','ops.order.read','READ'),
('PLATFORM_FINANCE','ops.data.view','READ'),
('PLATFORM_FINANCE','ops.audit.view','READ');

-- =============================================================================
-- 4. 字典（仅展示；枚举权威值仍在列定义）
-- =============================================================================

INSERT INTO `dict_type` (`code`,`name`,`remark`) VALUES
('notify_channel','通知渠道','MINI_SUBSCRIBE/SMS/INBOX/WECOM'),
('notify_status','通知状态','notification_record.status'),
('notify_scene','通知场景','PRD 7.5 N-01～N-17'),
('audience','通知对象','PLAYER/STAFF/SHOP/OPS'),
('ticket_type','工单类型','退款失败/支持/巡检/一致性/主题复核'),
('ticket_status','工单状态','OPEN/PROCESSING/PENDING_CONFIRM/CLOSED/CANCELLED'),
('ticket_priority','工单优先级','P0/P1/P2'),
('ai_capability','AI能力','AI-01～AI-08'),
('ai_request_status','AI请求状态','QUEUED/RUNNING/SUCCEEDED/FAILED/REJECTED/DEGRADED'),
('ai_asset_status','AI生成物状态','DRAFT/ADOPTED/PUBLISHED/DISCARDED/DELETED'),
('ai_risk_level','AI风险等级','LOW/MEDIUM/HIGH/UNKNOWN'),
('share_type','分享类型','FRIEND/TIMELINE/POSTER/QR'),
('share_status','分享状态','ACTIVE/EXPIRED/DISABLED'),
('source_channel','来源渠道','PRD 2.6 归因口径'),
('review_status','主题审核状态','DRAFT/PENDING/APPROVED/REJECTED/TAKEN_DOWN'),
('ops_status','门店运营状态','PENDING/ONBOARDING/READY/SUSPENDED'),
('import_type','导入类型','THEME/ROOM/STAFF/SLOT'),
('import_status','导入状态','PARSED/VALIDATED/CONFIRMED/FAILED/CANCELLED'),
('leave_status','请假状态','PENDING/APPROVED/REJECTED/CANCELLED'),
('consent_type','授权类型','PRIVACY/PHONE/LOCATION/AI_FACE/MINOR/MARKETING/TERMS'),
('daily_offer_status','今日可约状态','DRAFT/PUBLISHED/OFFLINE/EXPIRED'),
('checkin_channel','核销通道','SCANNER/CAMERA/MANUAL_CODE/MANUAL_ORDER'),
('checkin_result','核销结果','SUCCESS/DUPLICATE/OUT_OF_WINDOW/INVALID/REVERTED'),
('inspection_result','巡检结果','PASS/FAIL'),
('inspection_item','门店巡检项','PO-04 的 12 项'),
('weekly_push_status','周报推送状态','PENDING/SENT/FAILED/DISABLED'),
('reconcile_status','对账状态','PENDING/MATCHED/DIFF/RESOLVED'),
('consistency_status','一致性状态','PASS/FAIL/ALERTED/RESOLVED'),
('event_code','关键埋点','PRD 14.10 事件')
ON DUPLICATE KEY UPDATE `name`=VALUES(`name`),`remark`=VALUES(`remark`);

INSERT INTO `dict_item` (`dict_code`,`item_value`,`item_label`,`tag_type`,`sort_no`) VALUES
('notify_channel','MINI_SUBSCRIBE','订阅消息','primary',10),
('notify_channel','SMS','短信','warning',20),
('notify_channel','INBOX','站内消息','info',30),
('notify_channel','WECOM','企微','success',40),

('notify_status','PENDING','待发送','warning',10),
('notify_status','SENT','已发送','primary',20),
('notify_status','DELIVERED','已送达','success',30),
('notify_status','READ','已读','success',40),
('notify_status','CLICKED','已点击','success',50),
('notify_status','FAILED','失败','danger',60),
('notify_status','CANCELLED','已取消','info',70),

('notify_scene','N-01','支付成功','primary',10),
('notify_scene','N-02','拼场还差N人','warning',20),
('notify_scene','N-03','拼场即将截止','warning',30),
('notify_scene','N-04','已成局','success',40),
('notify_scene','N-05','开场提醒','primary',50),
('notify_scene','N-06','未成局已退款','info',60),
('notify_scene','N-07','退款进度更新','info',70),
('notify_scene','N-08','场次变更/取消','danger',80),
('notify_scene','N-09','新订单（门店）','primary',90),
('notify_scene','N-10','拼场待放行','warning',100),
('notify_scene','N-11','缺DM/待确认','danger',110),
('notify_scene','N-12','退款失败','danger',120),
('notify_scene','N-13','一致性告警','danger',130),
('notify_scene','N-14','员工任务变更','warning',140),
('notify_scene','N-15','今日可约','success',150),
('notify_scene','N-16','经营周报','info',160),
('notify_scene','N-17','评价邀请','info',170),
('notify_scene','N-18','关注门店新场次','primary',180),
('notify_scene','N-19','玩家退款申请','warning',190),
('notify_scene','N-20','角色确认','primary',200),
('notify_scene','N-21','NPC 缺口补位邀请','warning',210),
('notify_scene','N-22','开场前缺口汇总','danger',220),
('notify_scene','N-23','退款结果','info',230),

('audience','PLAYER','玩家','primary',10),
('audience','STAFF','员工','success',20),
('audience','SHOP','门店','warning',30),
('audience','OPS','平台','danger',40),

('ticket_type','REFUND_FAIL','退款失败','danger',10),
('ticket_type','SUPPORT','门店支持','primary',20),
('ticket_type','INSPECTION','巡检异常','warning',30),
('ticket_type','CONSISTENCY','数据一致性','danger',40),
('ticket_type','THEME_REVIEW','主题复核','info',50),

('ticket_status','OPEN','待处理','danger',10),
('ticket_status','PROCESSING','处理中','warning',20),
('ticket_status','PENDING_CONFIRM','待确认','warning',30),
('ticket_status','CLOSED','已关闭','success',40),
('ticket_status','CANCELLED','已取消','info',50),

('ticket_priority','P0','P0-紧急','danger',10),
('ticket_priority','P1','P1-高','warning',20),
('ticket_priority','P2','P2-普通','info',30),

('ai_capability','AI-01','预约前定妆照','primary',10),
('ai_capability','AI-02','到店换装镜','info',20),
('ai_capability','AI-03','分享海报','success',30),
('ai_capability','AI-04','本地化改编','info',40),
('ai_capability','AI-05','人数/时长适配','info',50),
('ai_capability','AI-06','团建/亲子衍生','info',60),
('ai_capability','AI-07','物料生成','primary',70),
('ai_capability','AI-08','合规预检','warning',80),

('ai_request_status','QUEUED','排队中','info',10),
('ai_request_status','RUNNING','生成中','warning',20),
('ai_request_status','SUCCEEDED','成功','success',30),
('ai_request_status','FAILED','失败','danger',40),
('ai_request_status','REJECTED','审核拒绝','danger',50),
('ai_request_status','DEGRADED','已降级','info',60),

('ai_asset_status','DRAFT','草稿','info',10),
('ai_asset_status','ADOPTED','已采用','primary',20),
('ai_asset_status','PUBLISHED','已发布','success',30),
('ai_asset_status','DISCARDED','已废弃','info',40),
('ai_asset_status','DELETED','已删除','danger',50),

('ai_risk_level','LOW','低风险','success',10),
('ai_risk_level','MEDIUM','中风险','warning',20),
('ai_risk_level','HIGH','高风险','danger',30),
('ai_risk_level','UNKNOWN','未预检','info',40),

('share_type','FRIEND','分享好友','primary',10),
('share_type','TIMELINE','分享朋友圈','success',20),
('share_type','POSTER','海报','warning',30),
('share_type','QR','小程序码','info',40),

('share_status','ACTIVE','有效','success',10),
('share_status','EXPIRED','已过期','info',20),
('share_status','DISABLED','已禁用','danger',30),

('source_channel','NATURAL','自然流量','primary',10),
('source_channel','SHARE','分享','success',20),
('source_channel','QR_MATERIAL','物料码','warning',30),
('source_channel','OFFICIAL_ACCOUNT','公众号','info',40),
('source_channel','MEITUAN','美团','warning',50),
('source_channel','DOUYIN','抖音','danger',60),
('source_channel','OFFLINE','线下','info',70),

('review_status','DRAFT','草稿','info',10),
('review_status','PENDING','待审核','warning',20),
('review_status','APPROVED','已通过','success',30),
('review_status','REJECTED','已驳回','danger',40),
('review_status','TAKEN_DOWN','已下架','danger',50),

('ops_status','PENDING','待开通','info',10),
('ops_status','ONBOARDING','配置中','warning',20),
('ops_status','READY','可营业','success',30),
('ops_status','SUSPENDED','已停用','danger',40),

('import_type','THEME','主题','primary',10),
('import_type','ROOM','场地','success',20),
('import_type','STAFF','人员','warning',30),
('import_type','SLOT','历史场次','info',40),

('import_status','PARSED','已解析','info',10),
('import_status','VALIDATED','校验通过','primary',20),
('import_status','CONFIRMED','已确认','success',30),
('import_status','FAILED','失败','danger',40),
('import_status','CANCELLED','已取消','info',50),

('leave_status','PENDING','待审批','warning',10),
('leave_status','APPROVED','已通过','success',20),
('leave_status','REJECTED','已驳回','danger',30),
('leave_status','CANCELLED','已撤销','info',40),

('consent_type','PRIVACY','隐私政策','info',10),
('consent_type','PHONE','手机号授权','primary',20),
('consent_type','LOCATION','位置授权','info',30),
('consent_type','AI_FACE','人脸/照片生成授权','warning',40),
('consent_type','MINOR','未成年人提示','warning',50),
('consent_type','MARKETING','营销通知','info',60),
('consent_type','TERMS','用户协议','info',70),

('daily_offer_status','DRAFT','草稿','info',10),
('daily_offer_status','PUBLISHED','已放出','success',20),
('daily_offer_status','OFFLINE','已下线','info',30),
('daily_offer_status','EXPIRED','已过期','info',40),

('checkin_channel','SCANNER','扫码枪','primary',10),
('checkin_channel','CAMERA','摄像头','success',20),
('checkin_channel','MANUAL_CODE','手输6位码','warning',30),
('checkin_channel','MANUAL_ORDER','手输单号','info',40),

('checkin_result','SUCCESS','核销成功','success',10),
('checkin_result','DUPLICATE','重复核销','danger',20),
('checkin_result','OUT_OF_WINDOW','窗口外','warning',30),
('checkin_result','INVALID','无效码','danger',40),
('checkin_result','REVERTED','已撤销','info',50),

('inspection_result','PASS','通过','success',10),
('inspection_result','FAIL','不通过','danger',20),

('inspection_item','SHOP_INFO','门店信息完整','info',10),
('inspection_item','BIZ_HOURS','营业时间','info',20),
('inspection_item','ROOM','至少1个场地','info',30),
('inspection_item','THEME','至少1个主题','info',40),
('inspection_item','THEME_ROLE','主题有角色需求','info',50),
('inspection_item','THEME_PRICE','主题有价格与定金','info',60),
('inspection_item','CHECKLIST','检查模板绑定','info',70),
('inspection_item','STAFF','员工至少3人且角色覆盖','info',80),
('inspection_item','RULES','规则配置','info',90),
('inspection_item','PAY_MERCHANT','支付商户号绑定','info',100),
('inspection_item','MINI_CONFIG','小程序门店展示配置','info',110),
('inspection_item','REFUND_ACCOUNT','退款账户可用','info',120),

('weekly_push_status','PENDING','待推送','warning',10),
('weekly_push_status','SENT','已推送','success',20),
('weekly_push_status','FAILED','推送失败','danger',30),
('weekly_push_status','DISABLED','门店关闭','info',40),

('reconcile_status','PENDING','待对账','warning',10),
('reconcile_status','MATCHED','已平账','success',20),
('reconcile_status','DIFF','有差异','danger',30),
('reconcile_status','RESOLVED','已处理','info',40),

('consistency_status','PASS','正常','success',10),
('consistency_status','FAIL','异常','danger',20),
('consistency_status','ALERTED','已告警','warning',30),
('consistency_status','RESOLVED','已修复','info',40),

('event_code','home_view','首页访问','info',10),
('event_code','theme_view','主题详情','info',20),
('event_code','slot_view','选场','info',30),
('event_code','order_submit','提交订单','info',40),
('event_code','pay_start','发起支付','info',50),
('event_code','pay_success','支付成功','info',60),
('event_code','pay_fail','支付失败','info',70),
('event_code','share_click','点击分享','info',80),
('event_code','share_open','分享打开','info',90),
('event_code','checkin_code_view','查看核销码','info',100),
('event_code','slot_publish','发布场次','info',110),
('event_code','assign_task','指派任务','info',120),
('event_code','checklist_complete','完成检查','info',130),
('event_code','checkin','核销','info',140),
('event_code','manual_release','手动放行','info',150),
('event_code','tenant_create','创建租户','info',160),
('event_code','theme_review','主题审核','info',170),
('event_code','ticket_close','关闭工单','info',180),
('event_code','ai_generate','AI生成','info',190),
('event_code','ai_adopt','AI采用','info',200),
('event_code','ai_share','AI分享','info',210),
('event_code','today_available_view','今日可约访问','info',220),
('event_code','today_slot_click','今日可约点击','info',230),
('event_code','today_book_success','今日可约下单','info',240),
('event_code','weekly_report_open','周报打开','info',250),

-- V1 channel 字典追加小程序渠道
('channel','MINI','小程序','success',50)
ON DUPLICATE KEY UPDATE `item_label`=VALUES(`item_label`),`tag_type`=VALUES(`tag_type`),`sort_no`=VALUES(`sort_no`);

-- =============================================================================
-- 5. 通知模板（PRD 7.5 全 17 个场景；内容类首次插入后不覆盖）
-- =============================================================================

INSERT INTO `notification_template`
(`code`,`scene_code`,`audience`,`channel`,`provider_template_id`,`title`,`content`,`sms_content`,`variables`,`status`,`version`) VALUES
('N01_INBOX_PLAYER','N-01','PLAYER','INBOX',NULL,'支付成功',
 '订单 {{orderNo}} 已支付，{{themeName}} {{startAt}} 在{{shopName}}开场。等成局后可在订单详情出示核销码。',NULL,
 JSON_OBJECT('orderNo','','themeName','','startAt','','shopName',''),'ACTIVE',1),
('N02_MINI_PLAYER','N-02','PLAYER','MINI_SUBSCRIBE',NULL,'拼场还差 {{gap}} 人',
 '{{themeName}} {{startAt}} 还差 {{gap}} 人成局，{{deadline}} 截止。点此邀请好友。',NULL,
 JSON_OBJECT('themeName','','startAt','','gap',0,'deadline',''),'PENDING_REVIEW',1),
('N03_MINI_PLAYER','N-03','PLAYER','MINI_SUBSCRIBE',NULL,'拼场即将截止',
 '{{themeName}} {{startAt}} 还差 {{gap}} 人，{{deadline}} 截止，未成局将全额退款。',NULL,
 JSON_OBJECT('themeName','','startAt','','gap',0,'deadline',''),'PENDING_REVIEW',1),
('N03_SMS_PLAYER','N-03','PLAYER','SMS',NULL,'拼场即将截止',
 '{{themeName}} {{startAt}} 还差{{gap}}人成局，{{deadline}}截止，未成局自动退款。',
 '【戏舍】{{themeName}} {{startAt}} 还差{{gap}}人成局，{{deadline}}截止，未成局自动退款。退订回T',
 JSON_OBJECT('themeName','','startAt','','gap',0,'deadline',''),'PENDING_REVIEW',1),
('N04_MINI_PLAYER','N-04','PLAYER','MINI_SUBSCRIBE',NULL,'已成局，等你开场',
 '{{themeName}} {{startAt}} 在{{shopName}}已成局，地址：{{address}}。到场出示核销码。',NULL,
 JSON_OBJECT('themeName','','startAt','','shopName','','address',''),'PENDING_REVIEW',1),
('N04_INBOX_PLAYER','N-04','PLAYER','INBOX',NULL,'已成局，等你开场',
 '{{themeName}} {{startAt}} 在{{shopName}}已成局，地址：{{address}}。到场出示核销码。',NULL,
 JSON_OBJECT('themeName','','startAt','','shopName','','address',''),'ACTIVE',1),
('N05_MINI_PLAYER','N-05','PLAYER','MINI_SUBSCRIBE',NULL,'开场提醒',
 '{{themeName}} 将在 {{startAt}} 开场，地址：{{address}}。请提前 15 分钟到店。',NULL,
 JSON_OBJECT('themeName','','startAt','','address',''),'PENDING_REVIEW',1),
('N06_MINI_PLAYER','N-06','PLAYER','MINI_SUBSCRIBE',NULL,'未成局，已退款',
 '{{themeName}} {{startAt}} 因人数不足未成局，{{amount}} 元将原路退回（1-3 个工作日）。',NULL,
 JSON_OBJECT('themeName','','startAt','','amount',0),'PENDING_REVIEW',1),
('N06_SMS_PLAYER','N-06','PLAYER','SMS',NULL,'未成局，已退款',
 '{{themeName}} {{startAt}} 未成局，{{amount}}元原路退回，1-3工作日到账。',
 '【戏舍】{{themeName}} {{startAt}} 未成局，{{amount}}元原路退回，1-3工作日到账。退订回T',
 JSON_OBJECT('themeName','','startAt','','amount',0),'PENDING_REVIEW',1),
('N07_INBOX_PLAYER','N-07','PLAYER','INBOX',NULL,'退款进度更新',
 '订单 {{orderNo}} 退款{{refundStatus}}，金额 {{amount}} 元，渠道{{channel}}。',NULL,
 JSON_OBJECT('orderNo','','refundStatus','','amount',0,'channel',''),'ACTIVE',1),
('N07_SMS_PLAYER','N-07','PLAYER','SMS',NULL,'退款进度更新',
 '订单{{orderNo}}退款{{refundStatus}}，{{amount}}元原路退回。',
 '【戏舍】订单{{orderNo}}退款{{refundStatus}}，{{amount}}元原路退回。退订回T',
 JSON_OBJECT('orderNo','','refundStatus','','amount',0),'PENDING_REVIEW',1),
('N08_MINI_PLAYER','N-08','PLAYER','MINI_SUBSCRIBE',NULL,'场次变更',
 '{{themeName}} {{startAt}} 场次有变更：{{changeNote}}。可在订单详情选择改签或退款。',NULL,
 JSON_OBJECT('themeName','','startAt','','changeNote',''),'PENDING_REVIEW',1),
('N08_SMS_PLAYER','N-08','PLAYER','SMS',NULL,'场次变更',
 '{{themeName}} {{startAt}} 场次变更：{{changeNote}}，请在小程序查看。',
 '【戏舍】{{themeName}} {{startAt}} 场次变更：{{changeNote}}，请在小程序查看或联系门店。退订回T',
 JSON_OBJECT('themeName','','startAt','','changeNote',''),'PENDING_REVIEW',1),
('N09_INBOX_SHOP','N-09','SHOP','INBOX',NULL,'新订单',
 '{{themeName}} {{startAt}} {{seats}} 人{{mode}}，金额 {{amount}} 元，订单号 {{orderNo}}。',NULL,
 JSON_OBJECT('themeName','','startAt','','seats',0,'mode','','amount',0,'orderNo',''),'ACTIVE',1),
('N10_INBOX_SHOP','N-10','SHOP','INBOX',NULL,'拼场待放行',
 '{{themeName}} {{startAt}} 还差 {{gap}} 人，{{deadline}} 截止，可放行或解散退款。',NULL,
 JSON_OBJECT('themeName','','startAt','','gap',0,'deadline',''),'ACTIVE',1),
('N11_INBOX_SHOP','N-11','SHOP','INBOX',NULL,'有任务待确认',
 '{{themeName}} {{startAt}} 的 {{roleType}} 尚未确认，请在 {{deadline}} 前处理。',NULL,
 JSON_OBJECT('themeName','','startAt','','roleType','','deadline',''),'ACTIVE',1),
('N11_MINI_STAFF','N-11','STAFF','MINI_SUBSCRIBE',NULL,'新任务待确认',
 '{{startAt}} {{themeName}} {{roleType}}，请接单或拒单。',NULL,
 JSON_OBJECT('startAt','','themeName','','roleType',''),'PENDING_REVIEW',1),
('N12_INBOX_OPS','N-12','OPS','INBOX',NULL,'退款失败待处理',
 '订单 {{orderNo}} 退款失败：{{failReason}}，已重试 {{retryCount}} 次，请建工单跟进。',NULL,
 JSON_OBJECT('orderNo','','failReason','','retryCount',0),'ACTIVE',1),
('N12_INBOX_SHOP','N-12','SHOP','INBOX',NULL,'退款失败待处理',
 '订单 {{orderNo}} 退款失败：{{failReason}}，平台客服已介入。',NULL,
 JSON_OBJECT('orderNo','','failReason',''),'ACTIVE',1),
('N13_INBOX_OPS','N-13','OPS','INBOX',NULL,'数据一致性告警',
 '{{checkName}} 在{{scope}}发现差异 {{diff}}，请处理。',NULL,
 JSON_OBJECT('checkName','','scope','','diff',0),'ACTIVE',1),
('N14_MINI_STAFF','N-14','STAFF','MINI_SUBSCRIBE',NULL,'任务已变更',
 '{{startAt}} {{themeName}} {{roleType}} 已{{changeType}}，请查看。',NULL,
 JSON_OBJECT('startAt','','themeName','','roleType','','changeType',''),'PENDING_REVIEW',1),
('N15_INBOX_PLAYER','N-15','PLAYER','INBOX',NULL,'今天有位',
 '{{themeName}} {{startAt}} 余 {{remaining}} 位，特价 {{price}} 元（原价 {{originalPrice}} 元）。',NULL,
 JSON_OBJECT('themeName','','startAt','','remaining',0,'price',0,'originalPrice',0),'ACTIVE',1),
('N15_MINI_PLAYER','N-15','PLAYER','MINI_SUBSCRIBE',NULL,'今天有位',
 '{{themeName}} {{startAt}} 余 {{remaining}} 位，特价 {{price}} 元（原价 {{originalPrice}} 元）。',NULL,
 JSON_OBJECT('themeName','','startAt','','remaining',0,'price',0,'originalPrice',0),'PENDING_REVIEW',1),
('N16_INBOX_SHOP','N-16','SHOP','INBOX',NULL,'本周经营周报',
 '{{weekStart}}~{{weekEnd}}：场次 {{slotCount}}，上座率 {{seatRate}}，实收 {{netRevenue}} 元，空场 {{emptyCount}}。',NULL,
 JSON_OBJECT('weekStart','','weekEnd','','slotCount',0,'seatRate','','netRevenue',0,'emptyCount',0),'ACTIVE',1),
('N16_WECOM_SHOP','N-16','SHOP','WECOM',NULL,'本周经营周报',
 '{{weekStart}}~{{weekEnd}}：场次 {{slotCount}}，上座率 {{seatRate}}，实收 {{netRevenue}} 元。',NULL,
 JSON_OBJECT('weekStart','','weekEnd','','slotCount',0,'seatRate','','netRevenue',0),'DRAFT',1),
('N17_MINI_PLAYER','N-17','PLAYER','MINI_SUBSCRIBE',NULL,'评价邀请',
 '感谢体验 {{themeName}}，花 30 秒说说你的感受吧。',NULL,
 JSON_OBJECT('themeName','','orderNo',''),'DRAFT',1)
ON DUPLICATE KEY UPDATE `code` = VALUES(`code`);

-- =============================================================================
-- 6. AI Prompt / Schema 版本（V2.0 四项；mock 与真实模型同结构）
-- =============================================================================

INSERT INTO `ai_prompt_version`
(`capability`,`version`,`provider`,`model`,`prompt_template`,`input_schema`,`output_schema`,`params`,`status`,`activated_at`) VALUES
('AI-01','1.0.0','mock','mock-v1',
 '基于主题角色与风格，生成角色定妆形象；不得改变人脸特征用于他人；输出带 AI 生成标识。',
 '{"type":"object","required":["themeId","roleName","style"],"properties":{"themeId":{"type":"integer"},"roleName":{"type":"string"},"style":{"enum":["cinematic","ancient","republic","cyber"]},"photoConsent":{"type":"boolean"}}}',
 '{"type":"object","required":["images","label"],"properties":{"images":{"type":"array","maxItems":2,"items":{"type":"object","required":["url"],"properties":{"url":{"type":"string"},"width":{"type":"integer"},"height":{"type":"integer"}}}},"label":{"const":"AI生成"}}}',
 '{"imageSize":"1080x1440","maxImages":2,"timeoutMs":120000}','ACTIVE',NOW()),
('AI-03','1.0.0','mock','mock-v1',
 '根据场次时间、还差人数与主题名，生成一句邀请文案；不得使用最/第一/保证成局等绝对化用语。',
 '{"type":"object","required":["themeName","startAt","gap"],"properties":{"themeName":{"type":"string"},"startAt":{"type":"string"},"gap":{"type":"integer","minimum":1},"tone":{"enum":["warm","playful","concise"]}}}',
 '{"type":"object","required":["title","copy"],"properties":{"title":{"type":"string","maxLength":14},"copy":{"type":"string","maxLength":40},"style":{"type":"string"}}}',
 '{"maxTitle":14,"maxCopy":40,"timeoutMs":60000}','ACTIVE',NOW()),
('AI-07','1.0.0','mock','mock-v1',
 '基于已授权主题资料生成角色卡、分幕线索卡与 DM 手册；角色卡不得泄露他人秘密，线索卡必须与幕对应。',
 '{"type":"object","required":["themeId","playerCount","durationMin"],"properties":{"themeId":{"type":"integer"},"playerCount":{"type":"integer"},"durationMin":{"type":"integer"},"forbidden":{"type":"array","items":{"type":"string"}}}}',
 '{"type":"object","required":["roleCards","clueCards","dmManual","risks"],"properties":{"roleCards":{"type":"array"},"clueCards":{"type":"array"},"dmManual":{"type":"object"},"risks":{"type":"array","items":{"type":"string"}}}}',
 '{"schemaVersion":"1.0","timeoutMs":60000,"draftOnly":true}','ACTIVE',NOW()),
('AI-08','1.0.0','mock','mock-v1',
 '检查主题简介、角色设定、线索文本与宣传文案的合规风险，逐条给出原文片段与改写建议；仅辅助，不替代人工。',
 '{"type":"object","required":["themeId"],"properties":{"themeId":{"type":"integer"},"texts":{"type":"object"},"scope":{"type":"array","items":{"type":"string"}}}}',
 '{"type":"object","required":["riskLevel","items","needManualReview"],"properties":{"riskLevel":{"enum":["LOW","MEDIUM","HIGH"]},"items":{"type":"array","items":{"type":"object","required":["type","level","quote","suggestion"],"properties":{"type":{"type":"string"},"level":{"type":"string"},"quote":{"type":"string"},"suggestion":{"type":"string"}}}},"needManualReview":{"type":"boolean"}}}',
 '{"schemaVersion":"1.0","timeoutMs":60000}','ACTIVE',NOW())
ON DUPLICATE KEY UPDATE `capability` = VALUES(`capability`);

-- =============================================================================
-- 7. 存量门店的应用配置与 AI 配额（幂等）
--    D-26：本段只覆盖「执行 seed 时已存在的门店」，不再依赖建店顺序；
--    若 seed 先于建店执行导致 ai_quota 为空，API 首次调用 AI 时会按默认额度
--    自动开户（默认 TEXT 200 次 / IMAGE 60 次，见 AiService.assertQuota），
--    因此配额不会因建店顺序而静默失效。
-- =============================================================================

INSERT IGNORE INTO `shop_app_config` (`shop_id`,`app_code`,`config`,`version`,`status`,`published_at`)
SELECT s.`id`, 'MINI',
       JSON_OBJECT(
         'shopName', s.`name`, 'city', s.`city`, 'address', s.`address`, 'phone', s.`phone`,
         'businessOpen', TIME_FORMAT(s.`business_open_time`,'%H:%i'),
         'businessClose', TIME_FORMAT(s.`business_close_time`,'%H:%i'),
         'privacyVersion','2026-12-15','minVersion','1.0.0',
         'shareDefaultCopy','还差几人，一起来？'
       ), 1, 'PUBLISHED', NOW()
  FROM `shop` s;

INSERT IGNORE INTO `shop_app_config` (`shop_id`,`app_code`,`config`,`version`,`status`,`published_at`)
SELECT s.`id`, 'STORE',
       JSON_OBJECT('defaultBufferMin',30,'compactMode',FALSE,'soundAlert',TRUE,'dateRangeDays',30),
       1, 'PUBLISHED', NOW()
  FROM `shop` s;

INSERT IGNORE INTO `shop_app_config` (`shop_id`,`app_code`,`config`,`version`,`status`,`published_at`)
SELECT s.`id`, 'STAFF',
       JSON_OBJECT('allowCheckinWithoutLocation',TRUE,'offlineCache',TRUE,'entryHint','微信内打开任务链接'),
       1, 'PUBLISHED', NOW()
  FROM `shop` s;

INSERT IGNORE INTO `ai_quota` (`shop_id`,`period`,`asset_kind`,`quota_limit`,`used_count`,`extra_count`,`status`)
SELECT s.`id`, DATE_FORMAT(CURDATE(),'%Y-%m'), 'TEXT', 200, 0, 0, 'ACTIVE'
  FROM `shop` s;

INSERT IGNORE INTO `ai_quota` (`shop_id`,`period`,`asset_kind`,`quota_limit`,`used_count`,`extra_count`,`status`)
SELECT s.`id`, DATE_FORMAT(CURDATE(),'%Y-%m'), 'IMAGE', 60, 0, 0, 'ACTIVE'
  FROM `shop` s;

-- 兜底说明：未在此时点建店的门店，不在此处预置配额，由 API 首次调用自动开户（幂等）。

-- =============================================================================
-- 8. 校验（只读）
-- =============================================================================

SELECT 'sys_permission_total' AS metric, COUNT(*) AS cnt FROM `sys_permission`
UNION ALL SELECT 'ops_role_permission', COUNT(*) FROM `ops_role_permission`
UNION ALL SELECT 'notification_template', COUNT(*) FROM `notification_template`
UNION ALL SELECT 'ai_prompt_version', COUNT(*) FROM `ai_prompt_version`
UNION ALL SELECT 'dict_item_new', COUNT(*) FROM `dict_item` WHERE `dict_code` IN
  ('notify_channel','notify_status','notify_scene','audience','ticket_type','ticket_status','ticket_priority',
   'ai_capability','ai_request_status','ai_asset_status','ai_risk_level','share_type','share_status',
   'source_channel','review_status','ops_status','import_type','import_status','leave_status','consent_type',
   'daily_offer_status','checkin_channel','checkin_result','inspection_result','inspection_item',
   'weekly_push_status','reconcile_status','consistency_status','event_code');

-- 每个 N-01～N-17 场景至少 1 条模板
SELECT t.`scene_code`, COUNT(*) AS cnt
  FROM `notification_template` t
 GROUP BY t.`scene_code`
 ORDER BY t.`scene_code`;
