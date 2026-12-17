import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

// 本组用例验证人工退款队列（与 D-3 店长单人审批一致），关闭自动退款 worker 避免竞态
process.env.REFUND_WORKER_ENABLED = 'false';

function formatLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function today(): string {
  return formatLocal(new Date()).slice(0, 10);
}

/**
 * B2.5 块① S2–S6 端到端契约：
 * C-01 收银台/代客开单/收款登记/改价审计 → C-02 对账口径 → C-03 退款队列
 * → C-04 玩家申请/撤回 → C-05 玩家改签。
 */
describe('B2.5 S2–S6 真实成交、对账、退款与改签 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let managerToken = '';
  let frontToken = '';
  let playerToken = '';
  const createdSlotIds: number[] = [];
  const createdOrderIds: number[] = [];
  const suffix = String(Date.now()).slice(-6);
  let slotSeq = 0;

  const http = () => request(app.getHttpServer());

  function futureSlot(overrides: {
    saleMode: 'PACKAGE' | 'GROUP' | 'MIXED';
    status?: string;
    packagePrice?: number;
    seatPrice?: number;
    soldSeats?: number;
  }): Promise<number> {
    const start = new Date(Date.now() + 8 * 60 * 60 * 1000 + slotSeq * 15 * 60 * 1000);
    slotSeq += 1;
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    return adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 90, 30, ?, 4, 8, ?, ?, 'RATE', 0.3000, ?, 1, ?, ?)`,
      [
        formatLocal(start),
        formatLocal(end),
        overrides.saleMode,
        overrides.packagePrice ?? 120000,
        overrides.seatPrice ?? 12000,
        overrides.status ?? 'PUBLISHED',
        formatLocal(new Date(Date.now() + 60 * 60 * 1000)),
        overrides.soldSeats ?? 0,
      ],
    ).then((result) => {
      const slotId = Number((result as { insertId?: number }).insertId);
      createdSlotIds.push(slotId);
      return slotId;
    });
  }

  function cashierOrder(
    slotId: number,
    input: Record<string, unknown> = {},
    token = managerToken,
    key?: string,
  ) {
    return http()
      .post('/api/store/cashier/orders')
      .set('Authorization', `Bearer ${token}`)
      .set(
        'Idempotency-Key',
        key ?? `e2e-${suffix}-${slotId}-${Math.random().toString(36).slice(2, 6)}`,
      )
      .send({
        slotId: String(slotId),
        mode: 'PACKAGE',
        seats: 8,
        contactName: `块①测试${suffix}`,
        contactPhone: '13800000009',
        collectMode: 'IMMEDIATE',
        payMethod: 'CASH',
        ...input,
      });
  }

  async function paidPackageOrder(slotId: number, amount = 120000): Promise<number> {
    const created = await cashierOrder(slotId, { paidAmount: amount }).expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);
    return orderId;
  }

  /** 玩家本人下单并完成 mock 支付：退款/改签接口以 user_id 强约束 */
  async function playerPackageOrder(slotId: number): Promise<{ orderId: number; paidAmount: number }> {
    const created = await http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .set('Idempotency-Key', `e2e-player-${suffix}-${slotId}-${Math.random().toString(36).slice(2, 6)}`)
      .send({
        slotId: String(slotId),
        mode: 'PACKAGE',
        seats: 8,
        contactName: `玩家测试${suffix}`,
        contactPhone: '13800000009',
        rulesAccepted: true,
      })
      .expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);

    await http()
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ orderId: String(orderId) })
      .expect(200);
    await http()
      .post('/api/payments/mock/settle')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ orderId: String(orderId) })
      .expect(200);

    const order = await db.queryOne<{ paidAmount: number; status: string }>(
      'SELECT paid_amount AS paidAmount, status FROM booking_order WHERE id = ?',
      [orderId],
    );
    expect(order?.status).toBe('CONFIRMED');
    return { orderId, paidAmount: Number(order?.paidAmount ?? 0) };
  }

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

  it('C-01 收银台：代客开单落 OFFLINE、现金收款、改价写审计', async () => {
    const slotId = await futureSlot({ saleMode: 'PACKAGE', packagePrice: 120000 });

    const slots = await http()
      .get('/api/store/cashier/slots')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const target = (slots.body.data.list as Array<Record<string, unknown>>).find(
      (item) => String(item.slotId) === String(slotId),
    );
    expect(target).toBeTruthy();
    expect(Number(target?.packagePrice)).toBe(120000);
    expect(Number(target?.remaining)).toBe(8);

    const created = await cashierOrder(slotId, {
      paidAmount: 100000,
      overrideAmount: 100000,
      overrideReason: '老客回访优惠',
    }).expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);
    expect(created.body.data.status).toBe('CONFIRMED');
    expect(created.body.data.paidAmount).toBe(100000);

    const order = await db.queryOne<Record<string, unknown>>(
      `SELECT channel, user_id AS userId, paid_amount AS paidAmount, total_amount AS totalAmount,
              status, refund_status AS refundStatus
         FROM booking_order WHERE id = ?`,
      [orderId],
    );
    expect(order?.channel).toBe('OFFLINE');
    expect(order?.userId).toBeNull();
    expect(Number(order?.paidAmount)).toBe(100000);
    expect(Number(order?.totalAmount)).toBe(120000);
    expect(order?.status).toBe('CONFIRMED');

    const payment = await db.queryOne<Record<string, unknown>>(
      `SELECT provider, amount, status, collected_by AS collectedBy
         FROM payment_record WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
      [orderId],
    );
    expect(payment?.provider).toBe('CASH');
    expect(Number(payment?.amount)).toBe(100000);
    expect(payment?.status).toBe('SUCCESS');
    expect(Number(payment?.collectedBy)).toBeGreaterThan(0);

    const audit = await db.queryOne<Record<string, unknown>>(
      `SELECT reason FROM audit_log
        WHERE object_type = 'booking_order' AND object_id = ? AND action = 'ORDER_PRICE_OVERRIDE'`,
      [orderId],
    );
    expect(audit?.reason).toBe('老客回访优惠');

    const payments = await http()
      .get(`/api/store/orders/${orderId}/payments`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(payments.body.data.list[0].provider).toBe('CASH');
    expect(payments.body.data.totalAmount).toBe(120000);
  }, 60000);

  it('C-01 权限与金额：前台不可改价、改价超范围、收款超额均 422', async () => {
    const slotA = await futureSlot({ saleMode: 'PACKAGE' });
    const noPermission = await cashierOrder(
      slotA,
      { paidAmount: 90000, overrideAmount: 90000, overrideReason: '前台想优惠' },
      frontToken,
    );
    expect(noPermission.status).toBe(403);
    expect(noPermission.body.code).toBe(40300);
    expect(noPermission.body.message).toContain('无权改价');

    const outOfRange = await cashierOrder(slotA, {
      paidAmount: 40000,
      overrideAmount: 40000,
      overrideReason: '低于五折测试',
    }).expect(422);
    expect(outOfRange.body.message).toContain('50%');

    const slotB = await futureSlot({ saleMode: 'PACKAGE' });
    const orderId = await paidPackageOrder(slotB);
    const overpay = await http()
      .post(`/api/store/orders/${orderId}/payments`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ payType: 'EXTRA', payMethod: 'CASH', amount: 100 });
    expect(overpay.status).toBe(422);
    expect(overpay.body.message).toContain('超过应收');
  }, 60000);

  it('C-01 幂等重放：全款/定金/补差同一 Key 只入账一次', async () => {
    // 全款单重放
    const fullSlot = await futureSlot({ saleMode: 'PACKAGE', packagePrice: 120000 });
    const fullKey = `idem-full-${suffix}`;
    const fullFirst = await cashierOrder(fullSlot, { paidAmount: 120000 }, managerToken, fullKey).expect(201);
    const fullOrderId = Number(fullFirst.body.data.orderId);
    createdOrderIds.push(fullOrderId);
    const fullReplay = await cashierOrder(fullSlot, { paidAmount: 120000 }, managerToken, fullKey).expect(201);
    expect(fullReplay.body.data.orderId).toBe(String(fullOrderId));
    expect(fullReplay.body.data.status).toBe(fullFirst.body.data.status);
    expect(fullReplay.body.data.paidAmount).toBe(120000);
    const fullPayments = await db.query<{ count: number }>(
      'SELECT COUNT(*) AS count FROM payment_record WHERE order_id = ?',
      [fullOrderId],
    );
    expect(Number(fullPayments[0]?.count)).toBe(1);
    const fullOrder = await db.queryOne<{ paidAmount: number }>(
      'SELECT paid_amount AS paidAmount FROM booking_order WHERE id = ?',
      [fullOrderId],
    );
    expect(Number(fullOrder?.paidAmount)).toBe(120000);

    // 定金单重放：不重复落 payment_record
    const depositSlot = await futureSlot({ saleMode: 'PACKAGE', packagePrice: 120000 });
    const depositKey = `idem-deposit-${suffix}`;
    const depositFirst = await cashierOrder(
      depositSlot,
      { paidAmount: 50000, payType: 'DEPOSIT' },
      managerToken,
      depositKey,
    ).expect(201);
    const depositOrderId = Number(depositFirst.body.data.orderId);
    createdOrderIds.push(depositOrderId);
    await cashierOrder(
      depositSlot,
      { paidAmount: 50000, payType: 'DEPOSIT' },
      managerToken,
      depositKey,
    ).expect(201);
    const depositPayments = await db.query<{ count: number }>(
      'SELECT COUNT(*) AS count FROM payment_record WHERE order_id = ?',
      [depositOrderId],
    );
    expect(Number(depositPayments[0]?.count)).toBe(1);
    const depositOrder = await db.queryOne<{ paidAmount: number }>(
      'SELECT paid_amount AS paidAmount FROM booking_order WHERE id = ?',
      [depositOrderId],
    );
    expect(Number(depositOrder?.paidAmount)).toBe(50000);

    // 补差重放：同 Key 同结果
    const extraKey = `idem-extra-${suffix}`;
    const extraFirst = await http()
      .post(`/api/store/orders/${depositOrderId}/payments`)
      .set('Authorization', `Bearer ${managerToken}`)
      .set('Idempotency-Key', extraKey)
      .send({ payType: 'EXTRA', payMethod: 'CASH', amount: 20000 })
      .expect(201);
    const extraReplay = await http()
      .post(`/api/store/orders/${depositOrderId}/payments`)
      .set('Authorization', `Bearer ${managerToken}`)
      .set('Idempotency-Key', extraKey)
      .send({ payType: 'EXTRA', payMethod: 'CASH', amount: 20000 })
      .expect(201);
    expect(extraReplay.body.data.paymentId).toBe(extraFirst.body.data.paymentId);
    expect(extraReplay.body.data.paidAmount).toBe(70000);
    const extraPayments = await db.query<{ count: number }>(
      'SELECT COUNT(*) AS count FROM payment_record WHERE order_id = ?',
      [depositOrderId],
    );
    expect(Number(extraPayments[0]?.count)).toBe(2);

    // 同 Key 不同请求体：42200，不得复用首次结果
    const conflict = await cashierOrder(
      depositSlot,
      { paidAmount: 60000 },
      managerToken,
      depositKey,
    );
    expect(conflict.status).toBe(422);
    expect(conflict.body.code).toBe(42200);
  }, 60000);

  it('C-02 对账：订单实收与流水实收一致，差异清单为空；流水含现金收款', async () => {
    const slotId = await futureSlot({ saleMode: 'PACKAGE', packagePrice: 90000 });
    const orderId = await paidPackageOrder(slotId, 90000);
    const order = await db.queryOne<{ orderNo: string }>(
      'SELECT order_no AS orderNo FROM booking_order WHERE id = ?',
      [orderId],
    );

    const recon = await http()
      .get('/api/store/finance/reconciliation')
      .query({ shopId: '1', from: today(), to: today() })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(recon.body.data.summary.flowNet).toBeGreaterThanOrEqual(90000);
    expect(recon.body.data.note).toContain('流水实收');

    const diff = await http()
      .get('/api/store/finance/reconciliation/orders')
      .query({ shopId: '1', date: today(), pageSize: '100' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const ours = (diff.body.data.list as Array<Record<string, unknown>>).find(
      (row) => row.orderNo === order?.orderNo,
    );
    expect(ours).toBeUndefined();

    const tx = await http()
      .get('/api/store/finance/transactions')
      .query({ shopId: '1', from: today(), to: today(), type: 'PAY', payMethod: 'CASH', pageSize: '100' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const rows = tx.body.data.list as Array<Record<string, unknown>>;
    expect(rows.some((row) => row.orderNo === order?.orderNo && row.method === 'CASH')).toBe(true);

    const repair = await http()
      .post(`/api/store/finance/reconciliation/orders/${orderId}/repair`)
      .set('Authorization', `Bearer ${playerToken}`);
    expect([401, 403]).toContain(repair.status);
  }, 60000);

  it('C-03 退款队列：申请 → 批准 → 线下登记 → 订单 REFUNDED 且名额回退', async () => {
    const slotId = await futureSlot({ saleMode: 'PACKAGE' });
    const { orderId, paidAmount } = await playerPackageOrder(slotId);

    const requested = await http()
      .post(`/api/orders/${orderId}/refund-request`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ reasonCode: 'NO_TIME' })
      .expect(201);
    expect(requested.body.data.status).toBe('REQUESTED');

    const playerDetail = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(playerDetail.body.data.order.status).toBe('UPCOMING');
    expect(playerDetail.body.data.order.refundSubStatus).toBe('REQUESTED');
    expect(playerDetail.body.data.refunds[0].status).toBe('REQUESTED');
    expect(playerDetail.body.data.refunds[0].statusText).toBe('申请已提交，等待门店确认');

    const queue = await http()
      .get('/api/store/refunds')
      .query({ shopId: '1', queue: 'REQUESTED', pageSize: '100' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const queueRow = (queue.body.data.list as Array<Record<string, unknown>>).find(
      (row) => String(row.orderId) === String(orderId),
    );
    expect(queueRow).toBeTruthy();
    expect(queueRow?.requestSource).toBe('PLAYER');
    expect(queue.body.data.meta.modeText).toBe('当前为人工退款模式');
    const refundId = String(queueRow?.refundId);

    const approved = await http()
      .post(`/api/store/refunds/${refundId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '同意全额退' })
      .expect(201);
    expect(approved.body.data.refund.status).toBe('PENDING');

    const manual = await http()
      .post(`/api/store/refunds/${refundId}/offline-settle`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ amount: paidAmount, payMethod: 'CASH', note: '现金退回', voucherNo: `V${suffix}` })
      .expect(201);
    expect(manual.body.data.refund.status).toBe('SUCCESS');

    const order = await db.queryOne<Record<string, unknown>>(
      `SELECT status, refund_status AS refundStatus, refunded_amount AS refundedAmount
         FROM booking_order WHERE id = ?`,
      [orderId],
    );
    expect(order?.status).toBe('REFUNDED');
    expect(order?.refundStatus).toBe('SUCCESS');
    expect(Number(order?.refundedAmount)).toBe(paidAmount);

    const slot = await db.queryOne<{ soldSeats: number }>(
      'SELECT sold_seats AS soldSeats FROM slot WHERE id = ?',
      [slotId],
    );
    expect(Number(slot?.soldSeats)).toBe(0);

    const ticket = await http()
      .post(`/api/store/refunds/${refundId}/ticket`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    const again = await http()
      .post(`/api/store/refunds/${refundId}/ticket`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    expect(again.body.data.duplicated).toBe(true);
    expect(again.body.data.ticketNo).toBe(ticket.body.data.ticketNo);
  }, 60000);

  it('C-03 驳回：退款单 REJECTED，订单回到可到场且汇总状态清空', async () => {
    const slotId = await futureSlot({ saleMode: 'PACKAGE' });
    const { orderId } = await playerPackageOrder(slotId);

    await http()
      .post(`/api/orders/${orderId}/refund-request`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ reasonCode: 'CHANGE_PLAN' })
      .expect(201);

    const queue = await http()
      .get('/api/store/refunds')
      .query({ shopId: '1', queue: 'REQUESTED', pageSize: '100' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const row = (queue.body.data.list as Array<Record<string, unknown>>).find(
      (item) => String(item.orderId) === String(orderId),
    );
    const refundId = String(row?.refundId);

    const rejected = await http()
      .post(`/api/store/refunds/${refundId}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: '距开场不足 4 小时，可改签或到店协商' })
      .expect(201);
    expect(rejected.body.data.refund.status).toBe('REJECTED');

    const order = await db.queryOne<Record<string, unknown>>(
      'SELECT status, refund_status AS refundStatus FROM booking_order WHERE id = ?',
      [orderId],
    );
    expect(order?.status).toBe('CONFIRMED');
    expect(order?.refundStatus).toBe('NONE');

    const detail = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(detail.body.data.order.refundSubStatus).toBe('REJECTED');
    expect(detail.body.data.refunds[0].statusText).toBe('申请未通过');
  }, 60000);

  it('C-03 重试：FAILED 退款单重试后回到 PENDING，retry_count 逐次递增', async () => {
    const slotId = await futureSlot({ saleMode: 'PACKAGE' });
    const { orderId } = await playerPackageOrder(slotId);

    await http()
      .post(`/api/orders/${orderId}/refund-request`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ reasonCode: 'NO_TIME' })
      .expect(201);

    const queue = await http()
      .get('/api/store/refunds')
      .query({ shopId: '1', queue: 'REQUESTED', pageSize: '100' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const row = (queue.body.data.list as Array<Record<string, unknown>>).find(
      (item) => String(item.orderId) === String(orderId),
    );
    const refundId = String(row?.refundId);

    await http()
      .post(`/api/store/refunds/${refundId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '同意退款' })
      .expect(201);

    // 自动退款通道失败由 worker 落 FAILED，此处直接构造失败态验证重试计数
    await adminExecute(
      `UPDATE refund_record SET status = 'FAILED', fail_reason = '渠道超时', retry_count = 0 WHERE id = ?`,
      [refundId],
    );

    const retried = await http()
      .post(`/api/store/refunds/${refundId}/retry`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    expect(retried.body.data.refund.status).toBe('PENDING');
    expect(retried.body.data.refund.retryCount).toBe(1);
    expect(retried.body.data.refund.failReason).toBeNull();

    // 再次失败后重试，计数继续递增而不是原地不动
    await adminExecute(
      `UPDATE refund_record SET status = 'FAILED', fail_reason = '渠道超时' WHERE id = ?`,
      [refundId],
    );
    const second = await http()
      .post(`/api/store/refunds/${refundId}/retry`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    expect(second.body.data.refund.status).toBe('PENDING');
    expect(second.body.data.refund.retryCount).toBe(2);
  }, 60000);

  it('C-03 线下登记：FINANCE 可登记，FRONT_DESK 无权', async () => {
    const phone = `137${suffix}00`;
    const inserted = await adminExecute(
      `INSERT INTO user_account (phone, nickname, account_type) VALUES (?, '财务小钱', 'STAFF')`,
      [phone],
    );
    const financeUserId = Number((inserted as { insertId?: number }).insertId);
    await adminExecute(
      `INSERT INTO shop_member (shop_id, user_id, role_code) VALUES (1, ?, 'FINANCE')`,
      [financeUserId],
    );

    try {
      const finance = await http()
        .post('/api/auth/login')
        .send({ phone, code: '123456' })
        .expect(200);
      const financeToken = finance.body.data.accessToken as string;

      const slotId = await futureSlot({ saleMode: 'PACKAGE' });
      const { orderId, paidAmount } = await playerPackageOrder(slotId);

      await http()
        .post(`/api/orders/${orderId}/refund-request`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({ reasonCode: 'NO_TIME' })
        .expect(201);

      const queue = await http()
        .get('/api/store/refunds')
        .query({ shopId: '1', queue: 'REQUESTED', pageSize: '100' })
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const row = (queue.body.data.list as Array<Record<string, unknown>>).find(
        (item) => String(item.orderId) === String(orderId),
      );
      const refundId = String(row?.refundId);

      await http()
        .post(`/api/store/refunds/${refundId}/approve`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ note: '同意退款' })
        .expect(201);

      const forbidden = await http()
        .post(`/api/store/refunds/${refundId}/offline-settle`)
        .set('Authorization', `Bearer ${frontToken}`)
        .send({ amount: paidAmount, payMethod: 'CASH', note: '前台尝试登记' });
      expect(forbidden.status).toBe(403);

      const settled = await http()
        .post(`/api/store/refunds/${refundId}/offline-settle`)
        .set('Authorization', `Bearer ${financeToken}`)
        .send({ amount: paidAmount, payMethod: 'CASH', note: '财务现金退回' })
        .expect(201);
      expect(settled.body.data.refund.status).toBe('SUCCESS');
    } finally {
      await adminExecute('DELETE FROM shop_member WHERE user_id = ?', [financeUserId]).catch(() => undefined);
      await adminExecute('DELETE FROM user_account WHERE id = ?', [financeUserId]).catch(() => undefined);
    }
  }, 60000);

  it('C-04 玩家取消：待到场取消生成 REQUESTED，撤回后订单恢复', async () => {
    const slotId = await futureSlot({ saleMode: 'PACKAGE' });
    const { orderId } = await playerPackageOrder(slotId);

    await http()
      .post(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ reason: '临时有事' })
      .expect(201);

    const afterCancel = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(afterCancel.body.data.order.status).toBe('UPCOMING');
    expect(afterCancel.body.data.order.refundSubStatus).toBe('REQUESTED');

    const progress = await http()
      .get(`/api/orders/${orderId}/refund`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(progress.body.data.status).toBe('REQUESTED');
    expect(progress.body.data.statusText).toBe('申请已提交，等待门店确认');

    await http()
      .post(`/api/orders/${orderId}/refund-request/cancel`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(201);

    const afterWithdraw = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(afterWithdraw.body.data.order.status).toBe('UPCOMING');
    expect(afterWithdraw.body.data.order.refundSubStatus).toBe('NONE');
    expect(afterWithdraw.body.data.order.canRequestRefund).toBe(false);

    // 规格 C-04 风险项：撤回后不可再次申请
    const reapply = await http()
      .post(`/api/orders/${orderId}/refund-request`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ reasonCode: 'NO_TIME' });
    expect(reapply.status).toBe(422);
    expect(reapply.body.message).toContain('不可再次提交');
  }, 60000);

  it('C-05 玩家改签：候选/预览/降差走审批，改签后订单号与核销码不变', async () => {
    const sourceSlot = await futureSlot({ saleMode: 'PACKAGE', packagePrice: 120000 });
    const targetSlot = await futureSlot({
      saleMode: 'PACKAGE',
      packagePrice: 100000,
      status: 'CONFIRMED',
    });
    const { orderId } = await playerPackageOrder(sourceSlot);
    const before = await db.queryOne<Record<string, unknown>>(
      'SELECT order_no AS orderNo FROM booking_order WHERE id = ?',
      [orderId],
    );

    const candidates = await http()
      .get(`/api/orders/${orderId}/reschedule-candidates`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const target = (candidates.body.data.list as Array<Record<string, unknown>>).find(
      (item) => String(item.slotId) === String(targetSlot),
    );
    expect(target).toBeTruthy();

    const quote = await http()
      .get(`/api/orders/${orderId}/reschedule-quote`)
      .query({ targetSlotId: String(targetSlot) })
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(quote.body.data.diff).toBe(-20000);
    expect(quote.body.data.diffType).toBe('REFUND');
    expect(quote.body.data.notice).toContain('原路退回');

    const rescheduled = await http()
      .post(`/api/orders/${orderId}/reschedule`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ targetSlotId: String(targetSlot), reason: '玩家自助改签' })
      .expect(201);
    expect(rescheduled.body.data.reschedule.direction).toBe('REFUND');

    const after = await db.queryOne<Record<string, unknown>>(
      `SELECT order_no AS orderNo, slot_id AS slotId,
              reschedule_count AS rescheduleCount, status, refund_status AS refundStatus
         FROM booking_order WHERE id = ?`,
      [orderId],
    );
    expect(after?.orderNo).toBe(before?.orderNo);
    expect(Number(after?.slotId)).toBe(targetSlot);
    expect(Number(after?.rescheduleCount)).toBe(1);
    expect(after?.status).toBe('CONFIRMED');
    expect(after?.refundStatus).toBe('PENDING');

    const refund = await db.queryOne<Record<string, unknown>>(
      `SELECT status, request_source AS requestSource, amount
         FROM refund_record WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
      [orderId],
    );
    expect(refund?.status).toBe('REQUESTED');
    expect(refund?.requestSource).toBe('PLAYER');
    expect(Number(refund?.amount)).toBe(20000);

    const second = await http()
      .post(`/api/orders/${orderId}/reschedule`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ targetSlotId: String(targetSlot) });
    expect(second.status).toBe(422);
    expect(second.body.message).toContain('仅可改签 1 次');
  }, 60000);

  it('C-05 限制：未支付订单玩家不可改签', async () => {
    const slotId = await futureSlot({ saleMode: 'PACKAGE' });
    const created = await http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .set('Idempotency-Key', `e2e-player-${suffix}-${slotId}`)
      .send({
        slotId: String(slotId),
        mode: 'PACKAGE',
        seats: 8,
        contactName: `玩家测试${suffix}`,
        contactPhone: '13800000009',
        rulesAccepted: true,
      })
      .expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);

    const candidates = await http()
      .get(`/api/orders/${orderId}/reschedule-candidates`)
      .set('Authorization', `Bearer ${playerToken}`);
    expect(candidates.status).toBe(422);
    expect(candidates.body.message).toContain('仅待到场订单可改签');
  }, 60000);
});
