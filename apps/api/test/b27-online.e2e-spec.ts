import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { nowLocal } from '../src/common/utils/datetime';
import { AddonReleaseService } from '../src/modules/addons/addon-release.service';
import { adminExecute } from './support/admin-db';

function formatLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 读取生产迁移里的「历史数据回填」语句，保证 e2e 校验的是真实脚本而非复制的 SQL */
function backfillStatements(): string[] {
  const file = readFileSync(join(__dirname, '../../../db-v2/migration-b27-online.sql'), 'utf8');
  const start = file.indexOf('-- 历史数据回填');
  const end = file.indexOf('-- 2. 自检');
  if (start < 0 || end < 0) {
    throw new Error('未找到 B2.7-3 原价回填语句');
  }
  return file
    .slice(start, end)
    .split(';')
    .map((statement) =>
      statement
        .split('\n')
        .filter((line) => !line.trim().startsWith('--'))
        .join('\n')
        .trim(),
    )
    .filter(Boolean);
}

function plusMinutes(local: string, minutes: number): string {
  const date = new Date(local.replace(' ', 'T'));
  date.setMinutes(date.getMinutes() + minutes);
  return formatLocal(date);
}

/** API 下发 ISO 带时区偏移，与本地时间串比较时统一转时间戳 */
function expectLocalEqual(actual: string, expectedLocal: string): void {
  expect(new Date(actual).getTime()).toBe(new Date(expectedLocal.replace(' ', 'T')).getTime());
}

/**
 * B2.7-3 验收：玩家线上预订加购、到店付款（C 路径）。
 * - 开关默认关：玩家端不出现入口，预订接口 422；店长可开启，且不做线上预付；
 * - 预订占容量（RESERVED）、幂等键防重复、同单累加、超卖拦截；
 * - 门店确认（RESERVED→PENDING）、改价（50%–120%+原因+店长）、登记到店收款复用幂等；
 * - 未付款取消/超时未到店释放容量且不生成退款单；已收款后按 B2.7-2 分项退款；
 * - 改期时预订项跟随迁移（新场次 + 保留截止重算）。
 */
describe('B2.7-3 线上预订加购、到店付款 (e2e)', () => {
  let app: INestApplication;
  let managerToken = '';
  let frontDeskToken = '';
  let playerToken = '';
  let playerUserId = 0;
  const orderIds: number[] = [];
  const slotIds: number[] = [];
  let slotSeq = 0;

  const MAKEUP_SKU = 1; // 精妆 R_24H，每场 2，占化妆位
  const PHOTO_SKU = 3; // 跟拍 R_48H，每场 3
  const RENTAL_SKU = 4; // 服装租赁 R_RENTAL，每场 6，押金 20000，尺码 S/M/L/XL

  const http = () => request(app.getHttpServer());

  async function setSwitch(enabled: boolean): Promise<void> {
    await adminExecute('UPDATE shop_rule_config SET addon_online_enabled = ? WHERE shop_id = 1', [
      enabled ? 1 : 0,
    ]);
  }

  async function createSlot(startOffsetHours: number, options: { confirmed?: boolean } = {}) {
    // 同一 room 的 start_at 有唯一键：加 1 分钟偏移避免用例间撞车
    const start = new Date(Date.now() + startOffsetHours * 60 * 60 * 1000 + slotSeq++ * 60 * 1000);
    const end = new Date(start.getTime() + 120 * 60 * 1000);
    const deadline = formatLocal(new Date(Date.now() + 60 * 60 * 1000));
    const result = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 120, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               ?, 1, ?, 0)`,
      [
        formatLocal(start),
        formatLocal(end),
        options.confirmed ? 'CONFIRMED' : 'PUBLISHED',
        deadline,
      ],
    )) as { insertId?: number };
    const slotId = Number(result.insertId);
    slotIds.push(slotId);
    return { slotId, startAt: formatLocal(start) };
  }

  async function createOrder(slotId: number) {
    const result = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, mode, seats, contact_name,
         contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, ?, 'GROUP', 2, 'B2.7-3线上预订', '13800000013', 24000, 7200, 24000,
               'CONFIRMED', 'OFFLINE')`,
      [
        `O3${String(Date.now()).slice(-8)}${Math.floor(Math.random() * 1000)}`,
        slotId,
        playerUserId,
      ],
    )) as { insertId?: number };
    const orderId = Number(result.insertId);
    orderIds.push(orderId);
    return orderId;
  }

  function reserve(
    orderId: number,
    items: Array<{ skuId: string; qty: number; size?: string; note?: string }>,
    key: string,
    expectStatus = 201,
  ) {
    return http()
      .post(`/api/mini/orders/${orderId}/addons`)
      .set('Authorization', `Bearer ${playerToken}`)
      .set('Idempotency-Key', key)
      .send({ items })
      .expect(expectStatus);
  }

  async function loadAddonRows(orderId: number) {
    return (await adminExecute(
      `SELECT id, status, source, qty, size, note, amount, paid_amount AS paidAmount,
              slot_id AS slotId, reserve_expire_at AS reserveExpireAt, confirmed_at AS confirmedAt
         FROM order_addon WHERE order_id = ? AND active_flag = 1 ORDER BY id`,
      [orderId],
    )) as Array<Record<string, unknown>>;
  }

  async function loadOrder(orderId: number) {
    const rows = (await adminExecute(
      `SELECT addon_amount AS addonAmount, paid_amount AS paidAmount, status
         FROM booking_order WHERE id = ?`,
      [orderId],
    )) as Array<Record<string, unknown>>;
    return rows[0];
  }

  async function soldOf(slotId: number, skuId: number): Promise<number> {
    const rows = (await adminExecute(
      'SELECT sold FROM addon_slot_capacity WHERE slot_id = ? AND sku_id = ?',
      [slotId, skuId],
    )) as Array<{ sold: number }>;
    return Number(rows[0]?.sold ?? 0);
  }

  async function refundCount(orderId: number): Promise<number> {
    const rows = (await adminExecute(
      'SELECT COUNT(*) AS total FROM refund_record WHERE order_id = ?',
      [orderId],
    )) as Array<{ total: number }>;
    return Number(rows[0]?.total ?? 0);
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

    const frontDesk = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000002', code: '123456' })
      .expect(200);
    frontDeskToken = frontDesk.body.data.accessToken;

    const miniLogin = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    playerToken = miniLogin.body.data.token ?? miniLogin.body.data.accessToken;

    const players = (await adminExecute(
      "SELECT id FROM user_account WHERE phone = '13900000001' LIMIT 1",
    )) as Array<{ id: number }>;
    playerUserId = Number(players[0]?.id ?? 0);
    await setSwitch(false);
  }, 60000);

  afterAll(async () => {
    await setSwitch(false).catch(() => undefined);
    if (orderIds.length) {
      const orders = orderIds.join(',');
      await adminExecute(
        `DELETE ri FROM refund_item ri JOIN refund_record rr ON rr.id = ri.refund_id WHERE rr.order_id IN (${orders})`,
      ).catch(() => undefined);
      await adminExecute(`DELETE FROM refund_record WHERE order_id IN (${orders})`).catch(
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
      // 改期用例会写 order_change_log（FK 指向订单），不清理会导致订单删不掉并污染后续套件的订单列表
      await adminExecute(`DELETE FROM order_change_log WHERE order_id IN (${orders})`).catch(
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

  it('开关默认关闭：玩家端无预订入口，预订接口 422，且不落加购项', async () => {
    await setSwitch(false);
    const { slotId } = await createSlot(30);
    const orderId = await createOrder(slotId);

    const themeAddons = await http().get('/api/public/themes/1/addons').expect(200);
    const themeData = themeAddons.body.data as {
      onlinePurchaseEnabled: boolean;
      addons: Array<{ onlineReservable: boolean; buyMode: string; buyModeText: string }>;
    };
    expect(themeData.onlinePurchaseEnabled).toBe(false);
    expect(themeData.addons.every((item) => item.onlineReservable === false)).toBe(true);
    expect(themeData.addons.every((item) => item.buyMode === 'ONSITE')).toBe(true);
    expect(themeData.addons[0]?.buyModeText).toBe('到店加购');

    const slotAddons = await http().get(`/api/public/themes/1/addons?slotId=${slotId}`).expect(200);
    expect((slotAddons.body.data as { onlinePurchaseEnabled: boolean }).onlinePurchaseEnabled).toBe(
      false,
    );

    const rejected = await reserve(orderId, [{ skuId: String(MAKEUP_SKU), qty: 1 }], 'off-1', 422);
    expect(rejected.body.message).toContain('未开放在线预订');
    expect((await loadAddonRows(orderId)).length).toBe(0);
    expect(Number((await loadOrder(orderId)).addonAmount)).toBe(0);
  });

  it('店长开户后：可预订（RESERVED 占容量、尺码备注、保留截止）、幂等键防重复', async () => {
    const config = await http()
      .get('/api/store/addons?shopId=1')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const snapshot = config.body.data as {
      onlineSwitchLocked: boolean;
      skus: Array<Record<string, unknown>>;
      resources: Array<Record<string, unknown>>;
    };
    expect(snapshot.onlineSwitchLocked).toBe(false);

    const saved = await http()
      .post('/api/store/addons')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        shopId: '1',
        addonOnlineEnabled: true,
        skus: snapshot.skus,
        resources: snapshot.resources,
      })
      .expect(201);
    expect((saved.body.data as { onlinePurchaseEnabled: boolean }).onlinePurchaseEnabled).toBe(
      true,
    );

    const themeAddons = await http().get('/api/public/themes/1/addons').expect(200);
    const themeData = themeAddons.body.data as {
      addons: Array<{ onlineReservable: boolean; buyModeText: string }>;
    };
    expect(themeData.addons.every((item) => item.onlineReservable)).toBe(true);
    expect(themeData.addons[0]?.buyModeText).toBe('在线预订 · 到店付款');

    const { slotId, startAt } = await createSlot(30);
    const orderId = await createOrder(slotId);
    const synced = await http().get(`/api/public/themes/1/addons?slotId=${slotId}`).expect(200);
    expect((synced.body.data as { onlinePurchaseEnabled: boolean }).onlinePurchaseEnabled).toBe(
      true,
    );

    const created = await reserve(
      orderId,
      [{ skuId: String(RENTAL_SKU), qty: 1, size: 'M', note: '短发，介意碎发' }],
      'reserve-rental-1',
    );
    const board = created.body.data as {
      addons: Array<Record<string, unknown>>;
      onlinePurchasable: boolean;
    };
    expect(board.onlinePurchasable).toBe(true);
    expect(board.addons.length).toBe(1);
    expect(board.addons[0].status).toBe('RESERVED');
    expect(board.addons[0].statusText).toBe('已预订 · 待到店付款');
    expect(board.addons[0].source).toBe('ONLINE');
    // 开单时写入原价快照（addon_sku.price），后续改价以此为基准
    expect(board.addons[0].originalUnitPrice).toBe(8800);
    expect(board.addons[0].size).toBe('M');
    expect(board.addons[0].note).toBe('短发，介意碎发');
    expect(board.addons[0].canCancel).toBe(true);
    // 保留到开场后 30 分钟，未到店自动释放
    expectLocalEqual(String(board.addons[0].reserveExpireAt), plusMinutes(startAt, 30));

    const rows = await loadAddonRows(orderId);
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe('RESERVED');
    expect(rows[0].source).toBe('ONLINE');
    expect(rows[0].slotId).toBe(slotId);
    expect(Number(rows[0].amount)).toBe(8800);
    expect(Number((await loadOrder(orderId)).addonAmount)).toBe(8800);
    expect(await soldOf(slotId, RENTAL_SKU)).toBe(1);

    // 同 Key 同请求体：回放首次结果，不重复占容量
    const replay = await reserve(
      orderId,
      [{ skuId: String(RENTAL_SKU), qty: 1, size: 'M', note: '短发，介意碎发' }],
      'reserve-rental-1',
    );
    expect((replay.body.data as { addons: unknown[] }).addons.length).toBe(1);
    expect((await loadAddonRows(orderId)).length).toBe(1);
    expect(await soldOf(slotId, RENTAL_SKU)).toBe(1);

    // 同 Key 不同请求体：422，避免「换内容复用 Key」绕过幂等
    const conflict = await reserve(
      orderId,
      [{ skuId: String(RENTAL_SKU), qty: 2, size: 'M' }],
      'reserve-rental-1',
      422,
    );
    expect(String(conflict.body.message)).toContain('Idempotency-Key');
    expect(await soldOf(slotId, RENTAL_SKU)).toBe(1);
  });

  it('同单同 SKU 累加、跨订单容量不足拦截，均不产生超卖与半单', async () => {
    const { slotId } = await createSlot(30);
    const orderA = await createOrder(slotId);
    const orderB = await createOrder(slotId);

    await reserve(orderA, [{ skuId: String(MAKEUP_SKU), qty: 1 }], 'cap-a1');
    const accumulated = await reserve(orderA, [{ skuId: String(MAKEUP_SKU), qty: 1 }], 'cap-a2');
    const addons = (accumulated.body.data as { addons: Array<Record<string, unknown>> }).addons;
    expect(addons.length).toBe(1);
    expect(addons[0].qty).toBe(2);
    expect(Number((await loadOrder(orderA)).addonAmount)).toBe(5800 * 2);
    expect(await soldOf(slotId, MAKEUP_SKU)).toBe(2);

    // 本场精妆容量 2 已满：另一个订单再订 1 应失败，且订单不被写脏
    const rejected = await reserve(orderB, [{ skuId: String(MAKEUP_SKU), qty: 1 }], 'cap-b1', 409);
    expect(String(rejected.body.message)).toContain('剩 0 位');
    expect((await loadAddonRows(orderB)).length).toBe(0);
    expect(Number((await loadOrder(orderB)).addonAmount)).toBe(0);
    expect(await soldOf(slotId, MAKEUP_SKU)).toBe(2);
  });

  it('门店确认 → 待收款；确认后玩家不可自行取消；登记到店收款幂等转 PAID', async () => {
    const { slotId } = await createSlot(30);
    const orderId = await createOrder(slotId);
    await reserve(orderId, [{ skuId: String(MAKEUP_SKU), qty: 1 }], 'confirm-1');
    const [addon] = await loadAddonRows(orderId);

    const cashier = await http()
      .get(`/api/store/cashier/orders/${orderId}/addons`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .expect(200);
    const first = (cashier.body.data as { addons: Array<Record<string, unknown>> }).addons[0];
    expect(first.needsConfirm).toBe(true);
    expect(first.source).toBe('ONLINE');

    const confirmed = await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${addon.id}/confirm`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({})
      .expect(201);
    const confirmedAddon = (confirmed.body.data as { addons: Array<Record<string, unknown>> })
      .addons[0];
    expect(confirmedAddon.status).toBe('PENDING');
    expect(confirmedAddon.confirmedAt).toBeTruthy();

    // 重复确认幂等：状态不变，不重复写审计/金额
    const confirmedAgain = await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${addon.id}/confirm`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({})
      .expect(201);
    expect(
      (confirmedAgain.body.data as { addons: Array<Record<string, unknown>> }).addons[0].status,
    ).toBe('PENDING');

    const cancelRejected = await http()
      .post(`/api/mini/orders/${orderId}/addons/${addon.id}/cancel`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({})
      .expect(422);
    expect(String(cancelRejected.body.message)).toContain('联系门店');

    const pay = () =>
      http()
        .post(`/api/store/cashier/orders/${orderId}/addons/${addon.id}/payments`)
        .set('Authorization', `Bearer ${frontDeskToken}`)
        .set('Idempotency-Key', 'pay-online-1')
        .send({ amount: 5800, payMethod: 'CASH', collectedNote: '到店收款' })
        .expect(201);
    const paidBoard = (await pay()).body.data as {
      addons: Array<Record<string, unknown>>;
    };
    expect(paidBoard.addons[0].status).toBe('PAID');
    expect(Number(paidBoard.addons[0].paidAmount)).toBe(5800);

    // 连点同一 Key：只入账一次
    await pay();
    const paymentRows = (await adminExecute(
      'SELECT COUNT(*) AS total FROM addon_payment WHERE order_addon_id = ?',
      [addon.id],
    )) as Array<{ total: number }>;
    expect(Number(paymentRows[0].total)).toBe(1);
    expect(Number((await loadOrder(orderId)).paidAmount)).toBe(24000 + 5800);
  });

  it('改价：前台 403，店长超幅度/原因过短 422，成功改价同步应收', async () => {
    const { slotId } = await createSlot(30);
    const orderId = await createOrder(slotId);
    await reserve(orderId, [{ skuId: String(MAKEUP_SKU), qty: 1 }], 'reprice-1');
    const [addon] = await loadAddonRows(orderId);

    await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${addon.id}/reprice`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ unitPrice: 3000, reason: '店庆调整价格' })
      .expect(403);

    await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${addon.id}/reprice`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ unitPrice: 1000, reason: '低于五折不允许' })
      .expect(422);
    await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${addon.id}/reprice`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ unitPrice: 3000, reason: '短' })
      .expect(400);

    const repriced = await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${addon.id}/reprice`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ unitPrice: 3000, reason: '店庆调整价格' })
      .expect(201);
    const repricedAddon = (repriced.body.data as { addons: Array<Record<string, unknown>> })
      .addons[0];
    expect(repricedAddon.unitPrice).toBe(3000);
    expect(repricedAddon.amount).toBe(3000);
    expect(Number((await loadOrder(orderId)).addonAmount)).toBe(3000);
  });

  it('连续改价以原价快照为基准，不被复利放大；审计保留原价/前后价/原因', async () => {
    const { slotId } = await createSlot(30);
    const orderId = await createOrder(slotId);
    await reserve(orderId, [{ skuId: String(MAKEUP_SKU), qty: 1 }], 'reprice-2');
    const [addon] = await loadAddonRows(orderId);
    const reprice = (unitPrice: number, expectStatus = 201) =>
      http()
        .post(`/api/store/cashier/orders/${orderId}/addons/${addon.id}/reprice`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ unitPrice, reason: `连续改价校验 ${unitPrice}` })
        .expect(expectStatus);

    // 原价 5800 → 120% 上限 6960 允许
    const first = await reprice(6960);
    const firstAddon = (first.body.data as { addons: Array<Record<string, unknown>> }).addons[0];
    expect(firstAddon.unitPrice).toBe(6960);
    expect(firstAddon.originalUnitPrice).toBe(5800);
    expect(firstAddon.amount).toBe(6960);

    // 若以改后价 6960 为基准，再 ×120%=8352 会通过；按原价快照必须 422
    await reprice(8352, 422);

    // 第二次仍在原价 50%–120% 内：允许二次调价
    const second = await reprice(6000);
    const secondAddon = (second.body.data as { addons: Array<Record<string, unknown>> }).addons[0];
    expect(secondAddon.unitPrice).toBe(6000);
    expect(secondAddon.amount).toBe(6000);
    // 仍以 5800 为基准：7000 超 120% 继续拒绝
    await reprice(7000, 422);
    expect(Number((await loadOrder(orderId)).addonAmount)).toBe(6000);

    const audits = (await adminExecute(
      `SELECT before_data AS beforeData, after_data AS afterData, reason
         FROM audit_log
        WHERE action = 'ADDON_REPRICE' AND object_id = ?
        ORDER BY id DESC LIMIT 1`,
      [addon.id],
    )) as Array<{ beforeData: unknown; afterData: unknown; reason: string }>;
    const audit = audits[0];
    expect(audit).toBeTruthy();
    const before = (
      typeof audit.beforeData === 'string' ? JSON.parse(audit.beforeData) : audit.beforeData
    ) as Record<string, unknown>;
    const after = (
      typeof audit.afterData === 'string' ? JSON.parse(audit.afterData) : audit.afterData
    ) as Record<string, unknown>;
    expect(Number(before.unitPrice)).toBe(6960);
    expect(Number(after.unitPrice)).toBe(6000);
    expect(Number(after.originalUnitPrice)).toBe(5800);
    expect(audit.reason).toBe('连续改价校验 6000');
  });

  it('迁移回填原价取 addon_sku.price（非当前价），重复执行不覆盖已有值', async () => {
    const { slotId } = await createSlot(30);
    const orderId = await createOrder(slotId);
    await reserve(orderId, [{ skuId: String(MAKEUP_SKU), qty: 1 }], 'backfill-1');
    const [addon] = await loadAddonRows(orderId);

    // 模拟上线前已改价的历史数据：当前价 6960（≠ SKU 原价 5800），原价快照尚未回填
    await adminExecute(
      'UPDATE order_addon SET unit_price = 6960, amount = 6960, original_unit_price = 0 WHERE id = ?',
      [addon.id],
    );
    await adminExecute('UPDATE booking_order SET addon_amount = 6960 WHERE id = ?', [orderId]);

    const statements = backfillStatements();
    expect(statements.length).toBeGreaterThanOrEqual(2);
    for (const statement of statements) {
      await adminExecute(statement);
    }
    const readPrice = async () => {
      const rows = (await adminExecute(
        `SELECT unit_price AS unitPrice, original_unit_price AS originalUnitPrice
           FROM order_addon WHERE id = ?`,
        [addon.id],
      )) as Array<{ unitPrice: number; originalUnitPrice: number }>;
      return rows[0];
    };
    // 必须取 addon_sku.price=5800，而不是 order_addon 当前价 6960
    expect(Number((await readPrice()).originalUnitPrice)).toBe(5800);
    expect(Number((await readPrice()).unitPrice)).toBe(6960);

    // 重复执行迁移：只补 original_unit_price=0 的行，已有快照不被当前价覆盖
    await adminExecute('UPDATE order_addon SET unit_price = 5000, amount = 5000 WHERE id = ?', [
      addon.id,
    ]);
    for (const statement of statements) {
      await adminExecute(statement);
    }
    expect(Number((await readPrice()).originalUnitPrice)).toBe(5800);
  });

  it('玩家取消未付款预订：释放容量、冲减应收、不生成退款单，重复取消 422', async () => {
    const { slotId } = await createSlot(30);
    const orderId = await createOrder(slotId);
    await reserve(orderId, [{ skuId: String(RENTAL_SKU), qty: 1, size: 'L' }], 'cancel-1');
    const [addon] = await loadAddonRows(orderId);

    const cancelled = await http()
      .post(`/api/mini/orders/${orderId}/addons/${addon.id}/cancel`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({})
      .expect(201);
    const cancelledAddon = (cancelled.body.data as { addons: Array<Record<string, unknown>> })
      .addons[0];
    expect(cancelledAddon.status).toBe('CANCELLED');
    expect(await soldOf(slotId, RENTAL_SKU)).toBe(0);
    expect(Number((await loadOrder(orderId)).addonAmount)).toBe(0);
    expect(await refundCount(orderId)).toBe(0);

    await http()
      .post(`/api/mini/orders/${orderId}/addons/${addon.id}/cancel`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({})
      .expect(422);
  });

  it('超时未到店清扫：过期预订自动取消并释放容量，不生成退款单', async () => {
    const { slotId } = await createSlot(30);
    const orderId = await createOrder(slotId);
    await reserve(orderId, [{ skuId: String(PHOTO_SKU), qty: 1 }], 'expire-1');
    const [addon] = await loadAddonRows(orderId);
    await adminExecute('UPDATE order_addon SET reserve_expire_at = ? WHERE id = ?', [
      '2020-01-01 00:00:00',
      addon.id,
    ]);

    const released = await app.get(AddonReleaseService).expireOnlineReservations(nowLocal());
    expect(released).toBeGreaterThanOrEqual(1);

    const rows = await loadAddonRows(orderId);
    expect(rows.length).toBe(0);
    const cancelled = (await adminExecute(
      'SELECT status, cancel_reason AS cancelReason FROM order_addon WHERE id = ?',
      [addon.id],
    )) as Array<{ status: string; cancelReason: string }>;
    expect(cancelled[0].status).toBe('CANCELLED');
    expect(cancelled[0].cancelReason).toContain('预订超时未到店');
    expect(await soldOf(slotId, PHOTO_SKU)).toBe(0);
    expect(Number((await loadOrder(orderId)).addonAmount)).toBe(0);
    expect(await refundCount(orderId)).toBe(0);
    // 重复扫描不重复释放/扣减
    expect(await app.get(AddonReleaseService).expireOnlineReservations(nowLocal())).toBe(0);
  });

  it('改期：预订项跟随迁移到新场次并重算保留截止，容量随之迁移', async () => {
    const from = await createSlot(40);
    const to = await createSlot(60, { confirmed: true });
    const orderId = await createOrder(from.slotId);
    await reserve(orderId, [{ skuId: String(MAKEUP_SKU), qty: 1 }], 'resched-1');
    const [addon] = await loadAddonRows(orderId);
    expect(await soldOf(from.slotId, MAKEUP_SKU)).toBe(1);

    await http()
      .post(`/api/mini/orders/${orderId}/reschedule`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ targetSlotId: String(to.slotId), reason: '工作临时调整' })
      .expect(201);

    const rows = await loadAddonRows(orderId);
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe('RESERVED');
    expect(rows[0].slotId).toBe(to.slotId);
    expectLocalEqual(String(rows[0].reserveExpireAt), plusMinutes(to.startAt, 30));
    expect(await soldOf(from.slotId, MAKEUP_SKU)).toBe(0);
    expect(await soldOf(to.slotId, MAKEUP_SKU)).toBe(1);
    expect(await refundCount(orderId)).toBe(0);
  });

  it('到店收款后按 B2.7-2 分项退款：只退该加购项，金额按规则计算', async () => {
    const { slotId } = await createSlot(30);
    const orderId = await createOrder(slotId);
    await reserve(orderId, [{ skuId: String(MAKEUP_SKU), qty: 1 }], 'refund-1');
    const [addon] = await loadAddonRows(orderId);
    await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${addon.id}/confirm`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    await http()
      .post(`/api/store/cashier/orders/${orderId}/addons/${addon.id}/payments`)
      .set('Authorization', `Bearer ${managerToken}`)
      .set('Idempotency-Key', 'pay-refund-1')
      .send({ amount: 5800, payMethod: 'CASH', collectedNote: '到店收款' })
      .expect(201);

    const created = await http()
      .post('/api/store/refunds')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        orderId: String(orderId),
        scope: 'ADDON',
        addonIds: [String(addon.id)],
        reason: '玩家到店后临时取消妆造',
      })
      .expect(201);
    const data = created.body.data as {
      refund: { amount: number; itemMode: string };
      items: Array<{ itemType: string; amount: number; ruleCode: string }>;
    };
    expect(data.refund.itemMode).toBe('ADDON');
    // 30 小时后开场，妆造 R_24H 在免费退窗口内：按已收款全额退
    expect(data.refund.amount).toBe(5800);
    expect(data.items.length).toBe(1);
    expect(data.items[0].itemType).toBe('ADDON');
    expect(data.items[0].ruleCode).toBe('R_24H');
    expect(data.items[0].amount).toBe(5800);
  });
});
