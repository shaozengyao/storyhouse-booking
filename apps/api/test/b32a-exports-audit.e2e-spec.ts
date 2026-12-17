import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { promises as fs } from 'node:fs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * B3-2a 导出中心（PS-21）与审计查询（PS-28）e2e：
 * 四类 CSV（金额分→元、默认脱敏、明文二次确认）、超阈值异步、失败重试不重复计数、
 * 导出留痕、审计筛选/分页/导出、越权 403 留痕与门店隔离。
 * 说明：setup-env.ts 将导出阈值设为 2，用于同时覆盖同步与异步路径。
 */
describe('B3-2a 导出中心与审计查询 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;

  const suffix = String(Date.now()).slice(-6);
  const date = '2026-12-10';

  let managerToken = '';
  let frontToken = '';
  let opsToken = '';
  let managerId = 0;
  let frontId = 0;
  let opsId = 0;
  let shopId = 0;

  const orderIds: number[] = [];
  const refundIds: number[] = [];
  const addonIds: number[] = [];
  const taskIds: number[] = [];
  const slotIds: number[] = [];
  const exportIds: number[] = [];

  const http = () => request(app.getHttpServer());

  async function login(phone: string): Promise<string> {
    const response = await http().post('/api/auth/login').send({ phone, code: '123456' }).expect(200);
    return response.body.data.accessToken as string;
  }

  async function waitTask(
    token: string,
    id: string,
    expected: string[] = ['SUCCESS', 'FAILED', 'PARTIAL', 'EXPIRED'],
    timeoutMs = 10000,
  ): Promise<Record<string, unknown>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const response = await http()
        .get(`/api/store/exports/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const task = response.body.data as Record<string, unknown>;
      if (expected.includes(String(task.status))) {
        return task;
      }
      if (Date.now() > deadline) {
        throw new Error(`导出任务 ${id} 未在 ${timeoutMs}ms 内到达状态 ${expected.join('/')}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }

  async function waitAudit(action: string, min = 1): Promise<number> {
    const deadline = Date.now() + 5000;
    for (;;) {
      const row = await db.queryOne<{ total: number }>(
        'SELECT COUNT(*) AS total FROM audit_log WHERE action = ?',
        [action],
      );
      const total = Number(row?.total ?? 0);
      if (total >= min) {
        return total;
      }
      if (Date.now() > deadline) {
        throw new Error(`审计动作 ${action} 未记录（期望 >= ${min}，实际 ${total}）`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  function createPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      exportType: 'ORDER',
      shopId: String(shopId),
      from: date,
      to: date,
      idempotencyKey: `b32a-${suffix}-${Math.random().toString(36).slice(2, 8)}`,
      ...overrides,
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    managerToken = await login('13800000000');
    frontToken = await login('13800000002');
    opsToken = await login('13800000005');

    const manager = await db.queryOne<{ id: number; shopId: number }>(
      `SELECT u.id, sm.shop_id AS shopId
         FROM user_account u JOIN shop_member sm ON sm.user_id = u.id
        WHERE u.phone = '13800000000' AND sm.role_code = 'SHOP_MANAGER'
        ORDER BY sm.shop_id LIMIT 1`,
    );
    managerId = Number(manager?.id ?? 0);
    shopId = Number(manager?.shopId ?? 0);
    const front = await db.queryOne<{ id: number }>(
      `SELECT id FROM user_account WHERE phone = '13800000002' LIMIT 1`,
    );
    frontId = Number(front?.id ?? 0);
    const ops = await db.queryOne<{ id: number }>(
      `SELECT id FROM user_account WHERE phone = '13800000005' LIMIT 1`,
    );
    opsId = Number(ops?.id ?? 0);
    expect(shopId).toBeGreaterThan(0);

    const theme = await db.queryOne<{ id: number }>(
      'SELECT id FROM theme WHERE shop_id = ? ORDER BY id LIMIT 1',
      [shopId],
    );
    const room = await db.queryOne<{ id: number }>(
      'SELECT id FROM room WHERE shop_id = ? ORDER BY id LIMIT 1',
      [shopId],
    );
    expect(theme?.id).toBeTruthy();
    expect(room?.id).toBeTruthy();
    const slotMinute = String(Number(suffix.slice(-2)) % 60).padStart(2, '0');
    const slot = (await adminExecute(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, sale_mode,
          min_players, max_players, package_price, seat_price, status)
       VALUES (?, ?, ?, ?, ?, 120, 'GROUP', 4, 8, 128800, 16800, 'PUBLISHED')`,
      [
        shopId,
        theme!.id,
        room!.id,
        `${date} 14:${slotMinute}:00`,
        `${date} 16:${slotMinute}:00`,
      ],
    )) as { insertId: number };
    slotIds.push(Number(slot.insertId));
    const slotId = Number(slot.insertId);

    const staffRows = await db.query<{ id: number; phone: string }>(
      'SELECT id, phone FROM staff WHERE home_shop_id = ? ORDER BY id LIMIT 2',
      [shopId],
    );
    expect(staffRows.length).toBeGreaterThanOrEqual(2);

    let skus = await db.query<{ id: number }>(
      'SELECT id FROM addon_sku WHERE shop_id = ? ORDER BY id LIMIT 2',
      [shopId],
    );
    while (skus.length < 2) {
      const inserted = (await adminExecute(
        `INSERT INTO addon_sku (shop_id, sku_type, name, price, duration_min, buffer_min, capacity_per_slot)
         VALUES (?, 'PHOTO_SHOOT', ?, 8800, 30, 10, 5)`,
        [shopId, `B32A 跟拍${skus.length + 1}`],
      )) as { insertId: number };
      skus = [...skus, { id: Number(inserted.insertId) }];
    }

    const orders = [
      { no: `SHB32A${suffix}01`, amount: 128800, deposit: 38640, phone: '13800138001', name: '张三', at: '10:00:00' },
      { no: `SHB32A${suffix}02`, amount: 50000, deposit: 15000, phone: '13800138002', name: '李四', at: '11:00:00' },
      { no: `SHB32A${suffix}03`, amount: 9900, deposit: 3000, phone: '13800138003', name: '王五', at: '12:00:00' },
    ];
    for (const item of orders) {
      const inserted = (await adminExecute(
        `INSERT INTO booking_order
           (order_no, shop_id, slot_id, mode, seats, contact_name, contact_phone,
            total_amount, deposit_amount, paid_amount, refunded_amount, status, channel,
            paid_at, created_at)
         VALUES (?, ?, ?, 'GROUP', 2, ?, ?, ?, ?, ?, 0, 'CONFIRMED', 'OFFLINE', ?, ?)`,
        [
          item.no,
          shopId,
          slotId,
          item.name,
          item.phone,
          item.amount,
          item.deposit,
          item.amount,
          `${date} ${item.at}`,
          `${date} ${item.at}`,
        ],
      )) as { insertId: number };
      orderIds.push(Number(inserted.insertId));
    }

    const refund = (await adminExecute(
      `INSERT INTO refund_record
         (order_id, refund_no, amount, reason, status, requested_at, finished_at, shop_id, created_at)
       VALUES (?, ?, 3000, 'B3-2a 测试退款', 'SUCCESS', ?, ?, ?, ?)`,
      [orderIds[0], `RFB32A${suffix}`, `${date} 13:00:00`, `${date} 13:05:00`, shopId, `${date} 13:00:00`],
    )) as { insertId: number };
    refundIds.push(Number(refund.insertId));
    await adminExecute(
      `INSERT INTO refund_item
         (shop_id, order_id, refund_id, item_type, ref_id, item_name, rule_code, rule_text, amount, status, finished_at)
       VALUES (?, ?, ?, 'TICKET', 0, '票款', 'R_TICKET', '开场前可退', 3000, 'SUCCESS', ?),
              (?, ?, ?, 'DEPOSIT', 0, '押金', 'R_RENTAL', '押金仅展示', 5000, 'EXCLUDED', NULL)`,
      [
        shopId,
        orderIds[0],
        refundIds[0],
        `${date} 13:05:00`,
        shopId,
        orderIds[0],
        refundIds[0],
      ],
    );

    for (const [index, addon] of [
      { amount: 8800, deposit: 2000, status: 'PAID', at: '11:00:00', name: 'B32A 跟拍' },
      { amount: 3000, deposit: 0, status: 'DONE', at: '12:00:00', name: 'B32A 精修' },
    ].entries()) {
      const inserted = (await adminExecute(
        `INSERT INTO order_addon
           (shop_id, order_id, slot_id, sku_id, sku_type, sku_name, qty, unit_price,
            deposit_amount, amount, paid_amount, status, service_start_at, service_end_at, created_at)
         VALUES (?, ?, ?, ?, 'PHOTO_SHOOT', ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          shopId,
          orderIds[0],
          slotId,
          skus[index].id,
          addon.name,
          addon.amount,
          addon.deposit,
          addon.amount,
          addon.amount,
          addon.status,
          `${date} ${addon.at}`,
          `${date} 23:00:00`,
          `${date} ${addon.at}`,
        ],
      )) as { insertId: number };
      addonIds.push(Number(inserted.insertId));
    }

    for (let index = 0; index < 2; index += 1) {
      const inserted = (await adminExecute(
        `INSERT INTO task
           (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
            status, assigned_at, confirm_at)
         VALUES (?, ?, ?, ?, '测试角色', 'B', 'PER_SHOW', 30000, 'CONFIRMED', ?, ?)`,
        [
          shopId,
          slotId,
          staffRows[index].id,
          index === 0 ? 'DM' : 'NPC',
          `${date} 09:00:00`,
          `${date} 09:10:00`,
        ],
      )) as { insertId: number };
      taskIds.push(Number(inserted.insertId));
    }
  }, 60000);

  afterAll(async () => {
    const ids = (list: number[]) => (list.length ? list.join(',') : '0');
    if (exportIds.length) {
      await adminExecute(`DELETE FROM export_task WHERE id IN (${ids(exportIds)})`).catch(() => undefined);
    }
    await adminExecute('DELETE FROM export_task WHERE shop_id = ? AND CAST(filter_json AS CHAR) LIKE ?', [
      shopId,
      `%b32a-${suffix}%`,
    ]).catch(() => undefined);
    await adminExecute(
      `DELETE FROM audit_log WHERE object_type = 'export' AND object_id IN (${ids(exportIds)})`,
    ).catch(() => undefined);
    await adminExecute(
      `DELETE FROM audit_log
        WHERE (object_type = 'export' AND object_id IN (${ids(exportIds)}))
           OR action IN ('AUDIT_LOG_EXPORT', 'EXPORT_ACCESS_DENIED', 'AUDIT_LOG_ACCESS_DENIED')
              AND created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
    ).catch(() => undefined);
    await adminExecute(`DELETE FROM refund_item WHERE refund_id IN (${ids(refundIds)})`).catch(
      () => undefined,
    );
    await adminExecute(`DELETE FROM refund_record WHERE id IN (${ids(refundIds)})`).catch(
      () => undefined,
    );
    await adminExecute(`DELETE FROM order_addon WHERE id IN (${ids(addonIds)})`).catch(() => undefined);
    await adminExecute(`DELETE FROM task WHERE id IN (${ids(taskIds)})`).catch(() => undefined);
    await adminExecute(`DELETE FROM booking_order WHERE id IN (${ids(orderIds)})`).catch(() => undefined);
    await adminExecute(`DELETE FROM slot WHERE id IN (${ids(slotIds)})`).catch(() => undefined);
    await fs.rm(process.env.EXPORT_DIR ?? '/tmp/storyhouse-b32a-exports', {
      recursive: true,
      force: true,
    }).catch(() => undefined);
    if (app) {
      await app.close();
    }
  });

  it('订单导出：超阈值转异步、状态可查、分转元与默认脱敏', async () => {
    const created = await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(createPayload())
      .expect(201);
    const task = created.body.data as Record<string, unknown>;
    exportIds.push(Number(task.id));
    expect(task.status).toBe('PENDING');
    expect(task.exportType).toBe('ORDER');

    const finished = await waitTask(managerToken, String(task.id));
    expect(finished.status).toBe('SUCCESS');
    expect(Number(finished.rowCount)).toBe(3);
    expect(Array.isArray(finished.columns)).toBe(true);
    expect((finished.columns as string[]).length).toBe(18);

    const detail = await http()
      .get(`/api/store/exports/${task.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const trail = detail.body.data.auditTrail as Array<Record<string, unknown>>;
    expect(trail.some((item) => item.action === 'EXPORT_CREATE')).toBe(true);

    const file = await http()
      .get(`/api/store/exports/${task.id}/download`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    const csv = file.text;
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('导出类型,订单');
    expect(csv).toContain('订单号,门店,主题,场地,开场时间');
    expect(csv).toContain('1288.00');
    expect(csv).toContain('500.00');
    expect(csv).toContain('99.00');
    expect(csv).toContain('138****8001');
    expect(csv).not.toContain('13800138001');
    expect(csv).not.toContain('wechat_openid');
  });

  it('退款导出含分项：押金标记仅展示', async () => {
    const created = await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(createPayload({ exportType: 'REFUND' }))
      .expect(201);
    const task = created.body.data as Record<string, unknown>;
    exportIds.push(Number(task.id));
    const finished = await waitTask(managerToken, String(task.id));
    expect(finished.status).toBe('SUCCESS');
    expect(Number(finished.rowCount)).toBe(2);

    const file = await http()
      .get(`/api/store/exports/${task.id}/download`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(file.text).toContain('导出类型,退款（含分项）');
    expect(file.text).toContain('票款');
    expect(file.text).toContain('押金');
    expect(file.text).toContain('押金（仅展示，不计营收）');
    expect(file.text).toContain('30.00');
    expect(file.text).toContain('50.00');
  });

  it('加购与员工任务导出：列与页面一致，金额分转元', async () => {
    const addon = await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(createPayload({ exportType: 'ADDON' }))
      .expect(201);
    exportIds.push(Number(addon.body.data.id));
    const addonTask = await waitTask(managerToken, String(addon.body.data.id));
    expect(addonTask.status).toBe('SUCCESS');
    expect(Number(addonTask.rowCount)).toBe(2);
    const addonFile = await http()
      .get(`/api/store/exports/${addon.body.data.id}/download`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(addonFile.text).toContain('加购单号,订单号,门店');
    expect(addonFile.text).toContain('押金(元·仅展示)');
    expect(addonFile.text).toContain('88.00');

    const staffTask = await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(createPayload({ exportType: 'STAFF_TASK' }))
      .expect(201);
    exportIds.push(Number(staffTask.body.data.id));
    const task = await waitTask(managerToken, String(staffTask.body.data.id));
    expect(task.status).toBe('SUCCESS');
    expect(Number(task.rowCount)).toBe(2);
    const staffFile = await http()
      .get(`/api/store/exports/${staffTask.body.data.id}/download`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(staffFile.text).toContain('任务号,门店,主题,场地,开场时间');
    expect(staffFile.text).toContain('按场');
    expect(staffFile.text).toContain('138****');
  });

  it('明文导出：未二次确认 422；确认后单独审计且手机号不脱敏', async () => {
    await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(createPayload({ plain: true }))
      .expect(422);

    const created = await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(createPayload({ plain: true, confirmPlain: true }))
      .expect(201);
    const task = created.body.data as Record<string, unknown>;
    exportIds.push(Number(task.id));
    const finished = await waitTask(managerToken, String(task.id));
    expect(finished.status).toBe('SUCCESS');
    expect(finished.masked).toBe(false);

    const file = await http()
      .get(`/api/store/exports/${task.id}/download`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(file.text).toContain('13800138001');
    expect(file.text).toContain('否（明文导出，已二次确认并单独审计）');

    await waitAudit('EXPORT_PLAIN');
    const auditRows = await db.query<{ afterData: Record<string, unknown> }>(
      `SELECT after_data AS afterData FROM audit_log WHERE action = 'EXPORT_PLAIN' AND object_id = ?`,
      [task.id],
    );
    expect(auditRows.length).toBeGreaterThanOrEqual(1);
    const after =
      typeof auditRows[0].afterData === 'string'
        ? (JSON.parse(auditRows[0].afterData) as Record<string, unknown>)
        : auditRows[0].afterData;
    expect(after.masked).toBe(false);
  });

  it('越权 403 且留痕：前台无导出/审计权限、跨店导出被拒', async () => {
    await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${frontToken}`)
      .send(createPayload({ exportType: 'ADDON' }))
      .expect(403);

    await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(createPayload({ shopId: '999999' }))
      .expect(403);

    await http()
      .get('/api/store/audit-logs')
      .set('Authorization', `Bearer ${frontToken}`)
      .expect(403);

    await waitAudit('EXPORT_ACCESS_DENIED', 2);
    await waitAudit('AUDIT_LOG_ACCESS_DENIED', 1);
    const denied = await db.queryOne<{ total: number; otherShop: number }>(
      `SELECT COUNT(*) AS total,
              SUM(shop_id = 999999) AS otherShop
         FROM audit_log
        WHERE action = 'EXPORT_ACCESS_DENIED'
          AND JSON_UNQUOTE(JSON_EXTRACT(after_data, '$.result')) = 'DENIED'`,
    );
    expect(Number(denied?.total ?? 0)).toBeGreaterThanOrEqual(2);
    expect(Number(denied?.otherShop ?? 0)).toBeGreaterThanOrEqual(1);
  });

  it('重试不重复计数；文件过期不可下载', async () => {
    const created = await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(createPayload())
      .expect(201);
    const task = created.body.data as Record<string, unknown>;
    exportIds.push(Number(task.id));
    await waitTask(managerToken, String(task.id));

    await adminExecute(
      `UPDATE export_task SET status = 'FAILED', row_count = 99, error_message = '模拟超时' WHERE id = ?`,
      [task.id],
    );
    const retried = await http()
      .post(`/api/store/exports/${task.id}/retry`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    expect(['PENDING', 'RUNNING', 'SUCCESS']).toContain(String(retried.body.data.status));
    const finished = await waitTask(managerToken, String(task.id));
    expect(finished.status).toBe('SUCCESS');
    expect(Number(finished.rowCount)).toBe(3);

    await adminExecute(`UPDATE export_task SET expires_at = '2000-01-01 00:00:00' WHERE id = ?`, [
      task.id,
    ]);
    const expired = await http()
      .get(`/api/store/exports/${task.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(expired.body.data.status).toBe('EXPIRED');
    expect(expired.body.data.fileUrl).toBeNull();
    await http()
      .get(`/api/store/exports/${task.id}/download`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(404);
  });

  it('审计查询：多条件筛选、稳定分页、详情与导出', async () => {
    const filtered = await http()
      .get('/api/store/audit-logs')
      .query({ shopId, action: 'EXPORT_CREATE', result: 'SUCCESS', pageSize: 100 })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(filtered.body.data.total).toBeGreaterThanOrEqual(2);
    for (const row of filtered.body.data.list as Array<Record<string, unknown>>) {
      expect(row.action).toBe('EXPORT_CREATE');
      expect(row.result).toBe('SUCCESS');
    }

    const byActor = await http()
      .get('/api/store/audit-logs')
      .query({ shopId, actor: String(managerId), objectType: 'export', pageSize: 100 })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(byActor.body.data.total).toBeGreaterThanOrEqual(2);

    const page1 = await http()
      .get('/api/store/audit-logs')
      .query({ shopId, page: 1, pageSize: 1 })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const page2 = await http()
      .get('/api/store/audit-logs')
      .query({ shopId, page: 2, pageSize: 1 })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(page1.body.data.list[0].id).not.toBe(page2.body.data.list[0].id);
    expect(Number(page1.body.data.list[0].id)).toBeGreaterThan(
      Number(page2.body.data.list[0].id),
    );

    const detail = await http()
      .get(`/api/store/audit-logs/${page1.body.data.list[0].id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(detail.body.data).toHaveProperty('before');
    expect(detail.body.data).toHaveProperty('after');

    const exported = await http()
      .get('/api/store/audit-logs/export')
      .query({ shopId, action: 'EXPORT_CREATE' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(exported.headers['content-type']).toContain('text/csv');
    expect(exported.text).toContain('导出类型,审计查询');
    expect(exported.text).toContain('动作');
    expect(exported.text).toContain('EXPORT_CREATE');
    await waitAudit('AUDIT_LOG_EXPORT');
  });

  it('区域运营：审计只读可查，导出生成仍 403', async () => {
    await http()
      .get('/api/store/audit-logs')
      .query({ shopId })
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(200);
    await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${opsToken}`)
      .send(createPayload({ exportType: 'ADDON' }))
      .expect(403);
  });
});
