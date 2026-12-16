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
  let rejectOrderId = 0;
  let manualOrderId = 0;
  let shop2Id = 0;
  let slot2Id = 0;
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

    // 拒绝通道用：与玩家同属一单的「可拒绝」订单（玩家令牌可读状态）
    const playerUserId = (
      (await adminExecute('SELECT user_id AS userId FROM booking_order WHERE id = ?', [
        orderId,
      ])) as Array<{ userId: number }>
    )[0].userId;
    const rejectable = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, mode, seats, contact_name,
         contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, ?, 'GROUP', 1, 'B2.6拒绝单', '13800000012', 12000, 3600, 0, 'CONFIRMED', 'OFFLINE')`,
      [`CR${String(Date.now()).slice(-8)}`, slotId, playerUserId],
    )) as { insertId?: number };
    rejectOrderId = Number(rejectable.insertId);
    await adminExecute(
      `INSERT INTO theme_character_intent
         (order_id, wx_user_id, theme_id, slot_id, character_id, rank_no, status, edit_no)
       VALUES (?, NULL, 1, ?, 102, 1, 'REGISTERED', 1)`,
      [rejectOrderId, slotId],
    );

    // 一键分配/撤销用：一单人工分配（验证撤销只动 source=AUTO）
    const manual = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, mode, seats, contact_name,
         contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, NULL, 'GROUP', 1, 'B2.6人工单', '13800000013', 12000, 3600, 0, 'CONFIRMED', 'OFFLINE')`,
      [`CM${String(Date.now()).slice(-8)}`, slotId],
    )) as { insertId?: number };
    manualOrderId = Number(manual.insertId);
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
    const orderIds = [orderId, otherOrderId, cancelledOrderId, rejectOrderId, manualOrderId].filter(
      Boolean,
    );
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
    if (shop2Id) {
      await adminExecute('DELETE FROM audit_log WHERE shop_id = ?', [shop2Id]).catch(() => undefined);
      await adminExecute('DELETE FROM slot WHERE shop_id = ?', [shop2Id]).catch(() => undefined);
      await adminExecute('DELETE FROM shop WHERE id = ?', [shop2Id]).catch(() => undefined);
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
    // D5：原因为空/过短统一返回 422（不再是 DTO 的 400）
    const emptyReason = await http()
      .post(`/api/store/slots/${slotId}/casting/release`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(orderId), reason: '' })
      .expect(422);
    expect(emptyReason.body.message).toContain('释放原因');

    const shortReason = await http()
      .post(`/api/store/slots/${slotId}/casting/release`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(orderId), reason: '不' })
      .expect(422);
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

  it('订单退款后其分配自动释放（release_cause=REFUND），订单移出选角订单池', async () => {
    await assign('102', orderId).expect(201);
    await adminExecute("UPDATE booking_order SET status = 'REFUNDED' WHERE id = ?", [orderId]);

    const data = await board();
    const lin = data.characters.find((item: { id: string }) => item.id === '102');
    expect(lin?.cast).toBeNull();
    // 已退款订单不再出现在订单池
    expect(data.orders.some((item: { orderId: string }) => item.orderId === String(orderId))).toBe(
      false,
    );

    const rows = (await adminExecute(
      `SELECT status, active_flag AS activeFlag, release_cause AS releaseCause,
              release_reason AS releaseReason
         FROM slot_character_cast WHERE order_id = ? ORDER BY id DESC`,
      [orderId],
    )) as Array<{
      status: string;
      activeFlag: number | null;
      releaseCause: string;
      releaseReason: string;
    }>;
    expect(rows[0].status).toBe('RELEASED');
    expect(rows[0].activeFlag).toBeNull();
    expect(rows[0].releaseCause).toBe('REFUND');
    expect(rows[0].releaseReason).toContain('退款');

    // 玩家看到已释放 + 退款原因
    const state = await playerState();
    expect(state.state).toBe('RELEASED');
    expect(state.stateHint).toContain('退款');
  });

  it('拒绝并说明：原因 ≥5 字，玩家端「未匹配 + 原因」，拒绝不占用角色', async () => {
    const tooShort = await http()
      .post(`/api/store/slots/${slotId}/casting/reject`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(rejectOrderId), reason: '不行' })
      .expect(422);
    expect(tooShort.body.message).toContain('拒绝原因');

    const empty = await http()
      .post(`/api/store/slots/${slotId}/casting/reject`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(rejectOrderId) })
      .expect(422);
    expect(empty.body.message).toContain('拒绝原因');

    const reason = '本场角色已排满，无法安排该角色';
    const rejected = await http()
      .post(`/api/store/slots/${slotId}/casting/reject`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(rejectOrderId), reason })
      .expect(201);
    const target = rejected.body.data.orders.find(
      (item: { orderId: string }) => item.orderId === String(rejectOrderId),
    );
    expect(target.stateText).toBe('未匹配');
    expect(target.rejected).toBe(true);
    expect(target.rejectReason).toBe(reason);
    expect(rejected.body.data.stats.unmatchedOrderCount).toBeGreaterThanOrEqual(1);

    // 玩家端：5 态仍为已登记 + 未匹配标签与原因
    const state = await http()
      .get(`/api/mini/orders/${rejectOrderId}/character`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(state.body.data.castState ?? state.body.data.state).toBe('REGISTERED');
    expect(state.body.data.unmatched).toBe(true);
    expect(state.body.data.unmatchedReason).toBe(reason);
    expect(state.body.data.stateHint).toContain('未匹配');

    const mine = await http()
      .get('/api/mini/me/character-intents')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const card = mine.body.data.list.find(
      (item: { orderId: string }) => item.orderId === String(rejectOrderId),
    );
    expect(card.unmatched).toBe(true);
    expect(card.unmatchedReason).toBe(reason);

    // 拒绝行 active_flag=NULL，不占用角色：102 可正常分配给别的单
    const rows = (await adminExecute(
      `SELECT status, active_flag AS activeFlag, reject_reason AS rejectReason
         FROM slot_character_cast WHERE order_id = ? ORDER BY id DESC`,
      [rejectOrderId],
    )) as Array<{ status: string; activeFlag: number | null; rejectReason: string }>;
    expect(rows[0].status).toBe('REJECTED');
    expect(rows[0].activeFlag).toBeNull();
    expect(rows[0].rejectReason).toBe(reason);

    const audit = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM audit_log
        WHERE action = 'CHARACTER_CAST_REJECT' AND object_id = ?`,
      [rejectOrderId],
    )) as Array<{ cnt: number }>;
    expect(Number(audit[0].cnt)).toBeGreaterThanOrEqual(1);
  });

  it('一键按第一意愿分配：成功与冲突分别返回，冲突不静默跳过', async () => {
    // 清理：两单都以 101 为第一意愿，且都还没有角色（orderId 已退款，不再参与）
    for (const id of [orderId, otherOrderId, rejectOrderId]) {
      await adminExecute('DELETE FROM slot_character_cast WHERE order_id = ?', [id]);
      await adminExecute('DELETE FROM theme_character_intent WHERE order_id = ?', [id]);
    }
    for (const id of [otherOrderId, rejectOrderId]) {
      await adminExecute(
        `INSERT INTO theme_character_intent
           (order_id, wx_user_id, theme_id, slot_id, character_id, rank_no, status, edit_no)
         VALUES (?, NULL, 1, ?, 101, 1, 'REGISTERED', 1)`,
        [id, slotId],
      );
    }

    const result = await http()
      .post(`/api/store/slots/${slotId}/casting/auto-assign`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({})
      .expect(201);
    const data = result.body.data as {
      assigned: Array<{ characterId: string }>;
      conflicts: Array<{ reason: string }>;
      stats: { assignedCount: number; conflictCount: number };
    };
    expect(data.stats.assignedCount).toBe(1);
    expect(data.stats.conflictCount).toBe(1);
    expect(data.conflicts[0].reason).toContain('占用');

    const active = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM slot_character_cast
        WHERE slot_id = ? AND character_id = 101 AND active_flag = 1`,
      [slotId],
    )) as Array<{ cnt: number }>;
    expect(Number(active[0].cnt)).toBe(1);

    const audit = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM audit_log
        WHERE action = 'CHARACTER_CAST_AUTO_ASSIGN' AND object_id = ?`,
      [slotId],
    )) as Array<{ cnt: number }>;
    expect(Number(audit[0].cnt)).toBeGreaterThanOrEqual(1);
  });

  it('区域运营只读：工作台 200，写操作 403', async () => {
    const regional = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000005', code: '123456' })
      .expect(200);
    const token = regional.body.data.accessToken;

    await http()
      .get(`/api/store/slots/${slotId}/casting`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await http()
      .post(`/api/store/slots/${slotId}/casting/assign`)
      .set('Authorization', `Bearer ${token}`)
      .send({ characterId: '101', orderId: String(otherOrderId) })
      .expect(403);
  });

  it('越权访问工作台返回 403 并写审计', async () => {
    const shop = (await adminExecute(
      `INSERT INTO shop (name, city, address, phone, business_open_time, business_close_time)
       VALUES ('越权测试二店', '上海', '测试路 1 号', '021-00000000', '10:00:00', '23:00:00')`,
    )) as { insertId?: number };
    shop2Id = Number(shop.insertId);
    const start = new Date(Date.now() + 72 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    const slot = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (?, 1, 1, ?, ?, 90, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               'PUBLISHED', 1, ?, 0)`,
      [shop2Id, formatLocal(start), formatLocal(end), formatLocal(new Date(Date.now() + 70 * 60 * 60 * 1000))],
    )) as { insertId?: number };
    slot2Id = Number(slot.insertId);

    await http()
      .get(`/api/store/slots/${slot2Id}/casting`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(403);

    const audit = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM audit_log
        WHERE action = 'CHARACTER_CAST_ACCESS_DENIED' AND object_id = ?`,
      [slot2Id],
    )) as Array<{ cnt: number }>;
    expect(Number(audit[0].cnt)).toBeGreaterThanOrEqual(1);
  });

  it('一键分配不静默重分配已拒绝的单：默认跳过，overrideReject 覆盖后才分配', async () => {
    for (const id of [otherOrderId, rejectOrderId, manualOrderId]) {
      await adminExecute('DELETE FROM slot_character_cast WHERE order_id = ?', [id]);
      await adminExecute('DELETE FROM theme_character_intent WHERE order_id = ?', [id]);
    }
    // otherOrderId 第一意愿 102；rejectOrderId 第一意愿 103（空闲，若不拦截会被静默分配）
    await adminExecute(
      `INSERT INTO theme_character_intent
         (order_id, wx_user_id, theme_id, slot_id, character_id, rank_no, status, edit_no)
       VALUES (?, NULL, 1, ?, 102, 1, 'REGISTERED', 1)`,
      [otherOrderId, slotId],
    );
    await adminExecute(
      `INSERT INTO theme_character_intent
         (order_id, wx_user_id, theme_id, slot_id, character_id, rank_no, status, edit_no)
       VALUES (?, NULL, 1, ?, 103, 1, 'REGISTERED', 1)`,
      [rejectOrderId, slotId],
    );
    await adminExecute('DELETE FROM slot_character_cast WHERE order_id = ?', [rejectOrderId]);

    const reason = '本场角色已排满，无法安排该角色';
    await http()
      .post(`/api/store/slots/${slotId}/casting/reject`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(rejectOrderId), reason })
      .expect(201);

    // 默认：跳过已拒绝的单，不给它分配 103
    const first = await http()
      .post(`/api/store/slots/${slotId}/casting/auto-assign`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({})
      .expect(201);
    const firstData = first.body.data as {
      assigned: Array<{ orderId: string }>;
      skippedRejected: Array<{ orderId: string; reason: string }>;
      stats: { assignedCount: number; skippedRejectedCount: number };
    };
    expect(firstData.assigned.map((item) => item.orderId)).toContain(String(otherOrderId));
    expect(firstData.assigned.map((item) => item.orderId)).not.toContain(String(rejectOrderId));
    expect(firstData.skippedRejected.map((item) => item.orderId)).toContain(String(rejectOrderId));
    expect(firstData.skippedRejected[0].reason).toContain('二次确认');
    expect(firstData.stats.skippedRejectedCount).toBe(1);

    const stillRejected = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM slot_character_cast
        WHERE order_id = ? AND active_flag = 1`,
      [rejectOrderId],
    )) as Array<{ cnt: number }>;
    expect(Number(stillRejected[0].cnt)).toBe(0);

    // 覆盖：店长二次确认后才分配
    const override = await http()
      .post(`/api/store/slots/${slotId}/casting/auto-assign`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ overrideReject: true })
      .expect(201);
    const overrideData = override.body.data as {
      assigned: Array<{ orderId: string; characterId: string }>;
      stats: { skippedRejectedCount: number };
    };
    expect(overrideData.assigned.map((item) => item.orderId)).toContain(String(rejectOrderId));
    expect(overrideData.stats.skippedRejectedCount).toBe(0);

    const state = await http()
      .get(`/api/mini/orders/${rejectOrderId}/character`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(state.body.data.state).toBe('ASSIGNED');
    expect(state.body.data.unmatched).toBe(false);

    const audit = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM audit_log
        WHERE action = 'CHARACTER_CAST_AUTO_ASSIGN' AND object_id = ?`,
      [slotId],
    )) as Array<{ cnt: number }>;
    expect(Number(audit[0].cnt)).toBeGreaterThanOrEqual(2);
  });

  it('撤销一键分配：只撤 source=AUTO 的批次，人工分配不受影响', async () => {
    for (const id of [otherOrderId, rejectOrderId, manualOrderId]) {
      await adminExecute('DELETE FROM slot_character_cast WHERE order_id = ?', [id]);
      await adminExecute('DELETE FROM theme_character_intent WHERE order_id = ?', [id]);
    }
    await adminExecute(
      `INSERT INTO theme_character_intent
         (order_id, wx_user_id, theme_id, slot_id, character_id, rank_no, status, edit_no)
       VALUES (?, NULL, 1, ?, 102, 1, 'REGISTERED', 1)`,
      [otherOrderId, slotId],
    );
    // 人工分配先落一条（source=MANUAL），撤销不应动它
    await assign('101', manualOrderId).expect(201);

    const auto = await http()
      .post(`/api/store/slots/${slotId}/casting/auto-assign`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({})
      .expect(201);
    const autoBatchId = auto.body.data.autoBatchId as string;
    expect(autoBatchId).toBeTruthy();

    const autoRow = (await adminExecute(
      `SELECT source, auto_batch AS autoBatch, active_flag AS activeFlag
         FROM slot_character_cast WHERE order_id = ? AND active_flag = 1`,
      [otherOrderId],
    )) as Array<{ source: string; autoBatch: string; activeFlag: number }>;
    expect(autoRow[0].source).toBe('AUTO');
    expect(autoRow[0].autoBatch).toBe(autoBatchId);

    const undo = await http()
      .post(`/api/store/slots/${slotId}/casting/auto-assign/undo`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ autoBatchId })
      .expect(201);
    expect(undo.body.data.stats.undoneCount).toBe(1);

    // 自动分配已释放，人工分配仍在
    const autoAfter = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM slot_character_cast WHERE order_id = ? AND active_flag = 1`,
      [otherOrderId],
    )) as Array<{ cnt: number }>;
    expect(Number(autoAfter[0].cnt)).toBe(0);

    const manualAfter = (await adminExecute(
      `SELECT character_id AS characterId, source, active_flag AS activeFlag,
              release_cause AS releaseCause
         FROM slot_character_cast WHERE order_id = ?`,
      [manualOrderId],
    )) as Array<{
      characterId: number;
      source: string;
      activeFlag: number | null;
      releaseCause: string;
    }>;
    expect(manualAfter[0].source).toBe('MANUAL');
    expect(manualAfter[0].activeFlag).toBe(1);
    expect(Number(manualAfter[0].characterId)).toBe(101);
    expect(manualAfter[0].releaseCause).toBe('NONE');

    // 同一批次重复撤销 → 422，不产生二次释放
    await http()
      .post(`/api/store/slots/${slotId}/casting/auto-assign/undo`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ autoBatchId })
      .expect(422);

    const audit = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM audit_log
        WHERE action = 'CHARACTER_CAST_AUTO_ASSIGN_UNDO' AND object_id = ?`,
      [otherOrderId],
    )) as Array<{ cnt: number }>;
    expect(Number(audit[0].cnt)).toBeGreaterThanOrEqual(1);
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
