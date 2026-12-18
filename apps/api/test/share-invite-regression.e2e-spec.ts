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
 * 回归补丁：邀请接收者态（4bf27fa 回归）
 * - 分享落地必须能展示「X 邀请你 · 还差 N 人 · 加入这场」，邀请人昵称取自 share_link.inviter_wx_user_id；
 * - 受邀进入的场次可定位（slot/日期/余位），加入后回到原场次且归因 SHARE；
 * - 落地数据足以渲染邀请卡与海报（门店名/时间/还差人数非空），失效邀请不伪造门店。
 */
describe('分享落地接收者态 (e2e)', () => {
  let app: INestApplication;
  let inviterToken = '';
  let receiverToken = '';
  const createdSlotIds: number[] = [];
  const createdOrderIds: number[] = [];
  const createdShareNos: string[] = [];
  let slotSeq = 0;
  const suffix = String(Date.now()).slice(-6);

  const http = () => request(app.getHttpServer());

  async function futureSlot(options: {
    minPlayers?: number;
    maxPlayers?: number;
    soldSeats?: number;
  } = {}): Promise<number> {
    const start = new Date(Date.now() + (240 + slotSeq * 10) * 60 * 1000);
    slotSeq += 1;
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    const deadline = new Date(Date.now() + 120 * 60 * 1000);
    const result = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 90, 30, 'GROUP', ?, ?, 120000, 16800, 'RATE', 0.3000, 'PUBLISHED', 1, ?, ?)`,
      [
        formatLocal(start),
        formatLocal(end),
        options.minPlayers ?? 4,
        options.maxPlayers ?? 8,
        formatLocal(deadline),
        options.soldSeats ?? 0,
      ],
    )) as { insertId?: number };
    const slotId = Number(result.insertId);
    createdSlotIds.push(slotId);
    return slotId;
  }

  async function createShareCard(token: string, slotId: number): Promise<string> {
    const card = await http()
      .post('/api/ai/share-cards')
      .set('Authorization', `Bearer ${token}`)
      .send({ slotId: String(slotId) })
      .expect(201);
    const shareNo = String(card.body.data.result.shareNo);
    createdShareNos.push(shareNo);
    return shareNo;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const login1 = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    inviterToken = login1.body.data.accessToken;
    const login2 = await http().post('/api/mini/auth/login').send({ code: 'demo2' }).expect(201);
    receiverToken = login2.body.data.accessToken;
  }, 60000);

  afterAll(async () => {
    for (const orderId of createdOrderIds) {
      await adminExecute('DELETE FROM payment_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM refund_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM order_participant WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]).catch(() => undefined);
    }
    for (const shareNo of createdShareNos) {
      await adminExecute('DELETE FROM share_visit WHERE share_no = ?', [shareNo]).catch(() => undefined);
      await adminExecute('DELETE FROM share_link WHERE share_no = ?', [shareNo]).catch(() => undefined);
    }
    for (const slotId of createdSlotIds) {
      await adminExecute('DELETE FROM slot_daily_offer WHERE slot_id = ?', [slotId]).catch(() => undefined);
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]).catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('落地返回邀请人昵称，首页可渲染「X 邀请你」', async () => {
    const slotId = await futureSlot();
    const shareNo = await createShareCard(inviterToken, slotId);

    const landing = await http().get(`/api/public/shares/${shareNo}`).expect(200);
    expect(typeof landing.body.data.inviterName).toBe('string');
    expect(String(landing.body.data.inviterName).length).toBeGreaterThan(0);
    expect(landing.body.data.inviterName).not.toBe('一位玩家');
    expect(String(landing.body.data.inviterName)).not.toContain('mock');
  }, 60000);

  it('落地返回「还差 N 人」与可定位的原场次，免登录可读', async () => {
    const slotId = await futureSlot({ minPlayers: 4, maxPlayers: 8, soldSeats: 1 });
    const shareNo = await createShareCard(inviterToken, slotId);

    const landing = await http().get(`/api/public/shares/${shareNo}`).expect(200);
    const data = landing.body.data;
    expect(data.needText).toBe('还差 3 人');
    expect(String(data.slot.id)).toBe(String(slotId));
    expect(data.slot.startAt).toBeTruthy();
    expect(data.slot.remainingSeats).toBe(7);
    expect(String(data.shop.id)).toBe('1');
    expect(data.shop.name).toBeTruthy();
    expect(data.shareable).toBe(true);
  }, 60000);

  it('受邀人从落地加入原场次：订单落在该 slot 且归因 SHARE', async () => {
    const slotId = await futureSlot({ minPlayers: 4, maxPlayers: 8 });
    const shareNo = await createShareCard(inviterToken, slotId);
    const landing = await http().get(`/api/public/shares/${shareNo}`).expect(200);
    const landingSlotId = String(landing.body.data.slot.id);

    const created = await http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${receiverToken}`)
      .send({
        slotId: landingSlotId,
        mode: 'GROUP',
        seats: 1,
        contactName: `邀请${suffix}`,
        contactPhone: '13800000061',
        rulesAccepted: true,
        shareNo,
      })
      .expect(201);
    const orderId = Number(created.body.data.orderId);
    createdOrderIds.push(orderId);

    const rows = (await adminExecute(
      `SELECT o.slot_id AS slotId, o.source_channel AS sourceChannel, l.share_no AS shareNo
         FROM booking_order o JOIN share_link l ON l.id = o.share_link_id
        WHERE o.id = ?`,
      [orderId],
    )) as Array<{ slotId: number; sourceChannel: string; shareNo: string }>;
    expect(String(rows[0]?.slotId)).toBe(landingSlotId);
    expect(rows[0]?.sourceChannel).toBe('SHARE');
    expect(rows[0]?.shareNo).toBe(shareNo);
  }, 60000);

  it('受邀人加入后落地人数同步刷新，邀请卡显示「还差 3 人」', async () => {
    const slotId = await futureSlot({ minPlayers: 4, maxPlayers: 8 });
    const shareNo = await createShareCard(inviterToken, slotId);

    const before = await http().get(`/api/public/shares/${shareNo}`).expect(200);
    expect(before.body.data.needText).toBe('还差 4 人');

    const created = await http()
      .post('/api/orders')
      .set('Authorization', `Bearer ${receiverToken}`)
      .send({
        slotId: String(slotId),
        mode: 'GROUP',
        seats: 1,
        contactName: `邀请${suffix}`,
        contactPhone: '13800000062',
        rulesAccepted: true,
        shareNo,
      })
      .expect(201);
    createdOrderIds.push(Number(created.body.data.orderId));

    const after = await http().get(`/api/public/shares/${shareNo}`).expect(200);
    expect(after.body.data.needText).toBe('还差 3 人');
    expect(after.body.data.slot.soldSeats).toBe(1);
  }, 60000);

  it('失效邀请返回 404，不伪造门店与场次', async () => {
    const missing = await http().get('/api/public/shares/SH-NOT-EXIST-0000').expect(404);
    expect(String(missing.body.message)).toContain('邀请已结束');
    expect(missing.body.data ?? null).toBeNull();
  }, 60000);

  it('落地字段足以渲染海报：门店/时间/还差人数齐全且不含内部枚举', async () => {
    const slotId = await futureSlot({ minPlayers: 6, maxPlayers: 8 });
    const shareNo = await createShareCard(inviterToken, slotId);

    const landing = await http().get(`/api/public/shares/${shareNo}`).expect(200);
    const data = landing.body.data;
    expect(String(data.shareNo)).toBe(shareNo);
    expect(data.shop.name).toBeTruthy();
    expect(data.slot.startAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(data.needText).toContain('还差');
    expect(data.theme.name).toBeTruthy();
    expect(JSON.stringify(data)).not.toContain('PUBLISHED');
    expect(JSON.stringify(data)).not.toContain('LOCKED');
  }, 60000);
});
