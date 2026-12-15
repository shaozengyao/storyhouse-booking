import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { signPaymentPayload } from '../src/modules/payments/payment-signature';
import { adminExecute } from './support/admin-db';

/**
 * Batch 0 安全修复回归：
 * - B0-2 支付回调验签、金额校验、mock 支付隔离与鉴权
 * - B0-3 微信登录不接受任意 phone，只认受控 mock code
 * - B0-6 AI 生成端点必须登录（限流由 RateLimitGuard 单测覆盖）
 *
 * 前置：本地 MySQL 已按 README 执行 schema / db-v2 迁移与 seed。
 */
describe('Batch 0 安全修复 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let playerToken = '';
  let staffToken = '';
  let slotId = '';

  const http = () => request(app.getHttpServer());
  const callbackSecret = () => process.env.PAYMENT_CALLBACK_SECRET ?? '';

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

    const player = await http()
      .post('/api/auth/login')
      .send({ phone: '13900000001', code: '123456', accountType: 'PLAYER' })
      .expect(200);
    playerToken = player.body.data.accessToken;

    // 远期随机场次，避免与种子/其他 e2e 数据冲突
    let created: request.Response | null = null;
    const baseDays = 5000 + Math.floor(Math.random() * 2000);
    for (let attempt = 0; attempt < 8 && !created; attempt += 1) {
      const start = new Date(Date.now() + (baseDays + attempt) * 24 * 60 * 60000 + 8 * 3600 * 1000);
      start.setUTCHours(20, 30, 0, 0);
      const dateText = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`;
      const response = await http()
        .post('/api/slots')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({
          shopId: '1',
          themeId: '1',
          roomId: '1',
          startAt: `${dateText}T20:30:00+08:00`,
          saleMode: 'GROUP',
          seatPrice: 16800,
          minPlayers: 2,
          maxPlayers: 8,
        });
      if (response.status === 201) {
        created = response;
      } else {
        expect(response.status).toBe(409);
      }
    }
    expect(created).not.toBeNull();
    slotId = created!.body.data.slot.id;
    await http()
      .post(`/api/slots/${slotId}/publish`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(201);
  }, 60000);

  afterAll(async () => {
    if (slotId) {
      const orders = await db.query<{ id: number }>('SELECT id FROM booking_order WHERE slot_id = ?', [
        Number(slotId),
      ]);
      const orderIds = orders.map((item) => Number(item.id));
      if (orderIds.length) {
        const placeholders = orderIds.map(() => '?').join(',');
        await adminExecute(`DELETE FROM checkin_record WHERE order_id IN (${placeholders})`, orderIds);
        await adminExecute(`DELETE FROM checkin_code WHERE order_id IN (${placeholders})`, orderIds);
        await adminExecute(`DELETE FROM refund_record WHERE order_id IN (${placeholders})`, orderIds);
        await adminExecute(`DELETE FROM payment_record WHERE order_id IN (${placeholders})`, orderIds);
        await adminExecute(`DELETE FROM order_participant WHERE order_id IN (${placeholders})`, orderIds);
        await adminExecute(`DELETE FROM booking_order WHERE id IN (${placeholders})`, orderIds);
      }
      await adminExecute('DELETE FROM share_link WHERE slot_id = ?', [Number(slotId)]);
      await adminExecute('DELETE FROM slot_daily_offer WHERE slot_id = ?', [Number(slotId)]);
      await adminExecute('DELETE FROM task WHERE slot_id = ?', [Number(slotId)]);
      await adminExecute(
        `DELETE FROM checklist_record_item WHERE record_id IN (SELECT id FROM checklist_record WHERE slot_id = ?)`,
        [Number(slotId)],
      );
      await adminExecute('DELETE FROM checklist_record WHERE slot_id = ?', [Number(slotId)]);
      await adminExecute('DELETE FROM slot_role_requirement WHERE slot_id = ?', [Number(slotId)]);
      await adminExecute('DELETE FROM slot WHERE id = ?', [Number(slotId)]);
    }
    await app.close();
  });

  it('B0-2 无签名/过期时间戳/金额篡改的回调都被拒绝', async () => {
    const created = await http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({
        slotId,
        mode: 'GROUP',
        seats: 1,
        contactName: '安全测试',
        contactPhone: '13900000001',
        rulesAccepted: true,
        idempotencyKey: `security-${Date.now()}`,
      })
      .expect(201);
    const orderId = String(created.body.data.orderId);

    const prepay = await http()
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ orderId })
      .expect(200);
    const outTradeNo = String(prepay.body.data.outTradeNo);
    const amount = Number(prepay.body.data.amount);

    // 无签名直接拒绝
    await http()
      .post('/api/payments/callback')
      .send({ outTradeNo, amount, success: true })
      .expect(401);

    // 时间戳过期
    const staleTimestamp = String(Math.floor(Date.now() / 1000) - 3600);
    await http()
      .post('/api/payments/callback')
      .set('X-Pay-Timestamp', staleTimestamp)
      .set(
        'X-Pay-Signature',
        signPaymentPayload(callbackSecret(), {
          outTradeNo,
          amount,
          status: 'SUCCESS',
          timestamp: staleTimestamp,
        }),
      )
      .send({ outTradeNo, amount, success: true })
      .expect(401);

    // 签名合法但金额被篡改：服务端按支付流水金额校验后拒绝
    const timestamp = String(Math.floor(Date.now() / 1000));
    const tamperedAmount = amount + 100;
    await http()
      .post('/api/payments/callback')
      .set('X-Pay-Timestamp', timestamp)
      .set(
        'X-Pay-Signature',
        signPaymentPayload(callbackSecret(), {
          outTradeNo,
          amount: tamperedAmount,
          status: 'SUCCESS',
          timestamp,
        }),
      )
      .send({ outTradeNo, amount: tamperedAmount, success: true })
      .expect(422);

    // 订单仍未入账
    const detail = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(Number(detail.body.data.order.paidAmount)).toBe(0);
  });

  it('B0-2 模拟支付必须登录且只能结算本人订单，之后重复回调幂等', async () => {
    const created = await http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({
        slotId,
        mode: 'GROUP',
        seats: 1,
        contactName: '模拟支付测试',
        contactPhone: '13900000001',
        rulesAccepted: true,
        idempotencyKey: `security-mock-${Date.now()}`,
      })
      .expect(201);
    const orderId = String(created.body.data.orderId);

    const prepay = await http()
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ orderId })
      .expect(200);
    const amount = Number(prepay.body.data.amount);
    const outTradeNo = String(prepay.body.data.outTradeNo);

    await http().post('/api/payments/mock/settle').send({ orderId }).expect(401);

    const settled = await http()
      .post('/api/payments/mock/settle')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ orderId })
      .expect(200);
    expect(settled.body.data.ok).toBe(true);

    const timestamp = String(Math.floor(Date.now() / 1000));
    const duplicate = await http()
      .post('/api/payments/callback')
      .set('X-Pay-Timestamp', timestamp)
      .set(
        'X-Pay-Signature',
        signPaymentPayload(callbackSecret(), {
          outTradeNo,
          amount,
          status: 'SUCCESS',
          timestamp,
        }),
      )
      .send({ outTradeNo, amount, success: true })
      .expect(200);
    expect(duplicate.body.data.duplicate).toBe(true);

    const detail = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(Number(detail.body.data.order.paidAmount)).toBeGreaterThan(0);
  });

  it('B0-3 微信登录忽略 phone，只接受受控 mock code', async () => {
    // 伪造 phone 且无受控 code：直接 401，不能登录成员工或他人
    await http()
      .post('/api/mini/auth/login')
      .send({ phone: '13800000000' })
      .expect(401);

    // demo 只能落到固定演示玩家
    const demo = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    expect(demo.body.data.user.phone).toBe('13900000001');
    expect(demo.body.data.user.roles).toEqual(['PLAYER']);

    // 未命中的 code 直接 401
    await http().post('/api/mini/auth/login').send({ code: 'attacker-code' }).expect(401);

    // 受控映射 code 才能切换到指定演示手机号
    const mapped = await http()
      .post('/api/mini/auth/login')
      .send({ code: 'demo2' })
      .expect(201);
    expect(mapped.body.data.user.phone).toBe('13900000002');
  });

  it('B0-6 AI 生成端点匿名访问返回 401', async () => {
    await http()
      .post('/api/ai/tryon-tasks')
      .send({ themeId: '1', authorized: true })
      .expect(401);

    await http().post('/api/ai/share-cards').send({ slotId }).expect(401);
  });
});
