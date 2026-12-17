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

/**
 * B2.7-1 验收：妆造/摄影/服装租赁 SKU + 资源容量 + 门店配置 + 到店加购（走已有收银台）。
 * - 到店加购四步：开单 → 收款 → 服务中 → 完成，不可跳步；
 * - 容量双闸门（每场每 SKU + 每场每资源），并发下不超卖，取消/改期释放容量；
 * - 加购不改订单主状态机；玩家端只读展示，不提供线上购买入口。
 */
describe('B2.7-1 到店加购 (e2e)', () => {
  let app: INestApplication;
  let storeToken = '';
  let frontDeskToken = '';
  let playerToken = '';
  let slotId = 0;
  let otherSlotId = 0;
  let orderId = 0;
  const createdAddonIds: number[] = [];

  const MAkEUP_SKU = 1; // 精妆，每场容量 2
  const PHOTO_SKU = 3; // 开场跟拍，每场容量 3
  const RENTAL_SKU = 4; // 服装租赁，每场容量 6

  const http = () => request(app.getHttpServer());

  function addAddon(
    skuId: number,
    qty: number,
    options: { collect?: boolean; key?: string; expect?: number } = {},
  ) {
    return http()
      .post(`/api/store/cashier/orders/${orderId}/addons`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .set('Idempotency-Key', options.key ?? `b27-addon-${skuId}-${Date.now()}-${Math.random()}`)
      .send({
        skuId: String(skuId),
        qty,
        collectMode: options.collect ? 'IMMEDIATE' : 'LATER',
        payMethod: options.collect ? 'CASH' : undefined,
      })
      .expect(options.expect ?? 201);
  }

  async function addonBoard() {
    const response = await http()
      .get(`/api/store/cashier/orders/${orderId}/addons`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .expect(200);
    return response.body.data as {
      addons: Array<{
        id: string;
        skuId: string;
        qty: number;
        amount: number;
        paidAmount: number;
        status: string;
        refundRuleCode: string;
        active: boolean;
        cancelReason: string;
        serviceStartAt: string | null;
      }>;
      payments: Array<{ id: string; orderAddonId: string; amount: number; provider: string }>;
      summary: { addonAmount: number; addonPaid: number; addonDue: number; payable: boolean };
      skuOptions: Array<{
        id: string;
        capacityPerSlot: number;
        sold: number;
        remaining: number;
        soldOut: boolean;
        selectable: boolean;
        suggestArriveAt: string | null;
        blockedReason: string | null;
      }>;
      slot: { id: string; startAt: string; endAt: string };
    };
  }

  async function soldOf(skuId: number, targetSlot = slotId): Promise<number> {
    const rows = (await adminExecute(
      'SELECT sold FROM addon_slot_capacity WHERE slot_id = ? AND sku_id = ?',
      [targetSlot, skuId],
    )) as Array<{ sold: number }>;
    return Number(rows[0]?.sold ?? 0);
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
    storeToken = manager.body.data.accessToken;

    const frontDesk = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000002', code: '123456' })
      .expect(200);
    frontDeskToken = frontDesk.body.data.accessToken;

    const miniLogin = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    playerToken = miniLogin.body.data.token ?? miniLogin.body.data.accessToken;

    const start = new Date(Date.now() + 30 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 120 * 60 * 1000);
    const deadline = formatLocal(new Date(Date.now() + 24 * 60 * 60 * 1000));
    const slotResult = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 120, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               'PUBLISHED', 1, ?, 0)`,
      [formatLocal(start), formatLocal(end), deadline],
    )) as { insertId?: number };
    slotId = Number(slotResult.insertId);
    const other = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 120, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               'PUBLISHED', 1, ?, 0)`,
      [
        formatLocal(new Date(start.getTime() + 24 * 3600 * 1000)),
        formatLocal(new Date(end.getTime() + 24 * 3600 * 1000)),
        deadline,
      ],
    )) as { insertId?: number };
    otherSlotId = Number(other.insertId);

    const order = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, mode, seats, contact_name,
         contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, NULL, 'GROUP', 2, 'B2.7加购测试', '13800000012', 24000, 7200, 24000, 'CONFIRMED', 'OFFLINE')`,
      [`AD${String(Date.now()).slice(-8)}`, slotId],
    )) as { insertId?: number };
    orderId = Number(order.insertId);
    // 玩家账号绑定：用于玩家端只读断言
    const playerRows = (await adminExecute(
      "SELECT id FROM user_account WHERE phone = '13900000001' LIMIT 1",
    )) as Array<{ id: number }>;
    await adminExecute('UPDATE booking_order SET user_id = ? WHERE id = ?', [
      Number(playerRows[0]?.id ?? 0),
      orderId,
    ]);
  }, 60000);

  afterAll(async () => {
    for (const addonId of createdAddonIds) {
      await adminExecute('DELETE FROM addon_payment WHERE order_addon_id = ?', [addonId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM order_addon WHERE id = ?', [addonId]).catch(() => undefined);
    }
    await adminExecute('DELETE FROM addon_payment WHERE order_id = ?', [orderId]).catch(
      () => undefined,
    );
    await adminExecute('DELETE FROM order_addon WHERE order_id = ?', [orderId]).catch(
      () => undefined,
    );
    await adminExecute('DELETE FROM addon_slot_capacity WHERE slot_id IN (?, ?)', [
      slotId,
      otherSlotId,
    ]).catch(() => undefined);
    await adminExecute('DELETE FROM addon_resource_capacity WHERE slot_id IN (?, ?)', [
      slotId,
      otherSlotId,
    ]).catch(() => undefined);
    await adminExecute('DELETE FROM payment_record WHERE order_id = ?', [orderId]).catch(
      () => undefined,
    );
    await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]).catch(() => undefined);
    await adminExecute('DELETE FROM slot WHERE id IN (?, ?)', [slotId, otherSlotId]).catch(
      () => undefined,
    );
    if (app) {
      await app.close();
    }
  });

  it('门店配置：SKU + 资源位 + 资源上限一次返回，前台只读、玩家无权', async () => {
    const response = await http()
      .get('/api/store/addons?shopId=1')
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    const data = response.body.data as {
      skus: Array<{ id: string; skuType: string; capacityPerSlot: number }>;
      resources: Array<{ id: string; resourceType: string; capacity: number }>;
      limits: Array<{ resourceType: string; limit: number; used: number; overflow: boolean }>;
    };
    const makeup = data.skus.filter((sku) => sku.skuType.startsWith('MAKEUP'));
    expect(makeup.length).toBeGreaterThanOrEqual(2);
    expect(data.skus.some((sku) => sku.skuType === 'PHOTO_SHOOT')).toBe(true);
    expect(data.skus.some((sku) => sku.skuType === 'COSTUME_RENTAL')).toBe(true);
    expect(data.resources.some((item) => item.resourceType === 'MAKEUP_CHAIR')).toBe(true);
    const makeupLimit = data.limits.find((item) => item.resourceType === 'MAKEUP_CHAIR');
    expect(makeupLimit?.limit).toBe(4);
    expect(makeupLimit?.overflow).toBe(false);

    await http()
      .get('/api/store/addons?shopId=1')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .expect(200);

    const save = {
      shopId: '1',
      skus: data.skus.map((sku) => ({
        id: sku.id,
        name: `容量校验-${sku.id}`,
        skuType: sku.skuType,
        price: 100,
        capacityPerSlot: sku.skuType.startsWith('MAKEUP') ? 4 : 1,
      })),
      resources: data.resources.map((item) => ({
        id: item.id,
        resourceType: item.resourceType,
        name: `资源-${item.id}`,
        capacity: item.capacity,
      })),
    };
    // 前台无权改配置
    await http()
      .post('/api/store/addons')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send(save)
      .expect(403);
    // 玩家无权查看
    await http()
      .get('/api/store/addons?shopId=1')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(403);
    // 同资源类型容量之和超过资源上限 → 422（不静默接受）
    const overflow = await http()
      .post('/api/store/addons')
      .set('Authorization', `Bearer ${storeToken}`)
      .send(save)
      .expect(422);
    expect(JSON.stringify(overflow.body)).toContain('容量不足');
  });

  it('容量校验：同场同 SKU 超出每场容量返回 409，且不产生超卖数据', async () => {
    const board = await addonBoard();
    const option = board.skuOptions.find((item) => item.id === String(MAkEUP_SKU));
    expect(option?.capacityPerSlot).toBe(2);
    expect(option?.remaining).toBe(2);
    // 妆造建议到场时间 = 开场 −（30 + 20）分钟
    expect(option?.suggestArriveAt).toContain('T');

    const first = await addAddon(MAkEUP_SKU, 1);
    createdAddonIds.push(Number(first.body.data.addons[0].id));

    const conflict = await addAddon(MAkEUP_SKU, 2, { expect: 409 });
    expect(conflict.body.message).toContain('剩 1 位');

    expect(await soldOf(MAkEUP_SKU)).toBe(1);
    const rows = (await adminExecute(
      'SELECT COUNT(*) AS cnt FROM order_addon WHERE order_id = ? AND sku_id = ? AND active_flag = 1',
      [orderId, MAkEUP_SKU],
    )) as Array<{ cnt: number }>;
    expect(Number(rows[0].cnt)).toBe(1);
  });

  it('并发下不超卖：最后 1 个名额只成交 1 单', async () => {
    // 先把精妆买到只剩 1 个名额（容量 2），再并发提交同一最后名额
    const board = await addonBoard();
    const option = board.skuOptions.find((item) => item.id === String(MAkEUP_SKU));
    expect(option).toBeTruthy();
    const fill = option!.remaining - 1;
    if (fill > 0) {
      const filled = await addAddon(MAkEUP_SKU, fill);
      const row = (filled.body.data as Awaited<ReturnType<typeof addonBoard>>).addons.find(
        (item) => item.skuId === String(MAkEUP_SKU) && item.active,
      );
      if (row && !createdAddonIds.includes(Number(row.id))) {
        createdAddonIds.push(Number(row.id));
      }
    }
    expect(await soldOf(MAkEUP_SKU)).toBe(1);

    const attempt = () =>
      http()
        .post(`/api/store/cashier/orders/${orderId}/addons`)
        .set('Authorization', `Bearer ${frontDeskToken}`)
        .set('Idempotency-Key', `b27-race-${Date.now()}-${Math.random()}`)
        .send({ skuId: String(MAkEUP_SKU), qty: 1, collectMode: 'LATER' })
        .then((response) => Number(response.status))
        .catch((error) => Number(error?.status ?? 0));
    const statuses = await Promise.all([attempt(), attempt()]);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect(statuses.filter((status) => status === 409)).toHaveLength(1);
    expect(await soldOf(MAkEUP_SKU)).toBe(2);
  });

  it('到店加购四步：开单 → 收款 → 服务中 → 完成，不可跳步', async () => {
    const added = await addAddon(PHOTO_SKU, 1, { collect: true });
    const board = added.body.data as Awaited<ReturnType<typeof addonBoard>>;
    const photo = board.addons.find((item) => item.skuId === String(PHOTO_SKU));
    expect(photo).toBeTruthy();
    createdAddonIds.push(Number(photo!.id));
    // 立即收款：状态直接到「已收款」，并落收款流水
    expect(photo!.status).toBe('PAID');
    expect(photo!.paidAmount).toBe(photo!.amount);
    expect(board.payments.length).toBeGreaterThanOrEqual(1);
    expect(board.payments[0].orderAddonId).toBe(photo!.id);

    const payments = (await adminExecute(
      'SELECT pay_type AS payType, provider, amount, status FROM payment_record WHERE order_id = ? ORDER BY id DESC',
      [orderId],
    )) as Array<{ payType: string; provider: string; amount: number; status: string }>;
    expect(payments[0].payType).toBe('EXTRA');
    expect(payments[0].status).toBe('SUCCESS');

    // 跳步：未开始服务直接完成 → 422
    await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${photo!.id}/status`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ status: 'DONE' })
      .expect(422);

    await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${photo!.id}/status`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ status: 'IN_SERVICE' })
      .expect(201);

    const done = await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${photo!.id}/status`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ status: 'DONE' })
      .expect(201);
    const doneAddon = (done.body.data as Awaited<ReturnType<typeof addonBoard>>).addons.find(
      (item) => item.id === photo!.id,
    );
    expect(doneAddon?.status).toBe('DONE');
  });

  it('加购不改变订单主状态，订单实收含加购金额', async () => {
    const rows = (await adminExecute(
      'SELECT status, total_amount AS totalAmount, addon_amount AS addonAmount, paid_amount AS paidAmount FROM booking_order WHERE id = ?',
      [orderId],
    )) as Array<{ status: string; totalAmount: number; addonAmount: number; paidAmount: number }>;
    expect(rows[0].status).toBe('CONFIRMED');
    expect(Number(rows[0].addonAmount)).toBeGreaterThan(0);
    expect(Number(rows[0].paidAmount)).toBeGreaterThan(Number(rows[0].totalAmount));
  });

  it('取消加购项释放容量，未收款项冲减应收', async () => {
    const added = await addAddon(RENTAL_SKU, 2);
    const board = added.body.data as Awaited<ReturnType<typeof addonBoard>>;
    const rental = board.addons.find((item) => item.skuId === String(RENTAL_SKU));
    createdAddonIds.push(Number(rental!.id));
    expect(rental!.status).toBe('PENDING');
    expect(await soldOf(RENTAL_SKU)).toBe(2);

    const before = board.summary.addonAmount;
    const cancelled = await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${rental!.id}/status`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ status: 'CANCELLED', reason: '玩家改约' })
      .expect(201);
    const after = cancelled.body.data as Awaited<ReturnType<typeof addonBoard>>;
    const cancelledAddon = after.addons.find((item) => item.id === rental!.id);
    expect(cancelledAddon?.status).toBe('CANCELLED');
    expect(cancelledAddon?.active).toBe(false);
    expect(cancelledAddon?.cancelReason).toBe('玩家改约');
    expect(after.summary.addonAmount).toBe(before - rental!.amount);
    expect(await soldOf(RENTAL_SKU)).toBe(0);
  });

  it('订单改期后原场次加购项自动取消并释放容量', async () => {
    const added = await addAddon(RENTAL_SKU, 1);
    const board = added.body.data as Awaited<ReturnType<typeof addonBoard>>;
    const rental = board.addons.find((item) => item.skuId === String(RENTAL_SKU) && item.active);
    createdAddonIds.push(Number(rental!.id));
    expect(await soldOf(RENTAL_SKU)).toBe(1);

    await adminExecute('UPDATE booking_order SET slot_id = ? WHERE id = ?', [otherSlotId, orderId]);
    const afterReschedule = await addonBoard();
    const moved = afterReschedule.addons.find((item) => item.id === rental!.id);
    expect(moved?.status).toBe('CANCELLED');
    expect(moved?.cancelReason).toContain('改期');
    expect(await soldOf(RENTAL_SKU)).toBe(0);
    // 恢复场次，避免影响后续断言
    await adminExecute('UPDATE booking_order SET slot_id = ? WHERE id = ?', [slotId, orderId]);
  });

  it('玩家端只读：订单加购项 + 主题详情可加购项，不提供线上购买入口', async () => {
    const mine = await http()
      .get(`/api/mini/orders/${orderId}/addons`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const data = mine.body.data as {
      addons: Array<{ status: string; refundRuleText: string }>;
      onlinePurchasable: boolean;
      notice: string;
      summary: { addonAmount: number };
    };
    expect(data.onlinePurchasable).toBe(false);
    expect(data.notice).toContain('到店');
    expect(data.addons.length).toBeGreaterThanOrEqual(1);
    expect(data.addons.some((item) => item.refundRuleText.length > 0)).toBe(true);

    const theme = await http().get('/api/public/themes/1').expect(200);
    const addons = (
      theme.body.data as {
        addons: Array<{ name: string; price: number; buyMode: string; buyModeText: string }>;
      }
    ).addons;
    expect(addons.length).toBeGreaterThanOrEqual(4);
    expect(addons.every((item) => item.buyMode === 'ONSITE')).toBe(true);
    expect(addons.every((item) => item.buyModeText === '到店加购')).toBe(true);
    expect(addons.every((item) => item.price >= 0)).toBe(true);
  });

  it('下单页只读：本场余量、建议到场时间、售罄说明，线上开关默认关闭', async () => {
    // 先把本场精妆买到满额，验证售罄不隐藏（改期测试已释放过一次容量，这里重新占满）
    const board = await addonBoard();
    const option = board.skuOptions.find((item) => item.id === String(MAkEUP_SKU));
    expect(option?.capacityPerSlot).toBe(2);
    if (option && option.remaining > 0) {
      await addAddon(MAkEUP_SKU, option.remaining, { key: `b27-fill-${Date.now()}` });
    }

    const response = await http().get(`/api/public/themes/1/addons?slotId=${slotId}`).expect(200);
    const data = response.body.data as {
      onlinePurchaseEnabled: boolean;
      notice: string;
      addons: Array<{
        id: string;
        capacityPerSlot: number;
        remaining: number;
        soldOut: boolean;
        soldOutText: string;
        suggestArriveAt: string | null;
        buyModeText: string;
      }>;
    };
    expect(data.onlinePurchaseEnabled).toBe(false);
    expect(data.notice).toContain('到店');
    const makeup = data.addons.find((item) => item.id === String(MAkEUP_SKU));
    expect(makeup?.capacityPerSlot).toBe(2);
    // 精妆在本场已售满 → 余 0，售罄不隐藏但灰显（AC-CP-17）
    expect(makeup?.remaining).toBe(0);
    expect(makeup?.soldOut).toBe(true);
    expect(makeup?.soldOutText).toContain('已约满');
    expect(makeup?.suggestArriveAt).toBeTruthy();
    expect(makeup?.buyModeText).toBe('到店加购');

    const config = await http()
      .get('/api/store/addons?shopId=1')
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    expect((config.body.data as { onlinePurchaseEnabled: boolean }).onlinePurchaseEnabled).toBe(
      false,
    );
    // B2.7-3：线上预订开关由店长自行开启（默认关），不再锁定
    expect((config.body.data as { onlineSwitchLocked: boolean }).onlineSwitchLocked).toBe(false);
  });

  it('越权与参数校验：未登录 401、缺幂等键 422、已下架 SKU 422', async () => {
    await http().get(`/api/store/cashier/orders/${orderId}/addons`).expect(401);
    await http()
      .post(`/api/store/cashier/orders/${orderId}/addons`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ skuId: String(PHOTO_SKU), qty: 1 })
      .expect(422);
    await http()
      .post(`/api/store/cashier/orders/${orderId}/addons`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .set('Idempotency-Key', `b27-offline-${Date.now()}`)
      .send({ skuId: '999999', qty: 1 })
      .expect(422);
  });

  it('审计：开单/收款/状态流转/取消均可按订单追溯', async () => {
    const rows = (await adminExecute(
      `SELECT action, COUNT(*) AS cnt FROM audit_log
        WHERE object_type = 'order_addon' AND object_id IN (
          SELECT id FROM order_addon WHERE order_id = ?
        )
        GROUP BY action`,
      [orderId],
    )) as Array<{ action: string; cnt: number }>;
    const actions = new Set(rows.map((row) => row.action));
    expect(actions.has('ADDON_CREATE')).toBe(true);
    expect(actions.has('ADDON_PAYMENT')).toBe(true);
    expect(actions.has('ADDON_STATUS_CHANGE')).toBe(true);
  });
});
