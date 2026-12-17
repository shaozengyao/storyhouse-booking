import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * B3-3b 幂等回归（AC-B33-07）。
 *
 * 五条写链路重复提交都必须只产生一条记录：
 * 建单（Idempotency-Key 重放）、派单（重复派单 409）、加购（Idempotency-Key 重放）、
 * 退款（重复退款 409）、补位邀请（同场同人 1 条）。
 *
 * 产物：apps/api/test-results/b33b-idempotency.{json,md}
 */
jest.setTimeout(180_000);

interface FlowResult {
  flow: string;
  endpoint: string;
  firstStatus: number;
  secondStatus: number;
  recordCount: number;
  expectedCount: number;
  passed: boolean;
  detail: string;
  /** 加购幂等：首次/重放响应的 addonId，供报告直接从响应复核「同 ID」 */
  addonId?: string;
  replayAddonId?: string;
  /** 退款幂等：首次响应的 refundId；重放为 409，无新 ID 时留空 */
  refundId?: string;
  replayRefundId?: string;
}

const REPORT_DIR = join(__dirname, '..', 'test-results');

describe('B3-3b 幂等回归 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  const http = () => request(app.getHttpServer());

  const suffix = String(Date.now()).slice(-8);
  const createdSlots: number[] = [];
  const createdOrders: number[] = [];
  const results: FlowResult[] = [];
  let playerToken = '';
  let managerToken = '';
  let playerUserId = 0;
  const previousStaffFlag = process.env.V1_STAFF_NAMESPACE_ENABLED;

  function formatLocal(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
      date.getHours(),
    )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  async function createSlot(offsetDays: number): Promise<number> {
    const start = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 120 * 60 * 1000);
    const result = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 120, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               'PUBLISHED', 1, ?, 0)`,
      [formatLocal(start), formatLocal(end), formatLocal(new Date(Date.now() + 24 * 60 * 60 * 1000))],
    )) as { insertId?: number };
    const slotId = Number(result.insertId);
    createdSlots.push(slotId);
    return slotId;
  }

  async function createPaidOrder(slotId: number, paid = 24000): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, mode, seats, contact_name,
         contact_phone, total_amount, deposit_amount, paid_amount, status, channel, paid_at)
       VALUES (?, 1, ?, ?, 'GROUP', 2, '幂等回归', '13900000001', ?, 7200, ?, 'CONFIRMED', 'MINI', ?)`,
      [
        `ID${suffix}${createdOrders.length}`,
        slotId,
        playerUserId,
        paid,
        paid,
        formatLocal(new Date()),
      ],
    )) as { insertId?: number };
    const orderId = Number(result.insertId);
    createdOrders.push(orderId);
    return orderId;
  }

  async function count(sql: string, params: unknown[] = []): Promise<number> {
    const row = await db.queryOne<{ total: number }>(sql, params);
    return Number(row?.total ?? 0);
  }

  beforeAll(async () => {
    process.env.V1_STAFF_NAMESPACE_ENABLED = 'true';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    const player = await db.queryOne<{ id: number; phone: string }>(
      `SELECT id, phone FROM user_account WHERE phone = '13900000001' LIMIT 1`,
    );
    if (!player) throw new Error('缺少演示玩家 13900000001，请先执行 npm run seed');
    playerUserId = Number(player.id);

    const mini = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    playerToken = mini.body.data.accessToken;
    const manager = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456', accountType: 'STAFF' })
      .expect(200);
    managerToken = manager.body.data.accessToken;
  });

  afterAll(async () => {
    for (const orderId of createdOrders) {
      await adminExecute('DELETE FROM refund_item WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM refund_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM order_addon WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM idempotency_record WHERE resource_id = ? AND resource_type IN (?, ?)', [
        orderId,
        'booking_order',
        'order_addon',
      ]).catch(() => undefined);
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]).catch(() => undefined);
    }
    for (const slotId of createdSlots) {
      await adminExecute('DELETE FROM gap_invite WHERE slot_id = ?', [slotId]).catch(() => undefined);
      await adminExecute('DELETE FROM task WHERE slot_id = ?', [slotId]).catch(() => undefined);
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]).catch(() => undefined);
    }
    if (previousStaffFlag === undefined) delete process.env.V1_STAFF_NAMESPACE_ENABLED;
    else process.env.V1_STAFF_NAMESPACE_ENABLED = previousStaffFlag;
    await app?.close();
  });

  it('建单：同 Idempotency-Key 重放不产生第二张订单', async () => {
    const slotId = await createSlot(30);
    const key = `b33b-order-${suffix}`;
    const body = {
      slotId: String(slotId),
      mode: 'GROUP',
      seats: 2,
      contactName: '幂等回归',
      contactPhone: '13900000001',
      channel: 'MINI',
      rulesAccepted: true,
    };
    const first = await http()
      .post('/api/mini/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .set('Idempotency-Key', key)
      .send(body)
      .expect(201);
    const second = await http()
      .post('/api/mini/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .set('Idempotency-Key', key)
      .send(body)
      .expect(201);

    const firstOrderId = String(first.body.data.orderId ?? first.body.data.id ?? '');
    const secondOrderId = String(second.body.data.orderId ?? second.body.data.id ?? '');
    expect(firstOrderId).toBeTruthy();
    expect(secondOrderId).toBe(firstOrderId);

    const recordCount = await count(
      'SELECT COUNT(*) AS total FROM booking_order WHERE slot_id = ? AND user_id = ?',
      [slotId, playerUserId],
    );
    results.push({
      flow: '建单',
      endpoint: 'POST /api/mini/orders',
      firstStatus: first.status,
      secondStatus: second.status,
      recordCount,
      expectedCount: 1,
      passed: recordCount === 1 && secondOrderId === firstOrderId,
      detail: `orderId=${firstOrderId}，重放 orderId=${secondOrderId}，记录数=${recordCount}`,
    });
    expect(recordCount).toBe(1);
  });

  it('派单：重复派单 409 且只留一条任务', async () => {
    const slotId = await createSlot(31);
    const body = { staffId: '1', roleType: 'DM' };
    const first = await http()
      .post(`/api/store/slots/${slotId}/assign`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send(body)
      .expect(201);
    const second = await http()
      .post(`/api/store/slots/${slotId}/assign`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send(body);

    expect(second.status).toBe(409);
    const recordCount = await count('SELECT COUNT(*) AS total FROM task WHERE slot_id = ?', [slotId]);
    results.push({
      flow: '派单',
      endpoint: 'POST /api/store/slots/:slotId/assign',
      firstStatus: first.status,
      secondStatus: second.status,
      recordCount,
      expectedCount: 1,
      passed: recordCount === 1 && second.status === 409,
      detail: `taskId=${String(first.body.data.taskId)}，第二次 ${second.status}，任务数=${recordCount}`,
    });
    expect(recordCount).toBe(1);
  });

  it('加购：同 Idempotency-Key 重放不产生第二条加购', async () => {
    const slotId = await createSlot(32);
    const orderId = await createPaidOrder(slotId, 12000);
    const key = `b33b-addon-${suffix}`;
    const body = { skuId: '1', qty: 1 };

    const send = () =>
      http()
        .post(`/api/store/cashier/orders/${orderId}/addons`)
        .set('Authorization', `Bearer ${managerToken}`)
        .set('Idempotency-Key', key)
        .send(body);
    const first = await send();
    const second = await send();

    expect([200, 201]).toContain(first.status);
    // 加购接口回放的是「订单加购列表」，从响应里按 SKU 取 addonId 供报告复核
    const addonIdOf = (body: { data?: { addons?: Array<{ id?: string; skuId?: string }> } }): string => {
      const list = Array.isArray(body?.data?.addons) ? body.data!.addons! : [];
      const hit = list.find((item) => String(item.skuId) === '1');
      return String(hit?.id ?? '');
    };
    const addonId = addonIdOf(first.body);
    const replayAddonId = addonIdOf(second.body);
    const recordCount = await count('SELECT COUNT(*) AS total FROM order_addon WHERE order_id = ?', [orderId]);
    results.push({
      flow: '加购',
      endpoint: 'POST /api/store/cashier/orders/:orderId/addons',
      firstStatus: first.status,
      secondStatus: second.status,
      recordCount,
      expectedCount: 1,
      passed:
        recordCount === 1 && second.status === first.status && Boolean(addonId) && replayAddonId === addonId,
      detail: `addonId=${addonId}，重放 addonId=${replayAddonId || '<空>'}（${second.status}），加购记录=${recordCount}`,
      addonId,
      replayAddonId,
    });
    expect(recordCount).toBe(1);
    expect(addonId).toBeTruthy();
    expect(replayAddonId).toBe(addonId);
  });

  it('退款：重复提交 409 且只留一条退款单', async () => {
    const slotId = await createSlot(33);
    const orderId = await createPaidOrder(slotId, 24000);
    const body = { orderId: String(orderId), scope: 'FULL', reason: '幂等回归整单退款' };

    const first = await http()
      .post('/api/store/refunds')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(body);
    expect(first.status).toBe(201);
    const second = await http()
      .post('/api/store/refunds')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(body);
    expect([409, 422]).toContain(second.status);

    // 退款创建返回退款详情：refundId 在 data.refund 下
    const refundId = String(first.body.data?.refund?.refundId ?? '');
    const replayRefundId = String(second.body.data?.refund?.refundId ?? '');
    const recordCount = await count('SELECT COUNT(*) AS total FROM refund_record WHERE order_id = ?', [
      orderId,
    ]);
    results.push({
      flow: '退款',
      endpoint: 'POST /api/store/refunds',
      firstStatus: first.status,
      secondStatus: second.status,
      recordCount,
      expectedCount: 1,
      passed: recordCount === 1 && [409, 422].includes(second.status) && Boolean(refundId),
      detail: `refundId=${refundId}，重放 refundId=${replayRefundId || '<未新建>'}（${second.status}），退款单=${recordCount}`,
      refundId,
      replayRefundId,
    });
    expect(recordCount).toBe(1);
    expect(refundId).toBeTruthy();
    expect(replayRefundId).toBe('');
  });

  it('邀请：同场同人重复邀请不产生第二条记录', async () => {
    const slotId = await createSlot(34);
    await adminExecute(
      `INSERT INTO slot_role_requirement (slot_id, role_type, role_count, difficulty)
       VALUES (?, 'NPC', 1, 'B')`,
      [slotId],
    );
    const body = { roleType: 'NPC', staffIds: [3] };

    const send = () =>
      http()
        .post(`/api/store/slots/${slotId}/staff-gap/invite`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send(body);
    const first = await send();
    expect(first.status).toBe(200);
    const firstInviteId = String(first.body.data?.invited?.[0]?.inviteId ?? '');
    const second = await send();
    expect(second.status).toBe(200);

    const recordCount = await count(
      'SELECT COUNT(*) AS total FROM gap_invite WHERE slot_id = ? AND staff_id = ?',
      [slotId, 3],
    );
    const secondInviteId = String(second.body.data?.invited?.[0]?.inviteId ?? firstInviteId);
    results.push({
      flow: '邀请',
      endpoint: 'POST /api/store/slots/:slotId/staff-gap/invite',
      firstStatus: first.status,
      secondStatus: second.status,
      recordCount,
      expectedCount: 1,
      passed: recordCount === 1 && secondInviteId === firstInviteId,
      detail: `inviteId=${firstInviteId}，重放 inviteId=${secondInviteId}，邀请记录=${recordCount}`,
    });
    expect(recordCount).toBe(1);
  });

  afterAll(() => {
    if (!results.length) return;
    mkdirSync(REPORT_DIR, { recursive: true });
    const passed = results.filter((item) => item.passed).length;
    writeFileSync(
      join(REPORT_DIR, 'b33b-idempotency.json'),
      `${JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2)}\n`,
    );
    const idTrace = (item: FlowResult): string => {
      if (item.addonId !== undefined) return `${item.addonId || '-'} → ${item.replayAddonId || '-'}`;
      if (item.refundId !== undefined) return `${item.refundId || '-'} → ${item.replayRefundId || '-'}`;
      return '—';
    };
    const lines = [
      '# B3-3b 幂等回归报告',
      '',
      `- 生成时间：${new Date().toISOString()}`,
      `- 链路 ${results.length} 条，通过 ${passed} 条，失败 ${results.length - passed} 条`,
      '',
      '| 链路 | 端点 | 首次 | 重放 | 记录数 | 结论 | ID（首次 → 重放） | 说明 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
      ...results.map(
        (item) =>
          `| ${item.flow} | \`${item.endpoint}\` | ${item.firstStatus} | ${item.secondStatus} | ${item.recordCount}/${item.expectedCount} | ${item.passed ? '通过' : '失败'} | ${idTrace(item)} | ${item.detail} |`,
      ),
      '',
    ];
    writeFileSync(join(REPORT_DIR, 'b33b-idempotency.md'), `${lines.join('\n')}\n`);
  });
});
