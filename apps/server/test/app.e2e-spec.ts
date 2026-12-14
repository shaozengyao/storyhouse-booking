import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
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
  let slotId = '';
  let orderId = '';

  const staff = () => staffToken;
  const player = () => playerToken;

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
  }, 60000);

  afterAll(async () => {
    // 清理本次 e2e 产生的数据，避免污染演示环境
    if (slotId) {
      const db = app.get(DatabaseService);
      const orders = await db.query<{ id: number }>('SELECT id FROM booking_order WHERE slot_id = ?', [
        Number(slotId),
      ]);
      const orderIds = orders.map((item) => Number(item.id));
      if (orderIds.length) {
        const placeholders = orderIds.map(() => '?').join(',');
        await db.execute(`DELETE FROM refund_record WHERE order_id IN (${placeholders})`, orderIds);
        await db.execute(`DELETE FROM payment_record WHERE order_id IN (${placeholders})`, orderIds);
        await db.execute(`DELETE FROM order_participant WHERE order_id IN (${placeholders})`, orderIds);
        await db.execute(`DELETE FROM booking_order WHERE id IN (${placeholders})`, orderIds);
      }
      await db.execute('DELETE FROM task WHERE slot_id = ?', [Number(slotId)]);
      await db.execute(
        `DELETE FROM checklist_record_item WHERE record_id IN (SELECT id FROM checklist_record WHERE slot_id = ?)`,
        [Number(slotId)],
      );
      await db.execute('DELETE FROM checklist_record WHERE slot_id = ?', [Number(slotId)]);
      await db.execute('DELETE FROM slot_role_requirement WHERE slot_id = ?', [Number(slotId)]);
      await db.execute('DELETE FROM slot WHERE id = ?', [Number(slotId)]);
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

    const started = await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/start`)
      .set('Authorization', `Bearer ${staff()}`)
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
  });

  it('AI 占位接口返回 50101，玩家不可派单', async () => {
    const ai = await request(app.getHttpServer())
      .post('/api/ai/tryon-tasks')
      .send({ themeId: '1' })
      .expect(501);
    expect(ai.body.code).toBe(50100);

    await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/assign`)
      .set('Authorization', `Bearer ${player()}`)
      .send({ roleType: 'NPC', staffId: '3' })
      .expect(403);
  });
});
