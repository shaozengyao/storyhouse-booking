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
 * B2.6 二期 2a 验收：分配状态机 + slot_character_cast + 门店选角工作台 + 玩家 5 态。
 * - 门店分配即生效（B-01 采用 C），玩家可申请更换 1 次；
 * - 同场同角色唯一、一单一个角色由两个唯一键兜底，冲突返回 40900；
 * - 释放置 active_flag=NULL，不消耗玩家 edit_no；玩家申请更换才消耗；
 * - 不改订单主状态、不锁座、无 DELETE。
 */
describe('B2.6 二期 场次角色分配 (e2e)', () => {
  let app: INestApplication;
  let playerToken = '';
  let storeToken = '';
  let slotId = 0;
  let orderId = 0;
  let otherOrderId = 0;
  let cancelledOrderId = 0;
  let originalCharacters: Array<{ id: number; status: string }> = [];

  const http = () => request(app.getHttpServer());

  async function board() {
    const response = await http()
      .get(`/api/store/slots/${slotId}/casting`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    return response.body.data as {
      stats: Record<string, number>;
      window: { operable: boolean; blockedReason: string | null };
      characters: Array<{
        id: string;
        name: string;
        cast: { orderId: string; changeRequested: boolean } | null;
      }>;
      orders: Array<{
        orderId: string;
        stateText: string;
        intents: Array<{ characterId: string; rank: number }>;
        cast: { characterId: string } | null;
      }>;
    };
  }

  function assign(characterId: string, targetOrderId: number, expectStatus = 201) {
    return http()
      .post(`/api/store/slots/${slotId}/casting/assign`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ characterId, orderId: String(targetOrderId) })
      .expect(expectStatus);
  }

  async function playerState(targetOrderId = orderId) {
    const response = await http()
      .get(`/api/mini/orders/${targetOrderId}/character`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    return response.body.data as {
      state: string;
      stateText: string;
      stateHint: string;
      character: { id: string; name: string } | null;
      change: { used: boolean; requested: boolean; editable: boolean; blockedReason: string | null };
      edit: { editNo: number; editable: boolean };
      intents: Array<{ characterId: string; name: string; rank: number }>;
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const miniLogin = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    playerToken = miniLogin.body.data.token ?? miniLogin.body.data.accessToken;

    const staffLogin = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);
    storeToken = staffLogin.body.data.accessToken;

    // 角色统一上架，避免与一期 e2e 的执行顺序耦合
    const rows = (await adminExecute(
      'SELECT id, status FROM theme_character WHERE theme_id = 1 ORDER BY id',
    )) as Array<{ id: number; status: string }>;
    originalCharacters = rows.map((row) => ({ id: Number(row.id), status: String(row.status) }));
    await adminExecute("UPDATE theme_character SET status = 'ONLINE' WHERE theme_id = 1");

    const start = new Date(Date.now() + 52 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    const deadline = formatLocal(new Date(Date.now() + 48 * 60 * 60 * 1000));
    const slotResult = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 90, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               'PUBLISHED', 1, ?, 0)`,
      [formatLocal(start), formatLocal(end), deadline],
    )) as { insertId?: number };
    slotId = Number(slotResult.insertId);

    const created = await http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .set('Idempotency-Key', `b26-cast-${Date.now()}`)
      .send({
        slotId: String(slotId),
        mode: 'GROUP',
        seats: 2,
        contactName: 'B2.6分配测试',
        contactPhone: '13800000009',
        rulesAccepted: true,
      })
      .expect(201);
    orderId = Number(created.body.data.orderId);

    // 同场第二单（用于验证「同场同角色唯一」）与一个已取消订单（验证自动释放）
    const other = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, mode, seats, contact_name,
         contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, NULL, 'GROUP', 2, 'B2.6另单', '13800000010', 24000, 7200, 7200, 'CONFIRMED', 'OFFLINE')`,
      [`CE${String(Date.now()).slice(-8)}`, slotId],
    )) as { insertId?: number };
    otherOrderId = Number(other.insertId);

    const cancelled = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, mode, seats, contact_name,
         contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, NULL, 'GROUP', 2, 'B2.6取消单', '13800000011', 24000, 7200, 0, 'CONFIRMED', 'OFFLINE')`,
      [`CX${String(Date.now()).slice(-8)}`, slotId],
    )) as { insertId?: number };
    cancelledOrderId = Number(cancelled.insertId);
  }, 60000);

  afterAll(async () => {
    if (originalCharacters.length) {
      for (const row of originalCharacters) {
        await adminExecute('UPDATE theme_character SET status = ? WHERE id = ?', [
          row.status,
          row.id,
        ]).catch(() => undefined);
      }
    }
    const orderIds = [orderId, otherOrderId, cancelledOrderId].filter(Boolean);
    for (const id of orderIds) {
      await adminExecute('DELETE FROM slot_character_cast WHERE order_id = ?', [id]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM theme_character_intent WHERE order_id = ?', [id]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM payment_record WHERE order_id = ?', [id]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM order_participant WHERE order_id = ?', [id]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [id]).catch(() => undefined);
    }
    if (slotId) {
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]).catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('工作台一屏返回角色池、意愿清单与缺口；玩家无权访问', async () => {
    await http()
      .post(`/api/mini/orders/${orderId}/character-intents`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ characterIds: ['101', '102'] })
      .expect(201);

    const data = await board();
    expect(data.window.operable).toBe(true);
    expect(data.characters.length).toBeGreaterThanOrEqual(3);
    expect(data.characters.every((item) => item.cast === null)).toBe(true);
    expect(data.stats.characterCount).toBe(data.characters.length);
    expect(data.stats.assignedCount).toBe(0);

    const target = data.orders.find((item) => item.orderId === String(orderId));
    expect(target).toBeTruthy();
    expect(target?.stateText).toBe('已登记');
    expect(target?.intents.map((item) => item.characterId)).toEqual(['101', '102']);
    expect(data.stats.pendingOrderCount).toBeGreaterThanOrEqual(1);

    await http()
      .get(`/api/store/slots/${slotId}/casting`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(403);
  });

  it('分配即生效：角色被占用，玩家看到「已分配」，订单状态与座位不变', async () => {
    const before = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const statusBefore = before.body.data.order.status;
    const soldBefore = (
      (await adminExecute('SELECT sold_seats AS soldSeats FROM slot WHERE id = ?', [
        slotId,
      ])) as Array<{ soldSeats: number }>
    )[0].soldSeats;

    const saved = await assign('101', orderId);
    const data = saved.body.data;
    const shen = data.characters.find((item: { id: string }) => item.id === '101');
    expect(shen.cast.orderId).toBe(String(orderId));
    expect(data.stats.assignedCount).toBe(1);
    expect(
      data.orders.find((item: { orderId: string }) => item.orderId === String(orderId)).stateText,
    ).toBe('已分配');

    const state = await playerState();
    expect(state.state).toBe('ASSIGNED');
    expect(state.stateText).toBe('已分配');
    expect(state.character?.name).toBe('沈砚');
    expect(state.change.editable).toBe(true);
    expect(state.change.used).toBe(false);

    const after = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(after.body.data.order.status).toBe(statusBefore);
    expect(after.body.data.order.seats).toBe(2);
    const slot = (await adminExecute('SELECT sold_seats AS soldSeats FROM slot WHERE id = ?', [
      slotId,
    ])) as Array<{ soldSeats: number }>;
    // 不锁座：分配不改变场次销量
    expect(Number(slot[0].soldSeats)).toBe(Number(soldBefore));

    const mine = await http()
      .get('/api/mini/me/character-intents')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const target = mine.body.data.list.find(
      (item: { orderId: string }) => item.orderId === String(orderId),
    );
    expect(target.castState).toBe('ASSIGNED');
    expect(target.castStateText).toBe('已分配');
    expect(target.cast.name).toBe('沈砚');
  });

  it('同场同角色无法分配给第二单：返回 40900 且不产生双分配', async () => {
    const conflict = await assign('101', otherOrderId, 409);
    expect(conflict.body.message).toContain('该角色刚被分配');

    const rows = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM slot_character_cast
        WHERE slot_id = ? AND character_id = 101 AND active_flag = 1`,
      [slotId],
    )) as Array<{ cnt: number }>;
    expect(Number(rows[0].cnt)).toBe(1);
  });

  it('改派：同一事务内释放旧角色并占用新角色，一单仅一个 active 角色', async () => {
    await assign('102', orderId).expect(201);

    const rows = (await adminExecute(
      `SELECT character_id AS characterId, status, active_flag AS activeFlag,
              release_cause AS releaseCause
         FROM slot_character_cast WHERE order_id = ? ORDER BY id`,
      [orderId],
    )) as Array<{
      characterId: number;
      status: string;
      activeFlag: number | null;
      releaseCause: string;
    }>;
    expect(rows.filter((row) => row.activeFlag === 1)).toHaveLength(1);
    expect(rows.find((row) => row.activeFlag === 1)?.characterId).toBe(102);
    const released = rows.find((row) => row.status === 'RELEASED');
    expect(released?.characterId).toBe(101);
    expect(released?.activeFlag).toBeNull();
    expect(released?.releaseCause).toBe('REASSIGN');

    const state = await playerState();
    expect(state.character?.name).toBe('林望');
    expect(state.state).toBe('ASSIGNED');
  });

  it('玩家申请更换：角色不悬空、消耗 1 次，第二次被拒', async () => {
    const changed = await http()
      .post(`/api/mini/orders/${orderId}/character/change-request`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ reason: '想演阿蘅' })
      .expect(201);
    const state = changed.body.data;
    // 门店处理前仍保留当前角色（不出现角色悬空）
    expect(state.character?.name).toBe('林望');
    expect(state.state).toBe('ASSIGNED');
    expect(state.change.requested).toBe(true);
    expect(state.change.used).toBe(true);
    expect(state.change.editable).toBe(false);

    const again = await http()
      .post(`/api/mini/orders/${orderId}/character/change-request`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({})
      .expect(422);
    expect(again.body.message).toContain('仅可申请更换一次');

    // 用掉更换机会后，意愿也不能再改（与一期口径一致）
    await http()
      .post(`/api/mini/orders/${orderId}/character-intents`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ characterIds: ['103'] })
      .expect(422);

    const audit = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM audit_log
        WHERE action = 'CHARACTER_CAST_CHANGE_REQUEST' AND object_id = ?`,
      [orderId],
    )) as Array<{ cnt: number }>;
    expect(Number(audit[0].cnt)).toBeGreaterThanOrEqual(1);
  });

  it('门店释放：回到可分配池、不增 edit_no、玩家看到「已释放」并可重新登记', async () => {
    const shortReason = await http()
      .post(`/api/store/slots/${slotId}/casting/release`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(orderId), reason: '不' })
      .expect(400);
    expect(JSON.stringify(shortReason.body)).toContain('释放原因');

    const released = await http()
      .post(`/api/store/slots/${slotId}/casting/release`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(orderId), reason: '本场角色调整' })
      .expect(201);
    const data = released.body.data;
    const lin = data.characters.find((item: { id: string }) => item.id === '102');
    expect(lin.cast).toBeNull();
    expect(data.stats.assignedCount).toBe(0);

    const state = await playerState();
    expect(state.state).toBe('RELEASED');
    expect(state.stateText).toBe('已释放');
    expect(state.stateHint).toBe('本场角色调整');
    expect(state.edit.editNo).toBe(2);
    // 修复一期死角：释放后即使 editNo>=2 也能重新登记，且不增加 editNo
    expect(state.edit.editable).toBe(true);

    const resubmitted = await http()
      .post(`/api/mini/orders/${orderId}/character-intents`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ characterIds: ['103'] })
      .expect(201);
    expect(resubmitted.body.data.editNo).toBe(2);
    expect(resubmitted.body.data.castState).toBe('REGISTERED');
    expect(resubmitted.body.data.castStateText).toBe('已登记');

    const audit = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM audit_log
        WHERE action = 'CHARACTER_CAST_RELEASE' AND object_id = ?`,
      [orderId],
    )) as Array<{ cnt: number }>;
    expect(Number(audit[0].cnt)).toBeGreaterThanOrEqual(1);
  });

  it('订单取消后其分配自动释放，角色回到池', async () => {
    await assign('103', cancelledOrderId).expect(201);
    await adminExecute("UPDATE booking_order SET status = 'CANCELLED' WHERE id = ?", [
      cancelledOrderId,
    ]);

    const data = await board();
    const aheng = data.characters.find((item: { id: string }) => item.id === '103');
    expect(aheng?.cast).toBeNull();

    const rows = (await adminExecute(
      `SELECT status, active_flag AS activeFlag, release_cause AS releaseCause
         FROM slot_character_cast WHERE order_id = ?`,
      [cancelledOrderId],
    )) as Array<{ status: string; activeFlag: number | null; releaseCause: string }>;
    expect(rows.every((row) => row.status === 'RELEASED')).toBe(true);
    expect(rows.every((row) => row.activeFlag === null)).toBe(true);
    expect(rows.every((row) => row.releaseCause === 'ORDER')).toBe(true);
  });

  it('分配参数与归属校验', async () => {
    await http()
      .post(`/api/store/slots/${slotId}/casting/assign`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ characterId: '999999', orderId: String(orderId) })
      .expect(422);
    await http()
      .post(`/api/store/slots/${slotId}/casting/assign`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ characterId: '101', orderId: String(otherOrderId + 999999) })
      .expect(422);
    // 非本店/未登录
    await http()
      .post(`/api/store/slots/${slotId}/casting/assign`)
      .send({ characterId: '101', orderId: String(orderId) })
      .expect(401);
  });
});
