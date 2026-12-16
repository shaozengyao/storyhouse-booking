import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

function formatLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * P2-1 / P3-1 / P3-2 回归：
 * - N-23 退款结果按 wx_user.id 投递，玩家消息中心 REFUND 分组可见且未读 +1；
 * - 历史 N-23 USER_ACCOUNT 行按订单 wx_user 回填；
 * - 门店手动触发 N-20：仅窗口内、幂等 1 条、跨店 403；
 * - 未读数兜底结构包含 CAST，CAST 分组数字正确。
 */
describe('B2.6-2b P2-1/P3 退款收件人与手动角色提醒 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let playerToken = '';
  let managerToken = '';
  let playerUserId = 0;
  let playerWxUserId = 0;
  let refundSlotId = 0;
  let refundOrderId = 0;
  let notifySlotId = 0;
  let notifyOrderId = 0;
  let crossShopId = 0;
  let crossSlotId = 0;
  const orderIds: number[] = [];
  const slotIds: number[] = [];
  const suffix = String(Date.now()).slice(-6);
  let orderSeq = 0;

  const http = () => request(app.getHttpServer());

  async function insertSlot(startAt: Date, shopId = 1): Promise<number> {
    const end = new Date(startAt.getTime() + 90 * 60 * 1000);
    const result = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (?, 1, 1, ?, ?, 90, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               'PUBLISHED', 1, ?, 0)`,
      [
        shopId,
        formatLocal(startAt),
        formatLocal(end),
        formatLocal(new Date(startAt.getTime() - 60 * 60 * 1000)),
      ],
    )) as { insertId?: number };
    const id = Number(result.insertId);
    slotIds.push(id);
    return id;
  }

  async function insertOrder(
    slotId: number,
    overrides: { status?: string; wxUserId?: number | null; userId?: number | null; paid?: number } = {},
  ): Promise<number> {
    const status = overrides.status ?? 'CONFIRMED';
    const wxUserId = overrides.wxUserId === undefined ? playerWxUserId : overrides.wxUserId;
    const userId = overrides.userId === undefined ? playerUserId : overrides.userId;
    const paid = overrides.paid ?? 20000;
    const result = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, wx_user_id, mode, seats,
         contact_name, contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, ?, ?, 'GROUP', 2, ?, '13900000001', ?, 6000, ?, ?, 'OFFLINE')`,
      [
        `P2${suffix}${String(++orderSeq).padStart(3, '0')}`,
        slotId,
        userId,
        wxUserId,
        `P2-1测试${suffix}`,
        paid,
        paid,
        status,
      ],
    )) as { insertId?: number };
    const id = Number(result.insertId);
    orderIds.push(id);
    return id;
  }

  async function insertCast(slotId: number, orderId: number, characterId = 101): Promise<void> {
    await adminExecute(
      `INSERT INTO slot_character_cast
         (shop_id, slot_id, theme_id, character_id, order_id, wx_user_id, status, active_flag,
          source, change_requested, change_reason, assigned_by)
       VALUES (1, ?, 1, ?, ?, ?, 'ASSIGNED', 1, 'MANUAL', 0, '', 0)`,
      [slotId, characterId, orderId, playerWxUserId],
    );
  }

  async function insertNotification(params: {
    orderId: number;
    receiverType: string;
    receiverId: number;
    channel?: string;
    scene?: string;
    bizKey: string;
  }): Promise<void> {
    await adminExecute(
      `INSERT INTO notification_record
         (scene_code, channel, audience, receiver_type, receiver_id, shop_id, order_id, slot_id,
          biz_key, status, sent_at, payload)
       VALUES (?, ?, 'PLAYER', ?, ?, 1, ?, NULL, ?, 'SENT', NOW(), ?)`,
      [
        params.scene ?? 'N-23',
        params.channel ?? 'INBOX',
        params.receiverType,
        params.receiverId,
        params.orderId,
        params.bizKey,
        JSON.stringify({ template: 'REFUND_RESULT_B25', data: { status: 'SUCCESS' } }),
      ],
    );
  }

  async function n23Rows(orderId: number) {
    return (await adminExecute(
      `SELECT scene_code AS sceneCode, channel, receiver_type AS receiverType,
              receiver_id AS receiverId
         FROM notification_record WHERE order_id = ? AND scene_code = 'N-23' ORDER BY id`,
      [orderId],
    )) as Array<{ sceneCode: string; channel: string; receiverType: string; receiverId: number }>;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    const mini = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    playerToken = mini.body.data.token ?? mini.body.data.accessToken;
    playerUserId = Number(mini.body.data.user?.userId ?? 0);
    playerWxUserId = Number(mini.body.data.user?.wxUserId ?? 0);
    expect(playerWxUserId).toBeGreaterThan(0);

    const manager = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);
    managerToken = manager.body.data.accessToken;
    await adminExecute("UPDATE theme_character SET status = 'ONLINE' WHERE theme_id = 1");

    refundSlotId = await insertSlot(new Date(Date.now() + 24 * 60 * 60 * 1000));
    refundOrderId = await insertOrder(refundSlotId);

    notifySlotId = await insertSlot(new Date(Date.now() + 24 * 60 * 60 * 1000 + 2 * 60 * 1000), 1);
    notifyOrderId = await insertOrder(notifySlotId);
    await insertCast(notifySlotId, notifyOrderId);
  }, 90000);

  afterAll(async () => {
    for (const orderId of orderIds) {
      await adminExecute('DELETE FROM notification_record WHERE order_id = ?', [orderId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM refund_item WHERE order_id = ?', [orderId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM refund_record WHERE order_id = ?', [orderId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM payment_record WHERE order_id = ?', [orderId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM slot_character_cast WHERE order_id = ?', [orderId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM theme_character_intent WHERE order_id = ?', [orderId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]).catch(() => undefined);
    }
    for (const id of slotIds) {
      await adminExecute('DELETE FROM slot WHERE id = ?', [id]).catch(() => undefined);
    }
    if (crossShopId) {
      await adminExecute('DELETE FROM shop WHERE id = ?', [crossShopId]).catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('N-23 退款结果投递到 wx_user.id：REFUND 分组可见且未读 +1', async () => {
    const before = await http()
      .get('/api/mini/messages/unread-count')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const refundBefore = Number(before.body.data.groups.REFUND);

    const requested = await http()
      .post(`/api/orders/${refundOrderId}/refund-request`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ reasonCode: 'NO_TIME' })
      .expect(201);
    expect(requested.body.data.status).toBe('REQUESTED');

    const refund = await db.queryOne<{ id: number }>(
      'SELECT id FROM refund_record WHERE order_id = ? ORDER BY id DESC LIMIT 1',
      [refundOrderId],
    );
    expect(refund?.id).toBeTruthy();

    await http()
      .post(`/api/store/refunds/${refund?.id}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: 'P2-1 e2e 通过' })
      .expect(201);

    const rows = await n23Rows(refundOrderId);
    const inbox = rows.find((row) => row.channel === 'INBOX');
    expect(inbox?.receiverType).toBe('WX_USER');
    expect(Number(inbox?.receiverId)).toBe(playerWxUserId);

    const list = await http()
      .get('/api/mini/messages?group=REFUND')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const message = (list.body.data.list as Array<{
      orderId: string;
      groups?: string;
      group: string;
      title: string;
      read: boolean;
    }>).find((item) => item.orderId === String(refundOrderId) && item.group === 'REFUND');
    expect(message).toBeTruthy();
    expect(message?.title).toBe('退款进度');
    expect(message?.read).toBe(false);

    const after = await http()
      .get('/api/mini/messages/unread-count')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(Number(after.body.data.groups.REFUND)).toBe(refundBefore + 1);
    expect(after.body.data.groups.CAST).toBeDefined();
  });

  it('历史 N-23 回填：仅 INBOX+USER_ACCOUNT+可映射 wx_user 的行改为 WX_USER', async () => {
    const histWxOrder = await insertOrder(refundSlotId);
    const histNoWxOrder = await insertOrder(refundSlotId, { wxUserId: null });
    await insertNotification({
      orderId: histWxOrder,
      receiverType: 'USER_ACCOUNT',
      receiverId: playerUserId,
      bizKey: `hist-inbox-${suffix}`,
    });
    await insertNotification({
      orderId: histNoWxOrder,
      receiverType: 'USER_ACCOUNT',
      receiverId: playerUserId,
      bizKey: `hist-no-wx-${suffix}`,
    });
    const histSmsOrder = await insertOrder(refundSlotId);
    await insertNotification({
      orderId: histSmsOrder,
      receiverType: 'USER_ACCOUNT',
      receiverId: playerUserId,
      channel: 'SMS',
      bizKey: `hist-sms-${suffix}`,
    });

    // 与 migration-b26-cast-2b.sql 的 P2-1 回填语句保持一致
    await adminExecute(
      `UPDATE notification_record n
         JOIN booking_order o ON o.id = n.order_id
          SET n.receiver_type = 'WX_USER', n.receiver_id = o.wx_user_id
        WHERE n.scene_code = 'N-23'
          AND n.channel = 'INBOX'
          AND n.audience = 'PLAYER'
          AND n.receiver_type = 'USER_ACCOUNT'
          AND o.wx_user_id IS NOT NULL
          AND o.wx_user_id > 0`,
    );

    const wxRows = await n23Rows(histWxOrder);
    expect(wxRows[0].receiverType).toBe('WX_USER');
    expect(Number(wxRows[0].receiverId)).toBe(playerWxUserId);

    const noWxRows = await n23Rows(histNoWxOrder);
    expect(noWxRows[0].receiverType).toBe('USER_ACCOUNT');
    expect(Number(noWxRows[0].receiverId)).toBe(playerUserId);

    const smsRows = await n23Rows(histSmsOrder);
    expect(smsRows[0].channel).toBe('SMS');
    expect(smsRows[0].receiverType).toBe('USER_ACCOUNT');
  });

  it('手动触发 N-20：窗口内发送 1 条、重复触发仍 1 条、CAST 未读可见', async () => {
    const before = await http()
      .get('/api/mini/messages/unread-count')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const castBefore = Number(before.body.data.groups.CAST);

    const first = await http()
      .post(`/api/store/slots/${notifySlotId}/casting/notify`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    expect(first.body.data.eligible).toBe(true);
    expect(Number(first.body.data.sent)).toBe(1);

    const second = await http()
      .post(`/api/store/slots/${notifySlotId}/casting/notify`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    expect(Number(second.body.data.sent)).toBe(0);

    const rows = (await adminExecute(
      "SELECT id FROM notification_record WHERE order_id = ? AND scene_code = 'N-20'",
      [notifyOrderId],
    )) as Array<{ id: number }>;
    expect(rows).toHaveLength(1);

    const list = await http()
      .get('/api/mini/messages?group=CAST')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const message = (list.body.data.list as Array<{ orderId: string; read: boolean }>).find(
      (item) => item.orderId === String(notifyOrderId),
    );
    expect(message?.read).toBe(false);

    const after = await http()
      .get('/api/mini/messages/unread-count')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(Number(after.body.data.groups.CAST)).toBe(castBefore + 1);
  });

  it('手动触发 N-20：窗口外不发，eligible=false', async () => {
    const outsideSlotId = await insertSlot(
      new Date(Date.now() + 30 * 60 * 60 * 1000),
      1,
    );
    const response = await http()
      .post(`/api/store/slots/${outsideSlotId}/casting/notify`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    expect(response.body.data.eligible).toBe(false);
    expect(Number(response.body.data.sent)).toBe(0);
    expect(response.body.data.reason).toContain('24 小时');
  });

  it('手动触发 N-20 越权：非本店场次返回 403', async () => {
    crossShopId = 9001;
    await adminExecute(
      `INSERT INTO shop (id, name, city, address, phone)
       VALUES (?, 'P2越权测试店', '测试', '测试路 1 号', '13900000000')`,
      [crossShopId],
    );
    crossSlotId = await insertSlot(
      new Date(Date.now() + 24 * 60 * 60 * 1000 + 4 * 60 * 1000),
      crossShopId,
    );

    const response = await http()
      .post(`/api/store/slots/${crossSlotId}/casting/notify`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(403);
    expect(response.body.message).toContain('无权');
  });
});
