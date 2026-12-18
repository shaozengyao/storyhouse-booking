import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { nowLocal } from '../src/common/utils/datetime';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/** 远期开场时间，避开种子场次与其他 e2e */
function futureStart(daysAhead: number, minute = 0): string {
  const start = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  start.setUTCHours(10, minute, 0, 0);
  const date = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`;
  return `${date}T10:${String(minute).padStart(2, '0')}:00+08:00`;
}

describe('Batch 1 能签单 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let staffToken = '';
  let frontToken = '';
  const createdSlotIds: number[] = [];
  const extraShopIds = [9001, 9002];
  const createdQrIds: number[] = [];
  const createdShareIds: number[] = [];
  const acShopIds = [9106, 9107];

  function formatLocal(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
      date.getHours(),
    )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function localDateTime(offsetMinutes: number): string {
    return formatLocal(new Date(Date.now() + offsetMinutes * 60 * 1000));
  }

  async function ensureAcShop(shopId: number, name: string): Promise<void> {
    await adminExecute(
      `INSERT IGNORE INTO shop (id, name, city, address, phone, status)
       VALUES (?, ?, '测试城', 'e2e 地址', '021-00000000', 'ACTIVE')`,
      [shopId, name],
    );
    await adminExecute(
      `INSERT IGNORE INTO shop_member (shop_id, user_id, role_code, status)
       VALUES (?, 1, 'SHOP_MANAGER', 'ACTIVE')`,
      [shopId],
    );
  }

  /** 造数：绕过校验直接写 slot，用于构造缺岗/退款失败/待开等 AC 场景 */
  async function createDirectSlot(options: {
    shopId: number;
    roomId: number;
    startAt: string;
    status: string;
    minPlayers: number;
    maxPlayers: number;
  }): Promise<number> {
    const start = new Date(options.startAt.replace(' ', 'T'));
    const endAt = formatLocal(new Date(start.getTime() + 90 * 60 * 1000));
    const result = await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price, status)
       VALUES (?, 1, ?, ?, ?, 90, 30, 'GROUP', ?, ?, 128800, 16800, ?)`,
      [
        options.shopId,
        options.roomId,
        options.startAt,
        endAt,
        options.minPlayers,
        options.maxPlayers,
        options.status,
      ],
    );
    return Number((result as { insertId: number }).insertId);
  }

  async function cleanupAcShop(shopId: number): Promise<void> {
    const slots = await db.query<{ id: number }>('SELECT id FROM slot WHERE shop_id = ?', [shopId]);
    const slotIds = slots.map((item) => Number(item.id));
    if (slotIds.length) {
      const marks = slotIds.map(() => '?').join(',');
      const orders = await db.query<{ id: number }>(
        `SELECT id FROM booking_order WHERE slot_id IN (${marks})`,
        slotIds,
      );
      const orderIds = orders.map((item) => Number(item.id));
      if (orderIds.length) {
        const orderMarks = orderIds.map(() => '?').join(',');
        for (const table of [
          'refund_record',
          'payment_record',
          'order_participant',
          'notification_record',
          'checkin_record',
          'checkin_code',
          'order_change_log',
        ]) {
          await adminExecute(`DELETE FROM ${table} WHERE order_id IN (${orderMarks})`, orderIds);
        }
        await adminExecute(`DELETE FROM booking_order WHERE id IN (${orderMarks})`, orderIds);
      }
      await adminExecute(
        `DELETE FROM checklist_record_item WHERE record_id IN
           (SELECT id FROM checklist_record WHERE slot_id IN (${marks}))`,
        slotIds,
      );
      await adminExecute(`DELETE FROM checklist_record WHERE slot_id IN (${marks})`, slotIds);
      await adminExecute(`DELETE FROM task WHERE slot_id IN (${marks})`, slotIds);
      await adminExecute(`DELETE FROM slot_role_requirement WHERE slot_id IN (${marks})`, slotIds);
      await adminExecute('DELETE FROM slot WHERE shop_id = ?', [shopId]);
    }
    await adminExecute('DELETE FROM shop_member WHERE shop_id = ?', [shopId]);
    await adminExecute('DELETE FROM shop WHERE id = ?', [shopId]);
  }

  async function login(phone: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone, code: '123456' })
      .expect(200);
    return response.body.data.accessToken as string;
  }

  async function createSlot(options: {
    roomId: string;
    minPlayers: number;
    maxPlayers: number;
    startAt: string;
    saleMode?: string;
    packagePrice?: number;
  }): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/api/slots')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        shopId: '1',
        themeId: '1',
        roomId: options.roomId,
        startAt: options.startAt,
        saleMode: options.saleMode ?? 'GROUP',
        packagePrice: options.packagePrice ?? 128800,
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

    staffToken = await login('13800000000');
    frontToken = await login('13800000002');
  }, 60000);

  afterAll(async () => {
    for (const qrId of createdQrIds) {
      await adminExecute('DELETE FROM qr_code WHERE id = ?', [qrId]);
    }
    for (const shareId of createdShareIds) {
      await adminExecute('DELETE FROM share_link WHERE id = ?', [shareId]);
    }
    for (const slotId of createdSlotIds) {
      await cleanupSlot(slotId);
    }
    for (const shopId of extraShopIds) {
      await adminExecute('DELETE FROM shop_member WHERE shop_id = ?', [shopId]);
      await adminExecute('DELETE FROM shop WHERE id = ?', [shopId]);
    }
    for (const shopId of acShopIds) {
      await cleanupAcShop(shopId);
    }
    if (app) {
      await app.close();
    }
  });

  it('B1-1 多店总览：3 店账号 3 行，单店账号 403，不含明细与手机号', async () => {
    for (const [id, name, city] of [
      [9001, 'e2e 多店一', '测试城'],
      [9002, 'e2e 多店二', '测试城'],
    ] as const) {
      await adminExecute(
        `INSERT IGNORE INTO shop (id, name, city, address, phone, status)
         VALUES (?, ?, ?, 'e2e 地址', '021-00000000', 'ACTIVE')`,
        [id, name, city],
      );
      await adminExecute(
        `INSERT IGNORE INTO shop_member (shop_id, user_id, role_code, status)
         VALUES (?, 1, 'SHOP_MANAGER', 'ACTIVE')`,
        [id],
      );
    }

    const multiToken = await login('13800000000');
    const response = await request(app.getHttpServer())
      .get('/api/store/overview/shops')
      .query({ date: nowLocal().slice(0, 10) })
      .set('Authorization', `Bearer ${multiToken}`)
      .expect(200);

    expect(response.body.data.shopCount).toBe(3);
    expect(response.body.data.shops).toHaveLength(3);
    expect(response.body.data.summary).toMatchObject({
      shopCount: 3,
      todaySlots: expect.any(Number),
      avgOccupancy: expect.any(Number),
      pendingTotal: expect.any(Number),
      anomalyShops: expect.any(Number),
    });
    expect(response.body.data.summary.todaySlots).toBe(
      response.body.data.shops.reduce(
        (sum: number, row: { todaySlots: number }) => sum + row.todaySlots,
        0,
      ),
    );
    for (const row of response.body.data.shops) {
      expect(row).toHaveProperty('todaySlots');
      expect(row).toHaveProperty('occupancyRate');
      expect(row).toHaveProperty('pending');
      expect(row).toHaveProperty('anomalyFlags');
      expect(row).not.toHaveProperty('contactPhone');
      expect(row).not.toHaveProperty('orders');
      expect(typeof row.occupancyRate).toBe('number');
      expect(typeof row.emptySlots).toBe('number');
    }
    expect(JSON.stringify(response.body.data)).not.toContain('13800000000');

    await request(app.getHttpServer())
      .get('/api/store/overview/shops')
      .set('Authorization', `Bearer ${frontToken}`)
      .expect(403);
  });

  it('B1-1 区域运营只访问授权门店：未授权 1/9102 报表 403', async () => {
    await adminExecute(
      `INSERT IGNORE INTO shop (id, name, city, address, phone, status)
       VALUES (9101, 'e2e 区域授权店', '测试城', 'e2e 地址', '021-00000000', 'ACTIVE')`,
    );
    const created = await adminExecute(
      `INSERT INTO user_account (phone, nickname, account_type, status)
       VALUES ('13800009101', 'e2e 区域运营', 'STAFF', 'ACTIVE')`,
    );
    const userId = Number((created as { insertId: number }).insertId);
    await adminExecute(
      `INSERT INTO shop_member (shop_id, user_id, role_code, status)
       VALUES (9101, ?, 'REGIONAL_OPS', 'ACTIVE')`,
      [userId],
    );
    try {
      const token = await login('13800009101');
      await request(app.getHttpServer())
        .get('/api/store/reports/overview')
        .query({ shopId: '1' })
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      await request(app.getHttpServer())
        .get('/api/store/reports/overview')
        .query({ shopId: '9102' })
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      await request(app.getHttpServer())
        .get('/api/store/reports/overview')
        .query({ shopId: '9101' })
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const overview = await request(app.getHttpServer())
        .get('/api/store/overview/shops')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(overview.body.data.shops.every((row: { shopId: string }) => row.shopId === '9101')).toBe(
        true,
      );
    } finally {
      await adminExecute('DELETE FROM shop_member WHERE user_id = ?', [userId]);
      await adminExecute('DELETE FROM user_account WHERE id = ?', [userId]);
      await adminExecute('DELETE FROM shop WHERE id = 9101');
    }
  });

  it('B1-1 非法日期返回 400 而不是 500', async () => {
    await request(app.getHttpServer())
      .get('/api/store/overview/shops')
      .query({ date: '2026-13-99' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/store/reports/attribution')
      .query({ shopId: '1', groupBy: 'material', from: '2026-02-30' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(400);
  });

  it('B1-3 归因：3 个物料码 + 1 张分享卡分组正确，渠道与 reports.channels() 对齐', async () => {
    const slotId = await createSlot({
      roomId: '1',
      minPlayers: 4,
      maxPlayers: 8,
      startAt: futureStart(801, 5),
    });
    const slotDate = futureStart(801, 5).slice(0, 10);

    const materials = ['DOOR', 'TABLET', 'POSTER'] as const;
    for (const [index, material] of materials.entries()) {
      const result = await adminExecute(
        `INSERT INTO qr_code (scene, shop_id, theme_id, material, channel, status)
         VALUES (?, 1, 1, ?, 'OFFLINE', 'ACTIVE')`,
        [`e2e-b1-${Date.now()}-${index}`, material],
      );
      createdQrIds.push(Number((result as { insertId: number }).insertId));
    }

    const share = await adminExecute(
      `INSERT INTO share_link (share_no, slot_id, shop_id, theme_id, share_type, status)
       VALUES (?, ?, 1, 1, 'FRIEND', 'ACTIVE')`,
      [`B1E2E${Date.now()}`.slice(0, 24), Number(slotId)],
    );
    const shareId = Number((share as { insertId: number }).insertId);
    createdShareIds.push(shareId);
    const shareNo = await db.queryOne<{ shareNo: string }>(
      'SELECT share_no AS shareNo FROM share_link WHERE id = ?',
      [shareId],
    );

    const qrRows = await db.query<{ id: number; material: string }>(
      `SELECT id, material FROM qr_code WHERE id IN (${createdQrIds.map(() => '?').join(',')})`,
      createdQrIds,
    );

    for (const [index, qr] of qrRows.entries()) {
      await request(app.getHttpServer())
        .post('/api/orders')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({
          slotId,
          mode: 'GROUP',
          seats: 1,
          contactName: `物料客${index}`,
          contactPhone: `1390000100${index}`,
          qrCodeId: String(qr.id),
        })
        .expect(201);
    }
    await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        slotId,
        mode: 'GROUP',
        seats: 1,
        contactName: '分享客',
        contactPhone: '13900001009',
        shareNo: shareNo?.shareNo,
      })
      .expect(201);

    const materialAttr = await request(app.getHttpServer())
      .get('/api/store/reports/attribution')
      .query({ shopId: '1', groupBy: 'material', from: slotDate, to: slotDate })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    const keys = materialAttr.body.data.rows.map((row: { key: string }) => row.key);
    expect(keys).toEqual(expect.arrayContaining(['DOOR', 'TABLET', 'POSTER', 'UNATTRIBUTED']));
    expect(materialAttr.body.data.amountVisible).toBe(true);

    const cardAttr = await request(app.getHttpServer())
      .get('/api/store/reports/attribution')
      .query({ shopId: '1', groupBy: 'card', from: slotDate, to: slotDate })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    // 分享卡维度按 share_link 实例（share_no）分组，不再按卡版式 FRIEND 合并
    const friend = cardAttr.body.data.rows.find(
      (row: { key: string }) => row.key === shareNo?.shareNo,
    );
    expect(friend?.orders).toBe(1);

    const [channelAttr, channelsReport] = await Promise.all([
      request(app.getHttpServer())
        .get('/api/store/reports/attribution')
        .query({ shopId: '1', groupBy: 'channel', from: slotDate, to: slotDate })
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200),
      request(app.getHttpServer())
        .get('/api/store/reports/channels')
        .query({ shopId: '1', from: slotDate, to: slotDate })
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200),
    ]);
    const offlineAttr = channelAttr.body.data.rows.find(
      (row: { key: string }) => row.key === 'OFFLINE',
    );
    const offlineChannel = channelsReport.body.data.find(
      (row: { channel: string }) => row.channel === 'OFFLINE',
    );
    expect(offlineAttr.orders).toBe(offlineChannel.total);
    expect(offlineAttr.amount).toBe(offlineChannel.amount);
  });

  it('B1-3 前台调用归因不返回金额列', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/store/reports/attribution')
      .query({ shopId: '1', groupBy: 'channel' })
      .set('Authorization', `Bearer ${frontToken}`)
      .expect(200);
    expect(response.body.data.amountVisible).toBe(false);
    for (const row of response.body.data.rows) {
      expect(row).not.toHaveProperty('amount');
      expect(row).not.toHaveProperty('netAmount');
    }
  });

  it('B1-3 渠道×物料矩阵：合计常显、与看板实收一致、前台裁剪金额', async () => {
    const slotDate = futureStart(801, 5).slice(0, 10);
    const matrix = await request(app.getHttpServer())
      .get('/api/store/reports/attribution/matrix')
      .query({ shopId: '1', groupBy: 'material', from: slotDate, to: slotDate })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    const data = matrix.body.data;
    const rowKeys = data.rows.map((row: { key: string }) => row.key);
    expect(rowKeys).toEqual(expect.arrayContaining(['QR_MATERIAL', 'SHARE']));
    expect(data.columns.map((column: { key: string }) => column.key)).toEqual(
      expect.arrayContaining(['DOOR', 'TABLET', 'POSTER', 'UNATTRIBUTED']),
    );
    expect(data.totals.orders).toBe(4);
    expect(data.totals).toHaveProperty('netAmount');
    // 合计行常显：与看板同源同日期基准，必须差 0
    expect(data.consistent).toBe(true);
    expect(data.revenueDiff).toBe(0);

    const drawer = await request(app.getHttpServer())
      .get('/api/store/reports/attribution/orders')
      .query({
        shopId: '1',
        groupBy: 'material',
        rowKey: 'QR_MATERIAL',
        colKey: 'DOOR',
        from: slotDate,
        to: slotDate,
      })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(drawer.body.data.total).toBe(1);
    expect(drawer.body.data.rows[0].phoneMasked).toMatch(/^139\*{4}\d{4}$/);
    expect(drawer.body.data.rows[0]).not.toHaveProperty('contactPhone');

    const frontMatrix = await request(app.getHttpServer())
      .get('/api/store/reports/attribution/matrix')
      .query({ shopId: '1', groupBy: 'material', from: slotDate, to: slotDate })
      .set('Authorization', `Bearer ${frontToken}`)
      .expect(200);
    expect(frontMatrix.body.data.amountVisible).toBe(false);
    expect(frontMatrix.body.data.totals.netAmount).toBeUndefined();
    for (const row of frontMatrix.body.data.rows) {
      for (const cell of row.cells) {
        expect(cell).not.toHaveProperty('netAmount');
      }
    }

    await request(app.getHttpServer())
      .get('/api/store/reports/attribution/orders')
      .query({ shopId: '1', groupBy: 'material', rowKey: 'QR_MATERIAL' })
      .set('Authorization', `Bearer ${frontToken}`)
      .expect(403);
  });

  it('B1-3 导出 CSV：BOM、文件名、聚合行数与审计；前台 403', async () => {
    const slotDate = futureStart(801, 5).slice(0, 10);
    const exported = await request(app.getHttpServer())
      .get('/api/store/reports/attribution/csv')
      .query({ shopId: '1', groupBy: 'material', from: slotDate, to: slotDate })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    expect(exported.headers['content-type']).toContain('text/csv');
    expect(exported.headers['content-disposition']).toContain('attachment');
    expect(exported.text.charCodeAt(0)).toBe(0xfeff);
    expect(exported.text).toContain('合计');
    expect(exported.text).toContain('未归因');

    const audit = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log
        WHERE action = 'REPORT_ATTRIBUTION_EXPORT' AND object_id = 1`,
    );
    expect(Number(audit?.total ?? 0)).toBeGreaterThan(0);

    await request(app.getHttpServer())
      .get('/api/store/reports/attribution/csv')
      .query({ shopId: '1', groupBy: 'material' })
      .set('Authorization', `Bearer ${frontToken}`)
      .expect(403);
  });

  it('AC-C01 1 号店缺DM chip = PS-08 落页 PENDING DM 任务行数', async () => {
    const today = nowLocal().slice(0, 10);
    // 场次 ID 由 seed 重跑决定（固定 ID 不可依赖），取任意一条现存场次即可
    const created = await adminExecute(
      `INSERT INTO task (shop_id, slot_id, staff_id, role_type, status)
       SELECT 1, id, 2, 'DM', 'PENDING' FROM slot ORDER BY id LIMIT 1`,
    );
    const taskId = Number((created as { insertId: number }).insertId);
    try {
      const counts = await request(app.getHttpServer())
        .get('/api/store/overview/pending-counts')
        .query({ shopId: '1', date: today })
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200);
      expect(counts.body.data.pending.missingDm).toBeGreaterThan(0);

      const landing = await request(app.getHttpServer())
        .get('/api/tasks')
        .query({ shopId: '1', date: today, status: 'PENDING', role: 'DM' })
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200);
      expect(counts.body.data.pending.missingDm).toBe(landing.body.data.list.length);
      for (const row of landing.body.data.list) {
        expect(row.roleType).toBe('DM');
        expect(row.status).toBe('PENDING');
      }
    } finally {
      await adminExecute('DELETE FROM task WHERE id = ?', [taskId]);
    }
  });

  it('AC-C02 9107 缺岗但无待派任务：chip=0、落页空态、异常列提示缺岗', async () => {
    await ensureAcShop(9107, 'e2e 缺岗店');
    // 新店成员关系写入后需重新登录，令牌才带上门店授权
    const token = await login('13800000000');
    const tomorrow = localDateTime(24 * 60).slice(0, 10);
    const slotId = await createDirectSlot({
      shopId: 9107,
      roomId: 1,
      startAt: `${tomorrow} 03:15:00`,
      status: 'PUBLISHED',
      minPlayers: 4,
      maxPlayers: 8,
    });
    await adminExecute(
      `INSERT INTO slot_role_requirement (slot_id, role_type, role_count, difficulty)
       VALUES (?, 'DM', 1, 'B')`,
      [slotId],
    );

    const today = nowLocal().slice(0, 10);
    const counts = await request(app.getHttpServer())
      .get('/api/store/overview/pending-counts')
      .query({ shopId: '9107', date: today })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(counts.body.data.pending.missingDm).toBe(0);

    const landing = await request(app.getHttpServer())
      .get('/api/tasks')
      .query({ shopId: '9107', date: today, status: 'PENDING', role: 'DM' })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(landing.body.data.list).toHaveLength(0);

    const overview = await request(app.getHttpServer())
      .get('/api/store/overview/shops')
      .query({ date: today })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const row = overview.body.data.shops.find(
      (item: { shopId: string }) => item.shopId === '9107',
    );
    expect(row.pending.missingDm).toBe(0);
    expect(row.anomalyFlags).toContain('DISPATCH_GAP');
  });

  it('AC-C03 9106 退款失败：chip=1、退款筛选默认 1 条、已退款不重复计', async () => {
    await ensureAcShop(9106, 'e2e 退款店');
    const token = await login('13800000000');
    const tomorrow = localDateTime(24 * 60).slice(0, 10);
    const slotId = await createDirectSlot({
      shopId: 9106,
      roomId: 2,
      startAt: `${tomorrow} 03:45:00`,
      status: 'CONFIRMED',
      minPlayers: 2,
      maxPlayers: 8,
    });
    const order = await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, mode, seats, contact_name, contact_phone,
                                  total_amount, deposit_amount, paid_amount, status, refund_status, channel)
       VALUES (?, 9106, ?, 'GROUP', 2, 'e2e 退款', '13900009106', 33600, 10000, 33600,
               'CONFIRMED', 'FAILED', 'OFFLINE')`,
      [`SHAC${Date.now()}`.slice(0, 24), slotId],
    );
    const orderId = Number((order as { insertId: number }).insertId);
    await adminExecute(
      `INSERT INTO refund_record (order_id, refund_no, amount, status, fail_reason)
       VALUES (?, ?, 10000, 'FAILED', 'e2e 模拟退款失败')`,
      [orderId, `RFAC${Date.now()}`.slice(0, 32)],
    );

    const today = nowLocal().slice(0, 10);
    const counts = await request(app.getHttpServer())
      .get('/api/store/overview/pending-counts')
      .query({ shopId: '9106', date: today })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(counts.body.data.pending.refundPending).toBe(1);

    const pending = await request(app.getHttpServer())
      .get('/api/orders')
      .query({ shopId: '9106', refund: 'pending', pageSize: '50' })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(pending.body.data.total).toBe(1);
    expect(pending.body.data.list[0]).toMatchObject({
      status: 'CONFIRMED',
      refundStatus: 'FAILED',
    });

    const refunded = await request(app.getHttpServer())
      .get('/api/orders')
      .query({ shopId: '9106', refund: 'refunded', pageSize: '50' })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(refunded.body.data.total).toBe(0);
  });

  it('AC-C04 5 个 chip 无 pendingReset；待开 chip = 列表行数且带 slotId 可进检查', async () => {
    const today = nowLocal().slice(0, 10);
    const before = await request(app.getHttpServer())
      .get('/api/store/overview/pending-counts')
      .query({ shopId: '1', date: today })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(Object.keys(before.body.data.pending).sort()).toEqual([
      'diff1',
      'grouping',
      'missingDm',
      'pendingStart',
      'refundPending',
    ]);
    expect(before.body.data.pending).not.toHaveProperty('pendingReset');

    const slotId = await createDirectSlot({
      shopId: 1,
      roomId: 2,
      startAt: localDateTime(0),
      status: 'CONFIRMED',
      minPlayers: 4,
      maxPlayers: 8,
    });
    try {
      const after = await request(app.getHttpServer())
        .get('/api/store/overview/pending-counts')
        .query({ shopId: '1', date: today })
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200);
      expect(after.body.data.pending.pendingStart).toBe(
        before.body.data.pending.pendingStart + 1,
      );

      // PS-02 落页用同一条件渲染列表，行数必须与 chip 相等
      const overview = await request(app.getHttpServer())
        .get('/api/store/reports/overview')
        .query({ shopId: '1', date: today })
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200);
      const rows = overview.body.data.timeline.filter(
        (slot: { status: string; startAt: string }) =>
          slot.status === 'CONFIRMED' &&
          new Date(slot.startAt).getTime() <= Date.now() + 30 * 60 * 1000,
      );
      expect(after.body.data.pending.pendingStart).toBe(rows.length);

      const checklist = await request(app.getHttpServer())
        .get(`/api/checklists/${slotId}`)
        .query({ type: 'OPEN' })
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200);
      expect(checklist.body.data.slotId).toBe(String(slotId));
    } finally {
      await adminExecute(
        `DELETE FROM checklist_record_item WHERE record_id IN
           (SELECT id FROM checklist_record WHERE slot_id = ?)`,
        [slotId],
      );
      await adminExecute('DELETE FROM checklist_record WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM task WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM slot_role_requirement WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]);
    }
  });
});
