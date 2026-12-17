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

interface SkuRow {
  skuType: string;
  name: string;
  price: number;
  deposit: number;
  rule: string;
  resourceType: string | null;
  capacityPerSlot: number;
}

/**
 * B2.7-2 验收：分项退款（票款 / 加购 / 押金）+ 改期加购迁移。
 * - 整单退按规则拆项：票款全退、24h/48h 窗口内为 0、押金只展示；
 * - 只退加购不影响票款/角色/座位，重复与超额退款 422；
 * - 改期有余量迁移、无余量取消并按规则退款，DONE 加购禁止改签；
 * - 玩家退款进度按项中文展示，不暴露内部枚举。
 */
describe('B2.7-2 分项退款与改期迁移 (e2e)', () => {
  let app: INestApplication;
  let managerToken = '';
  let playerToken = '';
  let playerUserId = 0;
  const orderIds: number[] = [];
  const slotIds: number[] = [];
  let slotSeq = 0;

  const MAkEUP_SKU = 1; // 精妆 R_24H，每场 2
  const PHOTO_SKU = 3; // 跟拍 R_48H，每场 3
  const RENTAL_SKU = 4; // 服装租赁 R_RENTAL，每场 6，押金 20000

  const http = () => request(app.getHttpServer());

  async function createSlot(startOffsetHours: number, options: { confirmed?: boolean } = {}) {
    // 同一 room 的 start_at 有唯一键：每次加 1 分钟偏移，避免用例间撞车
    const start = new Date(Date.now() + startOffsetHours * 60 * 60 * 1000 + slotSeq++ * 60 * 1000);
    const end = new Date(start.getTime() + 120 * 60 * 1000);
    const deadline = formatLocal(new Date(Date.now() + 60 * 60 * 1000));
    const result = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 120, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               ?, 1, ?, 0)`,
      [formatLocal(start), formatLocal(end), options.confirmed ? 'CONFIRMED' : 'PUBLISHED', deadline],
    )) as { insertId?: number };
    const slotId = Number(result.insertId);
    slotIds.push(slotId);
    return slotId;
  }

  async function createOrder(
    slotId: number,
    options: { ticketPaid?: number; seats?: number; userId?: number | null } = {},
  ) {
    const ticketPaid = options.ticketPaid ?? 24000;
    const seats = options.seats ?? 2;
    const result = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, mode, seats, contact_name,
         contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, ?, 'GROUP', ?, 'B2.7-2分项退款', '13800000012', ?, 7200, ?, 'CONFIRMED', 'OFFLINE')`,
      [
        `R2${String(Date.now()).slice(-8)}${Math.floor(Math.random() * 1000)}`,
        slotId,
        options.userId ?? null,
        seats,
        ticketPaid,
        ticketPaid,
      ],
    )) as { insertId?: number };
    const orderId = Number(result.insertId);
    orderIds.push(orderId);
    return orderId;
  }

  async function loadSku(skuId: number): Promise<SkuRow> {
    const rows = (await adminExecute(
      `SELECT sku_type AS skuType, name, price, deposit_amount AS deposit,
              refund_rule_code AS rule, resource_type AS resourceType,
              capacity_per_slot AS capacityPerSlot
         FROM addon_sku WHERE id = ?`,
      [skuId],
    )) as SkuRow[];
    return rows[0];
  }

  /** 直接落一条已收款加购项 + 收款流水 + 容量占用（与收银台收款同口径） */
  async function seedAddon(
    orderId: number,
    slotId: number,
    skuId: number,
    qty = 1,
    status = 'PAID',
  ): Promise<number> {
    const sku = await loadSku(skuId);
    const amount = Number(sku.price) * qty;
    const deposit = Number(sku.deposit) * qty;
    const inserted = (await adminExecute(
      `INSERT INTO order_addon
         (shop_id, order_id, slot_id, sku_id, sku_type, sku_name, qty, unit_price,
          deposit_amount, amount, paid_amount, refund_rule_code, status, active_flag, created_by)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`,
      [
        orderId,
        slotId,
        skuId,
        sku.skuType,
        sku.name,
        qty,
        Number(sku.price),
        deposit,
        amount,
        amount,
        sku.rule,
        status,
      ],
    )) as { insertId?: number };
    const addonId = Number(inserted.insertId);
    await adminExecute(
      'UPDATE booking_order SET addon_amount = addon_amount + ?, paid_amount = paid_amount + ? WHERE id = ?',
      [amount, amount, orderId],
    );
    const payment = (await adminExecute(
      `INSERT INTO payment_record (order_id, out_trade_no, pay_type, provider, amount, status, paid_at)
       VALUES (?, ?, 'EXTRA', 'CASH', ?, 'SUCCESS', ?)`,
      [orderId, `ADN${Date.now()}${addonId}`, amount, formatLocal(new Date())],
    )) as { insertId?: number };
    await adminExecute(
      `INSERT INTO addon_payment (shop_id, order_id, payment_id, order_addon_id, amount, created_by)
       VALUES (1, ?, ?, ?, ?, 0)`,
      [orderId, Number(payment.insertId), addonId, amount],
    );
    await adminExecute(
      `INSERT INTO addon_slot_capacity (shop_id, slot_id, sku_id, capacity, sold)
       VALUES (1, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE capacity = VALUES(capacity), sold = sold + VALUES(sold)`,
      [slotId, skuId, Number(sku.capacityPerSlot), qty],
    );
    if (sku.resourceType) {
      await adminExecute(
        `INSERT INTO addon_resource_capacity (shop_id, slot_id, resource_type, capacity, sold)
         VALUES (1, ?, ?, 8, ?)
         ON DUPLICATE KEY UPDATE sold = sold + VALUES(sold)`,
        [slotId, sku.resourceType, qty],
      );
    }
    return addonId;
  }

  async function addCast(orderId: number, slotId: number): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO slot_character_cast
         (shop_id, slot_id, theme_id, character_id, order_id, status, active_flag, source, assigned_by)
       VALUES (1, ?, 1, ?, ?, 'ASSIGNED', 1, 'MANUAL', 1)`,
      [slotId, 900000 + orderId, orderId],
    )) as { insertId?: number };
    return Number(result.insertId);
  }

  async function soldOf(slotId: number, skuId: number): Promise<number> {
    const rows = (await adminExecute(
      'SELECT sold FROM addon_slot_capacity WHERE slot_id = ? AND sku_id = ?',
      [slotId, skuId],
    )) as Array<{ sold: number }>;
    return Number(rows[0]?.sold ?? 0);
  }

  async function cashierAddon(
    orderId: number,
    skuId: number,
    qty = 1,
  ): Promise<{ addonId: number; slotId: number }> {
    const rows = (await adminExecute('SELECT slot_id AS slotId FROM booking_order WHERE id = ?', [
      orderId,
    ])) as Array<{ slotId: number }>;
    const slotId = Number(rows[0].slotId);
    const addonId = await seedAddon(orderId, slotId, skuId, qty);
    return { addonId, slotId };
  }

  function createRefund(payload: Record<string, unknown>, expectStatus = 201) {
    return http()
      .post('/api/store/refunds')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(payload)
      .expect(expectStatus);
  }

  function approveItem(refundId: string, itemId: string) {
    return http()
      .post(`/api/store/refunds/${refundId}/items/${itemId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '分项审批' });
  }

  function offlineSettle(refundId: string, amount: number) {
    return http()
      .post(`/api/store/refunds/${refundId}/offline-settle`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ amount, payMethod: 'CASH', note: 'B2.7-2 分项退款线下登记' });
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

    const miniLogin = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    playerToken = miniLogin.body.data.token ?? miniLogin.body.data.accessToken;

    const playerRows = (await adminExecute(
      "SELECT id FROM user_account WHERE phone = '13900000001' LIMIT 1",
    )) as Array<{ id: number }>;
    playerUserId = Number(playerRows[0]?.id ?? 0);
  }, 60000);

  afterAll(async () => {
    if (orderIds.length) {
      const orders = orderIds.join(',');
      await adminExecute(
        `DELETE ri FROM refund_item ri JOIN refund_record rr ON rr.id = ri.refund_id WHERE rr.order_id IN (${orders})`,
      ).catch(() => undefined);
      await adminExecute(`DELETE FROM refund_record WHERE order_id IN (${orders})`).catch(
        () => undefined,
      );
      await adminExecute(`DELETE FROM slot_character_cast WHERE order_id IN (${orders})`).catch(
        () => undefined,
      );
      await adminExecute(`DELETE FROM addon_payment WHERE order_id IN (${orders})`).catch(
        () => undefined,
      );
      await adminExecute(`DELETE FROM payment_record WHERE order_id IN (${orders})`).catch(
        () => undefined,
      );
      await adminExecute(`DELETE FROM order_addon WHERE order_id IN (${orders})`).catch(
        () => undefined,
      );
      await adminExecute(`DELETE FROM booking_order WHERE id IN (${orders})`).catch(
        () => undefined,
      );
    }
    if (slotIds.length) {
      const slots = slotIds.join(',');
      await adminExecute(`DELETE FROM addon_slot_capacity WHERE slot_id IN (${slots})`).catch(
        () => undefined,
      );
      await adminExecute(`DELETE FROM addon_resource_capacity WHERE slot_id IN (${slots})`).catch(
        () => undefined,
      );
      await adminExecute(`DELETE FROM slot WHERE id IN (${slots})`).catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('整单退款拆项：票款全退、24h 内妆造为 0、48h 内跟拍为 0、押金单列', async () => {
    const slotId = await createSlot(30); // 30 小时后：妆造可退，跟拍（48h）不可退
    const orderId = await createOrder(slotId);
    const makeupId = await seedAddon(orderId, slotId, MAkEUP_SKU, 1);
    await seedAddon(orderId, slotId, PHOTO_SKU, 1);
    const rentalId = await seedAddon(orderId, slotId, RENTAL_SKU, 1);
    const castId = await addCast(orderId, slotId);

    const created = await createRefund({ orderId: String(orderId), scope: 'FULL', reason: '整单退款分项验收' });
    const detail = created.body.data as {
      refund: { refundId: string; amount: number; status: string; itemMode: string };
      items: Array<{
        id: string;
        itemName: string;
        itemType: string;
        amount: number;
        status: string;
        rejectReason: string | null;
        ruleCode: string;
      }>;
    };
    expect(detail.refund.itemMode).toBe('FULL');
    // 票款 24000 + 精妆 5800 + 租赁 8800；跟拍 19900 在 48h 内为 0
    expect(detail.refund.amount).toBe(24000 + 5800 + 8800);
    const ticket = detail.items.find((item) => item.itemType === 'TICKET');
    expect(ticket?.amount).toBe(24000);
    const photo = detail.items.find((item) => item.itemType === 'ADDON' && item.ruleCode === 'R_48H');
    expect(photo?.amount).toBe(0);
    expect(photo?.status).toBe('EXCLUDED');
    expect(photo?.rejectReason).toContain('48 小时');
    const deposit = detail.items.find((item) => item.itemType === 'DEPOSIT');
    expect(deposit?.amount).toBe(0);
    expect(deposit?.status).toBe('EXCLUDED');

    await http()
      .post(`/api/store/refunds/${detail.refund.refundId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '整单通过' })
      .expect(201);

    const settled = await offlineSettle(detail.refund.refundId, detail.refund.amount).expect(201);
    const settledItems = (settled.body.data as { items: Array<{ status: string }> }).items;
    expect(settledItems.filter((item) => item.status === 'SUCCESS').length).toBe(3);

    const orderRows = (await adminExecute(
      `SELECT status, paid_amount AS paidAmount, refunded_amount AS refundedAmount,
              addon_amount AS addonAmount
         FROM booking_order WHERE id = ?`,
      [orderId],
    )) as Array<Record<string, number | string>>;
    expect(orderRows[0].status).toBe('REFUNDED');
    expect(Number(orderRows[0].paidAmount)).toBe(24000 + 5800 + 19900 + 8800);
    expect(Number(orderRows[0].refundedAmount)).toBe(24000 + 5800 + 8800);
    expect(Number(orderRows[0].addonAmount)).toBe(19900);

    const addons = (await adminExecute(
      `SELECT id, status, refunded_amount AS refundedAmount FROM order_addon WHERE order_id = ? ORDER BY id`,
      [orderId],
    )) as Array<{ id: number; status: string; refundedAmount: number }>;
    const makeup = addons.find((row) => Number(row.id) === makeupId);
    expect(makeup?.status).toBe('REFUNDED');
    expect(Number(makeup?.refundedAmount)).toBe(5800);
    const photoRow = addons.find((row) => Number(row.id) !== makeupId && Number(row.id) !== rentalId);
    expect(photoRow?.status).toBe('CANCELLED');

    expect(await soldOf(slotId, MAkEUP_SKU)).toBe(0);
    expect(await soldOf(slotId, RENTAL_SKU)).toBe(0);
    const castRows = (await adminExecute(
      'SELECT status, active_flag AS activeFlag, release_cause AS releaseCause FROM slot_character_cast WHERE id = ?',
      [castId],
    )) as Array<{ status: string; activeFlag: number | null; releaseCause: string }>;
    expect(castRows[0].status).toBe('RELEASED');
    expect(castRows[0].activeFlag).toBeNull();
    expect(castRows[0].releaseCause).toBe('REFUND');

    // 重复退款：同一订单再次整单退 → 422（已退款/无金额）
    const duplicate = await http()
      .post('/api/store/refunds')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ orderId: String(orderId), scope: 'FULL', reason: '重复整单退款' })
      .expect(422);
    expect(JSON.stringify(duplicate.body)).toMatch(/不可退款|可退金额/);
  }, 60000);

  it('只退加购：订单仍 CONFIRMED、角色与座位保留，票款不动', async () => {
    const slotId = await createSlot(30);
    const orderId = await createOrder(slotId);
    const makeupId = await seedAddon(orderId, slotId, MAkEUP_SKU, 1);
    await seedAddon(orderId, slotId, RENTAL_SKU, 1);
    const castId = await addCast(orderId, slotId);
    expect(await soldOf(slotId, MAkEUP_SKU)).toBe(1);

    const created = await createRefund({
      orderId: String(orderId),
      scope: 'ADDON',
      addonIds: [String(makeupId)],
      reason: '顾客只退精妆',
    });
    const detail = created.body.data as {
      refund: { refundId: string; amount: number };
      items: Array<{ id: string; itemType: string; amount: number; status: string }>;
    };
    expect(detail.refund.amount).toBe(5800);
    expect(detail.items.filter((item) => item.itemType === 'TICKET')).toHaveLength(0);

    await approveItem(detail.refund.refundId, detail.items[0].id).expect(201);
    await offlineSettle(detail.refund.refundId, 5800).expect(201);

    const orderRows = (await adminExecute(
      `SELECT status, refund_status AS refundStatus, paid_amount AS paidAmount,
              refunded_amount AS refundedAmount, total_amount AS totalAmount
         FROM booking_order WHERE id = ?`,
      [orderId],
    )) as Array<Record<string, number | string>>;
    expect(orderRows[0].status).toBe('CONFIRMED');
    expect(orderRows[0].refundStatus).toBe('SUCCESS');
    // 实收不减（口径：实收 − 已退），只累加已退
    expect(Number(orderRows[0].paidAmount)).toBe(24000 + 5800 + 8800);
    expect(Number(orderRows[0].refundedAmount)).toBe(5800);
    expect(Number(orderRows[0].totalAmount)).toBe(24000);

    const castRows = (await adminExecute(
      'SELECT status, active_flag AS activeFlag FROM slot_character_cast WHERE id = ?',
      [castId],
    )) as Array<{ status: string; activeFlag: number | null }>;
    expect(castRows[0].status).toBe('ASSIGNED');
    expect(Number(castRows[0].activeFlag)).toBe(1);

    expect(await soldOf(slotId, MAkEUP_SKU)).toBe(0);

    // 同一加购项重复申请 → 422
    const duplicate = await http()
      .post('/api/store/refunds')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        orderId: String(orderId),
        scope: 'ADDON',
        addonIds: [String(makeupId)],
        reason: '重复退精妆',
      })
      .expect(422);
    expect(JSON.stringify(duplicate.body)).toMatch(/已在退款流程|已履约或已退款/);
  }, 60000);

  it('开场前 24h 内的妆造不可退：分项金额 0 且给出中文原因（AC-CP-10）', async () => {
    const slotId = await createSlot(2); // 2 小时后开场
    const orderId = await createOrder(slotId);
    const makeupId = await seedAddon(orderId, slotId, MAkEUP_SKU, 1);

    const response = await createRefund(
      {
        orderId: String(orderId),
        scope: 'ADDON',
        addonIds: [String(makeupId)],
        reason: '临时想退精妆',
      },
      422,
    );
    expect(JSON.stringify(response.body)).toContain('没有可退金额');
  }, 60000);

  it('分项驳回：原因 ≥5 字，全部分项驳回后退款单转 REJECTED 且不执行退款', async () => {
    const slotId = await createSlot(30);
    const orderId = await createOrder(slotId);
    const rentalAddonId = await seedAddon(orderId, slotId, RENTAL_SKU, 1);

    const created = await createRefund({
      orderId: String(orderId),
      scope: 'ADDON',
      addonIds: [String(rentalAddonId)],
      reason: '顾客想退租赁',
    });
    const detail = created.body.data as {
      refund: { refundId: string; amount: number };
      items: Array<{ id: string; itemType: string }>;
    };
    const rentalItem = detail.items.find((item) => item.itemType === 'ADDON')!;

    await http()
      .post(`/api/store/refunds/${detail.refund.refundId}/items/${rentalItem.id}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: '短' })
      .expect(400);

    const rejected = await http()
      .post(`/api/store/refunds/${detail.refund.refundId}/items/${rentalItem.id}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: '服装已按顾客尺码调货，无法退款' })
      .expect(201);
    const rejectedDetail = rejected.body.data as {
      refund: { status: string; amount: number };
      items: Array<{ status: string }>;
    };
    expect(rejectedDetail.refund.status).toBe('REJECTED');
    // 退款金额保留申请值（ck_refund_amount 要求 > 0），但不会执行
    expect(rejectedDetail.refund.amount).toBe(8800);
    expect(rejectedDetail.items.every((item) => ['REJECTED', 'EXCLUDED'].includes(item.status))).toBe(
      true,
    );

    const orderRows = (await adminExecute(
      'SELECT refunded_amount AS refundedAmount FROM booking_order WHERE id = ?',
      [orderId],
    )) as Array<{ refundedAmount: number }>;
    expect(Number(orderRows[0].refundedAmount)).toBe(0);
  }, 60000);

  it('改期有容余量：加购项迁移到新场次，原场次容量释放，不产生退款单', async () => {
    const sourceSlot = await createSlot(72, { confirmed: true });
    const targetSlot = await createSlot(96, { confirmed: true });
    const orderId = await createOrder(sourceSlot);
    const rentalId = await seedAddon(orderId, sourceSlot, RENTAL_SKU, 1);
    await addCast(orderId, sourceSlot);
    expect(await soldOf(sourceSlot, RENTAL_SKU)).toBe(1);

    const response = await http()
      .post(`/api/store/orders/${orderId}/reschedule`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetSlotId: String(targetSlot), reason: '顾客改期' })
      .expect(201);
    const body = response.body.data as {
      status?: string;
      reschedule: {
        addonMigration: { migrated: Array<{ addonId: string }>; cancelled: unknown[] };
      };
    };
    expect(body.reschedule.addonMigration.migrated.map((item) => item.addonId)).toContain(
      String(rentalId),
    );
    expect(body.reschedule.addonMigration.cancelled).toHaveLength(0);

    const addonRows = (await adminExecute(
      `SELECT slot_id AS slotId, status, active_flag AS activeFlag FROM order_addon WHERE id = ?`,
      [rentalId],
    )) as Array<{ slotId: number; status: string; activeFlag: number }>;
    expect(Number(addonRows[0].slotId)).toBe(targetSlot);
    expect(addonRows[0].status).toBe('PAID');
    expect(Number(addonRows[0].activeFlag)).toBe(1);
    expect(await soldOf(sourceSlot, RENTAL_SKU)).toBe(0);
    expect(await soldOf(targetSlot, RENTAL_SKU)).toBe(1);

    const refunds = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM refund_record WHERE order_id = ? AND item_mode = 'ADDON'`,
      [orderId],
    )) as Array<{ cnt: number }>;
    expect(Number(refunds[0].cnt)).toBe(0);
  }, 60000);

  it('改期无余量：取消加购项、释放原容量、按规则生成退款单（不静默丢）', async () => {
    const sourceSlot = await createSlot(72, { confirmed: true });
    const targetSlot = await createSlot(96, { confirmed: true });
    const orderId = await createOrder(sourceSlot);
    const rentalId = await seedAddon(orderId, sourceSlot, RENTAL_SKU, 1);
    // 目标场次该 SKU 已满（容量 6、已售 6）
    await adminExecute(
      `INSERT INTO addon_slot_capacity (shop_id, slot_id, sku_id, capacity, sold)
       VALUES (1, ?, ?, 6, 6)`,
      [targetSlot, RENTAL_SKU],
    );
    expect(await soldOf(sourceSlot, RENTAL_SKU)).toBe(1);

    const response = await http()
      .post(`/api/store/orders/${orderId}/reschedule`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetSlotId: String(targetSlot), reason: '顾客改期' })
      .expect(201);
    const body = response.body.data as {
      reschedule: {
        addonMigration: {
          migrated: unknown[];
          cancelled: Array<{ addonId: number; refundAmount: number; reason: string }>;
          refundNo: string | null;
          refundAmount: number;
        };
      };
    };
    const migration = body.reschedule.addonMigration;
    expect(migration.migrated).toHaveLength(0);
    expect(migration.cancelled).toHaveLength(1);
    expect(migration.cancelled[0].refundAmount).toBe(8800);
    expect(migration.cancelled[0].reason).toContain('余量不足');
    expect(migration.refundNo).toBeTruthy();

    const addonRows = (await adminExecute(
      `SELECT status, active_flag AS activeFlag, cancel_reason AS cancelReason FROM order_addon WHERE id = ?`,
      [rentalId],
    )) as Array<{ status: string; activeFlag: number | null; cancelReason: string }>;
    // 可退 >0：门店改签即时退款，订单侧加购项终态 REFUNDED
    expect(addonRows[0].status).toBe('REFUNDED');
    expect(addonRows[0].activeFlag).toBeNull();
    expect(addonRows[0].cancelReason).toBe('RESCHEDULE_NO_CAPACITY');
    expect(await soldOf(sourceSlot, RENTAL_SKU)).toBe(0);
    // 目标场次容量保持原状（本次占用已回收）
    expect(await soldOf(targetSlot, RENTAL_SKU)).toBe(6);

    const refunds = (await adminExecute(
      `SELECT id, status, amount, refund_no AS refundNo FROM refund_record
        WHERE order_id = ? AND item_mode = 'ADDON'`,
      [orderId],
    )) as Array<{ id: number; status: string; amount: number; refundNo: string }>;
    expect(refunds).toHaveLength(1);
    expect(refunds[0].status).toBe('SUCCESS');
    expect(Number(refunds[0].amount)).toBe(8800);
    const items = (await adminExecute(
      `SELECT status, amount FROM refund_item WHERE order_id = ? AND item_type = 'ADDON'`,
      [orderId],
    )) as Array<{ status: string; amount: number }>;
    expect(items).toHaveLength(1);
    expect(items[0].status).toBe('SUCCESS');
    expect(Number(items[0].amount)).toBe(8800);

    // 退款单进入门店退款队列（>0 必须可见）
    const queue = await http()
      .get('/api/store/refunds')
      .query({ shopId: '1', status: 'SUCCESS', pageSize: '100' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const queueRow = (queue.body.data.list as Array<Record<string, unknown>>).find(
      (row) => String(row.refundNo) === refunds[0].refundNo,
    );
    expect(queueRow).toBeTruthy();

    // 幂等：同一 order_addon 再次改签不再取消、不再产生第二张退款单
    await adminExecute('UPDATE booking_order SET reschedule_count = 0 WHERE id = ?', [orderId]);
    const thirdSlot = await createSlot(120, { confirmed: true });
    const again = await http()
      .post(`/api/store/orders/${orderId}/reschedule`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetSlotId: String(thirdSlot), reason: '再次改期' })
      .expect(201);
    const againMigration = (again.body.data as {
      reschedule: { addonMigration: { cancelled: unknown[]; migrated: unknown[] } };
    }).reschedule.addonMigration;
    expect(againMigration.cancelled).toHaveLength(0);
    expect(againMigration.migrated).toHaveLength(0);

    const addonCount = (await adminExecute(
      'SELECT COUNT(*) AS cnt FROM order_addon WHERE order_id = ?',
      [orderId],
    )) as Array<{ cnt: number }>;
    expect(Number(addonCount[0].cnt)).toBe(1);
    const refundCount = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM refund_record WHERE order_id = ? AND item_mode = 'ADDON'`,
      [orderId],
    )) as Array<{ cnt: number }>;
    expect(Number(refundCount[0].cnt)).toBe(1);
    const addonAfter = (await adminExecute(
      'SELECT status, cancel_reason AS cancelReason FROM order_addon WHERE id = ?',
      [rentalId],
    )) as Array<{ status: string; cancelReason: string }>;
    expect(addonAfter[0].status).toBe('REFUNDED');
    expect(addonAfter[0].cancelReason).toBe('RESCHEDULE_NO_CAPACITY');
  }, 60000);

  it('改期无余量且可退金额为 0：不生成退款单，加购项 CANCELLED + 指定 cancel_reason（ISS-01）', async () => {
    // 原场次 30 小时后：跟拍 R_48H 在 48h 内 → 可退金额 0
    const sourceSlot = await createSlot(30, { confirmed: true });
    const targetSlot = await createSlot(96, { confirmed: true });
    const orderId = await createOrder(sourceSlot);
    const photoId = await seedAddon(orderId, sourceSlot, PHOTO_SKU, 1);
    // 目标场次跟拍已满（容量 3、已售 3）
    await adminExecute(
      `INSERT INTO addon_slot_capacity (shop_id, slot_id, sku_id, capacity, sold)
       VALUES (1, ?, ?, 3, 3)`,
      [targetSlot, PHOTO_SKU],
    );
    expect(await soldOf(sourceSlot, PHOTO_SKU)).toBe(1);

    const response = await http()
      .post(`/api/store/orders/${orderId}/reschedule`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetSlotId: String(targetSlot), reason: '顾客改期' })
      .expect(201);
    const migration = (response.body.data as {
      reschedule: {
        addonMigration: {
          migrated: unknown[];
          cancelled: Array<{ addonId: number; refundAmount: number; reason: string }>;
          refundNo: string | null;
          refundAmount: number;
        };
      };
    }).reschedule.addonMigration;
    expect(migration.migrated).toHaveLength(0);
    expect(migration.cancelled).toHaveLength(1);
    expect(migration.cancelled[0].refundAmount).toBe(0);
    expect(migration.cancelled[0].reason).toContain('不可退');
    expect(migration.refundNo).toBeNull();
    expect(migration.refundAmount).toBe(0);

    const addonRows = (await adminExecute(
      `SELECT status, active_flag AS activeFlag, cancel_reason AS cancelReason,
              slot_id AS slotId
         FROM order_addon WHERE id = ?`,
      [photoId],
    )) as Array<{ status: string; activeFlag: number | null; cancelReason: string; slotId: number }>;
    expect(addonRows[0].status).toBe('CANCELLED');
    expect(addonRows[0].activeFlag).toBeNull();
    expect(addonRows[0].cancelReason).toBe('RESCHEDULE_NO_CAPACITY_ZERO_REFUND');
    expect(Number(addonRows[0].slotId)).toBe(sourceSlot);

    // 0 元不得留下退款单/退款分项（也不存在先建后删的残留）
    const refunds = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM refund_record WHERE order_id = ?`,
      [orderId],
    )) as Array<{ cnt: number }>;
    expect(Number(refunds[0].cnt)).toBe(0);
    const items = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM refund_item WHERE order_id = ?`,
      [orderId],
    )) as Array<{ cnt: number }>;
    expect(Number(items[0].cnt)).toBe(0);

    // 原场次容量释放，目标场次未被占用
    expect(await soldOf(sourceSlot, PHOTO_SKU)).toBe(0);
    expect(await soldOf(targetSlot, PHOTO_SKU)).toBe(3);

    // 幂等：同一 order_addon 再次改签只取消一次、不补建退款单
    await adminExecute('UPDATE booking_order SET reschedule_count = 0 WHERE id = ?', [orderId]);
    const thirdSlot = await createSlot(120, { confirmed: true });
    const again = await http()
      .post(`/api/store/orders/${orderId}/reschedule`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetSlotId: String(thirdSlot), reason: '再次改期' })
      .expect(201);
    const againMigration = (again.body.data as {
      reschedule: { addonMigration: { cancelled: unknown[]; migrated: unknown[] } };
    }).reschedule.addonMigration;
    expect(againMigration.cancelled).toHaveLength(0);
    expect(againMigration.migrated).toHaveLength(0);

    const addonAfter = (await adminExecute(
      'SELECT status, cancel_reason AS cancelReason FROM order_addon WHERE id = ?',
      [photoId],
    )) as Array<{ status: string; cancelReason: string }>;
    expect(addonAfter[0].status).toBe('CANCELLED');
    expect(addonAfter[0].cancelReason).toBe('RESCHEDULE_NO_CAPACITY_ZERO_REFUND');
    const refundsAfter = (await adminExecute(
      'SELECT COUNT(*) AS cnt FROM refund_record WHERE order_id = ?',
      [orderId],
    )) as Array<{ cnt: number }>;
    expect(Number(refundsAfter[0].cnt)).toBe(0);
  }, 60000);

  it('已 DONE 的加购项禁止改签：返回 422 并说明原因（AC-CP-13）', async () => {
    const sourceSlot = await createSlot(72, { confirmed: true });
    const targetSlot = await createSlot(96, { confirmed: true });
    const orderId = await createOrder(sourceSlot);
    await seedAddon(orderId, sourceSlot, PHOTO_SKU, 1, 'DONE');

    const response = await http()
      .post(`/api/store/orders/${orderId}/reschedule`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetSlotId: String(targetSlot), reason: '顾客改期' })
      .expect(422);
    expect(JSON.stringify(response.body)).toMatch(/已开始服务|已完成/);
  }, 60000);

  it('玩家退款进度按项中文展示，不暴露 item_type / status 内部枚举', async () => {
    const slotId = await createSlot(72);
    const orderId = await createOrder(slotId, { userId: playerUserId });
    await seedAddon(orderId, slotId, MAkEUP_SKU, 1);
    await seedAddon(orderId, slotId, PHOTO_SKU, 1);

    await http()
      .post(`/api/mini/orders/${orderId}/refund-request`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ reasonCode: 'NO_TIME' })
      .expect(201);

    const progress = await http()
      .get(`/api/mini/orders/${orderId}/refund`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const data = progress.body.data as {
      status: string;
      items: Array<Record<string, unknown>>;
    };
    expect(data.status).toBe('REQUESTED');
    expect(data.items.length).toBeGreaterThanOrEqual(2);
    expect(data.items[0]).toHaveProperty('statusText');
    expect(data.items[0]).toHaveProperty('itemName');
    expect(data.items[0]).toHaveProperty('ruleText');
    expect(data.items[0]).not.toHaveProperty('status');
    expect(data.items[0]).not.toHaveProperty('itemType');
    expect(data.items[0]).not.toHaveProperty('ruleCode');

    const detail = await http()
      .get(`/api/mini/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const refunds = (detail.body.data as {
      refunds: Array<{ items?: Array<Record<string, unknown>> }>;
    }).refunds;
    expect(refunds[0].items?.length).toBeGreaterThanOrEqual(2);
    expect(refunds[0].items?.[0]).toHaveProperty('statusText');
    expect(refunds[0].items?.[0]).not.toHaveProperty('status');
  }, 60000);

  it('门店退款队列：列表带分项名称，详情返回逐项明细', async () => {
    const slotId = await createSlot(30);
    const orderId = await createOrder(slotId);
    await seedAddon(orderId, slotId, MAkEUP_SKU, 1);

    const created = await createRefund({
      orderId: String(orderId),
      scope: 'FULL',
      reason: '队列分项展示验收',
    });
    const refundId = String((created.body.data as { refund: { refundId: string } }).refund.refundId);

    const queue = await http()
      .get('/api/store/refunds')
      .query({ shopId: '1', queue: 'REQUESTED', pageSize: '100' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const row = (queue.body.data.list as Array<Record<string, unknown>>).find(
      (item) => String(item.refundId) === refundId,
    );
    expect(row).toBeTruthy();
    expect(String(row?.itemNames)).toContain('票款');
    expect(String(row?.itemNames)).toContain('精妆');

    const detail = await http()
      .get(`/api/store/refunds/${refundId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const items = (detail.body.data as { items: Array<{ itemType: string; status: string }> }).items;
    expect(items.some((item) => item.itemType === 'TICKET')).toBe(true);
    expect(items.some((item) => item.itemType === 'ADDON')).toBe(true);
  }, 60000);
});
