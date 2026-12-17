import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { OrdersService } from '../src/modules/orders/orders.service';
import { adminExecute } from './support/admin-db';

process.env.REFUND_WORKER_ENABLED = 'true';
process.env.REFUND_MOCK_FAIL_TIMES = '0';
process.env.PAYMENT_PROVIDER = 'mock';

function formatLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * P1 回归：自动退款 worker 成功后必须与人工登记同口径回写订单与名额，且重跑幂等。
 */
describe('B2.5 自动退款 worker 回写 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let managerToken = '';
  let playerToken = '';
  let demoWxUserId = 0;
  const suffix = String(Date.now()).slice(-6);
  const createdSlotIds: number[] = [];
  const createdOrderIds: number[] = [];

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    const manager = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);
    managerToken = manager.body.data.accessToken;
    const player = await http()
      .post('/api/auth/login')
      .send({ phone: '13900000001', code: '123456', accountType: 'PLAYER' })
      .expect(200);
    playerToken = player.body.data.accessToken;
    // wx_user 由 mini 登录按需创建；单跑本套件时库内可能还没有任何 wx_user，
    // 不能依赖其它套件先登录过，否则 N-23 会退化成 USER_ACCOUNT 收件人。
    let wx = await db.queryOne<{ id: number }>('SELECT id FROM wx_user ORDER BY id LIMIT 1');
    if (!wx) {
      const mini = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
      demoWxUserId = Number(mini.body.data.wxUserId ?? mini.body.data.user?.wxUserId ?? 0);
      wx = demoWxUserId ? { id: demoWxUserId } : null;
    }
    demoWxUserId = Number(wx?.id ?? 0);
  }, 60000);

  afterAll(async () => {
    for (const orderId of createdOrderIds) {
      await adminExecute('DELETE FROM notification_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM payment_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM refund_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM order_participant WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]).catch(() => undefined);
    }
    for (const slotId of createdSlotIds) {
      await adminExecute('DELETE FROM slot_daily_offer WHERE slot_id = ?', [slotId]).catch(() => undefined);
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]).catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('worker 成功退全款：订单 REFUNDED、名额回退、N-23 通知，重跑不重复扣减', async () => {
    const start = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    const inserted = await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 90, 30, 'PACKAGE', 4, 8, 120000, 12000, 'RATE', 0.3000, 'PUBLISHED', 1, ?, 0)`,
      [formatLocal(start), formatLocal(end), formatLocal(new Date(Date.now() + 60 * 60 * 1000))],
    );
    const slotId = Number((inserted as { insertId?: number }).insertId);
    createdSlotIds.push(slotId);

    const created = await http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .set('Idempotency-Key', `worker-${suffix}-${slotId}`)
      .send({
        slotId: String(slotId),
        mode: 'PACKAGE',
        seats: 8,
        contactName: `worker测试${suffix}`,
        contactPhone: '13800000009',
        rulesAccepted: true,
      })
      .expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);
    // 模拟本单已绑定微信身份：退款结果必须投递到 wx_user.id（P2-1）
    if (demoWxUserId) {
      await adminExecute('UPDATE booking_order SET wx_user_id = ? WHERE id = ?', [
        demoWxUserId,
        orderId,
      ]);
    }
    await http().post('/api/payments/prepay').set('Authorization', `Bearer ${playerToken}`).send({ orderId: String(orderId) }).expect(200);
    await http().post('/api/payments/mock/settle').set('Authorization', `Bearer ${playerToken}`).send({ orderId: String(orderId) }).expect(200);
    const paid = await db.queryOne<{ paidAmount: number }>(
      'SELECT paid_amount AS paidAmount FROM booking_order WHERE id = ?',
      [orderId],
    );

    const requested = await http()
      .post(`/api/orders/${orderId}/refund-request`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ reasonCode: 'NO_TIME' })
      .expect(201);
    expect(requested.body.data.status).toBe('REQUESTED');

    const queue = await http()
      .get('/api/store/refunds')
      .query({ shopId: '1', queue: 'REQUESTED', pageSize: '100' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const row = (queue.body.data.list as Array<Record<string, unknown>>).find(
      (item) => String(item.orderId) === String(orderId),
    );
    await http()
      .post(`/api/store/refunds/${String(row?.refundId)}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '同意' })
      .expect(201);

    const ordersService = app.get(OrdersService);
    const processed = await ordersService.processDueRefunds();
    expect(processed).toBeGreaterThanOrEqual(1);

    const order = await db.queryOne<Record<string, unknown>>(
      `SELECT status, refund_status AS refundStatus, paid_amount AS paidAmount,
              refunded_amount AS refundedAmount
         FROM booking_order WHERE id = ?`,
      [orderId],
    );
    expect(order?.status).toBe('REFUNDED');
    expect(order?.refundStatus).toBe('SUCCESS');
    expect(Number(order?.refundedAmount)).toBe(Number(paid?.paidAmount));

    const slot = await db.queryOne<{ soldSeats: number }>(
      'SELECT sold_seats AS soldSeats FROM slot WHERE id = ?',
      [slotId],
    );
    expect(Number(slot?.soldSeats)).toBe(0);

    const notice = await db.queryOne<{ sceneCode: string; receiverType: string; receiverId: number }>(
      `SELECT scene_code AS sceneCode, receiver_type AS receiverType, receiver_id AS receiverId
         FROM notification_record
        WHERE order_id = ? AND scene_code = 'N-23' ORDER BY id DESC LIMIT 1`,
      [orderId],
    );
    expect(notice?.sceneCode).toBe('N-23');
    expect(notice?.receiverType).toBe('WX_USER');
    expect(Number(notice?.receiverId)).toBe(demoWxUserId);

    // 重跑 worker：退款单已 SUCCESS，不得再次累加金额或释放名额
    await ordersService.processDueRefunds();
    const orderAgain = await db.queryOne<{ refundedAmount: number }>(
      'SELECT refunded_amount AS refundedAmount FROM booking_order WHERE id = ?',
      [orderId],
    );
    expect(Number(orderAgain?.refundedAmount)).toBe(Number(paid?.paidAmount));
    const slotAgain = await db.queryOne<{ soldSeats: number }>(
      'SELECT sold_seats AS soldSeats FROM slot WHERE id = ?',
      [slotId],
    );
    expect(Number(slotAgain?.soldSeats)).toBe(0);
  }, 90000);
});
