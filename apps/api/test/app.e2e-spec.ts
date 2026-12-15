import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addMinutes, nowLocal } from '../src/common/utils/datetime';
import { DatabaseService } from '../src/database/database.service';

/**
 * V1 业务 e2e：覆盖登录 → 建场 → 发布 → 派单 → 接单 → 下单 → 模拟支付 →
 * 开场检查 → 开场 → 核销 → 看板 的完整链路。
 * 前置：本地 MySQL 8 已执行 schema.sql 与 npm run seed。
 */
describe('App (e2e)', () => {
  let app: INestApplication;
  let staffToken = '';
  let playerToken = '';
  let dmToken = '';
  let slotId = '';
  let groupSlotId = '';
  let orderId = '';

  const staff = () => staffToken;
  const player = () => playerToken;
  const dm = () => dmToken;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const staffLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);
    staffToken = staffLogin.body.data.accessToken;

    const playerLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone: '13900000001', code: '123456', accountType: 'PLAYER' })
      .expect(200);
    playerToken = playerLogin.body.data.accessToken;

    const dmLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone: '13800000003', code: '123456' })
      .expect(200);
    dmToken = dmLogin.body.data.accessToken;
  }, 60000);

  afterAll(async () => {
    // 清理本次 e2e 产生的数据，避免污染演示环境
    const db = app.get(DatabaseService);
    for (const id of [slotId, groupSlotId].filter(Boolean)) {
      const orders = await db.query<{ id: number }>('SELECT id FROM booking_order WHERE slot_id = ?', [
        Number(id),
      ]);
      const orderIds = orders.map((item) => Number(item.id));
      if (orderIds.length) {
        const placeholders = orderIds.map(() => '?').join(',');
        await db.execute(`DELETE FROM checkin_record WHERE order_id IN (${placeholders})`, orderIds);
        await db.execute(`DELETE FROM checkin_code WHERE order_id IN (${placeholders})`, orderIds);
        await db.execute(`DELETE FROM refund_record WHERE order_id IN (${placeholders})`, orderIds);
        await db.execute(`DELETE FROM payment_record WHERE order_id IN (${placeholders})`, orderIds);
        await db.execute(`DELETE FROM order_participant WHERE order_id IN (${placeholders})`, orderIds);
        await db.execute(`DELETE FROM booking_order WHERE id IN (${placeholders})`, orderIds);
      }
      await db.execute(
        `DELETE FROM share_visit WHERE share_link_id IN (SELECT id FROM share_link WHERE slot_id = ?)`,
        [Number(id)],
      );
      await db.execute('DELETE FROM share_link WHERE slot_id = ?', [Number(id)]);
      await db.execute('DELETE FROM task WHERE slot_id = ?', [Number(id)]);
      await db.execute(
        `DELETE FROM checklist_record_item WHERE record_id IN (SELECT id FROM checklist_record WHERE slot_id = ?)`,
        [Number(id)],
      );
      await db.execute('DELETE FROM checklist_record WHERE slot_id = ?', [Number(id)]);
      await db.execute('DELETE FROM slot_role_requirement WHERE slot_id = ?', [Number(id)]);
      await db.execute('DELETE FROM slot WHERE id = ?', [Number(id)]);
    }
    await app.close();
  });

  it('GET /api/health 数据库连接正常', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);

    expect(response.body.code).toBe(0);
    expect(response.body.data.db.status).toBe('up');
    expect(response.headers['x-trace-id']).toBe(response.body.traceId);
  });

  it('验证码错误返回 40100，未登录访问受保护接口返回 40100', async () => {
    const badLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '000000' })
      .expect(401);
    expect(badLogin.body.code).toBe(40100);

    await request(app.getHttpServer()).get('/api/auth/me').expect(401);
  });

  it('员工手机号以玩家登录返回 409，非法 ID 返回 400', async () => {
    const conflict = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456', accountType: 'PLAYER' })
      .expect(409);
    expect(conflict.body.code).toBe(40900);

    const badTask = await request(app.getHttpServer())
      .post('/api/tasks/abc/accept')
      .set('Authorization', `Bearer ${staff()}`)
      .expect(400);
    expect(badTask.body.code).toBe(40000);

    const badOrder = await request(app.getHttpServer())
      .post('/api/orders/abc/checkin')
      .set('Authorization', `Bearer ${staff()}`)
      .send({ force: true })
      .expect(400);
    expect(badOrder.body.code).toBe(40000);
  });

  it('员工只能访问绑定门店（越权返回 40300）', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/shops/999/themes')
      .set('Authorization', `Bearer ${staff()}`)
      .expect(403);

    expect(response.body.code).toBe(40300);
  });

  it('建场 → 发布 → 派单 → 人员接单', async () => {
    let created: request.Response | null = null;
    let attempt = 0;
    const baseDays = 60 + Math.floor(Math.random() * 3000);

    // 远期随机日期找空档，避免与历史 e2e 数据或种子场次冲突
    while (!created && attempt < 8) {
      const offsetMinutes = (baseDays + attempt) * 24 * 60 + (Date.now() % 17);
      const start = new Date(Date.now() + offsetMinutes * 60000 + 8 * 3600 * 1000);
      start.setUTCMinutes(Math.floor(start.getUTCMinutes() / 5) * 5, 0, 0);
      const dateText = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`;
      const timeText = `${String(start.getUTCHours()).padStart(2, '0')}:${String(start.getUTCMinutes()).padStart(2, '0')}`;

      const response = await request(app.getHttpServer())
        .post('/api/slots')
        .set('Authorization', `Bearer ${staff()}`)
        .send({
          shopId: '1',
          themeId: '1',
          roomId: '1',
          startAt: `${dateText}T${timeText}:00+08:00`,
          saleMode: 'MIXED',
          packagePrice: 128800,
          seatPrice: 16800,
          minPlayers: 4,
          maxPlayers: 8,
        });

      if (response.status === 201) {
        created = response;
      } else {
        expect(response.status).toBe(409);
        attempt += 1;
      }
    }

    expect(created).not.toBeNull();
    slotId = created!.body.data.slot.id;
    expect(created!.body.data.slot.status).toBe('DRAFT');

    const published = await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/publish`)
      .set('Authorization', `Bearer ${staff()}`)
      .expect(201);
    expect(published.body.data.slot.status).toBe('PUBLISHED');

    const assigned = await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/assign`)
      .set('Authorization', `Bearer ${staff()}`)
      .send({ roleType: 'DM', staffId: '1', characterName: '港务长', feeAmount: 30000 })
      .expect(201);
    expect(assigned.body.data.status).toBe('PENDING');

    await request(app.getHttpServer())
      .post(`/api/tasks/${assigned.body.data.taskId}/accept`)
      .set('Authorization', `Bearer ${staff()}`)
      .expect(201);
  });

  it('支付超时后回调被拒绝，订单关单并释放名额', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${player()}`)
      .send({
        slotId,
        mode: 'PACKAGE',
        seats: 8,
        contactName: '超时测试',
        contactPhone: '13900000001',
        rulesAccepted: true,
      })
      .expect(201);
    const timeoutOrderId = created.body.data.orderId;

    const prepay = await request(app.getHttpServer())
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${player()}`)
      .send({ orderId: timeoutOrderId })
      .expect(200);

    const db = app.get(DatabaseService);
    await db.execute('UPDATE booking_order SET pay_expire_at = ? WHERE id = ?', [
      addMinutes(nowLocal(), -30),
      Number(timeoutOrderId),
    ]);

    const callback = await request(app.getHttpServer())
      .post('/api/payments/callback')
      .send({ outTradeNo: prepay.body.data.outTradeNo, success: true })
      .expect(422);
    expect(callback.body.code).toBe(42200);

    const order = await request(app.getHttpServer())
      .get(`/api/orders/${timeoutOrderId}`)
      .set('Authorization', `Bearer ${player()}`)
      .expect(200);
    expect(order.body.data.order.status).toBe('CANCELLED');

    const slot = await request(app.getHttpServer())
      .get(`/api/slots/${slotId}`)
      .set('Authorization', `Bearer ${staff()}`)
      .expect(200);
    expect(slot.body.data.slot.status).toBe('PUBLISHED');
  });

  it('玩家下单幂等 → 模拟支付 → 包场成局', async () => {
    const idempotencyKey = `e2e-${slotId}`;
    const payload = {
      slotId,
      mode: 'PACKAGE',
      seats: 8,
      contactName: '测试玩家',
      contactPhone: '13900000001',
      rulesAccepted: true,
    };

    const withoutRules = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${player()}`)
      .send({ ...payload, rulesAccepted: false })
      .expect(422);
    expect(withoutRules.body.code).toBe(42200);

    const first = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${player()}`)
      .set('Idempotency-Key', idempotencyKey)
      .send(payload)
      .expect(201);
    orderId = first.body.data.orderId;
    expect(first.body.data.status).toBe('PENDING_PAY');

    const second = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${player()}`)
      .set('Idempotency-Key', idempotencyKey)
      .send(payload)
      .expect(201);
    expect(second.body.data.orderId).toBe(orderId);

    const prepay = await request(app.getHttpServer())
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${player()}`)
      .send({ orderId })
      .expect(200);

    const callback = await request(app.getHttpServer())
      .post('/api/payments/callback')
      .send({ outTradeNo: prepay.body.data.outTradeNo, success: true })
      .expect(200);
    expect(callback.body.data.orderStatus).toBe('CONFIRMED');
    expect(callback.body.data.slotStatus).toBe('CONFIRMED');

    const detail = await request(app.getHttpServer())
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${player()}`)
      .expect(200);
    expect(detail.body.data.order.paidAmount).toBeGreaterThan(0);
  });

  it('拼场到期自动流局并生成退款单', async () => {
    let created: request.Response | null = null;
    let attempt = 0;
    const baseDays = 80 + Math.floor(Math.random() * 2800);

    while (!created && attempt < 8) {
      const offsetMinutes = (baseDays + attempt) * 24 * 60 + (Date.now() % 13);
      const start = new Date(Date.now() + offsetMinutes * 60000 + 8 * 3600 * 1000);
      start.setUTCMinutes(Math.floor(start.getUTCMinutes() / 5) * 5, 0, 0);
      const dateText = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`;
      const timeText = `${String(start.getUTCHours()).padStart(2, '0')}:${String(start.getUTCMinutes()).padStart(2, '0')}`;

      const response = await request(app.getHttpServer())
        .post('/api/slots')
        .set('Authorization', `Bearer ${staff()}`)
        .send({
          shopId: '1',
          themeId: '2',
          roomId: '2',
          startAt: `${dateText}T${timeText}:00+08:00`,
          saleMode: 'GROUP',
          seatPrice: 12800,
          minPlayers: 2,
          maxPlayers: 6,
        });

      if (response.status === 201) {
        created = response;
      } else {
        expect(response.status).toBe(409);
        attempt += 1;
      }
    }

    expect(created).not.toBeNull();
    groupSlotId = created!.body.data.slot.id;
    await request(app.getHttpServer())
      .post(`/api/slots/${groupSlotId}/publish`)
      .set('Authorization', `Bearer ${staff()}`)
      .expect(201);

    const order = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${player()}`)
      .send({
        slotId: groupSlotId,
        mode: 'GROUP',
        seats: 1,
        contactName: '流局测试',
        contactPhone: '13900000001',
        rulesAccepted: true,
      })
      .expect(201);
    const groupOrderId = order.body.data.orderId;

    const prepay = await request(app.getHttpServer())
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${player()}`)
      .send({ orderId: groupOrderId })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/payments/callback')
      .send({ outTradeNo: prepay.body.data.outTradeNo, success: true })
      .expect(200);

    const db = app.get(DatabaseService);
    await db.execute('UPDATE slot SET group_deadline = ? WHERE id = ?', [
      addMinutes(nowLocal(), -1),
      Number(groupSlotId),
    ]);
    await db.execute('UPDATE booking_order SET group_deadline = ? WHERE id = ?', [
      addMinutes(nowLocal(), -1),
      Number(groupOrderId),
    ]);

    const detail = await request(app.getHttpServer())
      .get(`/api/orders/${groupOrderId}`)
      .set('Authorization', `Bearer ${player()}`)
      .expect(200);
    expect(detail.body.data.order.status).toBe('REFUNDING');
    expect(detail.body.data.refunds.length).toBeGreaterThan(0);

    const slot = await request(app.getHttpServer())
      .get(`/api/slots/${groupSlotId}`)
      .set('Authorization', `Bearer ${staff()}`)
      .expect(200);
    expect(slot.body.data.slot.status).toBe('CANCELLED');
  });

  it('DM 只能查看本人任务相关订单且看不到金额', async () => {
    const db = app.get(DatabaseService);
    const allowed = await db.query<{ slotId: number }>(
      `SELECT DISTINCT k.slot_id AS slotId FROM task k
         JOIN staff st ON st.id = k.staff_id
        WHERE st.user_id = 3 AND k.status NOT IN ('DECLINED','REPLACED')`,
    );
    const allowedIds = allowed.map((item) => Number(item.slotId));

    const response = await request(app.getHttpServer())
      .get('/api/orders?shopId=1&pageSize=100')
      .set('Authorization', `Bearer ${dm()}`)
      .expect(200);
    const list = response.body.data.list as Array<Record<string, unknown>>;
    expect(list.length).toBeGreaterThan(0);

    for (const order of list) {
      expect(allowedIds).toContain(Number(order.slotId));
      expect(order.amountVisible).toBe(false);
      expect(order.totalAmount).toBeNull();
      expect(order.paidAmount).toBeNull();
    }
  });

  it('开场检查未完成时不可开场', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/start`)
      .set('Authorization', `Bearer ${staff()}`)
      .expect(422);
    expect(response.body.code).toBe(42200);
  });

  it('完成开场检查后可开场', async () => {
    const checklist = await request(app.getHttpServer())
      .get(`/api/checklists/${slotId}?type=OPEN`)
      .set('Authorization', `Bearer ${staff()}`)
      .expect(200);

    const items = checklist.body.data.items.map((item: { itemKey: string }) => ({
      itemKey: item.itemKey,
      checked: true,
    }));
    await request(app.getHttpServer())
      .post(`/api/checklists/${slotId}/save`)
      .set('Authorization', `Bearer ${staff()}`)
      .send({ type: 'OPEN', items })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/checklists/${slotId}/complete`)
      .set('Authorization', `Bearer ${staff()}`)
      .send({ type: 'OPEN' })
      .expect(201);

    const tooEarly = await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/start`)
      .set('Authorization', `Bearer ${staff()}`)
      .send({})
      .expect(422);
    expect(tooEarly.body.code).toBe(42200);

    // 模拟时间推进：把场次开场时间调整到 10 分钟后
    const db = app.get(DatabaseService);
    await db.execute('UPDATE slot SET start_at = ?, end_at = ?, group_deadline = ? WHERE id = ?', [
      addMinutes(nowLocal(), 10),
      addMinutes(nowLocal(), 130),
      addMinutes(nowLocal(), -110),
      Number(slotId),
    ]);

    const started = await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/start`)
      .set('Authorization', `Bearer ${staff()}`)
      .send({})
      .expect(201);
    expect(started.body.data.slot.status).toBe('IN_PROGRESS');
  });

  it('前台手动核销订单', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/checkin`)
      .set('Authorization', `Bearer ${staff()}`)
      .send({ force: true })
      .expect(201);

    expect(response.body.data.order.status).toBe('CHECKED_IN');
  });

  it('看板与报表返回统计结果', async () => {
    const overview = await request(app.getHttpServer())
      .get('/api/reports/overview?shopId=1')
      .set('Authorization', `Bearer ${staff()}`)
      .expect(200);
    expect(overview.body.data.kpis.todaySlots).toBeGreaterThanOrEqual(0);

    const occupancy = await request(app.getHttpServer())
      .get('/api/reports/occupancy?shopId=1')
      .set('Authorization', `Bearer ${staff()}`)
      .expect(200);
    expect(Array.isArray(occupancy.body.data)).toBe(true);

    const groups = await request(app.getHttpServer())
      .get('/api/reports/groups?shopId=1')
      .set('Authorization', `Bearer ${staff()}`)
      .expect(200);
    expect(groups.body.data.total).toBe(
      groups.body.data.confirmed + groups.body.data.failed + groups.body.data.pending,
    );
  });

  it('AI mock 可生成定妆照与分享卡，玩家不可派单', async () => {
    const ai = await request(app.getHttpServer())
      .post('/api/ai/tryon-tasks')
      .send({ themeId: '1', role: '侦探', style: '电影感', authorized: true })
      .expect(201);
    expect(ai.body.code).toBe(0);
    expect(ai.body.data.status).toBe('SUCCEEDED');
    expect(ai.body.data.result.images.length).toBe(2);
    expect(ai.body.data.provider).toBe('mock');

    const share = await request(app.getHttpServer())
      .post('/api/ai/share-cards')
      .send({ slotId, seatsNeeded: 2 })
      .expect(201);
    expect(share.body.data.capability).toBe('AI-03');
    expect(String(share.body.data.result.imageUrl)).toContain('data:image/svg+xml');

    const unauthorized = await request(app.getHttpServer())
      .post('/api/ai/tryon-tasks')
      .send({ themeId: '1', authorized: false })
      .expect(422);
    expect(unauthorized.body.code).toBe(42200);

    await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/assign`)
      .set('Authorization', `Bearer ${player()}`)
      .send({ roleType: 'NPC', staffId: '3' })
      .expect(403);
  });

  it('小程序登录写入 wx_user，分享卡与核销流水落库', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/mini/auth/login')
      .send({})
      .expect(201);
    expect(login.body.data.wxUserId).toBeDefined();
    expect(login.body.data.openid).toContain('mock_openid_');
    expect(String(login.body.data.token).split('.')).toHaveLength(3);

    const share = await request(app.getHttpServer())
      .post('/api/ai/share-cards')
      .send({ slotId })
      .expect(201);
    expect(share.body.data.result.shareNo).toBeTruthy();
    expect(String(share.body.data.result.shareUrl)).toContain('shareNo=');

    const db = app.get(DatabaseService);
    const link = await db.queryOne<{ id: number }>('SELECT id FROM share_link WHERE share_no = ?', [
      String(share.body.data.result.shareNo),
    ]);
    expect(link).toBeTruthy();

    const aiLog = await db.queryOne<{ id: number }>(
      'SELECT id FROM ai_request_log WHERE request_id = ?',
      [String(share.body.data.requestId)],
    );
    expect(aiLog).toBeTruthy();

    const record = await db.queryOne<{ id: number }>(
      'SELECT id FROM checkin_record WHERE order_id = ? ORDER BY id DESC LIMIT 1',
      [Number(orderId)],
    );
    expect(record).toBeTruthy();
  });
});
