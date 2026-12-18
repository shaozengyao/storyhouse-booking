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
 * P1 玩家道具箱 / 角色卡（GET /api/mini/orders/:orderId/box）
 * - 未核销：箱子锁定，不下发角色卡；
 * - 核销成功：同事务写入 order_role_card，一单一张，重复核销不重复发卡；
 * - 撤销核销：卡作废（VOID），箱子回到锁定，不删除发放证据；
 * - 无角色分配：核销后为「角色卡准备中」，不编造角色；
 * - 无立绘：assetMissing=true，前端走文字卡兜底。
 */
describe('P1 道具箱与角色卡 (e2e)', () => {
  let app: INestApplication;
  let playerToken = '';
  let staffToken = '';
  let playerUserId = 0;
  let playerWxUserId = 0;
  let roomId = 0;
  let slotId = 0;
  let orderId = 0;
  let orderNoCastId = 0;
  let slotNoPortraitId = 0;
  let orderNoPortraitId = 0;
  let characterId = 0;
  let characterNoPortraitId = 0;
  let originalPortrait: string | null = null;
  let originalPortraitNoCard: string | null = null;

  const http = () => request(app.getHttpServer());

  async function insertSlot(offsetMinutes = 0): Promise<number> {
    const start = new Date(Date.now() - 10 * 60 * 1000 + offsetMinutes * 60 * 1000);
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    const result = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, ?, ?, ?, 90, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               'CONFIRMED', 1, ?, 2)`,
      [
        roomId,
        formatLocal(start),
        formatLocal(end),
        formatLocal(new Date(start.getTime() - 60 * 60 * 1000)),
      ],
    )) as { insertId?: number };
    return Number(result.insertId);
  }

  async function insertOrder(targetSlotId: number, contactName: string): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, wx_user_id, mode, seats,
         contact_name, contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, ?, ?, 'GROUP', 1, ?, '13800000031', 12000, 3600, 12000, 'CONFIRMED', 'OFFLINE')`,
      [
        `P1BOX${String(Date.now()).slice(-6)}${Math.floor(Math.random() * 90 + 10)}`,
        targetSlotId,
        playerUserId,
        playerWxUserId,
        contactName,
      ],
    )) as { insertId?: number };
    return Number(result.insertId);
  }

  async function insertCast(targetSlotId: number, targetOrderId: number): Promise<void> {
    await adminExecute(
      `INSERT INTO slot_character_cast
         (shop_id, slot_id, theme_id, character_id, order_id, wx_user_id, status, active_flag,
          source, assigned_by)
       VALUES (1, ?, 1, ?, ?, ?, 'ASSIGNED', 1, 'MANUAL', 0)`,
      [targetSlotId, characterId, targetOrderId, playerWxUserId],
    );
  }

  async function getBox(targetOrderId: number) {
    const response = await http()
      .get(`/api/mini/orders/${targetOrderId}/box`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    return response.body.data as {
      box: { state: string; stateText: string; hint: string; opened: boolean; openedAt: string | null };
      card: {
        characterId: string;
        name: string;
        cardNo: string;
        issuedAt: string | null;
        assetMissing: boolean;
        portraitUrl: string | null;
        tags: string[];
      } | null;
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const miniLogin = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    playerToken = miniLogin.body.data.token ?? miniLogin.body.data.accessToken;
    playerUserId = Number(miniLogin.body.data.user?.userId ?? 0);
    playerWxUserId = Number(miniLogin.body.data.user?.wxUserId ?? 0);

    const staffLogin = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);
    staffToken = staffLogin.body.data.accessToken;

    await adminExecute(`DELETE FROM room_theme WHERE room_id IN (SELECT id FROM room WHERE note = 'p1-box-e2e')`);
    await adminExecute(`DELETE FROM room WHERE note = 'p1-box-e2e'`);
    const room = (await adminExecute(
      `INSERT INTO room (shop_id, name, capacity, buffer_min, status, checklist_template_id, note)
       VALUES (1, ?, 8, 30, 'IDLE', 1, 'p1-box-e2e')`,
      [`p1-box-e2e-${Date.now()}`],
    )) as { insertId: number };
    roomId = Number(room.insertId);
    await adminExecute('INSERT INTO room_theme (room_id, theme_id) VALUES (?, 1)', [roomId]);

    await adminExecute("UPDATE theme_character SET status = 'ONLINE' WHERE theme_id = 1");
    const characters = (await adminExecute(
      `SELECT id, portrait_url AS portraitUrl FROM theme_character
        WHERE theme_id = 1 AND status = 'ONLINE' ORDER BY sort_no, id LIMIT 2`,
    )) as Array<{ id: number; portraitUrl: string | null }>;
    characterId = Number(characters[0].id);
    characterNoPortraitId = Number(characters[1].id);
    originalPortrait = characters[0].portraitUrl;
    originalPortraitNoCard = characters[1].portraitUrl;

    slotId = await insertSlot();
    orderId = await insertOrder(slotId, 'P1有角色');
    await insertCast(slotId, orderId);

    orderNoCastId = await insertOrder(slotId, 'P1无角色');

    // 无立绘文字卡：独立场次 + 第二个角色，发放前把立绘置空（测试结束恢复）
    slotNoPortraitId = await insertSlot(5);
    orderNoPortraitId = await insertOrder(slotNoPortraitId, 'P1文字卡');
    await adminExecute(
      `INSERT INTO slot_character_cast
         (shop_id, slot_id, theme_id, character_id, order_id, wx_user_id, status, active_flag, source, assigned_by)
       VALUES (1, ?, 1, ?, ?, ?, 'ASSIGNED', 1, 'MANUAL', 0)`,
      [slotNoPortraitId, characterNoPortraitId, orderNoPortraitId, playerWxUserId],
    );
  }, 120000);

  afterAll(async () => {
    const ids = [orderId, orderNoCastId, orderNoPortraitId].filter(Boolean);
    if (ids.length) {
      const marks = ids.map(() => '?').join(',');
      await adminExecute(`DELETE FROM order_role_card WHERE order_id IN (${marks})`, ids);
      await adminExecute(`DELETE FROM checkin_record WHERE order_id IN (${marks})`, ids);
      await adminExecute(`DELETE FROM checkin_code WHERE order_id IN (${marks})`, ids);
      await adminExecute(`DELETE FROM slot_character_cast WHERE order_id IN (${marks})`, ids);
      await adminExecute(`DELETE FROM order_participant WHERE order_id IN (${marks})`, ids);
      await adminExecute(`DELETE FROM booking_order WHERE id IN (${marks})`, ids);
    }
    if (slotId) {
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]);
    }
    if (slotNoPortraitId) {
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotNoPortraitId]);
    }
    if (roomId) {
      await adminExecute('DELETE FROM room_theme WHERE room_id = ?', [roomId]);
      await adminExecute('DELETE FROM room WHERE id = ?', [roomId]);
    }
    if (characterId) {
      await adminExecute('UPDATE theme_character SET portrait_url = ? WHERE id = ?', [
        originalPortrait,
        characterId,
      ]);
    }
    if (characterNoPortraitId) {
      await adminExecute('UPDATE theme_character SET portrait_url = ? WHERE id = ?', [
        originalPortraitNoCard,
        characterNoPortraitId,
      ]);
    }
    await app.close();
  });

  it('未核销：箱子锁定，不下发角色卡', async () => {
    const data = await getBox(orderId);
    expect(data.box.state).toBe('LOCKED');
    expect(data.box.opened).toBe(false);
    expect(data.card).toBeNull();
    expect(data.box.hint).toContain('到店核销');
  });

  it('核销成功：固定发放一张角色卡，重复核销不重复发卡', async () => {
    await http()
      .post(`/api/orders/${orderId}/checkin`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ force: true })
      .expect(201);

    const data = await getBox(orderId);
    expect(data.box.state).toBe('READY');
    expect(data.box.opened).toBe(true);
    expect(data.card).not.toBeNull();
    expect(data.card?.characterId).toBe(String(characterId));
    expect(data.card?.name.length).toBeGreaterThan(0);
    expect(data.card?.cardNo).toMatch(/^\d{2}\/\d{2}$/);
    expect(data.card?.issuedAt).toBeTruthy();
    expect(data.card?.assetMissing).toBe(false);

    const cardNo = data.card?.cardNo;
    await http()
      .post(`/api/orders/${orderId}/checkin`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ force: true })
      .expect(409);
    const again = await getBox(orderId);
    expect(again.card?.cardNo).toBe(cardNo);
    const rows = (await adminExecute(
      'SELECT COUNT(*) AS cnt FROM order_role_card WHERE order_id = ?',
      [orderId],
    )) as Array<{ cnt: number }>;
    expect(Number(rows[0].cnt)).toBe(1);
  });

  it('无角色分配：核销后为准备中，不编造角色', async () => {
    await http()
      .post(`/api/orders/${orderNoCastId}/checkin`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ force: true })
      .expect(201);

    const data = await getBox(orderNoCastId);
    expect(data.box.state).toBe('PENDING_CARD');
    expect(data.box.opened).toBe(true);
    expect(data.card).toBeNull();
    expect(data.box.hint).toContain('准备');
  });

  it('撤销核销：角色卡作废，箱子回到锁定；再次核销复用同一张卡', async () => {
    await http()
      .post(`/api/orders/${orderId}/checkin/revert`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ reason: 'P1 道具箱回滚验证' })
      .expect(200);

    const locked = await getBox(orderId);
    expect(locked.box.state).toBe('LOCKED');
    expect(locked.card).toBeNull();
    const voided = (await adminExecute(
      `SELECT status FROM order_role_card WHERE order_id = ?`,
      [orderId],
    )) as Array<{ status: string }>;
    expect(voided[0].status).toBe('VOID');

    const before = (await adminExecute(
      'SELECT card_no AS cardNo FROM order_role_card WHERE order_id = ?',
      [orderId],
    )) as Array<{ cardNo: string }>;

    await http()
      .post(`/api/orders/${orderId}/checkin`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ force: true })
      .expect(201);
    const reopened = await getBox(orderId);
    expect(reopened.box.state).toBe('READY');
    expect(reopened.card?.cardNo).toBe(before[0].cardNo);
  });

  it('角色无立绘：assetMissing=true，前端可用文字卡兜底', async () => {
    await adminExecute('UPDATE theme_character SET portrait_url = NULL WHERE id = ?', [
      characterNoPortraitId,
    ]);
    await http()
      .post(`/api/orders/${orderNoPortraitId}/checkin`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ force: true })
      .expect(201);

    const data = await getBox(orderNoPortraitId);
    expect(data.box.state).toBe('READY');
    expect(data.card?.assetMissing).toBe(true);
    expect(data.card?.portraitUrl).toBeNull();
    expect(data.card?.name.length).toBeGreaterThan(0);

    await adminExecute('UPDATE theme_character SET portrait_url = ? WHERE id = ?', [
      originalPortraitNoCard,
      characterNoPortraitId,
    ]);
  });

  it('权限口径：玩家可读道具箱，店长 403（与权限矩阵一致）', async () => {
    await getBox(orderId);
    await http()
      .get(`/api/mini/orders/${orderId}/box`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);
  });

  it('越权读取他人订单：返回 404，不泄露角色卡', async () => {
    await http()
      .get('/api/mini/orders/99999999/box')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(404);
  });
});
