import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { signPaymentPayload } from '../src/modules/payments/payment-signature';
import { adminExecute } from './support/admin-db';

describe('B0-8 核销台按码检索 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let staffToken = '';
  let frontToken = '';
  let playerToken = '';
  let slotId = '';
  let orderId = '';
  let code6 = '';
  let roomId = '';

  /**
   * 专用场地：b0-ui 用 now+180min 建场，若落在 1 号场地会与种子场次（14:00–16:00 等）
   * 撞「该场地已有场次」，导致 11:00–16:00 运行必红。改为每次建独立房间，彻底与种子时段解耦。
   */
  async function ensureRoom(): Promise<void> {
    const inserted = (await adminExecute(
      `INSERT INTO room (shop_id, name, capacity, buffer_min, status, note)
       VALUES (1, 'b0-ui-核销房', 8, 30, 'IDLE', 'b0-ui e2e 专用场地')`,
    )) as { insertId: number };
    roomId = String(inserted.insertId);
    await adminExecute(`INSERT INTO room_theme (room_id, theme_id) VALUES (?, 1)`, [roomId]);
  }

  function todayStart(minutesAhead: number): string {
    const now = new Date();
    const date = new Date(now.getTime() + minutesAhead * 60_000);
    // 跨天时压到当天 23:50，保证核销码场次仍是“今天”（42203）
    if (date.getDate() !== now.getDate()) {
      date.setTime(now.getTime());
      date.setHours(23, 50, 0, 0);
    }
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const hh = String(date.getHours()).padStart(2, '0');
    const mi = String(date.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}T${hh}:${mi}:00+08:00`;
  }

  /** 显式给出仍在未来的拼场截止，避免 21:50 后默认「开场前 120 分钟」已过期导致必败 */
  function groupDeadlineBefore(startAt: string, minutes: number): string {
    const start = new Date(startAt);
    const deadline = new Date(start.getTime() - minutes * 60_000);
    const yyyy = deadline.getFullYear();
    const mm = String(deadline.getMonth() + 1).padStart(2, '0');
    const dd = String(deadline.getDate()).padStart(2, '0');
    const hh = String(deadline.getHours()).padStart(2, '0');
    const mi = String(deadline.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}T${hh}:${mi}:00+08:00`;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    staffToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13800000000', code: '123456' })
        .expect(200)
    ).body.data.accessToken;
    frontToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13800000002', code: '123456' })
        .expect(200)
    ).body.data.accessToken;
    playerToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13900000001', code: '123456', accountType: 'PLAYER' })
        .expect(200)
    ).body.data.accessToken;
    // 让"现在"落进核销时间窗，测试结束恢复
    await db.execute(
      `UPDATE shop_rule_config SET checkin_early_minutes = 240 WHERE shop_id = 1`,
    );
    await adminExecute(`DELETE FROM room_theme WHERE room_id IN (SELECT id FROM room WHERE name = 'b0-ui-核销房')`);
    await adminExecute(`DELETE FROM room WHERE name = 'b0-ui-核销房'`);
    await ensureRoom();
  }, 60000);

  afterAll(async () => {
    if (!db) {
      return;
    }
    if (orderId) {
      await adminExecute('DELETE FROM checkin_record WHERE order_id = ?', [orderId]);
      await adminExecute('DELETE FROM checkin_code WHERE order_id = ?', [orderId]);
      await adminExecute('DELETE FROM notification_record WHERE order_id = ?', [orderId]);
      await adminExecute('DELETE FROM order_change_log WHERE order_id = ?', [orderId]);
      await adminExecute('DELETE FROM order_participant WHERE order_id = ?', [orderId]);
      await adminExecute('DELETE FROM payment_record WHERE order_id = ?', [orderId]);
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]);
    }
    if (slotId) {
      await adminExecute('DELETE FROM task WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM slot_role_requirement WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]);
    }
    if (roomId) {
      await adminExecute('DELETE FROM room_theme WHERE room_id = ?', [roomId]);
      await adminExecute('DELETE FROM room WHERE id = ?', [roomId]);
    }
    await db.execute(`UPDATE shop_rule_config SET checkin_early_minutes = 30 WHERE shop_id = 1`);
    await app.close();
  });

  it('按 6 位码检索 → 核销 → 再检索返回已核销人/时间', async () => {
    const startAt = todayStart(180);
    const deadline = groupDeadlineBefore(startAt, 5);
    // 临近午夜时拼场截止无法落在未来（且场次必须属于今天），回退包场模式，核销链路不变
    const groupViable = new Date(deadline).getTime() > Date.now() + 30_000;
    const created = await request(app.getHttpServer())
      .post('/api/slots')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        shopId: '1',
        themeId: '1',
        roomId,
        startAt,
        groupDeadline: groupViable ? deadline : undefined,
        saleMode: groupViable ? 'GROUP' : 'PACKAGE',
        packagePrice: 128800,
        seatPrice: 16800,
        minPlayers: 4,
        maxPlayers: 8,
      });
    if (created.status !== 201) {
      throw new Error(`创建场次失败 ${created.status} ${JSON.stringify(created.body)}`);
    }
    slotId = String(created.body.data.slot.id);
    await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/publish`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(201);

    const order = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({
        slotId,
        mode: groupViable ? 'GROUP' : 'PACKAGE',
        seats: 4,
        contactName: '核销台测试',
        contactPhone: '13900000001',
        rulesAccepted: true,
      });
    if (order.status !== 201) {
      throw new Error(`下单失败 ${order.status} ${JSON.stringify(order.body)}`);
    }
    orderId = String(order.body.data.orderId);

    const prepay = await request(app.getHttpServer())
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ orderId })
      .expect(200);

    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signPaymentPayload(process.env.PAYMENT_CALLBACK_SECRET ?? '', {
      outTradeNo: prepay.body.data.outTradeNo,
      amount: prepay.body.data.amount,
      status: 'SUCCESS',
      timestamp,
    });
    const callback = await request(app.getHttpServer())
      .post('/api/payments/callback')
      .set('X-Pay-Timestamp', timestamp)
      .set('X-Pay-Signature', signature)
      .send({
        outTradeNo: prepay.body.data.outTradeNo,
        amount: prepay.body.data.amount,
        success: true,
      });
    expect([200, 201]).toContain(callback.status);

    const detail = await request(app.getHttpServer())
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    code6 = String(detail.body.data.order.checkinCode);
    expect(code6).toMatch(/^\d{6}$/);
    expect(detail.body.data.order.status).toBe('CONFIRMED');

    const lookup = await request(app.getHttpServer())
      .get('/api/orders/checkin/lookup')
      .query({ shopId: '1', code: code6 })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(lookup.body.data.order.orderId).toBe(orderId);
    expect(lookup.body.data.inside).toBe(true);
    expect(lookup.body.data.window.startAt).toBeTruthy();

    await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/checkin`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(201);

    const duplicate = await request(app.getHttpServer())
      .get('/api/orders/checkin/lookup')
      .query({ shopId: '1', code: code6 })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(409);
    expect(duplicate.body.code).toBe(40900);
    expect(duplicate.body.message).toContain('核销');
    expect(duplicate.body.data.usedAt).toBeTruthy();

    // AC-S08 撤销核销：原因必填、前台 403、限时间窗、店长成功并恢复
    const emptyReason = await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/checkin/revert`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(400);
    expect(emptyReason.body.message).toContain('请填写撤销原因');

    await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/checkin/revert`)
      .set('Authorization', `Bearer ${frontToken}`)
      .send({ reason: '前台尝试撤销' })
      .expect(403);

    await db.execute(
      'UPDATE shop_rule_config SET checkin_early_minutes = 0, checkin_late_minutes = 0 WHERE shop_id = 1',
    );
    await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/checkin/revert`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ reason: '窗口外撤销' })
      .expect(422);
    await db.execute(
      'UPDATE shop_rule_config SET checkin_early_minutes = 240, checkin_late_minutes = 30 WHERE shop_id = 1',
    );

    const reverted = await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/checkin/revert`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ reason: '误核销，店长撤销' })
      .expect(200);
    expect(reverted.body.data.order.status).toBe('CONFIRMED');
    expect(reverted.body.data.order.checkedInAt).toBeNull();

    const records = await db.query<{ result: string; reason: string | null }>(
      'SELECT result, reason FROM checkin_record WHERE order_id = ? ORDER BY id ASC',
      [orderId],
    );
    expect(records.filter((item) => item.result === 'SUCCESS')).toHaveLength(1);
    expect(records.filter((item) => item.result === 'REVERTED')).toHaveLength(1);
    expect(records.find((item) => item.result === 'REVERTED')?.reason).toContain('误核销');

    const codes = await db.query<{ status: string }>(
      'SELECT status FROM checkin_code WHERE order_id = ? ORDER BY id DESC LIMIT 1',
      [orderId],
    );
    expect(codes[0]?.status).toBe('ACTIVE');

    const audits = await db.query<{ action: string; reason: string }>(
      `SELECT action, reason FROM audit_log
        WHERE object_type = 'booking_order' AND object_id = ? AND action = 'ORDER_CHECKIN_REVERT'
        ORDER BY id DESC LIMIT 1`,
      [orderId],
    );
    expect(audits[0]?.reason).toContain('误核销');

    // 撤销后可重新核销
    await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/checkin`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(201);

    const missing = await request(app.getHttpServer())
      .get('/api/orders/checkin/lookup')
      .query({ shopId: '1', code: '000000' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(404);
    expect(missing.body.code).toBe(40400);
  }, 60000);
});
