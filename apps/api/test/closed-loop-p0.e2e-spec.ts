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
 * 市场复测 P0 回归（拼场锁场 / 金额口径 / 分享归因）：
 * 1. 拼场首单后 slot.status=PUBLISHED→LOCKED，但截止前且有余位时仍可加入，
 *    公开选场 orderable=true、文案「待成局 · 还差 N 人」，不显示「已截止」；
 * 2. 包场/PACKAGE 被订走后仍不可加入；
 * 3. 容量、截止边界的 orderable 与下单校验保持一致；
 * 4. 1/4/6 人单的总价 / 定金 / 尾款口径统一（尾款 = 总价 − 定金）；
 * 5. 同场次分享卡复用 shareNo、落库邀请人，受邀订单可归因。
 */
describe('市场复测 P0：拼场锁场与金额口径 (e2e)', () => {
  let app: INestApplication;
  let playerToken = '';
  let player2Token = '';
  let playerWxUserId = 0;
  const createdSlotIds: number[] = [];
  const createdOrderIds: number[] = [];
  const createdShareNos: string[] = [];
  let slotSeq = 0;
  const suffix = String(Date.now()).slice(-6);

  const http = () => request(app.getHttpServer());

  async function futureSlot(options: {
    saleMode?: 'GROUP' | 'PACKAGE' | 'MIXED';
    minPlayers?: number;
    maxPlayers?: number;
    soldSeats?: number;
    seatPrice?: number;
    packagePrice?: number;
    startMinutes?: number;
    deadlineMinutes?: number;
  }): Promise<number> {
    const startMinutes = options.startMinutes ?? 180 + slotSeq * 10;
    slotSeq += 1;
    const start = new Date(Date.now() + startMinutes * 60 * 1000);
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    const deadline = new Date(Date.now() + (options.deadlineMinutes ?? 60) * 60 * 1000);
    const result = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 90, 30, ?, ?, ?, ?, ?, 'RATE', 0.3000, 'PUBLISHED', 1, ?, ?)`,
      [
        formatLocal(start),
        formatLocal(end),
        options.saleMode ?? 'GROUP',
        options.minPlayers ?? 4,
        options.maxPlayers ?? 8,
        options.packagePrice ?? 120000,
        options.seatPrice ?? 16800,
        formatLocal(deadline),
        options.soldSeats ?? 0,
      ],
    )) as { insertId?: number };
    const slotId = Number(result.insertId);
    createdSlotIds.push(slotId);
    return slotId;
  }

  function createOrder(
    token: string,
    slotId: number,
    mode: 'GROUP' | 'PACKAGE',
    seats: number,
    phone: string,
    shareNo?: string,
  ) {
    return http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        slotId: String(slotId),
        mode,
        seats,
        contactName: `P0测试${suffix}`,
        contactPhone: phone,
        rulesAccepted: true,
        ...(shareNo ? { shareNo } : {}),
      });
  }

  async function slotState(slotId: number): Promise<{ status: string; soldSeats: number }> {
    const row = await adminExecute(
      'SELECT status, sold_seats AS soldSeats FROM slot WHERE id = ?',
      [slotId],
    );
    const first = (row as Array<{ status: string; soldSeats: number }>)[0];
    return { status: String(first?.status), soldSeats: Number(first?.soldSeats) };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const login1 = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    playerToken = login1.body.data.accessToken;
    playerWxUserId = Number(login1.body.data.wxUserId ?? login1.body.data.user?.wxUserId ?? 0);

    const login2 = await http().post('/api/mini/auth/login').send({ code: 'demo2' }).expect(201);
    player2Token = login2.body.data.accessToken;
  }, 60000);

  afterAll(async () => {
    for (const orderId of createdOrderIds) {
      await adminExecute('DELETE FROM payment_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM refund_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM order_participant WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]).catch(() => undefined);
    }
    for (const shareNo of createdShareNos) {
      await adminExecute('DELETE FROM share_visit WHERE share_no = ?', [shareNo]).catch(() => undefined);
      await adminExecute('DELETE FROM share_link WHERE share_no = ?', [shareNo]).catch(() => undefined);
    }
    for (const slotId of createdSlotIds) {
      await adminExecute('DELETE FROM slot_daily_offer WHERE slot_id = ?', [slotId]).catch(() => undefined);
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]).catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('拼场首单后场次 LOCKED，公开选场仍可加入且文案为「待成局」', async () => {
    const slotId = await futureSlot({});
    const created = await createOrder(playerToken, slotId, 'GROUP', 1, '13800000041').expect(201);
    createdOrderIds.push(Number(created.body.data.orderId));

    const state = await slotState(slotId);
    expect(state.status).toBe('LOCKED');
    expect(state.soldSeats).toBe(1);

    const publicSlot = await http().get(`/api/public/slots/${slotId}`).expect(200);
    const slot = publicSlot.body.data;
    expect(slot.status).toBe('LOCKED');
    expect(slot.orderable).toBe(true);
    expect(slot.orderBlockedReason ?? null).toBeNull();
    expect(slot.stateText).toContain('待成局');
    expect(slot.stateText).toContain('还差 3 人');
    expect(slot.stateText).not.toContain('截止');
    expect(slot.needPlayers).toBe(3);
  }, 60000);

  it('拼场第二人可加入同一场次，余位与人头同步累加', async () => {
    const slotId = await futureSlot({});
    const first = await createOrder(playerToken, slotId, 'GROUP', 2, '13800000042').expect(201);
    createdOrderIds.push(Number(first.body.data.orderId));

    const second = await createOrder(player2Token, slotId, 'GROUP', 1, '13800000043').expect(201);
    createdOrderIds.push(Number(second.body.data.orderId));

    const state = await slotState(slotId);
    expect(state.status).toBe('LOCKED');
    expect(state.soldSeats).toBe(3);

    const publicSlot = await http().get(`/api/public/slots/${slotId}`).expect(200);
    expect(publicSlot.body.data.orderable).toBe(true);
    expect(publicSlot.body.data.remainingSeats).toBe(5);
    expect(publicSlot.body.data.stateText).toContain('还差 1 人');
  }, 60000);

  it('包场首单后公开选场不可加入，第二笔包场被拒', async () => {
    const slotId = await futureSlot({ saleMode: 'PACKAGE' });
    const first = await createOrder(playerToken, slotId, 'PACKAGE', 8, '13800000044').expect(201);
    createdOrderIds.push(Number(first.body.data.orderId));

    const publicSlot = await http().get(`/api/public/slots/${slotId}`).expect(200);
    expect(publicSlot.body.data.orderable).toBe(false);
    expect(publicSlot.body.data.stateText).toBe('已被订走');
    expect(String(publicSlot.body.data.orderBlockedReason)).toContain('包场已被订走');

    const second = await createOrder(player2Token, slotId, 'PACKAGE', 8, '13800000045').expect(409);
    expect(second.body.message).toContain('已被订走');
  }, 60000);

  it('拼场容量边界：余位不足 409，满员后 orderable=false', async () => {
    const slotId = await futureSlot({ soldSeats: 7 });
    const over = await createOrder(playerToken, slotId, 'GROUP', 2, '13800000046').expect(409);
    expect(over.body.message).toContain('剩余名额不足');

    const fill = await createOrder(playerToken, slotId, 'GROUP', 1, '13800000047').expect(201);
    createdOrderIds.push(Number(fill.body.data.orderId));

    const publicSlot = await http().get(`/api/public/slots/${slotId}`).expect(200);
    expect(publicSlot.body.data.remainingSeats).toBe(0);
    expect(publicSlot.body.data.orderable).toBe(false);
    expect(publicSlot.body.data.stateText).toBe('已满员，待成局');
  }, 60000);

  it('拼场截止边界：orderable=false 且下单 422，原因含「拼场已截止」', async () => {
    const slotId = await futureSlot({ deadlineMinutes: -30 });
    const publicSlot = await http().get(`/api/public/slots/${slotId}`).expect(200);
    expect(publicSlot.body.data.orderable).toBe(false);
    expect(String(publicSlot.body.data.orderBlockedReason)).toContain('拼场已截止');
    expect(publicSlot.body.data.stateText).toBe('拼场已截止');

    const rejected = await createOrder(playerToken, slotId, 'GROUP', 1, '13800000048').expect(422);
    expect(rejected.body.message).toContain('拼场已截止');
  }, 60000);

  it('跨场次 shareNo 明确拒绝，不静默降级为自然流量', async () => {
    const shareSlotId = await futureSlot({});
    const otherSlotId = await futureSlot({});
    const card = await http()
      .post('/api/ai/share-cards')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ slotId: String(shareSlotId) })
      .expect(201);
    const shareNo = String(card.body.data.result.shareNo);
    createdShareNos.push(shareNo);

    const rejected = await createOrder(playerToken, otherSlotId, 'GROUP', 1, '13800000049', shareNo).expect(422);
    expect(rejected.body.message).toContain('只适用于原场次');

    const rows = (await adminExecute('SELECT COUNT(*) AS total FROM booking_order WHERE slot_id = ?', [
      otherSlotId,
    ])) as Array<{ total: number }>;
    expect(Number(rows[0]?.total ?? -1)).toBe(0);
  }, 60000);

  it('同场次重复生成分享卡复用 shareNo，并落库邀请人', async () => {
    const slotId = await futureSlot({});
    const first = await http()
      .post('/api/ai/share-cards')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ slotId: String(slotId) })
      .expect(201);
    const shareNo = String(first.body.data.result.shareNo);
    createdShareNos.push(shareNo);

    const second = await http()
      .post('/api/ai/share-cards')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ slotId: String(slotId) })
      .expect(201);
    expect(String(second.body.data.result.shareNo)).toBe(shareNo);

    const rows = (await adminExecute(
      `SELECT COUNT(*) AS total, MAX(inviter_wx_user_id) AS inviter
         FROM share_link WHERE slot_id = ? AND status = 'ACTIVE'`,
      [slotId],
    )) as Array<{ total: number; inviter: number | null }>;
    expect(Number(rows[0]?.total)).toBe(1);
    expect(Number(rows[0]?.inviter)).toBe(playerWxUserId);
    expect(playerWxUserId).toBeGreaterThan(0);
  }, 60000);

  it('1 人单金额：总价 168 / 定金 51 / 尾款 117，实付为 0', async () => {
    const slotId = await futureSlot({});
    const created = await createOrder(playerToken, slotId, 'GROUP', 1, '13800000050').expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);

    const detail = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const order = detail.body.data.order;
    expect(order.totalAmount).toBe(16800);
    expect(order.depositAmount).toBe(5100);
    expect(order.paidAmount).toBe(0);
    expect(order.totalAmount - order.depositAmount).toBe(11700);
  }, 60000);

  it('4 人单金额：总价 672 / 定金 202 / 尾款 470', async () => {
    const slotId = await futureSlot({});
    const created = await createOrder(playerToken, slotId, 'GROUP', 4, '13800000051').expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);

    const detail = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const order = detail.body.data.order;
    expect(order.totalAmount).toBe(67200);
    expect(order.depositAmount).toBe(20200);
    expect(order.totalAmount - order.depositAmount).toBe(47000);
  }, 60000);

  it('6 人单金额：总价 1008 / 定金 303 / 尾款 705', async () => {
    const slotId = await futureSlot({});
    const created = await createOrder(playerToken, slotId, 'GROUP', 6, '13800000052').expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);

    const detail = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const order = detail.body.data.order;
    expect(order.totalAmount).toBe(100800);
    expect(order.depositAmount).toBe(30300);
    expect(order.totalAmount - order.depositAmount).toBe(70500);
  }, 60000);

  it('分享落地返回可定位的场次、余位与开场时间', async () => {
    const slotId = await futureSlot({});
    const card = await http()
      .post('/api/ai/share-cards')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ slotId: String(slotId) })
      .expect(201);
    const shareNo = String(card.body.data.result.shareNo);
    createdShareNos.push(shareNo);

    const landing = await http().get(`/api/public/shares/${shareNo}`).expect(200);
    expect(String(landing.body.data.slot.id)).toBe(String(slotId));
    expect(landing.body.data.slot.startAt).toBeTruthy();
    expect(landing.body.data.slot.remainingSeats).toBe(8);
    expect(landing.body.data.needText).toContain('还差 4 人');
  }, 60000);

  it('受邀下单归因 SHARE，支付成功后 paid_order_count 累加', async () => {
    const slotId = await futureSlot({});
    const card = await http()
      .post('/api/ai/share-cards')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ slotId: String(slotId) })
      .expect(201);
    const shareNo = String(card.body.data.result.shareNo);
    createdShareNos.push(shareNo);

    const created = await createOrder(player2Token, slotId, 'GROUP', 1, '13800000053', shareNo).expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);

    const attributed = (await adminExecute(
      `SELECT o.source_channel AS sourceChannel, l.share_no AS shareNo
         FROM booking_order o JOIN share_link l ON l.id = o.share_link_id
        WHERE o.id = ?`,
      [orderId],
    )) as Array<{ sourceChannel: string; shareNo: string }>;
    expect(attributed[0]?.sourceChannel).toBe('SHARE');
    expect(attributed[0]?.shareNo).toBe(shareNo);

    await http()
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${player2Token}`)
      .send({ orderId: String(orderId) })
      .expect(200);
    await http()
      .post('/api/payments/mock/settle')
      .set('Authorization', `Bearer ${player2Token}`)
      .send({ orderId: String(orderId) })
      .expect(200);

    const counted = (await adminExecute(
      'SELECT paid_order_count AS paid, order_count AS ordered FROM share_link WHERE share_no = ?',
      [shareNo],
    )) as Array<{ paid: number; ordered: number }>;
    expect(Number(counted[0]?.ordered)).toBeGreaterThanOrEqual(1);
    expect(Number(counted[0]?.paid)).toBe(1);
  }, 60000);

  it('拼场支付达到最小人数后成局，公开选场转为不可加入', async () => {
    const slotId = await futureSlot({ minPlayers: 4, maxPlayers: 8 });
    const created = await createOrder(playerToken, slotId, 'GROUP', 4, '13800000055').expect(201);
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

    const state = await slotState(slotId);
    expect(state.status).toBe('CONFIRMED');

    const publicSlot = await http().get(`/api/public/slots/${slotId}`).expect(200);
    expect(publicSlot.body.data.stateText).toBe('已成局');
    expect(publicSlot.body.data.orderable).toBe(false);

    const rejected = await createOrder(player2Token, slotId, 'GROUP', 1, '13800000056').expect(422);
    expect(rejected.body.message).toContain('不可预订');
  }, 60000);

  it('场次详情与选场列表的 orderable 口径一致', async () => {
    const slotId = await futureSlot({});
    const created = await createOrder(playerToken, slotId, 'GROUP', 1, '13800000054').expect(201);
    createdOrderIds.push(Number(created.body.data.orderId));

    const rows = (await adminExecute(
      `SELECT DATE_FORMAT(start_at, '%Y-%m-%d') AS date FROM slot WHERE id = ?`,
      [slotId],
    )) as Array<{ date: string }>;
    const date = String(rows[0]?.date);

    const detail = await http().get(`/api/public/slots/${slotId}`).expect(200);
    const list = await http()
      .get('/api/public/slots')
      .query({ shopId: '1', themeId: '1', date })
      .expect(200);
    const listed = (list.body.data as Array<Record<string, unknown>>).find(
      (item) => String(item.id) === String(slotId),
    );
    expect(listed?.orderable).toBe(detail.body.data.orderable);
    expect(listed?.stateText).toBe(detail.body.data.stateText);
  }, 60000);
});
