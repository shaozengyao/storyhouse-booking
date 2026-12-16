import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { adminExecute } from './support/admin-db';

function futureStart(daysAhead: number, minute = 0): string {
  const start = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const date = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(
    start.getUTCDate(),
  ).padStart(2, '0')}`;
  return `${date}T10:${String(minute).padStart(2, '0')}:00+08:00`;
}

describe('B2.5 块③ 增长/合规/分享 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let staffToken = '';
  let playerToken = '';
  let wxUserId = '';
  let player2Token = '';
  let wxUserId2 = '';
  let wx2Snapshot: { openid: string; phone: string | null; status: string } | null = null;
  const createdSlotIds: number[] = [];
  const createdShareNos: string[] = [];
  /** C-11 N-18 专用场地：避开 seed 演示场次的 room1 缓冲占用，任意时刻建场都不撞 409 */
  let favoriteRoomId = 0;

  async function createPublishedSlot(
    startAt?: string,
    placement: { roomId?: number; themeId?: string } = {},
  ): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/api/slots')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        shopId: '1',
        themeId: placement.themeId ?? '1',
        roomId: String(placement.roomId ?? 1),
        startAt: startAt ?? futureStart(900 + createdSlotIds.length, 10),
        saleMode: 'GROUP',
        packagePrice: 128800,
        seatPrice: 16800,
        minPlayers: 4,
        maxPlayers: 8,
      });
    expect(created.status).toBe(201);
    const slotId = created.body.data.slot.id as string;
    createdSlotIds.push(Number(slotId));
    await request(app.getHttpServer())
      .post(`/api/slots/${slotId}/publish`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(201);
    return slotId;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    // 专用场地（可承载主题 1）：C-11 建场只与自己的场地判冲突，不受 seed 演示场次缓冲影响
    await adminExecute(
      `DELETE FROM room_theme WHERE room_id IN (SELECT id FROM room WHERE note = 'b25-block3-e2e')`,
    );
    await adminExecute(`DELETE FROM room WHERE note = 'b25-block3-e2e'`);
    const room = (await adminExecute(
      `INSERT INTO room (shop_id, name, capacity, buffer_min, status, checklist_template_id, note)
       VALUES (1, ?, 8, 30, 'IDLE', 1, 'b25-block3-e2e')`,
      [`b25-block3-e2e-room-${Date.now()}`],
    )) as { insertId: number };
    favoriteRoomId = Number(room.insertId);
    await adminExecute('INSERT INTO room_theme (room_id, theme_id) VALUES (?, 1)', [favoriteRoomId]);

    staffToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13800000000', code: '123456' })
        .expect(200)
    ).body.data.accessToken;

    const player = await request(app.getHttpServer())
      .post('/api/mini/auth/login')
      .send({ code: 'demo' })
      .expect(201);
    playerToken = player.body.data.accessToken;
    wxUserId = String(player.body.data.wxUserId);

    const player2 = await request(app.getHttpServer())
      .post('/api/mini/auth/login')
      .send({ code: 'demo2' })
      .expect(201);
    player2Token = player2.body.data.accessToken;
    wxUserId2 = String(player2.body.data.wxUserId);
    // 注销用例会改写账号，测试后还原，避免影响其它用例
    wx2Snapshot = await db.queryOne<{ openid: string; phone: string | null; status: string }>(
      'SELECT openid, phone, status FROM wx_user WHERE id = ?',
      [Number(wxUserId2)],
    );
    // 关注用例从干净状态开始：清掉历史关注（软删除，保留唯一键）
    await adminExecute('UPDATE customer_favorite SET removed_at = NOW() WHERE wx_user_id IN (?, ?)', [
      Number(wxUserId),
      Number(wxUserId2),
    ]);
  }, 60000);

  afterAll(async () => {
    if (wx2Snapshot) {
      await adminExecute(
        `UPDATE wx_user SET openid = ?, phone = ?, status = ?, cancelled_at = NULL,
                cancel_requested_at = NULL WHERE id = ?`,
        [wx2Snapshot.openid, wx2Snapshot.phone, wx2Snapshot.status, Number(wxUserId2)],
      );
    }
    await adminExecute('UPDATE customer_favorite SET removed_at = NOW() WHERE wx_user_id IN (?, ?)', [
      Number(wxUserId),
      Number(wxUserId2),
    ]);
    // 关注扫描可能生成 N-18 站内信，清理掉避免影响消息中心用例的未读数
    await adminExecute(
      `DELETE FROM notification_record WHERE scene_code = 'N-18' AND receiver_id IN (?, ?)`,
      [Number(wxUserId), Number(wxUserId2)],
    );
    for (const shareNo of createdShareNos) {
      await adminExecute(
        'DELETE FROM share_visit WHERE share_link_id IN (SELECT id FROM share_link WHERE share_no = ?)',
        [shareNo],
      );
      await adminExecute('DELETE FROM share_link WHERE share_no = ?', [shareNo]);
    }
    for (const slotId of createdSlotIds) {
      const orders = await db.query<{ id: number }>('SELECT id FROM booking_order WHERE slot_id = ?', [
        slotId,
      ]);
      const orderIds = orders.map((item) => Number(item.id));
      if (orderIds.length) {
        const marks = orderIds.map(() => '?').join(',');
        await adminExecute(`DELETE FROM order_participant WHERE order_id IN (${marks})`, orderIds);
        await adminExecute(`DELETE FROM order_change_log WHERE order_id IN (${marks})`, orderIds);
        await adminExecute(`DELETE FROM booking_order WHERE id IN (${marks})`, orderIds);
      }
      await adminExecute(
        'DELETE FROM share_visit WHERE share_link_id IN (SELECT id FROM share_link WHERE slot_id = ?)',
        [slotId],
      );
      await adminExecute('DELETE FROM share_link WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM task WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM slot_role_requirement WHERE slot_id = ?', [slotId]);
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]);
    }
    if (favoriteRoomId) {
      await adminExecute('DELETE FROM room_theme WHERE room_id = ?', [favoriteRoomId]);
      await adminExecute('DELETE FROM room WHERE id = ?', [favoriteRoomId]);
      favoriteRoomId = 0;
    }
    if (app) {
      await app.close();
    }
  });

  it('C-11 关注门店：幂等切换、列表即时增减、审计留痕', async () => {
    const first = await request(app.getHttpServer())
      .post('/api/mini/favorites/toggle')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ targetType: 'SHOP', targetId: '1' })
      .expect(201);
    expect(first.body.data.favorited).toBe(true);

    // 重复请求同一方向不产生第二条记录（唯一键幂等）
    const list = await request(app.getHttpServer())
      .get('/api/mini/favorites?type=SHOP')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(list.body.data.list).toHaveLength(1);
    expect(list.body.data.list[0]).toMatchObject({ shopId: '1', targetId: '1' });

    const off = await request(app.getHttpServer())
      .post('/api/mini/favorites/toggle')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ targetType: 'SHOP', targetId: '1' })
      .expect(201);
    expect(off.body.data.favorited).toBe(false);

    const empty = await request(app.getHttpServer())
      .get('/api/mini/favorites?type=SHOP')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(empty.body.data.list).toHaveLength(0);

    const audit = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log
        WHERE action IN ('CUSTOMER_FAVORITE_ADD','CUSTOMER_FAVORITE_REMOVE') AND object_id = 1`,
    );
    expect(Number(audit?.total ?? 0)).toBeGreaterThanOrEqual(2);

    // V1 只支持关注门店
    await request(app.getHttpServer())
      .post('/api/mini/favorites/toggle')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ targetType: 'THEME', targetId: '1' })
      .expect(422);
  });

  it('C-11 N-18：关注门店新场次只提醒一次，取消关注后不再生成', async () => {
    await request(app.getHttpServer())
      .post('/api/mini/favorites/toggle')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ targetType: 'SHOP', targetId: '1' })
      .expect(201);
    await createPublishedSlot(futureStart(2, 21), { roomId: favoriteRoomId });

    const notifications = app.get(NotificationsService);
    const first = await notifications.scanFavoriteNewSlots();
    expect(first).toBeGreaterThanOrEqual(1);

    // 同一场次重复扫描不重复生成（bizKey 幂等 + 每店每日 ≤1 条）
    const again = await notifications.scanFavoriteNewSlots();
    expect(again).toBe(0);

    // 清掉当日提醒模拟次日，再取消关注：不应再为该店生成
    await adminExecute(
      `DELETE FROM notification_record WHERE scene_code = 'N-18' AND receiver_id = ?`,
      [Number(wxUserId)],
    );
    await request(app.getHttpServer())
      .post('/api/mini/favorites/toggle')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ targetType: 'SHOP', targetId: '1' })
      .expect(201);
    const afterUnfollow = await notifications.scanFavoriteNewSlots();
    expect(afterUnfollow).toBe(0);
  });

  it('C-09 账号注销：确认文本强校验 → 立即生效且不可恢复', async () => {
    await request(app.getHttpServer())
      .post('/api/mini/favorites/toggle')
      .set('Authorization', `Bearer ${player2Token}`)
      .send({ targetType: 'SHOP', targetId: '1' })
      .expect(201);

    const preview = await request(app.getHttpServer())
      .get('/api/mini/account/close-preview')
      .set('Authorization', `Bearer ${player2Token}`)
      .expect(200);
    expect(preview.body.data.favoriteCount).toBe(1);
    expect(preview.body.data.confirmText).toBe('注销账号');
    expect(preview.body.data.policy).toBe('IMMEDIATE');

    const wrong = await request(app.getHttpServer())
      .post('/api/mini/account/close')
      .set('Authorization', `Bearer ${player2Token}`)
      .send({ confirmText: '注销' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe(42200);

    const closed = await request(app.getHttpServer())
      .post('/api/mini/account/close')
      .set('Authorization', `Bearer ${player2Token}`)
      .send({ confirmText: '注销账号' })
      .expect(201);
    expect(closed.body.data.alreadyClosed).toBe(false);

    const row = await db.queryOne<{ status: string; phone: string | null; openid: string }>(
      'SELECT status, phone, openid FROM wx_user WHERE id = ?',
      [Number(wxUserId2)],
    );
    expect(row?.status).toBe('CANCELLED');
    expect(row?.phone).toBeNull();
    expect(row?.openid).toBe(`cancelled_${wxUserId2}`);

    const left = await db.queryOne<{ total: number }>(
      'SELECT COUNT(*) AS total FROM customer_favorite WHERE wx_user_id = ? AND removed_at IS NULL',
      [Number(wxUserId2)],
    );
    expect(Number(left?.total ?? 0)).toBe(0);

    // 幂等：重复提交返回同一结果，不再二次改写
    const again = await request(app.getHttpServer())
      .post('/api/mini/account/close')
      .set('Authorization', `Bearer ${player2Token}`)
      .send({ confirmText: '注销账号' })
      .expect(201);
    expect(again.body.data.alreadyClosed).toBe(true);
  });

  it('C-08 门店页与主题：themeCount / 恐怖度 / 卖点 / 订单 shopName', async () => {
    const shop = await request(app.getHttpServer()).get('/api/public/shops/1').expect(200);
    expect(shop.body.data.themeCount).toBeGreaterThanOrEqual(1);

    const detail = await request(app.getHttpServer()).get('/api/public/themes/1').expect(200);
    expect(typeof detail.body.data.horrorLevel).toBe('number');
    expect(Array.isArray(detail.body.data.sellingPoints)).toBe(true);

    const list = await request(app.getHttpServer())
      .get('/api/public/shops/1/themes')
      .expect(200);
    expect(list.body.data[0]).toHaveProperty('horrorLevel');

    const slotId = await createPublishedSlot();
    await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({
        slotId,
        mode: 'GROUP',
        seats: 1,
        contactName: '门店字段校验',
        contactPhone: '13900000001',
        rulesAccepted: true,
      })
      .expect(201);

    const orders = await request(app.getHttpServer())
      .get('/api/mini/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(orders.body.data.list[0].shopName).toBeTruthy();
  });

  it('C-10 分享落地：免登录返回进度、失效链接 404、不泄露内部枚举', async () => {
    const slotId = await createPublishedSlot();
    const card = await request(app.getHttpServer())
      .post('/api/ai/share-cards')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ slotId });
    expect(card.status).toBe(201);
    const shareNo = card.body.data.result.shareNo as string;
    createdShareNos.push(shareNo);

    // 免登录访问
    const landing = await request(app.getHttpServer())
      .get(`/api/public/shares/${shareNo}`)
      .expect(200);
    expect(landing.body.data.shop.id).toBe('1');
    expect(landing.body.data.needText).toContain('还差');
    expect(landing.body.data.slot.status).toBe('可拼场');
    expect(JSON.stringify(landing.body.data)).not.toContain('review_status');
    expect(JSON.stringify(landing.body.data)).not.toContain('APPROVED');

    await request(app.getHttpServer()).get('/api/public/shares/share_not_exist').expect(404);

    const copy = await request(app.getHttpServer())
      .post(`/api/public/shares/${shareNo}/copy`)
      .send({ copy: '还差 2 人，一起开场？' })
      .expect(200);
    expect(copy.body.data.cardCopy).toBe('还差 2 人，一起开场？');

    await request(app.getHttpServer())
      .post(`/api/public/shares/${shareNo}/copy`)
      .send({ copy: 'x'.repeat(41) })
      .expect(400);
  });

  it('C-10 分享漏斗：分享/访问计入看板，样本不足有标记', async () => {
    const share = createdShareNos[0];
    await request(app.getHttpServer())
      .post('/api/public/share-visits')
      .send({ shareNo: share, entryScene: 'poster', visitorKey: `e2e-${Date.now()}` })
      .expect(201);

    const funnel = await request(app.getHttpServer())
      .get('/api/store/reports/share-funnel?shopId=1')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(funnel.body.data.summary.shares).toBeGreaterThanOrEqual(1);
    expect(funnel.body.data.summary.visits).toBeGreaterThanOrEqual(1);
    expect(funnel.body.data.summary.insufficientSample).toBe(true);
    expect(Array.isArray(funnel.body.data.byCard)).toBe(true);
    expect(funnel.body.data.byCard[0].key).toBe('slot_5x4');
    expect(Array.isArray(funnel.body.data.byTheme)).toBe(true);
    expect(Array.isArray(funnel.body.data.byDay)).toBe(true);
  });
});
