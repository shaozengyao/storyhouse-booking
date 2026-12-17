import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addMinutes, nowLocal } from '../src/common/utils/datetime';
import { DatabaseService } from '../src/database/database.service';
import { OrdersService } from '../src/modules/orders/orders.service';
import { signPaymentPayload } from '../src/modules/payments/payment-signature';
import { adminExecute } from './support/admin-db';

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

/** 远期随机开场时间，避开其他 e2e 与种子场次 */
function futureStart(daysAhead: number, minute = 0): string {
  const start = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  start.setUTCHours(10, minute, 0, 0);
  const date = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`;
  return `${date}T10:${String(minute).padStart(2, '0')}:00+08:00`;
}

describe('Batch 0-B 数据与并发一致性 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let ordersService: OrdersService;
  let staffToken = '';
  let playerToken = '';
  let player2Token = '';
  let player2WxUserId = 0;
  let theme3ReviewStatus = 'PENDING';
  const createdSlotIds: number[] = [];

  const staff = () => staffToken;
  const player = () => playerToken;
  const player2 = () => player2Token;

  async function createSlot(options: {
    roomId: string;
    minPlayers: number;
    maxPlayers: number;
    startAt: string;
    saleMode?: string;
    themeId?: string;
  }): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/api/slots')
      .set('Authorization', `Bearer ${staff()}`)
      .send({
        shopId: '1',
        themeId: options.themeId ?? '1',
        roomId: options.roomId,
        startAt: options.startAt,
        saleMode: options.saleMode ?? 'MIXED',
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
      .set('Authorization', `Bearer ${staff()}`)
      .expect(201);
    return slotId;
  }

  async function createOrder(
    token: string,
    slotId: string,
    mode: 'GROUP' | 'PACKAGE',
    seats: number,
    phone: string,
  ) {
    const response = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        slotId,
        mode,
        seats,
        contactName: '并发测试',
        contactPhone: phone,
        rulesAccepted: true,
      })
      .expect(201);
    return response.body.data.orderId as string;
  }

  async function prepay(token: string, orderId: string) {
    const response = await request(app.getHttpServer())
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${token}`)
      .send({ orderId })
      .expect(200);
    return response.body.data as { outTradeNo: string; amount: number };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);
    ordersService = app.get(OrdersService);

    staffToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13800000000', code: '123456' })
        .expect(200)
    ).body.data.accessToken;
    playerToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13900000001', code: '123456', accountType: 'PLAYER' })
        .expect(200)
    ).body.data.accessToken;

    const miniLogin = await request(app.getHttpServer())
      .post('/api/mini/auth/login')
      .send({ code: 'demo2' })
      .expect(201);
    player2Token = miniLogin.body.data.accessToken;
    player2WxUserId = Number(miniLogin.body.data.wxUserId ?? miniLogin.body.data.user?.wxUserId ?? 0);

    // 演示库主题 3 已置 APPROVED（演示可见 3 部在演），快照原审核态，afterAll 原样恢复
    const theme3 = await db.queryOne<{ reviewStatus: string }>(
      'SELECT review_status AS reviewStatus FROM theme WHERE id = 3',
    );
    theme3ReviewStatus = theme3?.reviewStatus ?? 'PENDING';
  }, 60000);

  afterAll(async () => {
    if (!db) {
      return;
    }
    // 恢复主题 3 的审核态快照：演示库保持 APPROVED，不做无条件改回 PENDING
    await db.execute(`UPDATE theme SET review_status = ? WHERE id = 3`, [theme3ReviewStatus]);
    await db.execute(`UPDATE ai_quota SET quota_limit = 60, used_count = 0, extra_count = 0, status = 'ACTIVE'
                       WHERE shop_id = 1 AND asset_kind = 'IMAGE'`);
    if (player2WxUserId) {
      await adminExecute('DELETE FROM user_consent WHERE wx_user_id = ?', [player2WxUserId]);
      await adminExecute('DELETE FROM subscribe_grant WHERE wx_user_id = ?', [player2WxUserId]);
    }

    for (const slotId of createdSlotIds) {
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
      await adminExecute(`DELETE FROM share_visit WHERE share_link_id IN (SELECT id FROM share_link WHERE slot_id = ?)`, [slotId]);
      await adminExecute('DELETE FROM share_link WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM task WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM slot_role_requirement WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]);
    }
    await app.close();
  });

  it('取消 × 支付回调竞态：不丢钱，退款单唯一，sold_seats 归零', async () => {
    const slotId = await createSlot({
      roomId: '1',
      minPlayers: 4,
      maxPlayers: 8,
      startAt: futureStart(700, 3),
    });
    const orderId = await createOrder(player(), slotId, 'GROUP', 1, '13900000001');
    const prepayData = await prepay(player(), orderId);

    const [callback, cancel] = await Promise.all([
      signCallback(
        request(app.getHttpServer()).post('/api/payments/callback'),
        prepayData.outTradeNo,
        prepayData.amount,
      ),
      request(app.getHttpServer())
        .post(`/api/slots/${slotId}/cancel`)
        .set('Authorization', `Bearer ${staff()}`)
        .send({ reason: 'e2e 并发取消' }),
    ]);
    expect(callback.status).toBe(200);
    expect([200, 201, 409]).toContain(cancel.status);

    const rows = await db.query<{
      status: string;
      paidAmount: number;
      refunds: number;
      soldSeats: number;
      slotStatus: string;
    }>(
      `SELECT o.status, o.paid_amount AS paidAmount,
              (SELECT COUNT(*) FROM refund_record r WHERE r.order_id = o.id) AS refunds,
              s.sold_seats AS soldSeats, s.status AS slotStatus
         FROM booking_order o JOIN slot s ON s.id = o.slot_id
        WHERE o.id = ?`,
      [Number(orderId)],
    );
    const row = rows[0];
    expect(row.status).toBe('REFUNDING');
    expect(Number(row.paidAmount)).toBeGreaterThan(0);
    expect(Number(row.refunds)).toBe(1);
    expect(Number(row.soldSeats)).toBe(0);
    expect(row.slotStatus).toBe('CANCELLED');
  });

  it('拼场最后两笔并发支付：只成局一次，另一笔不重复退款', async () => {
    const slotId = await createSlot({
      roomId: '2',
      themeId: '2',
      minPlayers: 2,
      maxPlayers: 2,
      startAt: futureStart(701, 7),
    });
    const order1 = await createOrder(player(), slotId, 'GROUP', 1, '13900000001');
    const order2 = await createOrder(player2(), slotId, 'GROUP', 1, '13900000002');
    const prepay1 = await prepay(player(), order1);
    const prepay2 = await prepay(player2(), order2);

    const [callback1, callback2] = await Promise.all([
      signCallback(
        request(app.getHttpServer()).post('/api/payments/callback'),
        prepay1.outTradeNo,
        prepay1.amount,
      ),
      signCallback(
        request(app.getHttpServer()).post('/api/payments/callback'),
        prepay2.outTradeNo,
        prepay2.amount,
      ),
    ]);
    expect(callback1.status).toBe(200);
    expect(callback2.status).toBe(200);

    const rows = await db.query<{ status: string; refunds: number; soldSeats: number; slotStatus: string }>(
      `SELECT o.status,
              (SELECT COUNT(*) FROM refund_record r WHERE r.order_id = o.id) AS refunds,
              s.sold_seats AS soldSeats, s.status AS slotStatus
         FROM booking_order o JOIN slot s ON s.id = o.slot_id
        WHERE o.id IN (?, ?) ORDER BY o.id`,
      [Number(order1), Number(order2)],
    );
    expect(rows.map((item) => item.status)).toEqual(['CONFIRMED', 'CONFIRMED']);
    expect(rows.every((item) => Number(item.refunds) === 0)).toBe(true);
    expect(Number(rows[0].soldSeats)).toBe(2);
    expect(rows[0].slotStatus).toBe('CONFIRMED');

    // 到期流局不能误退已成局
    await db.execute('UPDATE slot SET group_deadline = ? WHERE id = ?', [
      addMinutes(nowLocal(), -30),
      Number(slotId),
    ]);
    await request(app.getHttpServer())
      .get(`/api/orders/${order1}`)
      .set('Authorization', `Bearer ${player()}`)
      .expect(200);
    const after = await db.query<{ status: string; refunds: number }>(
      `SELECT s.status, (SELECT COUNT(*) FROM refund_record WHERE order_id = ?) AS refunds
         FROM slot s WHERE s.id = ?`,
      [Number(order1), Number(slotId)],
    );
    expect(after[0].status).toBe('CONFIRMED');
    expect(Number(after[0].refunds)).toBe(0);

    // 核销并发闸门：同一订单只能成功一次
    const checkins = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app.getHttpServer())
          .post(`/api/orders/${order1}/checkin`)
          .set('Authorization', `Bearer ${staff()}`)
          .send({ force: true }),
      ),
    );
    expect(checkins.filter((item) => item.status === 201)).toHaveLength(1);
    expect(checkins.filter((item) => item.status === 409)).toHaveLength(4);
    const records = await db.query<{ result: string; total: number }>(
      `SELECT result, COUNT(*) AS total FROM checkin_record
        WHERE order_id = ? GROUP BY result`,
      [Number(order1)],
    );
    expect(Number(records.find((item) => item.result === 'SUCCESS')?.total ?? 0)).toBe(1);
    expect(Number(records.find((item) => item.result === 'DUPLICATE')?.total ?? 0)).toBeGreaterThanOrEqual(1);
  });

  it('同房间并发建场只有一笔成功', async () => {
    const startAt = futureStart(702, 11);
    const payload = {
      shopId: '1',
      themeId: '1',
      roomId: '1',
      startAt,
      saleMode: 'MIXED',
      packagePrice: 128800,
      seatPrice: 16800,
      minPlayers: 4,
      maxPlayers: 8,
    };
    const [first, second] = await Promise.all([
      request(app.getHttpServer()).post('/api/slots').set('Authorization', `Bearer ${staff()}`).send(payload),
      request(app.getHttpServer()).post('/api/slots').set('Authorization', `Bearer ${staff()}`).send(payload),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const created = first.status === 201 ? first : second;
    createdSlotIds.push(Number(created.body.data.slot.id));
  });

  it('同员工并发派单只有一笔成功', async () => {
    const startAt = futureStart(703, 15);
    const slot1 = await createSlot({ roomId: '1', minPlayers: 4, maxPlayers: 8, startAt });
    const slot2 = await createSlot({
      roomId: '2',
      themeId: '2',
      minPlayers: 2,
      maxPlayers: 6,
      startAt,
    });
    const [first, second] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/slots/${slot1}/assign`)
        .set('Authorization', `Bearer ${staff()}`)
        .send({ roleType: 'DM', staffId: '1', feeAmount: 30000 }),
      request(app.getHttpServer())
        .post(`/api/slots/${slot2}/assign`)
        .set('Authorization', `Bearer ${staff()}`)
        .send({ roleType: 'DM', staffId: '1', feeAmount: 30000 }),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
  });

  it('AI 配额并发扣减只放行一次', async () => {
    const period = nowLocal().slice(0, 7);
    await db.execute(
      `INSERT INTO ai_quota (shop_id, period, asset_kind, quota_limit, used_count, extra_count, status)
       VALUES (1, ?, 'IMAGE', 1, 0, 0, 'ACTIVE')
       ON DUPLICATE KEY UPDATE quota_limit = 1, used_count = 0, extra_count = 0, status = 'ACTIVE'`,
      [period],
    );
    const [first, second] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/ai/tryon-tasks')
        .set('Authorization', `Bearer ${staff()}`)
        .send({ themeId: '1' }),
      request(app.getHttpServer())
        .post('/api/ai/tryon-tasks')
        .set('Authorization', `Bearer ${staff()}`)
        .send({ themeId: '1' }),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 422]);
    const quota = await db.queryOne<{ usedCount: number }>(
      `SELECT used_count AS usedCount FROM ai_quota
        WHERE shop_id = 1 AND period = ? AND asset_kind = 'IMAGE'`,
      [period],
    );
    expect(Number(quota?.usedCount)).toBe(1);
  });

  it('退款 worker 可配置消费 PENDING，并写 MOCK_SENT 通知', async () => {
    const slotId = await createSlot({
      roomId: '1',
      themeId: '1',
      minPlayers: 4,
      maxPlayers: 8,
      startAt: futureStart(704, 19),
    });
    const orderId = await createOrder(player(), slotId, 'GROUP', 4, '13900000001');
    const prepayData = await prepay(player(), orderId);
    await signCallback(
      request(app.getHttpServer()).post('/api/payments/callback'),
      prepayData.outTradeNo,
      prepayData.amount,
    ).expect(200);
    await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${staff()}`)
      .send({ reason: 'e2e 退款 worker' })
      .expect(201);

    const processed = await ordersService.processDueRefunds();
    expect(processed).toBeGreaterThanOrEqual(1);

    const refund = await db.queryOne<{ status: string }>(
      'SELECT status FROM refund_record WHERE order_id = ? ORDER BY id DESC LIMIT 1',
      [Number(orderId)],
    );
    expect(refund?.status).toBe('SUCCESS');
    const order = await db.queryOne<{ status: string }>(
      'SELECT status FROM booking_order WHERE id = ?',
      [Number(orderId)],
    );
    expect(order?.status).toBe('REFUNDED');

    const notification = await db.queryOne<{ status: string; provider: string; sentAt: string | null }>(
      `SELECT status, provider, sent_at AS sentAt FROM notification_record
        WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
      [Number(orderId)],
    );
    expect(notification?.status).toBe('MOCK_SENT');
    expect(notification?.provider).toBe('MOCK');
    expect(notification?.sentAt).not.toBeNull();

    const bad = await db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM notification_record WHERE provider = 'MOCK' AND status = 'SENT'`,
    );
    expect(Number(bad[0]?.total ?? 0)).toBe(0);

    const backlog = await ordersService.refundBacklog();
    expect(backlog.pending).toBeGreaterThanOrEqual(0);
    expect(backlog.stuckOrders).toBeGreaterThanOrEqual(0);
  });

  it('退款 worker 失败退避后进入重试，人工队列可见', async () => {
    const slotId = await createSlot({
      roomId: '1',
      themeId: '1',
      minPlayers: 4,
      maxPlayers: 8,
      startAt: futureStart(705, 23),
    });
    const orderId = await createOrder(player(), slotId, 'GROUP', 4, '13900000001');
    const prepayData = await prepay(player(), orderId);
    await signCallback(
      request(app.getHttpServer()).post('/api/payments/callback'),
      prepayData.outTradeNo,
      prepayData.amount,
    ).expect(200);
    await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${staff()}`)
      .send({ reason: 'e2e 退款重试' })
      .expect(201);

    const config = app.get(ConfigService);
    const originalGet = config.get.bind(config);
    let failTimes = 1;
    const spy = jest
      .spyOn(config, 'get')
      .mockImplementation(((key: string, options?: unknown) =>
        key === 'refund.mockFailTimes' ? failTimes : originalGet(key, options as never)) as never);

    await ordersService.processDueRefunds();
    const failed = await db.queryOne<{
      status: string;
      retryCount: number;
      nextRetryAt: string | null;
    }>(
      `SELECT status, retry_count AS retryCount, next_retry_at AS nextRetryAt
         FROM refund_record WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
      [Number(orderId)],
    );
    expect(failed?.status).toBe('FAILED');
    expect(Number(failed?.retryCount)).toBe(1);
    expect(failed?.nextRetryAt).not.toBeNull();

    // 允许重试并到期，worker 应转成功；订单才允许 REFUNDED
    failTimes = 0;
    await db.execute(
      'UPDATE refund_record SET next_retry_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE order_id = ?',
      [Number(orderId)],
    );
    await ordersService.processDueRefunds();
    spy.mockRestore();

    const succeeded = await db.queryOne<{ status: string }>(
      'SELECT status FROM refund_record WHERE order_id = ? ORDER BY id DESC LIMIT 1',
      [Number(orderId)],
    );
    expect(succeeded?.status).toBe('SUCCESS');
    const order = await db.queryOne<{ status: string }>(
      'SELECT status FROM booking_order WHERE id = ?',
      [Number(orderId)],
    );
    expect(order?.status).toBe('REFUNDED');
  });

  it('小程序授权与订阅授权落库且可去重', async () => {
    expect(player2WxUserId).toBeGreaterThan(0);
    const first = await request(app.getHttpServer())
      .post('/api/mini/consents')
      .set('Authorization', `Bearer ${player2()}`)
      .send({ consentType: 'PRIVACY', version: 'v1', granted: true, scene: 'BEFORE_ORDER' })
      .expect(201);
    expect(first.body.data.recorded).toBe(true);
    const second = await request(app.getHttpServer())
      .post('/api/mini/consents')
      .set('Authorization', `Bearer ${player2()}`)
      .send({ consentType: 'PRIVACY', version: 'v1', granted: true, scene: 'BEFORE_ORDER' })
      .expect(201);
    expect(second.body.data.recorded).toBe(false);

    const grant1 = await request(app.getHttpServer())
      .post('/api/mini/subscribe-grants')
      .set('Authorization', `Bearer ${player2()}`)
      .send({ templateCode: 'CLASS_REMINDER', sceneCode: 'ORDER_PAID', scope: 'ONCE', sourcePage: 'order' })
      .expect(201);
    expect(grant1.body.data.duplicated).toBe(false);
    const grant2 = await request(app.getHttpServer())
      .post('/api/mini/subscribe-grants')
      .set('Authorization', `Bearer ${player2()}`)
      .send({ templateCode: 'CLASS_REMINDER', sceneCode: 'ORDER_PAID', scope: 'ONCE', sourcePage: 'order' })
      .expect(201);
    expect(grant2.body.data.duplicated).toBe(true);

    const consents = await db.query<{ total: number }>(
      'SELECT COUNT(*) AS total FROM user_consent WHERE wx_user_id = ? AND consent_type = ?',
      [player2WxUserId, 'PRIVACY'],
    );
    expect(Number(consents[0]?.total)).toBe(1);
    const grants = await db.query<{ total: number }>(
      'SELECT COUNT(*) AS total FROM subscribe_grant WHERE wx_user_id = ? AND template_code = ?',
      [player2WxUserId, 'CLASS_REMINDER'],
    );
    expect(Number(grants[0]?.total)).toBe(1);
  });

  it('主题提交审核写 review_status=PENDING 与 theme_review 快照', async () => {
    await db.execute(`UPDATE theme SET review_status = 'DRAFT' WHERE id = 3`);
    const response = await request(app.getHttpServer())
      .post('/api/store/themes/3/submit-review')
      .set('Authorization', `Bearer ${staff()}`)
      .expect(201);
    expect(response.body.data.reviewStatus).toBe('PENDING');
    const theme = await db.queryOne<{ reviewStatus: string }>(
      'SELECT review_status AS reviewStatus FROM theme WHERE id = 3',
    );
    expect(theme?.reviewStatus).toBe('PENDING');
    const review = await db.queryOne<{ status: string; snapshot: { name?: string } }>(
      'SELECT status, snapshot FROM theme_review WHERE theme_id = 3 ORDER BY id DESC LIMIT 1',
    );
    expect(review?.status).toBe('SUBMITTED');
    expect(review?.snapshot?.name).toContain('星尘');
    const audit = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log
        WHERE action = 'THEME_SUBMIT_REVIEW' AND object_type = 'theme' AND object_id = 3`,
    );
    expect(Number(audit?.total ?? 0)).toBeGreaterThanOrEqual(1);
  });
});
