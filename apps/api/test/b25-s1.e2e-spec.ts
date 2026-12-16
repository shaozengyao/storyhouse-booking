import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

function formatLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * B2.5 S1 回归：C-07 包场下单沿用服务端既有规则（mode↔saleMode / 包场价 / 满员人数 / 已有拼场单拦截），
 * 以及 C-06 依赖的玩家订单对外 7 态 + 退款子态文案契约。
 * 前端修复不改服务端，此用例用于锁定"服务端已支持、前端按此对接"的口径。
 */
describe('B2.5 S1 包场下单与订单状态契约 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let playerToken = '';
  const createdSlotIds: number[] = [];
  const createdOrderIds: number[] = [];
  const suffix = String(Date.now()).slice(-6);
  let slotSeq = 0;

  function futureSlot(overrides: { saleMode: string; soldSeats?: number }): Promise<number> {
    const start = new Date(Date.now() + 3 * 60 * 60 * 1000 + slotSeq * 10 * 60 * 1000);
    slotSeq += 1;
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    const deadline = formatLocal(new Date(Date.now() + 60 * 60 * 1000));
    return adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 90, 30, ?, 4, 8, 120000, 12000, 'RATE', 0.3000,
               'PUBLISHED', 1, ?, ?)`,
      [formatLocal(start), formatLocal(end), overrides.saleMode, deadline, overrides.soldSeats ?? 0],
    ).then((result) => {
      const slotId = Number((result as { insertId?: number }).insertId);
      createdSlotIds.push(slotId);
      return slotId;
    });
  }

  function createOrder(slotId: number, mode: 'GROUP' | 'PACKAGE', seats: number, key: string) {
    return request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .set('Idempotency-Key', key)
      .send({
        slotId: String(slotId),
        mode,
        seats,
        contactName: `S1测试${suffix}`,
        contactPhone: '13800000009',
        rulesAccepted: true,
      });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    const miniLogin = await request(app.getHttpServer())
      .post('/api/mini/auth/login')
      .send({ code: 'demo' })
      .expect(201);
    playerToken = miniLogin.body.data.accessToken;
  }, 60000);

  afterAll(async () => {
    for (const orderId of createdOrderIds) {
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

  it('包场场次：mode=PACKAGE 固定满员、金额取包场价、定金按包场价计算', async () => {
    const slotId = await futureSlot({ saleMode: 'PACKAGE' });
    const created = await createOrder(slotId, 'PACKAGE', 2, `s1-package-${suffix}`).expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);

    const detail = await request(app.getHttpServer())
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);

    const order = detail.body.data.order;
    expect(order.mode).toBe('PACKAGE');
    // 客户端传 2 人，服务端按包场满员落 8 人
    expect(order.seats).toBe(8);
    expect(order.totalAmount).toBe(120000);

    const theme = await db.queryOne<{ minDeposit: number }>(
      'SELECT min_deposit_per_person AS minDeposit FROM theme WHERE id = 1',
    );
    const expectedDeposit = Math.min(
      120000,
      Math.max(Math.ceil((120000 * 0.3) / 100) * 100, Number(theme?.minDeposit ?? 5000) * 8),
    );
    expect(order.depositAmount).toBe(expectedDeposit);
    expect(order.depositAmount).toBeLessThanOrEqual(order.totalAmount);
  }, 60000);

  it('模式不符：包场场次下拼场单被拒，拼场场次下包场单被拒', async () => {
    const packageSlotId = await futureSlot({ saleMode: 'PACKAGE' });
    const groupOnPackage = await createOrder(packageSlotId, 'GROUP', 2, `s1-group-on-package-${suffix}`).expect(422);
    expect(groupOnPackage.body.message).toContain('仅支持包场');

    const groupSlotId = await futureSlot({ saleMode: 'GROUP' });
    const packageOnGroup = await createOrder(groupSlotId, 'PACKAGE', 8, `s1-package-on-group-${suffix}`).expect(422);
    expect(packageOnGroup.body.message).toContain('仅支持拼场');
  }, 60000);

  it('包场场次已有拼场单时返回 409', async () => {
    const slotId = await futureSlot({ saleMode: 'PACKAGE', soldSeats: 2 });
    const conflict = await createOrder(slotId, 'PACKAGE', 8, `s1-package-sold-${suffix}`).expect(409);
    expect(conflict.body.message).toContain('已有拼场订单');
  }, 60000);

  it('玩家订单列表只下发布对外 7 态与退款子态文案，不含内部枚举', async () => {
    const list = await request(app.getHttpServer())
      .get('/api/orders')
      .query({ pageSize: '50' })
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);

    const external = ['TO_PAY', 'GROUPING', 'UPCOMING', 'ONGOING', 'FINISHED', 'MISSED', 'CLOSED'];
    const rows = list.body.data.list as Array<Record<string, unknown>>;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(external).toContain(String(row.status));
      expect(typeof row.statusText).toBe('string');
      expect(Object.prototype.hasOwnProperty.call(row, 'refundSubStatusText')).toBe(true);
    }
  }, 60000);
});
