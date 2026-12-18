import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from 'bcryptjs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * 报表口径回归：
 * 1) 分享卡归因按 share_link 实例（share_no）分行——同一场两个分享单不合并、不标成非分享；
 * 2) 平台经营数据（订单/核销/退款）与门店端归因同一订单口径。
 */
describe('报表口径：分享卡归因与平台经营数据 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;

  const createdOrderIds: number[] = [];
  const createdShareIds: number[] = [];
  const createdOpsUserIds: number[] = [];
  let slotId = 0;
  let slotDate = '';
  let shareNoA = '';
  let shareNoB = '';
  let wxUserId = 0;

  let staffToken = '';
  let playerToken = '';

  function futureSlot(daysAhead: number): string {
    const start = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
    start.setUTCHours(10, 5, 0, 0);
    const date = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(
      start.getUTCDate(),
    ).padStart(2, '0')}`;
    return `${date}T10:05:00+08:00`;
  }

  const http = () => request(app.getHttpServer());

  async function loginStaff(): Promise<string> {
    const response = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);
    return response.body.data.accessToken as string;
  }

  async function loginPlayer(): Promise<string> {
    const response = await http()
      .post('/api/auth/login')
      .send({ phone: '13900000008', code: '123456', accountType: 'PLAYER' })
      .expect(200);
    return response.body.data.accessToken as string;
  }

  async function placePaidOrder(shareNo: string, seats: number): Promise<number> {
    await http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({
        slotId: String(slotId),
        mode: 'GROUP',
        seats,
        contactName: '分享客',
        contactPhone: '13900000008',
        shareNo,
        rulesAccepted: true,
      })
      .expect(201);
    const row = await db.queryOne<{ id: number }>(
      `SELECT o.id FROM booking_order o JOIN share_link s ON s.id = o.share_link_id
        WHERE s.share_no = ? ORDER BY o.id DESC LIMIT 1`,
      [shareNo],
    );
    const id = Number(row?.id ?? 0);
    expect(id).toBeGreaterThan(0);
    createdOrderIds.push(id);
    await http()
      .post('/api/payments/prepay')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ orderId: String(id) })
      .expect(200);
    await http()
      .post('/api/payments/mock/settle')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ orderId: String(id) })
      .expect(200);
    return id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    staffToken = await loginStaff();
    playerToken = await loginPlayer();

    // 同一场次：两位不同邀请人各分享一次
    const startAt = futureSlot(803);
    slotDate = startAt.slice(0, 10);
    const endAt = `${startAt.slice(0, 10)}T11:35:00+08:00`;
    const slot = await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price, status)
       VALUES (1, 1, 1, ?, ?, 90, 30, 'MIXED', 4, 8, 128800, 16800, 'PUBLISHED')`,
      [startAt, endAt],
    );
    slotId = Number((slot as { insertId: number }).insertId);

    const inviter = await adminExecute(
      `INSERT INTO wx_user (app_id, openid, nickname, phone, status)
       VALUES ('mini', ?, '玩家小满', '13900000006', 'ACTIVE')`,
      [`e2e-attribution-${Date.now()}`],
    );
    wxUserId = Number((inviter as { insertId: number }).insertId);

    shareNoA = `share_803_a_${String(Date.now()).slice(-5)}`;
    shareNoB = `share_803_b_${String(Date.now()).slice(-5)}`;
    for (const [shareNo, inviterId] of [
      [shareNoA, wxUserId],
      [shareNoB, null],
    ] as const) {
      const share = await adminExecute(
        `INSERT INTO share_link (share_no, slot_id, shop_id, theme_id, share_type, card_template,
                                 card_title, status, inviter_wx_user_id)
         VALUES (?, ?, 1, 1, 'FRIEND', 'slot_5x4', '还差 2 人成局', 'ACTIVE', ?)`,
        [shareNo, slotId, inviterId],
      );
      createdShareIds.push(Number((share as { insertId: number }).insertId));
    }

    await placePaidOrder(shareNoA, 2);
    await placePaidOrder(shareNoB, 2);
  }, 120000);

  afterAll(async () => {
    if (createdOrderIds.length) {
      const marks = createdOrderIds.map(() => '?').join(',');
      for (const table of [
        'notification_record',
        'checkin_record',
        'checkin_code',
        'order_change_log',
        'order_participant',
        'payment_record',
      ]) {
        await adminExecute(`DELETE FROM ${table} WHERE order_id IN (${marks})`, createdOrderIds);
      }
      await adminExecute(`DELETE FROM booking_order WHERE id IN (${marks})`, createdOrderIds);
    }
    if (createdShareIds.length) {
      const marks = createdShareIds.map(() => '?').join(',');
      await adminExecute(`DELETE FROM share_visit WHERE share_link_id IN (${marks})`, createdShareIds);
      await adminExecute(`DELETE FROM share_link WHERE id IN (${marks})`, createdShareIds);
    }
    if (slotId) {
      await adminExecute('DELETE FROM task WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM slot_role_requirement WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]);
    }
    if (wxUserId) {
      await adminExecute('DELETE FROM wx_user WHERE id = ?', [wxUserId]);
    }
    if (createdOpsUserIds.length) {
      const marks = createdOpsUserIds.map(() => '?').join(',');
      await adminExecute(`DELETE FROM audit_log WHERE actor_id IN (${marks})`, createdOpsUserIds);
      await adminExecute(`DELETE FROM ops_user WHERE id IN (${marks})`, createdOpsUserIds);
    }
    await app.close();
  });

  it('按分享卡归因：同一场两个分享号分行，各自 1 单且不标成非分享', async () => {
    const response = await http()
      .get('/api/store/reports/attribution')
      .query({ shopId: '1', groupBy: 'card', from: slotDate, to: slotDate })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    const rows = response.body.data.rows as Array<{
      key: string;
      label: string;
      orders: number;
      paidOrders: number;
      amount: number;
    }>;
    const shareRows = rows.filter((row) => row.key !== 'NO_SHARE');

    expect(shareRows).toHaveLength(2);
    expect(shareRows.map((row) => row.key).sort()).toEqual([shareNoA, shareNoB].sort());
    // 关键回归：两笔分享单不能被合并成一行
    expect(shareRows.every((row) => row.orders === 1 && row.paidOrders === 1)).toBe(true);
    expect(shareRows.every((row) => row.key !== 'NO_SHARE' && row.orders !== 2)).toBe(true);

    const rowA = shareRows.find((row) => row.key === shareNoA);
    const rowB = shareRows.find((row) => row.key === shareNoB);
    expect(rowA?.label).toContain(shareNoA);
    expect(rowA?.label).toContain('玩家小满');
    expect(rowB?.label).toContain(shareNoB);
    // 金额 = 各自定金，不是两笔合并后的 2 倍
    expect(rowA?.amount).toBe(rowB?.amount);

    const paid = await db.query<{ paidAmount: number; shareNo: string }>(
      `SELECT o.paid_amount AS paidAmount, s.share_no AS shareNo
         FROM booking_order o JOIN share_link s ON s.id = o.share_link_id
        WHERE o.id IN (${createdOrderIds.map(() => '?').join(',')})`,
      createdOrderIds,
    );
    expect(paid).toHaveLength(2);
    for (const row of paid) {
      const key = String(row.shareNo);
      const matched = shareRows.find((item) => item.key === key);
      expect(matched?.amount).toBe(Number(row.paidAmount));
      expect(Number(row.paidAmount)).toBeGreaterThan(0);
    }
  });

  it('归因矩阵：分享卡列按 share_no 拆分，SHARE 行合计 2 单', async () => {
    const response = await http()
      .get('/api/store/reports/attribution/matrix')
      .query({ shopId: '1', groupBy: 'card', from: slotDate, to: slotDate })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    const data = response.body.data;
    const columnKeys = (data.columns as Array<{ key: string }>).map((column) => column.key).sort();
    expect(columnKeys).toEqual([shareNoA, shareNoB].sort());

    const shareRow = (data.rows as Array<{
      key: string;
      orders: number;
      cells: Array<{ key: string; orders: number; label: string }>;
    }>).find((row) => row.key === 'SHARE');
    expect(shareRow?.orders).toBe(2);
    for (const cell of shareRow?.cells ?? []) {
      if (cell.orders > 0) {
        expect(cell.orders).toBe(1);
        expect(cell.label).toContain(cell.key);
      }
    }
    expect(data.consistent).toBe(true);
  });

  it('归因抽屉按分享卡下钻只返回该分享号的订单', async () => {
    const response = await http()
      .get('/api/store/reports/attribution/orders')
      .query({
        shopId: '1',
        groupBy: 'card',
        rowKey: 'SHARE',
        colKey: shareNoA,
        from: slotDate,
        to: slotDate,
      })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    expect(response.body.data.total).toBe(1);
    expect(response.body.data.rows[0].groupLabel).toContain(shareNoA);
  });

  it('平台经营数据：订单数与门店归因一致，核销/退款字段齐全且门店账号 403', async () => {
    const password = 'ops-report-pass';
    const phone = `1370009${String(Date.now()).slice(-4)}`;
    const created = await adminExecute(
      `INSERT INTO ops_user (phone, name, password_hash, role_code, status, password_changed_at)
       VALUES (?, '平台数据测试', ?, 'PLATFORM_ADMIN', 'ACTIVE', NOW())`,
      [phone, await hash(password, 4)],
    );
    createdOpsUserIds.push(Number((created as { insertId: number }).insertId));

    const login = await http()
      .post('/api/ops/auth/login')
      .send({ phone, password })
      .expect(200);
    const opsToken = login.body.data.accessToken as string;

    const summary = await http()
      .get('/api/ops/reports/summary')
      .query({ date: slotDate })
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(200);

    const data = summary.body.data;
    // 与门店端归因同源：同日两个分享单
    expect(data.summary.orders).toBe(2);
    expect(data.summary.checkedInOrders).toBe(0);
    expect(data.summary.checkedInSeats).toBe(0);
    expect(typeof data.summary.refundOrders).toBe('number');
    expect(typeof data.summary.refundAmount).toBe('number');
    expect(data.shops.some((shop: { shopId: string }) => shop.shopId === '1')).toBe(true);
    // 远期场次的定金在支付日入账，与门店看板「当日场次 + 当日支付」口径一致
    expect(data.summary.paidAmount).toBe(0);
    expect(data.summary.netRevenue).toBe(0);

    // 今日：平台经营数据必须与门店看板 KPI 逐项相等（口径一致）
    const [storeOverview, platformToday] = await Promise.all([
      http()
        .get('/api/store/reports/overview')
        .query({ shopId: '1' })
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200),
      http()
        .get('/api/ops/reports/summary')
        .set('Authorization', `Bearer ${opsToken}`)
        .expect(200),
    ]);
    expect(platformToday.body.data.summary.orders).toBe(storeOverview.body.data.kpis.todayOrders);
    expect(platformToday.body.data.summary.paidAmount).toBe(storeOverview.body.data.kpis.grossRevenue);
    expect(platformToday.body.data.summary.refundAmount).toBe(storeOverview.body.data.kpis.refundAmount);
    expect(platformToday.body.data.summary.netRevenue).toBe(storeOverview.body.data.kpis.revenue);
    expect(platformToday.body.data.summary.netRevenue).toBeGreaterThan(0);

    await http()
      .get('/api/ops/reports/summary')
      .query({ date: slotDate })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);
  });
});
