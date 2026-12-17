import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addMinutes, nowLocal } from '../src/common/utils/datetime';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * 验收修复回归 e2e：覆盖最近两轮的修复口径。
 * - REG-1 玩家端订单金额可见（门店侧按角色隐藏）
 * - D-25 门店/主题 AI 开关：入口关闭 + 服务端 422
 * - D-26 AI 配额缺失自动开户并计数
 * - D-27 通知记录 scene_code 使用 N-xx 场景码
 * - D-28 员工助手命名空间默认 404
 * - D-06 前台手机号默认脱敏
 *
 * 前置：本地 MySQL 8 已按 README 顺序执行 schema / db-v2 迁移与 seed，并执行过 `npm run seed`。
 */
describe('验收修复回归 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let staffToken = '';
  let frontToken = '';
  let playerToken = '';
  let dmToken = '';
  /** 本套件自建的订单/场次/DM 任务：不依赖 seed 演示订单与 task#1 的状态 */
  let fixtureOrderId = 0;
  let fixtureSlotId = 0;
  let fixtureTaskId = 0;
  let waitingSlotId = 0;

  const http = () => request(app.getHttpServer());

  /**
   * 造一条「已确认且已付定金」的订单，并在同场次给 DM 阿杰（staff#1）派一条已确认任务。
   * REG-1 的玩家/门店/DM 三种视角都基于这条自建数据，避免全量跑时被其他套件
   * 改写 seed 订单状态或临时挪走 task#1（B2-1 会 park seed 任务）而抖动。
   */
  async function createFixtureOrder(): Promise<void> {
    const player = await db.queryOne<{ id: number }>(
      `SELECT id FROM user_account WHERE phone = '13900000001' LIMIT 1`,
    );
    if (!player) throw new Error('缺少演示玩家 13900000001，请先执行 npm run seed');

    const startAt = addMinutes(nowLocal(), 45 * 24 * 60);
    const slot = (await adminExecute(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, sale_mode,
          min_players, max_players, package_price, seat_price, deposit_type, deposit_value,
          status, source, note, published_at)
       VALUES (1, 1, 2, ?, ?, 120, 30, 'MIXED', 4, 8, 128800, 16800, 'RATE', 0.3000,
               'PUBLISHED', 'SELF', 'acceptance-fixes-e2e', ?)`,
      [startAt, addMinutes(startAt, 120), startAt],
    )) as { insertId: number };
    fixtureSlotId = Number(slot.insertId);

    const order = (await adminExecute(
      `INSERT INTO booking_order
         (order_no, shop_id, slot_id, user_id, mode, seats, contact_name, contact_phone,
          total_amount, deposit_amount, paid_amount, status, channel, group_deadline, paid_at, remark)
       VALUES (?, 1, ?, ?, 'GROUP', 2, '验收回归', '13900000001',
               33600, 10080, 10080, 'CONFIRMED', 'SELF', ?, ?, 'acceptance-fixes-e2e')`,
      [
        `AF${Date.now()}`.slice(0, 20),
        fixtureSlotId,
        Number(player.id),
        addMinutes(startAt, -120),
        nowLocal(),
      ],
    )) as { insertId: number };
    fixtureOrderId = Number(order.insertId);

    await adminExecute(
      `INSERT INTO order_participant (order_id, name, phone_masked, is_lead)
       VALUES (?, '验收回归', '139****0001', 1)`,
      [fixtureOrderId],
    );
    await adminExecute(
      `INSERT INTO payment_record (order_id, out_trade_no, pay_type, provider, amount, status, paid_at)
       VALUES (?, ?, 'DEPOSIT', 'WECHAT', 10080, 'SUCCESS', ?)`,
      [fixtureOrderId, `AFPAY${fixtureOrderId}`, nowLocal()],
    );

    const task = (await adminExecute(
      `INSERT INTO task
         (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
          status, assigned_by, assigned_at, confirm_at, note)
       VALUES (1, ?, 1, 'DM', '港务长', 'A', 'PER_SHOW', 30000, 'CONFIRMED', 1, ?, ?, 'acceptance-fixes-e2e')`,
      [fixtureSlotId, nowLocal(), nowLocal()],
    )) as { insertId: number };
    fixtureTaskId = Number(task.insertId);
  }

  async function removeFixtureOrder(): Promise<void> {
    if (fixtureOrderId) {
      // 详情接口会补发核销码，按 FK 顺序先清理从表
      for (const sql of [
        'DELETE FROM checkin_code WHERE order_id = ?',
        'DELETE FROM checkin_record WHERE order_id = ?',
        'DELETE FROM notification_record WHERE order_id = ?',
        'DELETE FROM order_change_log WHERE order_id = ?',
        'DELETE FROM refund_record WHERE order_id = ?',
        'DELETE FROM payment_record WHERE order_id = ?',
        'DELETE FROM order_participant WHERE order_id = ?',
        'DELETE FROM booking_order WHERE id = ?',
      ]) {
        await adminExecute(sql, [fixtureOrderId]).catch(() => undefined);
      }
    }
    if (fixtureTaskId) {
      await adminExecute('DELETE FROM task WHERE id = ?', [fixtureTaskId]).catch(() => undefined);
    }
    if (fixtureSlotId) {
      await adminExecute('DELETE FROM checklist_record WHERE slot_id = ?', [fixtureSlotId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM slot WHERE id = ?', [fixtureSlotId]).catch(() => undefined);
    }
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    const staff = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);
    staffToken = staff.body.data.accessToken;

    const front = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000002', code: '123456' })
      .expect(200);
    frontToken = front.body.data.accessToken;

    const player = await http()
      .post('/api/auth/login')
      .send({ phone: '13900000001', code: '123456', accountType: 'PLAYER' })
      .expect(200);
    playerToken = player.body.data.accessToken;

    const dm = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000003', code: '123456' })
      .expect(200);
    dmToken = dm.body.data.accessToken;

    await createFixtureOrder();

    const slot = await db.queryOne<{ id: number }>(
      `SELECT id FROM slot WHERE note = '__seed__' AND status = 'LOCKED' ORDER BY id DESC LIMIT 1`,
    );
    waitingSlotId = Number(slot?.id ?? 0);
  }, 60000);

  afterAll(async () => {
    await removeFixtureOrder();
    await db.execute('UPDATE theme SET ai_enabled = 1 WHERE id = 1');
    await db.execute(
      `UPDATE shop_app_config SET config = JSON_SET(config, '$.aiEnabled', JSON_EXTRACT('true', '$'))
        WHERE shop_id = 1 AND app_code = 'STORE'`,
    );
    await app.close();
  });

  it('REG-1 玩家订单列表/详情可见金额，门店执行角色不可见', async () => {
    expect(fixtureOrderId).toBeGreaterThan(0);

    const list = await http()
      .get('/api/orders')
      .query({ pageSize: 50 })
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const row = list.body.data.list.find(
      (item: { id: string }) => item.id === String(fixtureOrderId),
    );
    expect(row).toBeTruthy();
    expect(row.amountVisible).toBe(true);
    expect(row.paidAmount).not.toBeNull();
    expect(row.totalAmount).not.toBeNull();

    const detail = await http()
      .get(`/api/orders/${fixtureOrderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(detail.body.data.order.amountVisible).toBe(true);
    expect(Number(detail.body.data.order.totalAmount)).toBeGreaterThan(0);
    expect(Number(detail.body.data.order.paidAmount)).toBeGreaterThan(0);
    expect(Number(detail.body.data.payments[0].amount)).toBeGreaterThan(0);

    const dmView = await http()
      .get(`/api/orders/${fixtureOrderId}`)
      .set('Authorization', `Bearer ${dmToken}`)
      .expect(200);
    expect(dmView.body.data.order.amountVisible).toBe(false);
    expect(dmView.body.data.order.totalAmount).toBeNull();
  });

  it('D-06 前台默认脱敏且可申请查看明文', async () => {
    expect(fixtureOrderId).toBeGreaterThan(0);
    const detail = await http()
      .get(`/api/orders/${fixtureOrderId}`)
      .set('Authorization', `Bearer ${frontToken}`)
      .expect(200);
    const order = detail.body.data.order;
    expect(order.phoneVisible).toBe(false);
    expect(String(order.contactPhone)).toContain('****');
    expect(order.canRevealPhone).toBe(true);
  });

  it('D-25 门店关闭 AI：入口全关且服务端 422，前台无写权限', async () => {
    await http()
      .post('/api/ai/settings')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ shopId: '1', shopEnabled: false })
      .expect(201);

    const flags = await http()
      .get('/api/ai/feature-flags')
      .query({ shopId: '1', themeId: '1' })
      .expect(200);
    expect(flags.body.data.enabled).toBe(false);
    expect(flags.body.data.shopEnabled).toBe(false);
    expect(flags.body.data.entries.tryon).toBe(false);
    expect(flags.body.data.entries.materials).toBe(false);

    const tryon = await http()
      .post('/api/ai/tryon-tasks')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ themeId: '1' })
      .expect(422);
    expect(tryon.body.code).toBe(42200);

    await http()
      .post('/api/ai/materials')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ themeId: '1', players: 6, durationMin: 120 })
      .expect(422);

    await http()
      .post('/api/ai/settings')
      .set('Authorization', `Bearer ${frontToken}`)
      .send({ shopId: '1', shopEnabled: true })
      .expect(403);

    await http()
      .post('/api/ai/settings')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ shopId: '1', shopEnabled: true })
      .expect(201);

    const restored = await http()
      .get('/api/ai/feature-flags')
      .query({ shopId: '1', themeId: '1' })
      .expect(200);
    expect(restored.body.data.entries.tryon).toBe(true);
  });

  it('D-25 主题关闭：主题级入口关闭且 AI-01/AI-07 返回 422', async () => {
    await db.execute('UPDATE theme SET ai_enabled = 0 WHERE id = 1');
    try {
      const flags = await http()
        .get('/api/ai/feature-flags')
        .query({ shopId: '1', themeId: '1' })
        .expect(200);
      expect(flags.body.data.themeEnabled).toBe(false);
      expect(flags.body.data.entries.tryon).toBe(false);

      await http()
        .post('/api/ai/tryon-tasks')
        .set('Authorization', `Bearer ${playerToken}`)
        .send({ themeId: '1' })
        .expect(422);
      await http()
        .post('/api/ai/materials')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ themeId: '1', players: 6, durationMin: 120 })
        .expect(422);
    } finally {
      await db.execute('UPDATE theme SET ai_enabled = 1 WHERE id = 1');
    }

    const settings = await http()
      .get('/api/ai/settings')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(settings.body.data.shopEnabled).toBe(true);
    expect(settings.body.data.themes.some((item: { themeId: string }) => item.themeId === '1')).toBe(
      true,
    );
  });

  it('D-26 配额缺失时自动开户并在成功后计数', async () => {
    const period = nowLocal().slice(0, 7);
    await adminExecute(`DELETE FROM ai_quota WHERE shop_id = 1 AND asset_kind = 'IMAGE'`);

    const result = await http()
      .post('/api/ai/tryon-tasks')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ themeId: '1' })
      .expect(201);
    expect(result.body.data.status).toBe('SUCCEEDED');

    const quota = await db.queryOne<{ quotaLimit: number; usedCount: number }>(
      `SELECT quota_limit AS quotaLimit, used_count AS usedCount FROM ai_quota
        WHERE shop_id = 1 AND asset_kind = 'IMAGE' AND period = ?`,
      [period],
    );
    expect(Number(quota?.quotaLimit)).toBe(60);
    expect(Number(quota?.usedCount)).toBe(1);
  });

  it('D-27 通知落库且 scene_code 使用 N-xx 场景码', async () => {
    expect(waitingSlotId).toBeGreaterThan(0);
    const created = await http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({
        slotId: String(waitingSlotId),
        mode: 'GROUP',
        seats: 1,
        contactName: '通知测试',
        contactPhone: '13900000001',
        rulesAccepted: true,
        idempotencyKey: `e2e-notify-${Date.now()}`,
      })
      .expect(201);
    const orderId = Number(created.body.data.orderId);

    try {
      await db.execute('UPDATE booking_order SET pay_expire_at = ? WHERE id = ?', [
        addMinutes(nowLocal(), -1),
        orderId,
      ]);
      await http()
        .get(`/api/orders/${orderId}`)
        .set('Authorization', `Bearer ${playerToken}`)
        .expect(200);

      const record = await db.queryOne<{ sceneCode: string }>(
        `SELECT scene_code AS sceneCode FROM notification_record
          WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
        [orderId],
      );
      expect(record?.sceneCode).toBe('N-03');

      const scenes = await db.query<{ sceneCode: string }>(
        'SELECT DISTINCT scene_code AS sceneCode FROM notification_record',
      );
      expect(scenes.length).toBeGreaterThan(0);
      for (const item of scenes) {
        expect(item.sceneCode).toMatch(/^N-\d{2}$/);
      }
    } finally {
      await adminExecute('DELETE FROM notification_record WHERE order_id = ?', [orderId]);
      await adminExecute('DELETE FROM order_participant WHERE order_id = ?', [orderId]);
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]);
    }
  });

  it('D-28 员工助手命名空间默认 404，V1 命名空间仍可用', async () => {
    const notFound = await http()
      .get('/api/staff/tasks')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(404);
    expect(notFound.body.code).toBe(40400);

    await http()
      .get('/api/tasks')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    await http()
      .get('/api/store/tasks')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
  });
});
