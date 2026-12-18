import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { signPaymentPayload } from '../src/modules/payments/payment-signature';
import { adminExecute } from './support/admin-db';

function futureStart(daysAhead: number, minute = 0): string {
  const start = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  start.setUTCHours(10, minute, 0, 0);
  const date = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`;
  return `${date}T10:${String(minute).padStart(2, '0')}:00+08:00`;
}

function signCallback(http: request.Test, outTradeNo: string, amount: number): request.Test {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signPaymentPayload(process.env.PAYMENT_CALLBACK_SECRET ?? '', {
    outTradeNo,
    amount,
    status: 'SUCCESS',
    timestamp,
  });
  return http
    .set('X-Pay-Timestamp', timestamp)
    .set('X-Pay-Signature', signature)
    .send({ outTradeNo, amount, success: true });
}

describe('Batch 1 拼场站内闭环与消息中心 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let staffToken = '';
  let playerToken = '';
  let wxUserId = '';
  const createdSlotIds: number[] = [];

  async function createSlot(options: {
    roomId: string;
    minPlayers: number;
    maxPlayers: number;
    startAt: string;
  }): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/api/slots')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        shopId: '1',
        themeId: '1',
        roomId: options.roomId,
        startAt: options.startAt,
        saleMode: 'GROUP',
        packagePrice: 128800,
        seatPrice: 16800,
        minPlayers: options.minPlayers,
        maxPlayers: options.maxPlayers,
      });
    expect(created.status).toBe(201);
    const slotId = created.body.data.slot.id as string;
    createdSlotIds.push(Number(slotId));
    await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/publish`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(201);
    return slotId;
  }

  async function createPaidOrder(slotId: string): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({
        slotId,
        mode: 'GROUP',
        seats: 1,
        contactName: '消息测试玩家',
        contactPhone: '13900000001',
        rulesAccepted: true,
      })
      .expect(201);
    const orderId = created.body.data.orderId as string;

    const prepay = await request(app.getHttpServer())
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ orderId })
      .expect(200);
    await signCallback(
      request(app.getHttpServer()).post('/api/payments/callback'),
      prepay.body.data.outTradeNo,
      prepay.body.data.amount,
    ).expect(200);
    return orderId;
  }

  async function cleanupSlot(slotId: number): Promise<void> {
    const orders = await db.query<{ id: number }>('SELECT id FROM booking_order WHERE slot_id = ?', [
      slotId,
    ]);
    const orderIds = orders.map((item) => Number(item.id));
    if (orderIds.length) {
      const marks = orderIds.map(() => '?').join(',');
      await adminExecute(`DELETE FROM notification_record WHERE order_id IN (${marks})`, orderIds);
      await adminExecute(`DELETE FROM checkin_record WHERE order_id IN (${marks})`, orderIds);
      await adminExecute(`DELETE FROM checkin_code WHERE order_id IN (${marks})`, orderIds);
      await adminExecute(`DELETE FROM order_change_log WHERE order_id IN (${marks})`, orderIds);
      await adminExecute(`DELETE FROM refund_record WHERE order_id IN (${marks})`, orderIds);
      await adminExecute(`DELETE FROM payment_record WHERE order_id IN (${marks})`, orderIds);
      await adminExecute(`DELETE FROM order_participant WHERE order_id IN (${marks})`, orderIds);
      await adminExecute(`DELETE FROM booking_order WHERE id IN (${marks})`, orderIds);
    }
    await adminExecute(
      'DELETE FROM share_visit WHERE share_link_id IN (SELECT id FROM share_link WHERE slot_id = ?)',
      [slotId],
    );
    await adminExecute('DELETE FROM share_link WHERE slot_id = ?', [slotId]);
    await adminExecute('DELETE FROM task WHERE slot_id = ?', [slotId]);
    await adminExecute('DELETE FROM slot_role_requirement WHERE slot_id = ?', [slotId]);
    await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]);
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

    const miniLogin = await request(app.getHttpServer())
      .post('/api/mini/auth/login')
      .send({ code: 'demo' })
      .expect(201);
    playerToken = miniLogin.body.data.accessToken;
    wxUserId = String(miniLogin.body.data.wxUserId);
    // 测试隔离：其他用例会给同一个 demo 玩家留下站内消息，先清空该玩家未读收件箱，
    // 保证本用例「提醒前未读为 0」的前置条件不受执行顺序影响（不改产品逻辑）。
    await adminExecute(
      `DELETE FROM notification_record
        WHERE channel = 'INBOX' AND receiver_type = 'WX_USER' AND receiver_id = ?`,
      [Number(wxUserId)],
    );
  }, 60000);

  afterAll(async () => {
    for (const slotId of createdSlotIds) {
      await cleanupSlot(slotId);
    }
    if (app) {
      await app.close();
    }
  });

  it('店铺提醒 → 玩家站内消息 → 未读/已读三处同源 → 30 分钟幂等', async () => {
    const slotId = await createSlot({
      roomId: '1',
      minPlayers: 4,
      maxPlayers: 8,
      startAt: futureStart(803, 6),
    });
    await createPaidOrder(slotId);

    const before = await request(app.getHttpServer())
      .get('/api/mini/messages/unread-count')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(before.body.data.count).toBe(0);

    const remind = await request(app.getHttpServer())
      .post(`/api/store/slots/${slotId}/remind`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(201);
    expect(remind.body.data.sent).toBe(1);
    expect(remind.body.data.diff).toBe(3);
    expect(remind.body.data.sceneCode).toBe('N-02');

    const unread = await request(app.getHttpServer())
      .get('/api/mini/messages/unread-count')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(unread.body.data.count).toBe(1);

    const list = await request(app.getHttpServer())
      .get('/api/mini/messages')
      .set('Authorization', `Bearer ${playerToken}`)
      .query({ group: 'GROUP' })
      .expect(200);
    const message = list.body.data.list.find(
      (item: { sceneCode: string }) => item.sceneCode === 'N-02',
    );
    expect(message).toMatchObject({
      group: 'GROUP',
      title: '还差 3 人成局',
      actionType: 'SLOT',
      read: false,
    });
    expect(message.body).toContain('雾港谜案');

    const states = await request(app.getHttpServer())
      .get('/api/store/notifications/slots')
      .query({ shopId: '1', slotIds: slotId })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(states.body.data[slotId].state).toBe('REMINDED');
    expect(states.body.data[slotId].source).toBe('MANUAL');

    // 30 分钟锁：同一场次再次提醒返回 409
    await request(app.getHttpServer())
      .post(`/api/store/slots/${slotId}/remind`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(409);

    const read = await request(app.getHttpServer())
      .post(`/api/mini/messages/${message.id}/read`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(201);
    expect(read.body.data.readAt).toBeTruthy();

    const afterRead = await request(app.getHttpServer())
      .get('/api/mini/messages/unread-count')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(afterRead.body.data.count).toBe(0);

    const statesAfter = await request(app.getHttpServer())
      .get('/api/store/notifications/slots')
      .query({ shopId: '1', slotIds: slotId })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(statesAfter.body.data[slotId]).toMatchObject({ state: 'READ', source: 'MANUAL' });

    const logs = await request(app.getHttpServer())
      .get(`/api/store/slots/${slotId}/reminders`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(logs.body.data.length).toBeGreaterThan(0);
    expect(logs.body.data[0].source).toBe('MANUAL');
  });

  it('消息只属于本人：其他微信用户看不到并非法标记', async () => {
    const otherLogin = await request(app.getHttpServer())
      .post('/api/mini/auth/login')
      .send({ code: 'demo2' })
      .expect(201);
    const otherToken = otherLogin.body.data.accessToken;

    const list = await request(app.getHttpServer())
      .get('/api/mini/messages')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    for (const item of list.body.data.list) {
      expect(item.title).not.toContain('还差');
    }

    const mine = await request(app.getHttpServer())
      .get('/api/mini/messages')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const target = mine.body.data.list[0];
    expect(target).toBeTruthy();
    await request(app.getHttpServer())
      .post(`/api/mini/messages/${target.id}/read`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
  });

  it('门店员工（非店长/前台）访问提醒状态 403', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone: '13800000003', code: '123456' })
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/store/notifications/slots')
      .query({ shopId: '1', slotIds: createdSlotIds[0] ?? 1 })
      .set('Authorization', `Bearer ${login.body.data.accessToken}`)
      .expect(403);
  });

  it('微信身份与账号身份不串号：wx_user.id 与 user_id 独立', async () => {
    expect(Number(wxUserId)).toBeGreaterThan(0);
    const row = await db.queryOne<{ userId: number }>(
      'SELECT user_id AS userId FROM booking_order WHERE wx_user_id = ? LIMIT 1',
      [Number(wxUserId)],
    );
    if (row) {
      expect(Number(row.userId)).not.toBe(Number(wxUserId));
    }
  });
});
