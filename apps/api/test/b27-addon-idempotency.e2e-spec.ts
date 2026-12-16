import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { adminExecute } from './support/admin-db';

function formatLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * B2.7-1 返修验收（基于 c2ef5b3 验收意见）：
 * 1. 加购开单真幂等：同 Key 同体重放首次结果、异体 422、并发 409；
 * 2. 容量与加购应收在订单事务内释放：取消（未付/已付）、退款、改期，
 *    不依赖打开加购面板，且兜底扫描不重复释放；
 * 3. 同 SKU 重复加购时押金按新数量重算。
 */
describe('B2.7-1 幂等与释放 (e2e)', () => {
  let app: INestApplication;
  let managerToken = '';
  let frontDeskToken = '';

  const slotIds: number[] = [];
  const orderIds: number[] = [];
  const idemKeys: string[] = [];

  const RENTAL_SKU = 4; // 主题服装租赁：押金 20000、每场容量 6、不占资源位
  const MAKEUP_SKU = 1; // 精妆：每场容量 2
  const PHOTO_SKU = 3; // 开场跟拍：每场容量 3

  const http = () => request(app.getHttpServer());

  async function makeSlot(options: { confirmed?: boolean; seatPrice?: number } = {}): Promise<number> {
    const start = new Date(Date.now() + (48 + slotIds.length) * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 120 * 60 * 1000);
    const deadline = formatLocal(new Date(Date.now() + 24 * 60 * 60 * 1000));
    const result = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 120, 30, 'GROUP', 2, 8, 120000, ?, 'RATE', 0.3000,
               ?, 1, ?, ?)`,
      [
        formatLocal(start),
        formatLocal(end),
        options.seatPrice ?? 12000,
        options.confirmed ? 'CONFIRMED' : 'PUBLISHED',
        deadline,
        options.confirmed ? 1 : 0,
      ],
    )) as { insertId?: number };
    slotIds.push(Number(result.insertId));
    return Number(result.insertId);
  }

  async function makeOrder(
    slotId: number,
    options: { status?: string; paid?: number; total?: number } = {},
  ): Promise<number> {
    const total = options.total ?? 24000;
    const result = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, mode, seats, contact_name,
         contact_phone, total_amount, deposit_amount, paid_amount, status, channel, paid_at)
       VALUES (?, 1, ?, NULL, 'GROUP', 2, 'B2.7幂等测试', '13800000033', ?, 7200, ?, ?, 'OFFLINE', ?)`,
      [
        `AI${String(Date.now()).slice(-8)}${Math.floor(Math.random() * 1000)}`,
        slotId,
        total,
        options.paid ?? 0,
        options.status ?? 'CONFIRMED',
        options.paid ? formatLocal(new Date()) : null,
      ],
    )) as { insertId?: number };
    orderIds.push(Number(result.insertId));
    return Number(result.insertId);
  }

  function addAddon(
    orderId: number,
    skuId: number,
    qty: number,
    key: string,
    collectMode: 'LATER' | 'IMMEDIATE' = 'LATER',
  ) {
    idemKeys.push(key);
    return http()
      .post(`/api/store/cashier/orders/${orderId}/addons`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .set('Idempotency-Key', key)
      .send({ skuId: String(skuId), qty, collectMode, payMethod: collectMode === 'IMMEDIATE' ? 'CASH' : undefined });
  }

  async function soldOf(slotId: number, skuId: number): Promise<number> {
    const rows = (await adminExecute(
      'SELECT sold FROM addon_slot_capacity WHERE slot_id = ? AND sku_id = ?',
      [slotId, skuId],
    )) as Array<{ sold: number }>;
    return Number(rows[0]?.sold ?? 0);
  }

  async function addonRow(orderId: number, skuId: number) {
    const rows = (await adminExecute(
      `SELECT id, qty, amount, deposit_amount AS depositAmount, paid_amount AS paidAmount,
              refunded_amount AS refundedAmount, slot_id AS slotId,
              status, active_flag AS activeFlag, cancel_reason AS cancelReason
         FROM order_addon WHERE order_id = ? AND sku_id = ? ORDER BY id DESC LIMIT 1`,
      [orderId, skuId],
    )) as Array<Record<string, unknown>>;
    return rows[0];
  }


  function payAddon(
    orderId: number,
    addonId: number,
    body: { amount: number; payMethod?: string; collectedNote?: string },
    key: string,
  ) {
    idemKeys.push(key);
    return http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${addonId}/payments`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .set('Idempotency-Key', key)
      .send({ payMethod: 'CASH', collectedNote: '加购收款幂等验收', ...body });
  }

  async function paymentCount(orderId: number): Promise<number> {
    const rows = (await adminExecute(
      'SELECT COUNT(*) AS cnt FROM payment_record WHERE order_id = ?',
      [orderId],
    )) as Array<{ cnt: number }>;
    return Number(rows[0].cnt);
  }

  async function addonPaymentCount(orderId: number): Promise<number> {
    const rows = (await adminExecute(
      'SELECT COUNT(*) AS cnt FROM addon_payment WHERE order_id = ?',
      [orderId],
    )) as Array<{ cnt: number }>;
    return Number(rows[0].cnt);
  }

  async function orderAmounts(orderId: number) {
    const rows = (await adminExecute(
      `SELECT addon_amount AS addonAmount, paid_amount AS paidAmount, status
         FROM booking_order WHERE id = ?`,
      [orderId],
    )) as Array<{ addonAmount: number; paidAmount: number; status: string }>;
    return rows[0];
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const manager = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);
    managerToken = manager.body.data.accessToken;

    const frontDesk = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000002', code: '123456' })
      .expect(200);
    frontDeskToken = frontDesk.body.data.accessToken;
  }, 60000);

  afterAll(async () => {
    for (const orderId of orderIds) {
      await adminExecute('DELETE FROM addon_payment WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM order_addon WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM payment_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM refund_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]).catch(() => undefined);
    }
    for (const slotId of slotIds) {
      await adminExecute('DELETE FROM addon_slot_capacity WHERE slot_id = ?', [slotId]).catch(() => undefined);
      await adminExecute('DELETE FROM addon_resource_capacity WHERE slot_id = ?', [slotId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]).catch(() => undefined);
    }
    for (const key of idemKeys) {
      await adminExecute('DELETE FROM idempotency_record WHERE idempotency_key = ?', [key]).catch(
        () => undefined,
      );
    }
    if (app) {
      await app.close();
    }
  });

  it('同 Key 同请求体：连点两次只成交一次，第二次回放首次结果', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId);
    const key = `idem-replay-${Date.now()}`;

    const first = await addAddon(orderId, RENTAL_SKU, 1, key).expect(201);
    const second = await addAddon(orderId, RENTAL_SKU, 1, key).expect(201);

    const firstAddon = (first.body.data.addons as Array<{ skuId: string; qty: number; id: string }>).find(
      (item) => item.skuId === String(RENTAL_SKU),
    );
    const replayAddon = (second.body.data.addons as Array<{ skuId: string; qty: number; id: string }>).find(
      (item) => item.skuId === String(RENTAL_SKU),
    );
    expect(replayAddon?.id).toBe(firstAddon?.id);
    expect(replayAddon?.qty).toBe(1);

    expect(await soldOf(slotId, RENTAL_SKU)).toBe(1);
    const row = await addonRow(orderId, RENTAL_SKU);
    expect(Number(row.qty)).toBe(1);
    expect(Number(row.amount)).toBe(8800);

    const audit = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM audit_log WHERE action = 'ADDON_CREATE' AND object_id = ?`,
      [Number(firstAddon?.id)],
    )) as Array<{ cnt: number }>;
    expect(Number(audit[0].cnt)).toBe(1);

    const record = (await adminExecute(
      'SELECT status, resource_type AS resourceType FROM idempotency_record WHERE idempotency_key = ?',
      [key],
    )) as Array<{ status: string; resourceType: string }>;
    expect(record[0].status).toBe('SUCCESS');
    expect(record[0].resourceType).toBe('order_addon');
  }, 60000);

  it('同 Key 不同请求体：422，不产生第二次写入', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId);
    const key = `idem-conflict-${Date.now()}`;

    await addAddon(orderId, RENTAL_SKU, 1, key).expect(201);
    const conflict = await addAddon(orderId, RENTAL_SKU, 2, key).expect(422);
    expect(conflict.body.message).toContain('不同请求');

    expect(await soldOf(slotId, RENTAL_SKU)).toBe(1);
    const row = await addonRow(orderId, RENTAL_SKU);
    expect(Number(row.qty)).toBe(1);
  }, 60000);

  it('同 Key 并发：只成交一单，其余 409', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId);
    const key = `idem-race-${Date.now()}`;

    const attempts = await Promise.all(
      Array.from({ length: 5 }, () =>
        addAddon(orderId, RENTAL_SKU, 1, key)
          .then((response) => Number(response.status))
          .catch((error) => Number(error?.status ?? 0)),
      ),
    );
    expect(attempts.filter((status) => status === 201)).toHaveLength(1);
    expect(attempts.filter((status) => status === 409)).toHaveLength(4);

    expect(await soldOf(slotId, RENTAL_SKU)).toBe(1);
    const row = await addonRow(orderId, RENTAL_SKU);
    expect(Number(row.qty)).toBe(1);
  }, 60000);

  it('同 SKU 重复加购：押金按新的数量重算', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId);

    await addAddon(orderId, RENTAL_SKU, 1, `deposit-a-${Date.now()}`).expect(201);
    let row = await addonRow(orderId, RENTAL_SKU);
    expect(Number(row.qty)).toBe(1);
    expect(Number(row.depositAmount)).toBe(20000);

    await addAddon(orderId, RENTAL_SKU, 2, `deposit-b-${Date.now()}`).expect(201);
    row = await addonRow(orderId, RENTAL_SKU);
    expect(Number(row.qty)).toBe(3);
    expect(Number(row.amount)).toBe(26400);
    expect(Number(row.depositAmount)).toBe(60000);

    const amounts = await orderAmounts(orderId);
    expect(Number(amounts.addonAmount)).toBe(26400);
  }, 60000);

  it('取消未支付订单：同一事务内释放容量并冲减加购应收（不打开加购面板）', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId, { paid: 0 });

    await addAddon(orderId, MAKEUP_SKU, 2, `cancel-req-${Date.now()}`).expect(201);
    expect(await soldOf(slotId, MAKEUP_SKU)).toBe(2);
    expect(Number((await orderAmounts(orderId)).addonAmount)).toBe(11600);

    await http()
      .post(`/api/store/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'B2.7 取消释放验收' })
      .expect(201);

    // 关键断言：不经过加购面板，容量与应收必须已释放
    expect(await soldOf(slotId, MAKEUP_SKU)).toBe(0);
    const amounts = await orderAmounts(orderId);
    expect(amounts.status).toBe('CANCELLED');
    expect(Number(amounts.addonAmount)).toBe(0);
    const row = await addonRow(orderId, MAKEUP_SKU);
    expect(String(row.status)).toBe('CANCELLED');
    expect(row.activeFlag).toBeNull();
    expect(String(row.cancelReason)).toContain('取消');
  }, 60000);

  it('已支付订单取消（进入退款中）：同样释放容量，已收款不冲应收', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId, { paid: 24000 });

    const added = await addAddon(orderId, PHOTO_SKU, 1, `paid-cancel-${Date.now()}`, 'IMMEDIATE').expect(201);
    const addonId = Number(
      (added.body.data.addons as Array<{ skuId: string; id: string }>).find(
        (item) => item.skuId === String(PHOTO_SKU),
      )?.id,
    );
    expect(await soldOf(slotId, PHOTO_SKU)).toBe(1);

    const cancelled = await http()
      .post(`/api/store/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: '已支付取消验收' })
      .expect(201);
    expect(cancelled.body.data.order.status).toBe('REFUNDING');

    expect(await soldOf(slotId, PHOTO_SKU)).toBe(0);
    const row = await addonRow(orderId, PHOTO_SKU);
    expect(String(row.status)).toBe('CANCELLED');
    expect(Number(row.paidAmount)).toBe(19900);
    // 已收款的加购金额保留在应收里（应收=实收），分项退款冲减留 B2.7-2
    expect(Number((await orderAmounts(orderId)).addonAmount)).toBe(19900);

    const capacity = (await adminExecute(
      'SELECT sold FROM addon_resource_capacity WHERE slot_id = ? AND resource_type = ?',
      [slotId, 'PHOTOGRAPHER'],
    )) as Array<{ sold: number }>;
    expect(Number(capacity[0]?.sold ?? 0)).toBe(0);
    expect(addonId).toBeGreaterThan(0);
  }, 60000);

  it('门店退款：退款事务内释放加购容量', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId, { paid: 24000, total: 24000 });

    await addAddon(orderId, PHOTO_SKU, 1, `refund-req-${Date.now()}`, 'IMMEDIATE').expect(201);
    expect(await soldOf(slotId, PHOTO_SKU)).toBe(1);

    await http()
      .post(`/api/store/orders/${orderId}/refund`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ amount: 43900, reason: 'B2.7 退款释放验收' })
      .expect(201);

    expect(await soldOf(slotId, PHOTO_SKU)).toBe(0);
    const row = await addonRow(orderId, PHOTO_SKU);
    // B2.7-2：整单退按分项执行，已收款的跟拍项随票款一起退成功
    expect(String(row.status)).toBe('REFUNDED');
    expect(Number(row.refundedAmount)).toBe(19900);
    expect(String((await orderAmounts(orderId)).status)).toBe('REFUNDED');
  }, 60000);

  it('订单改期：加购项迁移到新场次并释放原场次容量', async () => {
    const sourceSlot = await makeSlot({ confirmed: true, seatPrice: 12000 });
    const targetSlot = await makeSlot({ confirmed: true, seatPrice: 12000 });
    const orderId = await makeOrder(sourceSlot, { paid: 24000, total: 24000 });

    await addAddon(orderId, MAKEUP_SKU, 1, `reschedule-req-${Date.now()}`).expect(201);
    expect(await soldOf(sourceSlot, MAKEUP_SKU)).toBe(1);

    await http()
      .post(`/api/store/orders/${orderId}/reschedule`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetSlotId: String(targetSlot), reason: 'B2.7 改期释放验收' })
      .expect(201);

    expect(await soldOf(sourceSlot, MAKEUP_SKU)).toBe(0);
    const row = await addonRow(orderId, MAKEUP_SKU);
    // B2.7-2：新场次有余量时自动迁移，不取消、不产生退款单
    expect(String(row.status)).toBe('PENDING');
    expect(Number(row.slotId)).toBe(targetSlot);
    expect(Number(row.activeFlag)).toBe(1);
    expect(await soldOf(targetSlot, MAKEUP_SKU)).toBe(1);

    // 兜底扫描不重复释放：再打开加购面板，容量仍为 0 而不是负数
    await http()
      .get(`/api/store/cashier/orders/${orderId}/addons`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .expect(200);
    expect(await soldOf(sourceSlot, MAKEUP_SKU)).toBe(0);
  }, 60000);

  it('兜底扫描不重复释放：面板反复打开，容量与应收保持稳定', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId, { paid: 0 });
    await addAddon(orderId, MAKEUP_SKU, 1, `sweep-req-${Date.now()}`).expect(201);

    await http()
      .post(`/api/store/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: '兜底扫描验收' })
      .expect(201);

    for (let i = 0; i < 3; i += 1) {
      await http()
        .get(`/api/store/cashier/orders/${orderId}/addons`)
        .set('Authorization', `Bearer ${frontDeskToken}`)
        .expect(200);
    }
    expect(await soldOf(slotId, MAKEUP_SKU)).toBe(0);
    expect(Number((await orderAmounts(orderId)).addonAmount)).toBe(0);
  }, 60000);
  it('加购收款同 Key 同体：连点两次只入账一次，流水与金额不重复', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId, { paid: 0 });
    const added = await addAddon(orderId, MAKEUP_SKU, 1, `pay-replay-add-${Date.now()}`).expect(201);
    const addonId = Number(
      (added.body.data.addons as Array<{ skuId: string; id: string }>).find(
        (item) => item.skuId === String(MAKEUP_SKU),
      )?.id,
    );
    const key = `idem-pay-replay-${Date.now()}`;

    const first = await payAddon(orderId, addonId, { amount: 5800 }, key).expect(201);
    const second = await payAddon(orderId, addonId, { amount: 5800 }, key).expect(201);

    expect(await paymentCount(orderId)).toBe(1);
    expect(await addonPaymentCount(orderId)).toBe(1);
    const firstAddon = (first.body.data.addons as Array<{ id: string; paidAmount: number }>).find(
      (item) => item.id === String(addonId),
    );
    const replayAddon = (second.body.data.addons as Array<{ id: string; paidAmount: number }>).find(
      (item) => item.id === String(addonId),
    );
    expect(firstAddon?.paidAmount).toBe(5800);
    expect(replayAddon?.paidAmount).toBe(5800);

    const row = await addonRow(orderId, MAKEUP_SKU);
    expect(Number(row.paidAmount)).toBe(5800);
    expect(String(row.status)).toBe('PAID');
    expect(Number((await orderAmounts(orderId)).paidAmount)).toBe(5800);

    const record = (await adminExecute(
      'SELECT status FROM idempotency_record WHERE idempotency_key = ?',
      [key],
    )) as Array<{ status: string }>;
    expect(record[0].status).toBe('SUCCESS');
  }, 60000);

  it('加购收款同 Key 并发：只入账一次，其余 409', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId, { paid: 0 });
    const added = await addAddon(orderId, RENTAL_SKU, 1, `pay-race-add-${Date.now()}`).expect(201);
    const addonId = Number(
      (added.body.data.addons as Array<{ skuId: string; id: string }>).find(
        (item) => item.skuId === String(RENTAL_SKU),
      )?.id,
    );
    const key = `idem-pay-race-${Date.now()}`;

    const attempts = await Promise.all(
      Array.from({ length: 5 }, () =>
        payAddon(orderId, addonId, { amount: 8800 }, key)
          .then((response) => Number(response.status))
          .catch((error) => Number(error?.status ?? 0)),
      ),
    );
    expect(attempts.filter((status) => status === 201)).toHaveLength(1);
    expect(attempts.filter((status) => status === 409)).toHaveLength(4);

    expect(await paymentCount(orderId)).toBe(1);
    expect(await addonPaymentCount(orderId)).toBe(1);
    const row = await addonRow(orderId, RENTAL_SKU);
    expect(Number(row.paidAmount)).toBe(8800);
    expect(Number((await orderAmounts(orderId)).paidAmount)).toBe(8800);
  }, 60000);

  it('加购收款同 Key 异体：422；首次失败可同 Key 重试但不重复入账', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId, { paid: 0 });
    const added = await addAddon(orderId, MAKEUP_SKU, 1, `pay-conflict-add-${Date.now()}`).expect(201);
    const addonId = Number(
      (added.body.data.addons as Array<{ skuId: string; id: string }>).find(
        (item) => item.skuId === String(MAKEUP_SKU),
      )?.id,
    );

    // 首次失败：金额超过应收 → 422，记录为 FAILED
    const failKey = `idem-pay-fail-${Date.now()}`;
    const failed = await payAddon(orderId, addonId, { amount: 99999 }, failKey).expect(422);
    expect(failed.body.message).toContain('超过');
    const failedRecord = (await adminExecute(
      'SELECT status FROM idempotency_record WHERE idempotency_key = ?',
      [failKey],
    )) as Array<{ status: string }>;
    expect(failedRecord[0].status).toBe('FAILED');
    expect(await paymentCount(orderId)).toBe(0);

    // 同 Key 同体重试：允许再次进入业务校验（仍是业务 422），不是 409/回放
    const retried = await payAddon(orderId, addonId, { amount: 99999 }, failKey).expect(422);
    expect(retried.body.message).toContain('超过');

    // 成功后同 Key 换金额 → 422 不同请求
    const okKey = `idem-pay-ok-${Date.now()}`;
    await payAddon(orderId, addonId, { amount: 5800 }, okKey).expect(201);
    const conflict = await payAddon(orderId, addonId, { amount: 3000 }, okKey).expect(422);
    expect(conflict.body.message).toContain('不同请求');

    expect(await paymentCount(orderId)).toBe(1);
    const row = await addonRow(orderId, MAKEUP_SKU);
    expect(Number(row.paidAmount)).toBe(5800);
  }, 60000);

  it('收银台票款收款幂等未回退：同 Key 连点只入账一次', async () => {
    const slotId = await makeSlot();
    const orderId = await makeOrder(slotId, { paid: 0, total: 24000 });
    const key = `idem-ticket-pay-${Date.now()}`;
    idemKeys.push(key);

    for (let i = 0; i < 2; i += 1) {
      await http()
        .post(`/api/store/orders/${orderId}/payments`)
        .set('Authorization', `Bearer ${frontDeskToken}`)
        .set('Idempotency-Key', key)
        .send({ payType: 'FULL', payMethod: 'CASH', amount: 24000 })
        .expect(201);
    }

    expect(await paymentCount(orderId)).toBe(1);
    const amounts = await orderAmounts(orderId);
    expect(Number(amounts.paidAmount)).toBe(24000);
  }, 60000);
});
