import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { nowLocal } from '../src/common/utils/datetime';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { adminExecute } from './support/admin-db';

function formatLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * B2.6 二期 2b 验收：T-24h 角色确认（N-20）+ 开场前 4h 边界 + 申请更换收尾。
 * - N-20 只发一次（重复/并发扫描均只 1 条）；取消、已释放不发；未分配发兜底变体；
 * - 4h 边界前后 ±1 分钟：玩家申请更换可用性；门店不受 4h 限制；
 * - 门店处理更换申请：同意释放、拒绝保留角色并给可见原因；
 * - 玩家 5 态在订单详情与「我的角色」一致；N-20 进入消息中心并有未读角标。
 */
describe('B2.6 二期 2b T-24h 角色提醒与 4h 边界 (e2e)', () => {
  let app: INestApplication;
  let notifications: NotificationsService;
  let playerToken = '';
  let storeToken = '';
  let playerUserId = 0;
  let playerWxUserId = 0;
  let slotN20Id = 0;
  let slotN20CancelId = 0;
  let slotN20ConcurrentId = 0;
  let slot4BeforeId = 0;
  let slot4AfterId = 0;
  let slot4ExactId = 0;
  let orderAssignedId = 0;
  let orderUnassignedId = 0;
  let orderReleasedId = 0;
  let orderCancelledId = 0;
  let orderConcurrentId = 0;
  let orderBeforeId = 0;
  let orderAfterId = 0;
  let orderExactId = 0;
  let orderStoreOperateId = 0;
  let orderChangeRejectId = 0;
  let orderChangeApproveId = 0;
  const slots: number[] = [];
  const orders: number[] = [];
  /** 专用场地：与其它套件的 room1 场次完全隔离，避免同房同开场唯一键/缓冲窗口碰撞 */
  let castRoomId = 0;
  let originalCharacters: Array<{ id: number; status: string }> = [];

  const http = () => request(app.getHttpServer());

  async function insertSlot(startAt: Date, offsetMinutes = 0, shopId = 1): Promise<number> {
    const start = new Date(startAt.getTime() + offsetMinutes * 60 * 1000);
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    const result = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (?, 1, ?, ?, ?, 90, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               'PUBLISHED', 1, ?, 0)`,
      [
        shopId,
        castRoomId,
        formatLocal(start),
        formatLocal(end),
        formatLocal(new Date(start.getTime() - 60 * 60 * 1000)),
      ],
    )) as { insertId?: number };
    const id = Number(result.insertId);
    slots.push(id);
    return id;
  }

  async function insertOrder(slotId: number, status = 'CONFIRMED', contactName = 'B2.6-2b'): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, wx_user_id, mode, seats,
         contact_name, contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, ?, ?, 'GROUP', 2, ?, '13800000029', 24000, 7200, 24000, ?, 'OFFLINE')`,
      [
        `CB${String(Date.now()).slice(-8)}${Math.floor(Math.random() * 90 + 10)}`,
        slotId,
        playerUserId,
        playerWxUserId,
        contactName,
        status,
      ],
    )) as { insertId?: number };
    const id = Number(result.insertId);
    orders.push(id);
    return id;
  }

  async function insertCast(
    slotId: number,
    orderId: number,
    characterId: number,
    overrides: { changeRequested?: number; changeReason?: string; status?: string; activeFlag?: 1 | null } = {},
  ): Promise<number> {
    const status = overrides.status ?? 'ASSIGNED';
    const activeFlag = overrides.activeFlag === undefined ? 1 : overrides.activeFlag;
    const result = (await adminExecute(
      `INSERT INTO slot_character_cast
         (shop_id, slot_id, theme_id, character_id, order_id, wx_user_id, status, active_flag,
          source, change_requested, change_reason, assigned_by)
       VALUES (1, ?, 1, ?, ?, ?, ?, ?, 'MANUAL', ?, ?, 0)`,
      [
        slotId,
        characterId,
        orderId,
        playerWxUserId,
        status,
        activeFlag,
        overrides.changeRequested ?? 0,
        overrides.changeReason ?? '',
      ],
    )) as { insertId?: number };
    return Number(result.insertId);
  }

  async function n20Rows(orderId: number) {
    return (await adminExecute(
      `SELECT id, scene_code AS sceneCode, payload, read_at AS readAt
         FROM notification_record WHERE order_id = ? AND scene_code = 'N-20' ORDER BY id`,
      [orderId],
    )) as Array<{ id: number; sceneCode: string; payload: unknown; readAt: string | null }>;
  }

  function parsePayload(raw: unknown): { data: Record<string, unknown> } {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return (parsed ?? {}) as { data: Record<string, unknown> };
  }

  async function playerState(orderId: number) {
    const response = await http()
      .get(`/api/mini/orders/${orderId}/character`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    return response.body.data as {
      state: string;
      stateText: string;
      stateHint: string;
      unmatched: boolean;
      unmatchedReason: string;
      character: { name: string } | null;
      change: { used: boolean; requested: boolean; editable: boolean; blockedReason: string | null };
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    notifications = app.get(NotificationsService);

    // 专用场地（主题 1）：本套件场次集中在 now+4h/now+24h，独立 room 才能保证任意时刻不撞房
    await adminExecute(
      `DELETE FROM room_theme WHERE room_id IN (SELECT id FROM room WHERE note = 'b26-cast-2b-e2e')`,
    );
    await adminExecute(`DELETE FROM room WHERE note = 'b26-cast-2b-e2e'`);
    const room = (await adminExecute(
      `INSERT INTO room (shop_id, name, capacity, buffer_min, status, checklist_template_id, note)
       VALUES (1, ?, 8, 30, 'IDLE', 1, 'b26-cast-2b-e2e')`,
      [`b26-cast-2b-e2e-room-${Date.now()}`],
    )) as { insertId: number };
    castRoomId = Number(room.insertId);
    await adminExecute('INSERT INTO room_theme (room_id, theme_id) VALUES (?, 1)', [castRoomId]);

    const miniLogin = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    playerToken = miniLogin.body.data.token ?? miniLogin.body.data.accessToken;
    playerUserId = Number(miniLogin.body.data.user?.userId ?? 0);
    playerWxUserId = Number(miniLogin.body.data.user?.wxUserId ?? 0);
    expect(playerWxUserId).toBeGreaterThan(0);

    const staffLogin = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);
    storeToken = staffLogin.body.data.accessToken;

    const rows = (await adminExecute(
      'SELECT id, status FROM theme_character WHERE theme_id = 1 ORDER BY id',
    )) as Array<{ id: number; status: string }>;
    originalCharacters = rows.map((row) => ({ id: Number(row.id), status: String(row.status) }));
    await adminExecute("UPDATE theme_character SET status = 'ONLINE' WHERE theme_id = 1");

    // T-24h 扫描窗口内的场次
    slotN20Id = await insertSlot(new Date(Date.now() + 24 * 60 * 60 * 1000), 0);
    slotN20CancelId = await insertSlot(new Date(Date.now() + 24 * 60 * 60 * 1000), 2);
    slotN20ConcurrentId = await insertSlot(new Date(Date.now() + 24 * 60 * 60 * 1000), 4);
    await adminExecute("UPDATE slot SET status = 'CANCELLED' WHERE id = ?", [slotN20CancelId]);

    orderAssignedId = await insertOrder(slotN20Id, 'CONFIRMED', 'B2.6已分配');
    await insertCast(slotN20Id, orderAssignedId, 101);

    orderUnassignedId = await insertOrder(slotN20Id, 'CONFIRMED', 'B2.6未分配');

    orderReleasedId = await insertOrder(slotN20Id, 'CONFIRMED', 'B2.6已释放');
    await insertCast(slotN20Id, orderReleasedId, 102, {
      status: 'RELEASED',
      activeFlag: null,
    });

    orderCancelledId = await insertOrder(slotN20Id, 'CANCELLED', 'B2.6已取消');
    await insertCast(slotN20Id, orderCancelledId, 103);

    orderConcurrentId = await insertOrder(slotN20ConcurrentId, 'CONFIRMED', 'B2.6并发');
    await insertCast(slotN20ConcurrentId, orderConcurrentId, 101);

    // 4h 边界：分别处于边界前 1 分钟 / 边界后 1 分钟 / 正好 4 小时
    slot4BeforeId = await insertSlot(new Date(Date.now() + 4 * 60 * 60 * 1000 + 60 * 1000));
    slot4AfterId = await insertSlot(new Date(Date.now() + 4 * 60 * 60 * 1000 - 60 * 1000));
    slot4ExactId = await insertSlot(new Date(Date.now() + 4 * 60 * 60 * 1000));

    orderBeforeId = await insertOrder(slot4BeforeId, 'CONFIRMED', '边界前');
    await insertCast(slot4BeforeId, orderBeforeId, 101);

    orderAfterId = await insertOrder(slot4AfterId, 'CONFIRMED', '边界后');
    await insertCast(slot4AfterId, orderAfterId, 102);

    orderExactId = await insertOrder(slot4ExactId, 'CONFIRMED', '正好4h');
    await insertCast(slot4ExactId, orderExactId, 103);

    // 门店在 4h 内仍可操作 / 玩家申请更换处理
    orderStoreOperateId = await insertOrder(slot4AfterId, 'CONFIRMED', '门店4h内操作');
    await insertCast(slot4AfterId, orderStoreOperateId, 103);

    orderChangeRejectId = await insertOrder(slot4BeforeId, 'CONFIRMED', '拒绝更换');
    await insertCast(slot4BeforeId, orderChangeRejectId, 102, {
      changeRequested: 1,
      changeReason: '想演阿蘅',
    });

    orderChangeApproveId = await insertOrder(slot4BeforeId, 'CONFIRMED', '同意更换');
    await insertCast(slot4BeforeId, orderChangeApproveId, 103, {
      changeRequested: 1,
      changeReason: '想换沈砚',
    });
  }, 90000);

  afterAll(async () => {
    if (originalCharacters.length) {
      for (const row of originalCharacters) {
        await adminExecute('UPDATE theme_character SET status = ? WHERE id = ?', [
          row.status,
          row.id,
        ]).catch(() => undefined);
      }
    }
    for (const id of orders) {
      await adminExecute('DELETE FROM notification_record WHERE order_id = ?', [id]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM slot_character_cast WHERE order_id = ?', [id]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM theme_character_intent WHERE order_id = ?', [id]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM payment_record WHERE order_id = ?', [id]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [id]).catch(() => undefined);
    }
    for (const id of slots) {
      await adminExecute('DELETE FROM audit_log WHERE object_type = ? AND object_id = ?', [
        'slot',
        id,
      ]).catch(() => undefined);
      await adminExecute('DELETE FROM slot WHERE id = ?', [id]).catch(() => undefined);
    }
    if (castRoomId) {
      await adminExecute('DELETE FROM room_theme WHERE room_id = ?', [castRoomId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM room WHERE id = ?', [castRoomId]).catch(() => undefined);
      castRoomId = 0;
    }
    if (app) {
      await app.close();
    }
  });

  it('N-20：T-24h 只发一次，已分配发角色、未分配发兜底，取消/已释放不发', async () => {
    const now = nowLocal();
    const first = await notifications.scanCharacterAssignedReminders(now);
    expect(first).toBeGreaterThanOrEqual(2);

    const assigned = await n20Rows(orderAssignedId);
    expect(assigned).toHaveLength(1);
    const assignedPayload = parsePayload(assigned[0].payload) as unknown as {
      data: { variant: string; characterName: string; themeName: string };
    };
    expect(assignedPayload.data.variant).toBe('ASSIGNED');
    expect(assignedPayload.data.characterName).toBe('沈砚');
    expect(assignedPayload.data.themeName).toBeTruthy();

    const notified = (await adminExecute(
      `SELECT notified_at AS notifiedAt FROM slot_character_cast
        WHERE order_id = ? AND active_flag = 1`,
      [orderAssignedId],
    )) as Array<{ notifiedAt: string | null }>;
    expect(notified[0].notifiedAt).toBeTruthy();

    const fallback = await n20Rows(orderUnassignedId);
    expect(fallback).toHaveLength(1);
    const fallbackPayload = parsePayload(fallback[0].payload) as unknown as {
      data: { variant: string };
    };
    expect(fallbackPayload.data.variant).toBe('UNASSIGNED');

    // 已释放、订单取消、场次取消均不发
    expect(await n20Rows(orderReleasedId)).toHaveLength(0);
    expect(await n20Rows(orderCancelledId)).toHaveLength(0);

    // 重复扫描不新增；并发扫描也只 1 条（唯一键/幂等）
    await notifications.scanCharacterAssignedReminders(now);
    expect(await n20Rows(orderAssignedId)).toHaveLength(1);
    // 清掉第一轮结果，专门验证两个实例同时扫描时唯一键仍只落 1 条
    await adminExecute("DELETE FROM notification_record WHERE order_id = ? AND scene_code = 'N-20'", [
      orderConcurrentId,
    ]);
    await adminExecute('UPDATE slot_character_cast SET notified_at = NULL WHERE order_id = ?', [
      orderConcurrentId,
    ]);
    await Promise.all([
      notifications.scanCharacterAssignedReminders(now),
      notifications.scanCharacterAssignedReminders(now),
    ]);
    expect(await n20Rows(orderConcurrentId)).toHaveLength(1);
    expect(await n20Rows(orderAssignedId)).toHaveLength(1);
  });

  it('N-20 进入玩家消息中心，按「角色」分组计未读并可标已读', async () => {
    const list = await http()
      .get('/api/mini/messages?group=CAST')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const messages = list.body.data.list as Array<{
      id: string;
      group: string;
      title: string;
      body: string;
      orderId: string;
      read: boolean;
    }>;
    const target = messages.find((item) => item.orderId === String(orderAssignedId));
    expect(target).toBeTruthy();
    expect(target?.group).toBe('CAST');
    expect(target?.title).toBe('你的角色已定');
    expect(target?.body).toContain('沈砚');
    expect(target?.read).toBe(false);

    const unreadBefore = await http()
      .get('/api/mini/messages/unread-count')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(Number(unreadBefore.body.data.groups.CAST)).toBeGreaterThanOrEqual(2);

    await http()
      .post(`/api/mini/messages/${target?.id}/read`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(201);

    const unreadAfter = await http()
      .get('/api/mini/messages/unread-count')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(Number(unreadAfter.body.data.groups.CAST)).toBe(
      Number(unreadBefore.body.data.groups.CAST) - 1,
    );
  });

  it('4h 边界：前 1 分钟可申请，正好 4h / 后 1 分钟不可申请且文案一致', async () => {
    const before = await playerState(orderBeforeId);
    expect(before.change.editable).toBe(true);
    expect(before.change.used).toBe(false);
    await http()
      .post(`/api/mini/orders/${orderBeforeId}/character/change-request`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ reason: '想换角色' })
      .expect(201);

    for (const orderId of [orderExactId, orderAfterId]) {
      const state = await playerState(orderId);
      expect(state.change.editable).toBe(false);
      expect(state.change.blockedReason).toContain('开场准备');
      const rejected = await http()
        .post(`/api/mini/orders/${orderId}/character/change-request`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({})
        .expect(422);
      expect(rejected.body.message).toContain('开场准备');
    }
  });

  it('门店仍可改派/释放（不受玩家 4h 限制）', async () => {
    // 边界后 1 分钟：玩家不可改，但门店可释放
    await http()
      .post(`/api/store/slots/${slot4AfterId}/casting/release`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(orderStoreOperateId), reason: '门店现场调整' })
      .expect(201);

    const state = await playerState(orderStoreOperateId);
    expect(state.state).toBe('RELEASED');
    expect(state.stateHint).toContain('门店现场调整');

    // 门店仍可把角色重新分配给该单
    await http()
      .post(`/api/store/slots/${slot4AfterId}/casting/assign`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ characterId: '101', orderId: String(orderStoreOperateId) })
      .expect(201);
    expect((await playerState(orderStoreOperateId)).state).toBe('ASSIGNED');
  });

  it('门店拒绝更换申请：保留原角色、原因玩家可见、更换机会已用', async () => {
    const tooShort = await http()
      .post(`/api/store/slots/${slot4BeforeId}/casting/change-request/reject`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(orderChangeRejectId), reason: '不行' })
      .expect(422);
    expect(tooShort.body.message).toContain('拒绝原因');

    const reason = '本场角色已排满，无法调整';
    const board = await http()
      .post(`/api/store/slots/${slot4BeforeId}/casting/change-request/reject`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(orderChangeRejectId), reason })
      .expect(201);
    const targetCast = (board.body.data.orders as Array<{
      orderId: string;
      cast: { changeRequested: boolean; changeRejected: boolean; changeRejectReason: string } | null;
    }>).find((item) => item.orderId === String(orderChangeRejectId));
    expect(targetCast?.cast?.changeRequested).toBe(false);
    expect(targetCast?.cast?.changeRejected).toBe(true);
    expect(targetCast?.cast?.changeRejectReason).toBe(reason);

    const state = await playerState(orderChangeRejectId);
    expect(state.state).toBe('ASSIGNED');
    expect(state.character?.name).toBe('林望');
    expect(state.change.requested).toBe(false);
    expect(state.change.used).toBe(true);
    expect(state.change.editable).toBe(false);
    expect(state.stateHint).toContain(reason);

    // 订单详情与「我的角色」展示一致
    const mine = await http()
      .get('/api/mini/me/character-intents')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const card = (mine.body.data.list as Array<{
      orderId: string;
      castState: string;
      castHint: string;
      changeUsed: boolean;
    }>).find((item) => item.orderId === String(orderChangeRejectId));
    expect(card?.castState).toBe('ASSIGNED');
    expect(card?.castHint).toBe(state.stateHint);
    expect(card?.changeUsed).toBe(true);

    // 已处理过的申请再次拒绝返回 409，不重复改写
    await http()
      .post(`/api/store/slots/${slot4BeforeId}/casting/change-request/reject`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(orderChangeRejectId), reason })
      .expect(409);
  });

  it('门店同意更换申请：释放旧角色（CHANGE），改派后玩家看到「已更换」', async () => {
    const board = await http()
      .post(`/api/store/slots/${slot4BeforeId}/casting/change-request/approve`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ orderId: String(orderChangeApproveId), reason: '已同意更换' })
      .expect(201);
    const aheng = (board.body.data.characters as Array<{ id: string; cast: unknown }>).find(
      (item) => item.id === '103',
    );
    expect(aheng?.cast).toBeNull();

    const released = (await adminExecute(
      `SELECT status, active_flag AS activeFlag, release_cause AS releaseCause,
              change_requested AS changeRequested
         FROM slot_character_cast WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
      [orderChangeApproveId],
    )) as Array<{
      status: string;
      activeFlag: number | null;
      releaseCause: string;
      changeRequested: number;
    }>;
    expect(released[0].status).toBe('RELEASED');
    expect(released[0].activeFlag).toBeNull();
    expect(released[0].releaseCause).toBe('CHANGE');
    expect(Number(released[0].changeRequested)).toBe(1);

    const releasedState = await playerState(orderChangeApproveId);
    expect(releasedState.state).toBe('RELEASED');
    expect(releasedState.stateHint).toContain('已同意更换');

    // 门店改派新角色：旧行 CHANGE 释放，新行生效 → 玩家显示「已更换」
    await http()
      .post(`/api/store/slots/${slot4BeforeId}/casting/assign`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ characterId: '103', orderId: String(orderChangeApproveId) })
      .expect(201);
    const changed = await playerState(orderChangeApproveId);
    expect(changed.state).toBe('CHANGED');
    expect(changed.stateText).toBe('已更换');
    expect(changed.character?.name).toBe('阿蘅');

    const auditCount = (await adminExecute(
      `SELECT COUNT(*) AS cnt FROM audit_log
        WHERE action = 'CHARACTER_CAST_CHANGE_APPROVE' AND object_id = ?`,
      [orderChangeApproveId],
    )) as Array<{ cnt: number }>;
    expect(Number(auditCount[0].cnt)).toBeGreaterThanOrEqual(1);
  });
});
