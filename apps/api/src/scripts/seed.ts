/* eslint-disable no-console */
import 'dotenv/config';
import { hash } from 'bcryptjs';
import mysql from 'mysql2/promise';
import { assertDemoSeedEnvironment, assertNoRealData } from './seed-guard';

/**
 * 最小种子数据（可重复执行）：
 * - 门店/账号/主题/场地/人员/检查模板为基础配置，固定 ID 幂等写入；
 * - 演示场次统一打 note='__seed__' 标记，重跑时先清理再生成，避免污染真实数据。
 */

const SEED_MARK = '__seed__';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toLocal(date: Date): string {
  const shifted = new Date(date.getTime() + 8 * 3600 * 1000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`;
}

function at(offsetDays: number, hour: number, minute: number): string {
  const base = new Date(Date.now() + 8 * 3600 * 1000);
  base.setUTCDate(base.getUTCDate() + offsetDays);
  base.setUTCHours(hour, minute, 0, 0);
  return toLocal(new Date(base.getTime() - 8 * 3600 * 1000));
}

function addMinutes(local: string, minutes: number): string {
  const date = new Date(`${local.replace(' ', 'T')}+08:00`);
  return toLocal(new Date(date.getTime() + minutes * 60000));
}

function calcDeposit(total: number, seats: number, rate: number, minPerPerson: number): number {
  return Math.min(total, Math.max(Math.ceil((total * rate) / 100) * 100, minPerPerson * seats));
}

async function main(): Promise<void> {
  assertDemoSeedEnvironment();

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USERNAME ?? 'storyhouse',
    password: process.env.DB_PASSWORD ?? 'storyhouse',
    database: process.env.DB_DATABASE ?? 'storyhouse',
    timezone: '+08:00',
    multipleStatements: true,
    // MySQL 8 默认 caching_sha2_password：首次连接需取服务端公钥，否则报
    // PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED；与 DatabaseModule 的运行时连接保持一致
    allowPublicKeyRetrieval: true,
  });

  const [seedCheck] = await connection.query<mysql.RowDataPacket[]>(
    `SELECT
       (SELECT COUNT(*) FROM booking_order
         WHERE LEFT(COALESCE(remark, ''), 8) <> ?) AS realOrders,
       (SELECT COUNT(*) FROM user_account
         WHERE account_type = 'PLAYER' AND phone NOT LIKE '139000%') AS realPlayers`,
    [SEED_MARK],
  );
  assertNoRealData({
    realOrders: Number(seedCheck[0]?.realOrders ?? 0),
    realPlayers: Number(seedCheck[0]?.realPlayers ?? 0),
  });

  console.log('→ 写入基础配置（存在即跳过，不覆盖真实行）');
  await connection.query(
    `INSERT IGNORE INTO shop (id, name, city, address, phone, business_open_time, business_close_time)
     VALUES (1, '星栖剧场·静安店', '上海', '上海市静安区愚园路 88 号 3F', '021-55660088', '10:00:00', '23:30:00')`,
  );
  await connection.query(
    `INSERT IGNORE INTO shop_rule_config (shop_id) VALUES (1)`,
  );

  await connection.query(
    `INSERT IGNORE INTO user_account (id, phone, nickname, account_type) VALUES
       (1, '13800000000', '演示店长', 'STAFF'),
       (2, '13800000002', '前台小周', 'STAFF'),
       (3, '13800000003', 'DM阿杰', 'STAFF'),
       (4, '13800000004', 'NPC小雨', 'STAFF'),
       (5, '13800000005', '区域运营·林', 'STAFF'),
       (6, '13800000006', 'DM苏芮', 'STAFF')`,
  );
  // 演示玩家账号统一为 13900000001：已存在则复用，不写死自增 ID
  await connection.query(
    `INSERT IGNORE INTO user_account (phone, nickname, account_type)
     VALUES ('13900000001', '玩家小满', 'PLAYER')`,
  );
  const [playerRows] = await connection.query<mysql.RowDataPacket[]>(
    `SELECT id FROM user_account WHERE phone = '13900000001' LIMIT 1`,
  );
  const playerUserId = Number(playerRows[0]?.id);
  await connection.query(
    `INSERT IGNORE INTO shop_member (shop_id, user_id, role_code) VALUES
       (1, 1, 'SHOP_MANAGER'),
       (1, 2, 'FRONT_DESK'),
       (1, 3, 'DM'),
       (1, 4, 'NPC'),
       (1, 5, 'REGIONAL_OPS'),
       (1, 6, 'DM')`,
  );

  await connection.query(
    `INSERT IGNORE INTO theme
       (id, shop_id, name, type, duration_min, buffer_min, min_players, max_players, age_min,
        price_package, price_seat, deposit_type, deposit_value, min_deposit_per_person, description,
        age_notice, filing_status, content_review_status, status, review_status, ai_enabled)
     VALUES
       (1, 1, '雾港谜案', 'SCRIPT', 120, 30, 4, 8, 16, 128800, 16800, 'RATE', 0.3000, 5000,
        '民国港口，一桩离奇失踪案。玩家分为港务、警署、报社三方，在 120 分钟内还原真相。',
        '本主题含悬疑推理与轻微惊悚元素，建议 16 岁以上玩家体验；未成年人需监护人陪同。', 'FILED', 'PASSED', 'ACTIVE', 'APPROVED', 1),
       (2, 1, '民国夜行', 'ESCAPE', 90, 20, 2, 6, 12, 68800, 12800, 'RATE', 0.3000, 5000,
        '沉浸式剧情密室，穿过 1930 年的弄堂，在夜色中寻找出口。', '建议 12 岁以上玩家体验，胆小者慎入。', 'FILED', 'PASSED', 'ACTIVE', 'APPROVED', 1),
       (3, 1, '星尘旅馆', 'NPC_HALL', 60, 15, 2, 10, 6, 98800, 9800, 'RATE', 0.3000, 5000,
        'NPC 互动馆，住进一家只在午夜出现的旅馆，与演员共同完成一段奇幻旅程。', '适合亲子与朋友聚会，6 岁以上可在监护人陪同下体验。', 'NOT_FILED', 'PENDING', 'ACTIVE', 'PENDING', 0)`,
  );
  await connection.query(
    `INSERT IGNORE INTO theme_tag (theme_id, tag) VALUES
       (1, '悬疑'), (1, '机制'), (2, '古风'), (2, '沉浸'), (3, '欢乐'), (3, '亲子')`,
  );
  // B2.5 块④：提交审核要求至少 1 张封面，种子主题补齐封面素材（可重复执行）
  await connection.query(
    `INSERT INTO theme_asset (theme_id, asset_type, url, sort_no)
     SELECT seed.theme_id, 'COVER', seed.url, 0
       FROM (
         SELECT 1 AS theme_id, 'https://images.storyhouse.example/themes/1/cover.jpg' AS url
         UNION ALL SELECT 2, 'https://images.storyhouse.example/themes/2/cover.jpg'
         UNION ALL SELECT 3, 'https://images.storyhouse.example/themes/3/cover.jpg'
       ) seed
      WHERE NOT EXISTS (
        SELECT 1 FROM theme_asset a
         WHERE a.theme_id = seed.theme_id AND a.asset_type = 'COVER' AND a.deleted_at IS NULL
      )`,
  );
  await connection.query(
    `INSERT IGNORE INTO theme_role_requirement (theme_id, role_type, role_count, difficulty) VALUES
       (1, 'DM', 1, 'A'), (1, 'NPC', 2, 'B'),
       (2, 'DM', 1, 'B'), (2, 'NPC', 1, 'C'),
       (3, 'DM', 1, 'B'), (3, 'NPC', 2, 'B')`,
  );

  // B2.6：主题 1 配 3 个玩家角色 + 2 套以上服装（固定 ID，重跑覆盖内容，不新增脏行）
  console.log('→ 写入演示角色与服装（B2.6）');
  await connection.query(
    `INSERT INTO theme_character
       (id, theme_id, shop_id, name, gender_hint, archetype, summary, bio, difficulty,
        fit_tags, is_cross_gender, emotional_line, intimacy_level, portrait_url, sort_no, status)
     VALUES
       (101, 1, 1, '沈砚', 'MALE', '港务稽查',
        '冷面稽查，手里握着一份不该存在的舱单。',
        '港务局稽查科最年轻的负责人，做事一板一眼，对码头上每个人都保持距离。与林望是旧识，却不愿再提三年前那桩案子。',
        4, '推理|机制|口才', 1, 'NONE', 1, NULL, 0, 'ONLINE'),
       (102, 1, 1, '林望', 'FEMALE', '报社记者',
        '追着失踪案跑了半年，只为换一个头版。',
        '《申江日报》社会版记者，胆子大、嘴更快，习惯用提问逼人露出破绽。对沈砚既信任又防备。',
        3, '推理|情感|表达', 0, 'LIGHT', 1, NULL, 1, 'ONLINE'),
       (103, 1, 1, '阿蘅', 'FEMALE', '码头歌女',
        '夜夜在雾里唱同一支歌，等一个不会来的人。',
        '雾港码头茶楼的驻场歌女，知道所有船期与所有秘密。情绪起伏大，适合愿意投入情感的玩家。',
        5, '情感|沉浸|演绎', 1, 'HEAVY', 2, NULL, 2, 'ONLINE')
     ON DUPLICATE KEY UPDATE
       name = VALUES(name), gender_hint = VALUES(gender_hint), archetype = VALUES(archetype),
       summary = VALUES(summary), bio = VALUES(bio), difficulty = VALUES(difficulty),
       fit_tags = VALUES(fit_tags), is_cross_gender = VALUES(is_cross_gender),
       emotional_line = VALUES(emotional_line), intimacy_level = VALUES(intimacy_level),
       portrait_url = VALUES(portrait_url), sort_no = VALUES(sort_no), status = VALUES(status)`,
  );
  await connection.query(
    `INSERT INTO theme_costume
       (id, theme_id, character_id, shop_id, name, image_url, rentable, sizes, price_delta, sort_no, status)
     VALUES
       (201, 1, 101, 1, '墨绿暗纹长衫', NULL, 1, 'M / L / XL', 0, 0, 'ONLINE'),
       (202, 1, 101, 1, '港务稽查制服', NULL, 1, 'M / L', 2000, 1, 'ONLINE'),
       (203, 1, 102, 1, '米灰西装三件套', NULL, 0, 'S / M', 0, 0, 'ONLINE'),
       (204, 1, 103, 1, '月白绣兰旗袍', NULL, 1, 'S / M / L', 3000, 0, 'ONLINE')
     ON DUPLICATE KEY UPDATE
       name = VALUES(name), image_url = VALUES(image_url), rentable = VALUES(rentable),
       sizes = VALUES(sizes), price_delta = VALUES(price_delta), sort_no = VALUES(sort_no),
       status = VALUES(status), character_id = VALUES(character_id)`,
  );

  // B2.7-1：加购资源位与 SKU（2 个妆造 + 1 个跟拍 + 1 个服装租赁，固定 ID 幂等）
  // 资源上限口径与 addon-plan.ts 一致：化妆位 2 间 × 2 人 = 4，摄影位 1 机位 × 5 单 = 5。
  console.log('→ 写入演示加购资源与 SKU（B2.7-1）');
  await connection.query(
    `INSERT INTO addon_resource (id, shop_id, resource_type, name, capacity, status, sort_no)
     VALUES
       (1, 1, 'MAKEUP_CHAIR', '化妆间 A', 1, 'ACTIVE', 0),
       (2, 1, 'MAKEUP_CHAIR', '化妆间 B', 1, 'ACTIVE', 1),
       (3, 1, 'PHOTOGRAPHER', '摄影区 A', 1, 'ACTIVE', 0),
       (4, 1, 'FITTING_ROOM', '换装间 A', 1, 'ACTIVE', 0)
     ON DUPLICATE KEY UPDATE
       resource_type = VALUES(resource_type), name = VALUES(name), capacity = VALUES(capacity),
       status = VALUES(status), sort_no = VALUES(sort_no)`,
  );
  await connection.query(
    `INSERT INTO addon_sku
       (id, shop_id, theme_id, sku_type, name, subtitle, price, deposit_amount, duration_min,
        buffer_min, capacity_per_slot, resource_type, refund_rule_code, lead_minutes, sizes,
        photos_included, status, sort_no)
     VALUES
       (1, 1, NULL, 'MAKEUP_LIGHT', '精妆', '30 分钟完成底妆与发型', 5800, 0, 30, 20, 2,
        'MAKEUP_CHAIR', 'R_24H', 45, NULL, 0, 'ONLINE', 0),
       (2, 1, NULL, 'MAKEUP_FULL', '主题全妆', '按角色设定定妆 45 分钟', 10900, 0, 45, 20, 2,
        'MAKEUP_CHAIR', 'R_24H', 65, NULL, 0, 'ONLINE', 1),
       (3, 1, NULL, 'PHOTO_SHOOT', '开场跟拍', '开场 30 分钟，含 10 张精修', 19900, 0, 30, 20, 3,
        'PHOTOGRAPHER', 'R_48H', 0, NULL, 10, 'ONLINE', 2),
       (4, 1, NULL, 'COSTUME_RENTAL', '主题服装租赁', '取件至次日 12:00，含清洁', 8800, 20000, 60, 20, 6,
        NULL, 'R_RENTAL', 0, '["S","M","L","XL"]', 0, 'ONLINE', 3)
     ON DUPLICATE KEY UPDATE
       theme_id = VALUES(theme_id), sku_type = VALUES(sku_type), name = VALUES(name),
       subtitle = VALUES(subtitle), price = VALUES(price), deposit_amount = VALUES(deposit_amount),
       duration_min = VALUES(duration_min), buffer_min = VALUES(buffer_min),
       capacity_per_slot = VALUES(capacity_per_slot), resource_type = VALUES(resource_type),
       refund_rule_code = VALUES(refund_rule_code), lead_minutes = VALUES(lead_minutes),
       sizes = VALUES(sizes), photos_included = VALUES(photos_included),
       status = VALUES(status), sort_no = VALUES(sort_no)`,
  );

  await connection.query(
    `INSERT IGNORE INTO checklist_template (id, shop_id, name, type, status) VALUES
       (1, 1, '开场检查标准清单', 'OPEN', 'ACTIVE'),
       (2, 1, '复位检查清单', 'RESET', 'ACTIVE')`,
  );  await connection.query(
    `INSERT IGNORE INTO checklist_template_item (template_id, item_key, label, group_name, required, sort_no) VALUES
       (1, 'CK-01', '消防通道与安全出口畅通', '场地与安全', 1, 10),
       (1, 'CK-02', '应急照明与疏散指示可用', '场地与安全', 0, 20),
       (1, 'CK-03', '地面、台阶、布景无松动或锐角', '场地与安全', 1, 30),
       (1, 'CK-04', '监控与录音设备正常', '场地与安全', 0, 40),
       (1, 'CK-05', '道具数量与清单一致', '道具与服装', 0, 50),
       (1, 'CK-06', '服装与妆造按角色配齐', '道具与服装', 0, 60),
       (1, 'CK-07', '灯光与音效按场次脚本', '设备', 1, 70),
       (1, 'CK-08', '对讲/呼叫器电量与频道', '设备', 0, 80),
       (1, 'CK-09', '空调/新风/温湿度正常', '设备', 0, 90),
       (1, 'CK-10', 'DM 到岗并确认流程', '人员', 1, 100),
       (1, 'CK-11', 'NPC/场控到岗并确认角色', '人员', 0, 110),
       (1, 'CK-12', '名单核对；安全须知与适龄提示已告知', '玩家接待', 1, 120),
       (2, 'prop_back', '道具全部归位', '场地复位', 1, 10),
       (2, 'room_restore', '场地布景复原', '场地复位', 1, 20),
       (2, 'trash_clean', '垃圾清理', '场地复位', 0, 30),
       (2, 'room_air', '房间通风与消杀', '场地复位', 1, 40)`,
  );
  // 旧版 9 项模板升级为 12 项（仅当仍是旧条目时替换，家长自定义模板不覆盖）
  const [legacyItems] = await connection.query<mysql.RowDataPacket[]>(
    `SELECT item_key FROM checklist_template_item WHERE template_id = 1`,
  );
  const legacyKeys = legacyItems.map((item) => String(item.item_key));
  if (legacyKeys.includes('room_light')) {
    await connection.query(
      `DELETE FROM checklist_template_item WHERE template_id = 1 AND item_key IN (
         'room_light','room_exit','room_monitor','prop_count','costume_ready',
         'dm_ready','npc_ready','player_list','age_notice')`,
    );
  }

  await connection.query(
    `INSERT IGNORE INTO room (id, shop_id, name, capacity, buffer_min, status, checklist_template_id, note) VALUES
       (1, 1, 'A厅·雾港', 8, 30, 'IDLE', 1, '主推剧本杀场地'),
       (2, 1, 'B厅·民国', 6, 20, 'IDLE', 1, '剧情密室场地'),
       (3, 1, 'C厅·星尘', 10, 15, 'IDLE', 1, 'NPC 互动馆场地')`,
  );
  await connection.query(
    `INSERT IGNORE INTO room_theme (room_id, theme_id) VALUES (1, 1), (2, 2), (3, 3)`,
  );

  await connection.query(
    `INSERT IGNORE INTO staff (id, user_id, home_shop_id, name, phone, employment_type, per_show_fee, status, note) VALUES
       (1, 3, 1, '阿杰', '13800000003', 'FULL', 30000, 'ACTIVE', 'A 级 DM，擅长悬疑本'),
       (2, 6, 1, '苏芮', '13800000006', 'PART', 25000, 'ACTIVE', 'B 级 DM / NPC'),
       (3, 4, 1, '小雨', '13800000004', 'PART', 18000, 'ACTIVE', 'NPC 演员'),
       (4, NULL, 1, '老周', NULL, 'PART', 15000, 'ACTIVE', '兼职 NPC'),
       (5, NULL, 1, '王师傅', NULL, 'FULL', 0, 'ACTIVE', '场地与道具管理员')`,
  );
  await connection.query(
    `INSERT IGNORE INTO staff_skill (staff_id, theme_id, role_type, difficulty) VALUES
       (1, 1, 'DM', 'A'), (1, 2, 'DM', 'B'),
       (2, 3, 'DM', 'B'), (2, 1, 'NPC', 'C'),
       (3, 1, 'NPC', 'B'), (3, 3, 'NPC', 'B'),
       (4, 1, 'NPC', 'C'), (4, 2, 'NPC', 'C'),
       (5, NULL, 'CONTROL', 'C')`,
  );
  await connection.query(
    `INSERT IGNORE INTO staff_shop (staff_id, shop_id) VALUES (1, 1), (2, 1), (3, 1), (4, 1), (5, 1)`,
  );

  console.log('→ 清理旧演示场次（只删 __seed__ 标记行，按 FK 顺序）');
  await connection.query(
    `DELETE n FROM notification_record n JOIN booking_order o ON o.id = n.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE ci FROM checkin_record ci JOIN booking_order o ON o.id = ci.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE cc FROM checkin_code cc JOIN booking_order o ON o.id = cc.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE cl FROM order_change_log cl JOIN booking_order o ON o.id = cl.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE rr FROM refund_record rr JOIN booking_order o ON o.id = rr.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE p FROM payment_record p JOIN booking_order o ON o.id = p.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE op FROM order_participant op JOIN booking_order o ON o.id = op.order_id
      JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE o FROM booking_order o JOIN slot s ON s.id = o.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE k FROM task k JOIN slot s ON s.id = k.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE ci FROM checklist_record_item ci JOIN checklist_record c ON c.id = ci.record_id
      JOIN slot s ON s.id = c.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE c FROM checklist_record c JOIN slot s ON s.id = c.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE r FROM slot_role_requirement r JOIN slot s ON s.id = r.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE sv FROM share_visit sv JOIN share_link sl ON sl.id = sv.share_link_id
      JOIN slot s ON s.id = sl.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(
    `DELETE sl FROM share_link sl JOIN slot s ON s.id = sl.slot_id WHERE s.note = ?`,
    [SEED_MARK],
  );
  await connection.query(`DELETE FROM slot WHERE note = ?`, [SEED_MARK]);

  console.log('→ 生成演示场次');
  const plan = [
    { offset: 0, room: 1, theme: 1, hour: 14, minute: 0 },
    { offset: 0, room: 2, theme: 2, hour: 14, minute: 30 },
    { offset: 0, room: 3, theme: 3, hour: 16, minute: 0 },
    { offset: 0, room: 1, theme: 1, hour: 19, minute: 0, special: 'confirmed' },
    { offset: 0, room: 2, theme: 2, hour: 19, minute: 30 },
    { offset: 0, room: 3, theme: 3, hour: 20, minute: 0 },
    { offset: 1, room: 1, theme: 1, hour: 14, minute: 0 },
    { offset: 1, room: 2, theme: 2, hour: 14, minute: 30 },
    { offset: 1, room: 3, theme: 3, hour: 16, minute: 0 },
    { offset: 1, room: 1, theme: 1, hour: 19, minute: 0 },
    { offset: 1, room: 2, theme: 2, hour: 19, minute: 30, special: 'waiting' },
    { offset: 1, room: 3, theme: 3, hour: 20, minute: 0 },
    { offset: 2, room: 1, theme: 1, hour: 19, minute: 0 },
    { offset: 2, room: 2, theme: 2, hour: 19, minute: 30 },
    { offset: 2, room: 3, theme: 3, hour: 20, minute: 0 },
  ];

  const themes = {
    1: { duration: 120, buffer: 30, min: 4, max: 8, packagePrice: 128800, seatPrice: 16800, roles: [['DM', 1, 'A'], ['NPC', 2, 'B']] },
    2: { duration: 90, buffer: 20, min: 2, max: 6, packagePrice: 68800, seatPrice: 12800, roles: [['DM', 1, 'B'], ['NPC', 1, 'C']] },
    3: { duration: 60, buffer: 15, min: 2, max: 10, packagePrice: 98800, seatPrice: 9800, roles: [['DM', 1, 'B'], ['NPC', 2, 'B']] },
  } as const;

  const createdSlots: Array<{ id: number; theme: number; max: number; status: string; special?: string }> = [];

  for (const item of plan) {
    const theme = themes[item.theme as 1 | 2 | 3];
    const startAt = at(item.offset, item.hour, item.minute);
    const endAt = addMinutes(startAt, theme.duration);
    const groupDeadline = addMinutes(startAt, -120);
    const status = item.special === 'confirmed' ? 'CONFIRMED' : item.special === 'waiting' ? 'LOCKED' : 'PUBLISHED';

    const [result] = await connection.query<mysql.ResultSetHeader>(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, sale_mode,
          min_players, max_players, package_price, seat_price, deposit_type, deposit_value,
          group_deadline, sold_seats, status, source, note, published_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, 'MIXED', ?, ?, ?, ?, 'RATE', 0.3000, ?, 0, ?, 'SELF', ?, ?)`,
      [
        item.theme,
        item.room,
        startAt,
        endAt,
        theme.duration,
        theme.buffer,
        theme.min,
        theme.max,
        theme.packagePrice,
        theme.seatPrice,
        groupDeadline,
        status,
        SEED_MARK,
        startAt,
      ],
    );
    const slotId = result.insertId;
    createdSlots.push({ id: slotId, theme: item.theme, max: theme.max, status, special: item.special });

    for (const [roleType, count, difficulty] of theme.roles) {
      await connection.query(
        `INSERT INTO slot_role_requirement (slot_id, role_type, role_count, difficulty) VALUES (?, ?, ?, ?)`,
        [slotId, roleType, count, difficulty],
      );
    }
  }

  const confirmedSlot = createdSlots.find((slot) => slot.special === 'confirmed');
  const waitingSlot = createdSlots.find((slot) => slot.special === 'waiting');
  const seedOrderNo = (index: number) => `SH${toLocal(new Date()).slice(0, 10).replace(/-/g, '')}${String(index).padStart(4, '0')}`;

  if (confirmedSlot) {
    const total = 16800 * 4;
    const deposit = calcDeposit(total, 4, 0.3, 5000);
    const [order] = await connection.query<mysql.ResultSetHeader>(
      `INSERT INTO booking_order
         (order_no, shop_id, slot_id, user_id, mode, seats, contact_name, contact_phone,
          total_amount, deposit_amount, paid_amount, status, channel, group_deadline,
          paid_at, idempotency_key, remark)
       VALUES (?, 1, ?, ?, 'GROUP', 4, '小满', '13900000001', ?, ?, ?, 'CONFIRMED', 'SELF', ?, ?, ?, ?)`,
      [
        seedOrderNo(9001),
        confirmedSlot.id,
        playerUserId,
        total,
        deposit,
        deposit,
        addMinutes(at(0, 19, 0), -120),
        at(0, 12, 0),
        'seed-confirmed-order',
        SEED_MARK,
      ],
    );
    await connection.query(
      `INSERT INTO order_participant (order_id, name, phone_masked, is_lead) VALUES (?, '小满', '139****0001', 1)`,
      [order.insertId],
    );
    await connection.query(
      `INSERT INTO payment_record (order_id, out_trade_no, pay_type, provider, amount, status, paid_at)
       VALUES (?, ?, 'DEPOSIT', 'WECHAT', ?, 'SUCCESS', ?)`,
      [order.insertId, `SEEDPAY${order.insertId}`, deposit, at(0, 12, 0)],
    );
    await connection.query('UPDATE slot SET sold_seats = 4 WHERE id = ?', [confirmedSlot.id]);

    await connection.query(
      `INSERT INTO task (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount, status, assigned_by, assigned_at, confirm_at)
       VALUES (1, ?, 1, 'DM', '港务长', 'A', 'PER_SHOW', 30000, 'CONFIRMED', 1, ?, ?)`,
      [confirmedSlot.id, at(0, 10, 0), at(0, 10, 5)],
    );
    await connection.query(
      `INSERT INTO task (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount, status, assigned_by, assigned_at, confirm_at)
       VALUES (1, ?, 3, 'NPC', '报馆记者', 'B', 'PER_SHOW', 18000, 'CONFIRMED', 1, ?, ?)`,
      [confirmedSlot.id, at(0, 10, 1), at(0, 10, 8)],
    );
    await connection.query(
      `INSERT INTO task (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount, status, assigned_by, assigned_at)
       VALUES (1, ?, 4, 'NPC', '码头苦力', 'C', 'PER_SHOW', 15000, 'PENDING', 1, ?)`,
      [confirmedSlot.id, at(0, 10, 2)],
    );

    const [record] = await connection.query<mysql.ResultSetHeader>(
      `INSERT INTO checklist_record (slot_id, room_id, type, template_id, status)
       VALUES (?, 1, 'OPEN', 1, 'DRAFT')`,
      [confirmedSlot.id],
    );
    const [items] = await connection.query<mysql.RowDataPacket[]>(
      `SELECT item_key AS itemKey, label, group_name AS groupName, required FROM checklist_template_item WHERE template_id = 1 ORDER BY sort_no`,
    );
    for (const [index, item] of items.entries()) {
      const checked = index < 4 ? 1 : 0;
      await connection.query(
        `INSERT INTO checklist_record_item (record_id, item_key, label, group_name, required, checked, checked_by, checked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.insertId,
          item.itemKey,
          item.label,
          item.groupName,
          item.required,
          checked,
          checked ? 1 : null,
          checked ? at(0, 18, 30) : null,
        ],
      );
    }
  }

  if (waitingSlot) {
    const total = 12800;
    const deposit = calcDeposit(total, 1, 0.3, 5000);
    const [order] = await connection.query<mysql.ResultSetHeader>(
      `INSERT INTO booking_order
         (order_no, shop_id, slot_id, user_id, mode, seats, contact_name, contact_phone,
          total_amount, deposit_amount, paid_amount, status, channel, group_deadline, paid_at,
          idempotency_key, remark)
       VALUES (?, 1, ?, ?, 'GROUP', 1, '小满', '13900000001', ?, ?, ?, 'PENDING_GROUP', 'SELF', ?, ?, ?, ?)`,
      [
        seedOrderNo(9002),
        waitingSlot.id,
        playerUserId,
        total,
        deposit,
        deposit,
        addMinutes(at(1, 19, 30), -120),
        at(0, 12, 10),
        'seed-waiting-order',
        SEED_MARK,
      ],
    );
    await connection.query(
      `INSERT INTO order_participant (order_id, name, phone_masked, is_lead) VALUES (?, '小满', '139****0001', 1)`,
      [order.insertId],
    );
    await connection.query(
      `INSERT INTO payment_record (order_id, out_trade_no, pay_type, provider, amount, status, paid_at)
       VALUES (?, ?, 'DEPOSIT', 'WECHAT', ?, 'SUCCESS', ?)`,
      [order.insertId, `SEEDPAY${order.insertId}`, deposit, at(0, 12, 10)],
    );
    await connection.query('UPDATE slot SET sold_seats = 1 WHERE id = ?', [waitingSlot.id]);
  }

  await seedPlatformOps(connection);

  const [counts] = await connection.query<mysql.RowDataPacket[]>(
    `SELECT (SELECT COUNT(*) FROM slot) AS slots, (SELECT COUNT(*) FROM booking_order) AS orders,
            (SELECT COUNT(*) FROM task) AS tasks, (SELECT COUNT(*) FROM checklist_record) AS checklists,
            (SELECT COUNT(*) FROM ops_user) AS opsUsers`,
  );
  console.log('✓ 种子数据完成', counts[0]);
  await connection.end();
}

/**
 * B3-1 平台运营 seed（可重复执行）：
 * - 17 个 ops.* 权限码与 5 个平台角色（沿用 c5b5472 基线数据，B3-1a 补 ops.shop.read）；
 * - notify_scene 补齐代码已使用的 N-18～N-23；
 * - 平台管理员账号仅在设置 OPS_BOOTSTRAP_PASSWORD 时创建，密码不写死；
 *   已存在同手机号账号时保留原密码，避免重跑覆盖人工改密。
 */
async function seedPlatformOps(connection: mysql.Connection): Promise<void> {
  console.log('→ 写入平台运营角色/权限与通知场景字典');

  await connection.query(
    `INSERT INTO sys_permission (code, name, module, sort_no) VALUES
       ('ops.tenant.manage',      '商户开通/停用',       'ops_tenant',  300),
       ('ops.tenant.read',        '商户查看',           'ops_tenant',  310),
       ('ops.plan.manage',        '套餐与账期记录',     'ops_tenant',  320),
       ('ops.shop.inspect',       '门店巡检',           'ops_shop',    330),
       ('ops.shop.force',         '门店强制干预',       'ops_shop',    340),
       ('ops.shop.read',          '门店只读查看',       'ops_shop',    345),
       ('ops.theme.review',       '主题审核',           'ops_content', 350),
       ('ops.theme.force_offline','主题强制下架',       'ops_content', 360),
       ('ops.banner.manage',      '运营位与公告',       'ops_content', 370),
       ('ops.template.manage',    '消息模板维护',       'ops_content', 380),
       ('ops.ticket.handle',      '工单处理',           'ops_support', 390),
       ('ops.refund.force',       '强制退款/财务复核',  'ops_trade',   400),
       ('ops.reconcile.view',     '支付对账',           'ops_trade',   410),
       ('ops.order.read',         '订单只读查询',       'ops_trade',   420),
       ('ops.data.view',          '平台数据看板',       'ops_data',    430),
       ('ops.audit.view',         '全量审计查询',       'ops_system',  440),
       ('ops.user.manage',        '平台账号与角色',     'ops_system',  450)
     ON DUPLICATE KEY UPDATE name = VALUES(name), module = VALUES(module), sort_no = VALUES(sort_no)`,
  );

  await connection.query(
    `INSERT INTO ops_role (code, name, description, status) VALUES
       ('PLATFORM_ADMIN',   '平台超管',   '账号、角色、租户开通、全局配置',           'ACTIVE'),
       ('PLATFORM_OPS',     '平台运营',   '商户/门店运营、运营位、活动、指标',         'ACTIVE'),
       ('CONTENT_REVIEWER', '内容审核',   '主题备案与素材合规审核、下架',             'ACTIVE'),
       ('PLATFORM_CS',      '平台客服',   '工单、退款异常跟进、门店支持',             'ACTIVE'),
       ('PLATFORM_FINANCE', '平台财务',   '对账、退款复核、账期记录（只读为主）',     'ACTIVE')
     ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), status = VALUES(status)`,
  );

  await connection.query(
    `INSERT IGNORE INTO ops_role_permission (role_code, permission_code, access_level)
     SELECT 'PLATFORM_ADMIN', code, 'WRITE' FROM sys_permission WHERE module LIKE 'ops%'`,
  );

  await connection.query(
    `INSERT INTO ops_role_permission (role_code, permission_code, access_level) VALUES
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
       ('PLATFORM_FINANCE','ops.audit.view','READ')
     ON DUPLICATE KEY UPDATE access_level = VALUES(access_level)`,
  );

  await connection.query(
    `INSERT INTO dict_item (dict_code, item_value, item_label, tag_type, sort_no) VALUES
       ('notify_scene','N-18','关注门店新场次','primary',180),
       ('notify_scene','N-19','玩家退款申请','warning',190),
       ('notify_scene','N-20','角色确认','primary',200),
       ('notify_scene','N-21','NPC 缺口补位邀请','warning',210),
       ('notify_scene','N-22','开场前缺口汇总','danger',220),
       ('notify_scene','N-23','退款结果','info',230)
     ON DUPLICATE KEY UPDATE item_label = VALUES(item_label), tag_type = VALUES(tag_type),
                             sort_no = VALUES(sort_no)`,
  );

  const phone = process.env.OPS_BOOTSTRAP_PHONE ?? '13700000000';
  const password = process.env.OPS_BOOTSTRAP_PASSWORD ?? '';
  if (!password) {
    console.log('  · 未设置 OPS_BOOTSTRAP_PASSWORD，跳过平台管理员账号创建');
    return;
  }

  const [existing] = await connection.query<mysql.RowDataPacket[]>(
    `SELECT id FROM ops_user WHERE phone = ? LIMIT 1`,
    [phone],
  );
  if (existing.length) {
    console.log(`  · 平台管理员 ${phone} 已存在，保留原密码`);
    return;
  }

  const passwordHash = await hash(password, 10);
  await connection.query(
    `INSERT INTO ops_user (phone, name, password_hash, role_code, password_changed_at)
     VALUES (?, ?, ?, 'PLATFORM_ADMIN', NOW())`,
    [phone, process.env.OPS_BOOTSTRAP_NAME ?? '平台管理员', passwordHash],
  );
  console.log(`  · 已创建平台管理员 ${phone}（PLATFORM_ADMIN）`);
}

main().catch((error) => {
  console.error('✗ 种子数据失败', error);
  process.exit(1);
});
