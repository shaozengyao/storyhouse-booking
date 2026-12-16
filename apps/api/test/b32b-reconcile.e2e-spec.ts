import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addDays, todayLocal } from '../src/common/utils/datetime';
import { DatabaseService } from '../src/database/database.service';
import { ReconcileRunsService } from '../src/modules/finance/reconcile-runs.service';
import { adminExecute } from './support/admin-db';

/**
 * B3-2b 日终对账与差异闭环（AC-B32-05/06/07/08/11）：
 * - 门店 × 日（Asia/Shanghai 半开区间）生成批次，票款/加购/退款与台账笔数金额对拍；
 * - 全等 MATCHED，否则 DIFF 并落差异明细；重复执行不重复入队；
 * - 结案必须给结论（补录/挂账/忽略）+ 原因，结案后批次收敛为 RESOLVED；
 * - 单店失败不影响其他店（PARTIAL），可单独重跑；
 * - mock 通道只覆盖线下登记口径，mock 支付不计入支付成功数；押金仅展示不计金额；
 * - 日终任务心跳由 CRON 批次推导，失败写审计告警。
 */
describe('B3-2b 日终对账与差异闭环 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let reconcileService: ReconcileRunsService;

  const suffix = String(Date.now()).slice(-6);
  const dayNumber = (Number(suffix) % 26) + 1;
  const date = `2026-11-${String(dayNumber).padStart(2, '0')}`;
  const nextDate = `2026-11-${String(dayNumber + 1).padStart(2, '0')}`;
  const yesterday = addDays(todayLocal(), -1).slice(0, 10);

  let managerToken = '';
  let frontToken = '';
  let opsToken = '';
  let managerId = 0;
  let shopId = 0;
  let otherShopId = 0;

  const slotIds: number[] = [];
  const orderIds: number[] = [];
  const paymentIds: number[] = [];
  const refundIds: number[] = [];
  const addonIds: number[] = [];

  const http = () => request(app.getHttpServer());

  async function login(phone: string): Promise<string> {
    const response = await http()
      .post('/api/auth/login')
      .send({ code: '123456', phone })
      .expect(200);
    return response.body.data.accessToken as string;
  }

  async function runReconcile(
    token: string,
    payload: Record<string, unknown>,
    expectStatus = 201,
  ): Promise<Record<string, any>> {
    const response = await http()
      .post('/api/store/finance/reconcile-runs')
      .set('Authorization', `Bearer ${token}`)
      .send(payload)
      .expect(expectStatus);
    return response.body;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);
    reconcileService = app.get(ReconcileRunsService);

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

    const minute = String(Number(suffix.slice(-2)) % 60).padStart(2, '0');
    const slot = (await adminExecute(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, sale_mode,
          min_players, max_players, package_price, seat_price, status)
       VALUES (?, ?, ?, ?, ?, 120, 'GROUP', 4, 8, 128800, 16800, 'PUBLISHED')`,
      [shopId, theme!.id, room!.id, `${date} 14:${minute}:00`, `${date} 16:${minute}:00`],
    )) as { insertId: number };
    slotIds.push(Number(slot.insertId));

    const order = (await adminExecute(
      `INSERT INTO booking_order
         (order_no, shop_id, slot_id, mode, seats, contact_name, contact_phone,
          total_amount, deposit_amount, paid_amount, refunded_amount, status, channel,
          paid_at, created_at)
       VALUES (?, ?, ?, 'GROUP', 2, 'B32B 测试客', '13800138100', 60000, 18000, 19000, 2000,
               'CONFIRMED', 'OFFLINE', ?, ?)`,
      [`SHB32B${suffix}`, shopId, slotIds[0], `${date} 10:00:00`, `${date} 09:50:00`],
    )) as { insertId: number };
    orderIds.push(Number(order.insertId));
    const orderId = orderIds[0];

    const payments = [
      {
        no: `B32BP${suffix}1`,
        type: 'DEPOSIT',
        provider: 'CASH',
        amount: 10000,
        at: `${date} 10:00:00`,
        raw: null,
        offline: true,
      },
      {
        no: `B32BP${suffix}2`,
        type: 'EXTRA',
        provider: 'OFFLINE_TRANSFER',
        amount: 3000,
        at: `${date} 11:00:00`,
        raw: null,
        offline: true,
      },
      {
        no: `B32BP${suffix}3`,
        type: 'DEPOSIT',
        provider: 'WECHAT',
        amount: 50000,
        at: `${date} 13:00:00`,
        raw: null,
        offline: false,
      },
      {
        no: `B32BP${suffix}4`,
        type: 'FULL',
        provider: 'CASH',
        amount: 5000,
        at: `${date} 23:40:00`,
        raw: null,
        offline: true,
      },
      {
        no: `B32BP${suffix}5`,
        type: 'FULL',
        provider: 'CASH',
        amount: 6000,
        at: `${nextDate} 00:10:00`,
        raw: null,
        offline: true,
      },
      {
        no: `B32BP${suffix}6`,
        type: 'DEPOSIT',
        provider: 'WECHAT',
        amount: 4000,
        at: `${date} 15:00:00`,
        raw: JSON.stringify({ offline: true, payMethod: 'WECHAT' }),
        offline: true,
      },
    ];
    for (const item of payments) {
      const inserted = (await adminExecute(
        `INSERT INTO payment_record
           (order_id, out_trade_no, pay_type, provider, amount, status, paid_at, raw_callback, collected_by)
         VALUES (?, ?, ?, ?, ?, 'SUCCESS', ?, ?, ?)`,
        [
          orderId,
          item.no,
          item.type,
          item.provider,
          item.amount,
          item.at,
          item.raw,
          item.offline ? managerId : null,
        ],
      )) as { insertId: number };
      paymentIds.push(Number(inserted.insertId));
    }

    const refundOk = (await adminExecute(
      `INSERT INTO refund_record
         (order_id, refund_no, amount, reason, status, requested_at, finished_at, shop_id, created_at)
       VALUES (?, ?, 2000, 'B3-2b 正常退款', 'SUCCESS', ?, ?, ?, ?)`,
      [
        orderId,
        `RFB32B${suffix}1`,
        `${date} 12:00:00`,
        `${date} 12:05:00`,
        shopId,
        `${date} 12:00:00`,
      ],
    )) as { insertId: number };
    refundIds.push(Number(refundOk.insertId));
    await adminExecute(
      `INSERT INTO refund_item
         (shop_id, order_id, refund_id, item_type, ref_id, item_name, rule_code, rule_text, amount, status, finished_at)
       VALUES (?, ?, ?, 'TICKET', 0, '票款', 'R_TICKET', '开场前可退', 2000, 'SUCCESS', ?),
              (?, ?, ?, 'DEPOSIT', 0, '租赁押金', 'R_RENTAL', '押金仅展示', 5000, 'EXCLUDED', NULL)`,
      [shopId, orderId, refundIds[0], `${date} 12:05:00`, shopId, orderId, refundIds[0]],
    );

    // 故意把退款归到别的门店：业务侧按 refund_record.shop_id 查不到，台账按订单门店仍计入 → 形成差异
    const refundMisattributed = (await adminExecute(
      `INSERT INTO refund_record
         (order_id, refund_no, amount, reason, status, requested_at, finished_at, shop_id, created_at)
       VALUES (?, ?, 500, 'B3-2b 归属错误退款', 'SUCCESS', ?, ?, 999999, ?)`,
      [orderId, `RFB32B${suffix}2`, `${date} 14:00:00`, `${date} 14:05:00`, `${date} 14:00:00`],
    )) as { insertId: number };
    refundIds.push(Number(refundMisattributed.insertId));

    const sku = await db.queryOne<{ id: number }>(
      'SELECT id FROM addon_sku WHERE shop_id = ? ORDER BY id LIMIT 1',
      [shopId],
    );
    expect(sku?.id).toBeTruthy();
    const addon = (await adminExecute(
      `INSERT INTO order_addon
         (shop_id, order_id, slot_id, sku_id, sku_type, sku_name, qty, unit_price,
          deposit_amount, amount, paid_amount, status, service_start_at, service_end_at, created_at)
       VALUES (?, ?, ?, ?, 'PHOTO_SHOOT', 'B32B 跟拍', 1, 3000, 5000, 3000, 3000, 'PAID', ?, ?, ?)`,
      [
        shopId,
        orderId,
        slotIds[0],
        sku!.id,
        `${date} 16:00:00`,
        `${date} 16:30:00`,
        `${date} 11:00:00`,
      ],
    )) as { insertId: number };
    addonIds.push(Number(addon.insertId));

    const otherShop = (await adminExecute(
      `INSERT INTO shop (name, city, address, phone, timezone, status)
       VALUES (?, 'B32B测试城', 'B32B 测试地址', '13800009999', 'Asia/Shanghai', 'ACTIVE')`,
      [`B32B 停用店 ${suffix}`],
    )) as { insertId: number };
    otherShopId = Number(otherShop.insertId);
  });

  afterAll(async () => {
    const ids = (list: number[]) => (list.length ? list.join(',') : '0');
    const shops = otherShopId ? `${shopId},${otherShopId}` : String(shopId);
    await adminExecute(
      `DELETE d FROM payment_reconcile_diff d
         JOIN payment_reconcile r ON r.id = d.reconcile_id
        WHERE r.shop_id IN (${shops}) AND r.reconcile_date IN (?, ?, ?)`,
      [date, nextDate, yesterday],
    ).catch(() => undefined);
    await adminExecute(
      `DELETE FROM payment_reconcile WHERE shop_id IN (${shops}) AND reconcile_date IN (?, ?, ?)`,
      [date, nextDate, yesterday],
    ).catch(() => undefined);
    await adminExecute(
      `DELETE FROM audit_log
        WHERE action IN ('FINANCE_RECONCILE_RUN', 'FINANCE_RECONCILE_RESOLVE', 'FINANCE_RECONCILE_ALERT')
          AND created_at >= DATE_SUB(NOW(), INTERVAL 2 HOUR)`,
    ).catch(() => undefined);
    await adminExecute(`DELETE FROM refund_item WHERE refund_id IN (${ids(refundIds)})`).catch(
      () => undefined,
    );
    await adminExecute(`DELETE FROM refund_record WHERE id IN (${ids(refundIds)})`).catch(
      () => undefined,
    );
    await adminExecute(`DELETE FROM order_addon WHERE id IN (${ids(addonIds)})`).catch(
      () => undefined,
    );
    await adminExecute(`DELETE FROM payment_record WHERE id IN (${ids(paymentIds)})`).catch(
      () => undefined,
    );
    await adminExecute(`DELETE FROM booking_order WHERE id IN (${ids(orderIds)})`).catch(
      () => undefined,
    );
    await adminExecute(`DELETE FROM slot WHERE id IN (${ids(slotIds)})`).catch(() => undefined);
    if (otherShopId) {
      await adminExecute('DELETE FROM shop_member WHERE shop_id = ?', [otherShopId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM shop WHERE id = ?', [otherShopId]).catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('初始批次为空，线上通道标注未接入，押金口径有提示', async () => {
    const response = await http()
      .get('/api/store/finance/reconcile-runs')
      .query({ shopId: String(shopId), date })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(response.body.code).toBe(0);
    const data = response.body.data;
    expect(data.list).toEqual([]);
    expect(data.total).toBe(0);
    expect(data.onlineChannel.connected).toBe(false);
    expect(data.onlineChannel.mockPaymentsExcluded).toBe(true);
    expect(data.onlineChannel.notice).toContain('线上通道未接入');
    expect(data.depositNotice).toContain('押金');
    expect(data.heartbeat.lastRunDate).toBeNull();
  });

  it('拒绝对账未来日期', async () => {
    const body = await runReconcile(
      managerToken,
      { shopId: String(shopId), date: '2999-01-01' },
      422,
    );
    expect(body.code).toBe(42200);
  });

  it('门店 × 日对账：全等才 MATCHED，本次有差异 → DIFF 并列明细', async () => {
    const body = await runReconcile(managerToken, { shopId: String(shopId), date });
    expect(body.code).toBe(0);
    const data = body.data;
    expect(data.status).toBe('DIFF');
    expect(data.timezone).toBe('Asia/Shanghai');
    expect(data.triggerType).toBe('MANUAL');
    expect(data.onlineChannel.connected).toBe(false);

    const run = data.results[0];
    expect(run.status).toBe('DIFF');
    // 票款：CASH 10000 + 23:40 CASH 5000 + 线下登记的微信 4000；mock 微信 50000 不计入
    expect(run.ticketCount).toBe(3);
    expect(run.ticketFen).toBe(19000);
    // 加购实收 3000；加购押金 5000 不计入
    expect(run.addonCount).toBe(1);
    expect(run.addonFen).toBe(3000);
    // 退款只认 shop_id 归属本店的 2000；归属错误的 500 留在台账侧形成差异
    expect(run.refundCount).toBe(1);
    expect(run.refundFen).toBe(2000);
    expect(run.businessCount).toBe(5);
    expect(run.businessFen).toBe(20000);
    expect(run.ledgerCount).toBe(6);
    expect(run.ledgerFen).toBe(19500);
    expect(run.countDelta).toBe(-1);
    expect(run.netDelta).toBe(500);
    expect(run.diffFen).toBe(500);
    expect(run.diffCount).toBe(1);
    expect(run.openDiffCount).toBe(1);
    expect(run.triggerType).toBe('MANUAL');
    expect(run.operatorName).toBe('演示店长');

    const countRow = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM payment_reconcile
        WHERE shop_id = ? AND reconcile_date = ? AND provider = 'OFFLINE'`,
      [shopId, date],
    );
    expect(Number(countRow?.total ?? 0)).toBe(1);

    const diff = await db.queryOne<Record<string, unknown>>(
      `SELECT d.biz_type AS bizType, d.biz_key AS bizKey, d.diff_type AS diffType,
              d.biz_fen AS bizFen, d.ledger_fen AS ledgerFen, d.delta_fen AS deltaFen, d.status
         FROM payment_reconcile_diff d JOIN payment_reconcile r ON r.id = d.reconcile_id
        WHERE r.shop_id = ? AND r.reconcile_date = ? AND r.provider = 'OFFLINE'`,
      [shopId, date],
    );
    expect(diff).toMatchObject({
      bizType: 'REFUND',
      bizKey: `RFB32B${suffix}2`,
      diffType: 'MISSING_LOCAL',
      status: 'OPEN',
    });
    expect(Number(diff?.deltaFen)).toBe(500);
    expect(Number(diff?.ledgerFen)).toBe(-500);

    const audit = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log WHERE action = 'FINANCE_RECONCILE_RUN'`,
    );
    expect(Number(audit?.total ?? 0)).toBeGreaterThanOrEqual(1);
  });

  it('同店同日重复执行幂等：批次与差异都不重复入队', async () => {
    const first = await runReconcile(managerToken, { shopId: String(shopId), date });
    const second = await runReconcile(managerToken, { shopId: String(shopId), date });
    expect(second.data.results[0].id).toBe(first.data.results[0].id);
    expect(second.data.results[0].openDiffCount).toBe(1);

    const batch = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM payment_reconcile
        WHERE shop_id = ? AND reconcile_date = ? AND provider = 'OFFLINE'`,
      [shopId, date],
    );
    expect(Number(batch?.total ?? 0)).toBe(1);
    const diffs = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total
         FROM payment_reconcile_diff d JOIN payment_reconcile r ON r.id = d.reconcile_id
        WHERE r.shop_id = ? AND r.reconcile_date = ? AND r.provider = 'OFFLINE'`,
      [shopId, date],
    );
    expect(Number(diffs?.total ?? 0)).toBe(1);
  });

  it('批次列表与差异队列可按维度筛选', async () => {
    const list = await http()
      .get('/api/store/finance/reconcile-runs')
      .query({ shopId: String(shopId), date })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(list.body.data.total).toBe(1);
    expect(list.body.data.list[0].openDiffCount).toBe(1);
    expect(list.body.data.list[0].status).toBe('DIFF');
    const reconcileId = list.body.data.list[0].id as string;

    const diffs = await http()
      .get('/api/store/finance/reconcile-runs/diffs')
      .query({ reconcileId })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(diffs.body.data.total).toBe(1);
    expect(diffs.body.data.list[0]).toMatchObject({
      bizType: 'REFUND',
      bizTypeLabel: '退款',
      diffTypeLabel: '台账有、业务无',
      status: 'OPEN',
      resolutionCode: null,
    });

    const payments = await http()
      .get('/api/store/finance/reconcile-runs/diffs')
      .query({ reconcileId, bizType: 'PAYMENT' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(payments.body.data.total).toBe(0);

    const resolved = await http()
      .get('/api/store/finance/reconcile-runs/diffs')
      .query({ reconcileId, status: 'RESOLVED' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(resolved.body.data.total).toBe(0);
  });

  it('差异结案必须给结论与原因，结案后批次收敛为已结案', async () => {
    const list = await http()
      .get('/api/store/finance/reconcile-runs')
      .query({ shopId: String(shopId), date })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const reconcileId = list.body.data.list[0].id as string;
    const diffs = await http()
      .get('/api/store/finance/reconcile-runs/diffs')
      .query({ reconcileId })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const diffId = diffs.body.data.list[0].id as string;

    const tooShort = await http()
      .post(`/api/store/finance/reconcile-runs/diffs/${diffId}/resolve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ resolution: 'SUPPLEMENT', reason: 'x' })
      .expect(400);
    expect(tooShort.body.code).toBe(40000);

    const invalidCode = await http()
      .post(`/api/store/finance/reconcile-runs/diffs/${diffId}/resolve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ resolution: 'BAD', reason: '补录凭证' })
      .expect(400);
    expect(invalidCode.body.code).toBe(40000);

    const reason = `已补录 B32B-${suffix} 凭证`;
    const resolved = await http()
      .post(`/api/store/finance/reconcile-runs/diffs/${diffId}/resolve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ resolution: 'SUPPLEMENT', reason })
      .expect(201);
    expect(resolved.body.data.alreadyResolved).toBe(false);
    expect(resolved.body.data.diff).toMatchObject({
      status: 'RESOLVED',
      resolutionCode: 'SUPPLEMENT',
      resolutionLabel: '补录',
      note: reason,
      resolvedBy: String(managerId),
    });
    expect(resolved.body.data.diff.resolvedAt).toBeTruthy();
    expect(resolved.body.data.run.status).toBe('RESOLVED');
    expect(resolved.body.data.run.openDiffCount).toBe(0);
    expect(resolved.body.data.run.resolvedDiffCount).toBe(1);

    const again = await http()
      .post(`/api/store/finance/reconcile-runs/diffs/${diffId}/resolve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ resolution: 'SUPPLEMENT', reason })
      .expect(201);
    expect(again.body.data.alreadyResolved).toBe(true);

    const different = await http()
      .post(`/api/store/finance/reconcile-runs/diffs/${diffId}/resolve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ resolution: 'IGNORE', reason: '换一个结论' })
      .expect(422);
    expect(different.body.code).toBe(42200);

    const resolvedList = await http()
      .get('/api/store/finance/reconcile-runs')
      .query({ shopId: String(shopId), date, status: 'RESOLVED' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(resolvedList.body.data.total).toBe(1);

    const audit = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log WHERE action = 'FINANCE_RECONCILE_RESOLVE'`,
    );
    expect(Number(audit?.total ?? 0)).toBeGreaterThanOrEqual(1);
  });

  it('日切按 Asia/Shanghai 半开区间：00:10 计入次日并 MATCHED', async () => {
    const body = await runReconcile(managerToken, { shopId: String(shopId), date: nextDate });
    expect(body.data.status).toBe('MATCHED');
    const run = body.data.results[0];
    expect(run.ticketCount).toBe(1);
    expect(run.ticketFen).toBe(6000);
    expect(run.ledgerCount).toBe(1);
    expect(run.ledgerFen).toBe(6000);
    expect(run.countDelta).toBe(0);
    expect(run.netDelta).toBe(0);
    expect(run.openDiffCount).toBe(0);
  });

  it('权限与门店隔离：前台只读被拒、区域运营只读、跨店访问 403', async () => {
    await http()
      .get('/api/store/finance/reconcile-runs')
      .query({ shopId: String(shopId), date })
      .set('Authorization', `Bearer ${frontToken}`)
      .expect(403);

    await http()
      .get('/api/store/finance/reconcile-runs')
      .query({ shopId: String(shopId), date })
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(200);

    const denied = await runReconcile(opsToken, { shopId: String(shopId), date }, 403);
    expect(denied.code).toBe(40300);

    await http()
      .get('/api/store/finance/reconcile-runs')
      .query({ shopId: String(otherShopId), date })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    const batch = await runReconcile(
      managerToken,
      { shopIds: [String(shopId), String(otherShopId)], date },
      403,
    );
    expect(batch.code).toBe(40300);

    await http()
      .delete('/api/store/finance/reconcile-runs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(404);
  });

  it('单店失败不影响其他店：整体 PARTIAL 并列出失败门店，可单独重跑', async () => {
    await adminExecute(
      `INSERT INTO shop_member (shop_id, user_id, role_code, status) VALUES (?, ?, 'SHOP_MANAGER', 'ACTIVE')`,
      [otherShopId, managerId],
    );
    // 先登录拿到含两家门店的 token，再停用门店，确保失败来自门店状态而不是无权限
    managerToken = await login('13800000000');
    await adminExecute("UPDATE shop SET status = 'SUSPENDED' WHERE id = ?", [otherShopId]);

    const body = await runReconcile(managerToken, {
      shopIds: [String(shopId), String(otherShopId)],
      date,
    });
    expect(body.data.status).toBe('PARTIAL');
    expect(body.data.results).toHaveLength(1);
    expect(body.data.failedShops).toHaveLength(1);
    expect(body.data.failedShops[0].shopId).toBe(String(otherShopId));
    expect(body.data.failedShops[0].reason).toContain('停用');

    const failed = await http()
      .get('/api/store/finance/reconcile-runs')
      .query({ shopId: String(otherShopId), date })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(failed.body.data.list).toHaveLength(1);
    expect(failed.body.data.list[0].status).toBe('PARTIAL');
    expect(failed.body.data.list[0].failReason).toContain('停用');

    await adminExecute("UPDATE shop SET status = 'ACTIVE' WHERE id = ?", [otherShopId]);
    const rerun = await runReconcile(managerToken, { shopId: String(otherShopId), date });
    expect(rerun.data.status).toBe('MATCHED');
    expect(rerun.data.results[0].shopId).toBe(String(otherShopId));
    expect(rerun.data.results[0].countDelta).toBe(0);
  });

  it('日终任务 + 心跳 + 失败告警', async () => {
    const summary = await reconcileService.runDaily(yesterday);
    expect(summary.triggerType).toBe('CRON');
    expect(summary.failedShops).toEqual([]);
    const currentShop = summary.results.find((item) => String(item.shopId) === String(shopId)) as
      Record<string, unknown> | undefined;
    expect(currentShop).toBeTruthy();
    expect(currentShop?.triggerType).toBe('CRON');
    // 昨日可能有演示数据，任务只要求成功产出批次（MATCHED/DIFF/RESOLVED 均可），不得 FAILED
    expect(['MATCHED', 'DIFF', 'RESOLVED']).toContain(currentShop?.status);

    const list = await http()
      .get('/api/store/finance/reconcile-runs')
      .query({ shopId: String(shopId), date: yesterday })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(list.body.data.list[0].triggerType).toBe('CRON');
    expect(list.body.data.list[0].operatorId).toBeNull();
    expect(list.body.data.heartbeat.lastRunDate).toBe(yesterday);
    expect(list.body.data.heartbeat.healthy).toBe(true);
    expect(list.body.data.heartbeat.note).toBe('日终任务正常');

    await reconcileService.raiseDailyAlert({
      date: yesterday,
      timezone: 'Asia/Shanghai',
      triggerType: 'CRON',
      status: 'PARTIAL',
      results: [],
      failedShops: [{ shopId: '999', shopName: '告警测试店', reason: '模拟数据库超时' }],
      onlineChannel: {},
    });
    const alert = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log WHERE action = 'FINANCE_RECONCILE_ALERT'`,
    );
    expect(Number(alert?.total ?? 0)).toBeGreaterThanOrEqual(1);
  });
});
