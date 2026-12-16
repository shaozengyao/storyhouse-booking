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

describe('Batch 2 跑得动 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let staffToken = '';
  let frontToken = '';
  let playerToken = '';
  let wxUserId = '';

  const suffix = String(Date.now()).slice(-6);
  const createdBatchNos: string[] = [];
  const createdThemeIds: number[] = [];
  const createdRoomIds: number[] = [];
  const createdStaffIds: number[] = [];
  const createdSlotIds: number[] = [];
  const createdGrantIds: number[] = [];
  let configBackup: { enabled: number; ratio: number; weekly: number } = {
    enabled: 1,
    ratio: 0.5,
    weekly: 1,
  };

  async function setOfferConfig(enabled: number, ratio?: number): Promise<void> {
    await adminExecute(
      `UPDATE shop_rule_config SET daily_offer_enabled = ?, promo_min_price_ratio = COALESCE(?, promo_min_price_ratio)
        WHERE shop_id = 1`,
      [enabled, ratio ?? null],
    );
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    staffToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13800000000', code: '123456' })
        .expect(200)
    ).body.data.accessToken;
    frontToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13800000002', code: '123456' })
        .expect(200)
    ).body.data.accessToken;
    const miniLogin = await request(app.getHttpServer())
      .post('/api/mini/auth/login')
      .send({ code: 'demo' })
      .expect(201);
    playerToken = miniLogin.body.data.accessToken;
    wxUserId = String(miniLogin.body.data.wxUserId);

    const config = await db.queryOne<{ enabled: number; ratio: number; weekly: number }>(
      `SELECT daily_offer_enabled AS enabled, promo_min_price_ratio AS ratio,
              weekly_report_enabled AS weekly
         FROM shop_rule_config WHERE shop_id = 1`,
    );
    if (config) {
      configBackup = {
        enabled: Number(config.enabled),
        ratio: Number(config.ratio),
        weekly: Number(config.weekly),
      };
    }
  }, 60000);

  afterAll(async () => {
    await adminExecute(
      `UPDATE shop_rule_config SET daily_offer_enabled = ?, promo_min_price_ratio = ?,
              weekly_report_enabled = ? WHERE shop_id = 1`,
      [configBackup.enabled, configBackup.ratio, configBackup.weekly],
    ).catch(() => undefined);
    for (const batchNo of createdBatchNos) {
      await adminExecute(
        'DELETE r FROM import_row r JOIN import_batch b ON b.id = r.batch_id WHERE b.batch_no = ?',
        [batchNo],
      ).catch(() => undefined);
      await adminExecute('DELETE FROM import_batch WHERE batch_no = ?', [batchNo]).catch(
        () => undefined,
      );
    }
    for (const staffId of createdStaffIds) {
      await adminExecute('DELETE FROM staff_skill WHERE staff_id = ?', [staffId]).catch(() => undefined);
      await adminExecute('DELETE FROM staff_shop WHERE staff_id = ?', [staffId]).catch(() => undefined);
      await adminExecute('DELETE FROM staff WHERE id = ?', [staffId]).catch(() => undefined);
    }
    for (const roomId of createdRoomIds) {
      await adminExecute('DELETE FROM room_theme WHERE room_id = ?', [roomId]).catch(() => undefined);
      await adminExecute('DELETE FROM room WHERE id = ?', [roomId]).catch(() => undefined);
    }
    for (const themeId of createdThemeIds) {
      await adminExecute('DELETE FROM theme_review WHERE theme_id = ?', [themeId]).catch(() => undefined);
      await adminExecute('DELETE FROM theme WHERE id = ?', [themeId]).catch(() => undefined);
    }
    for (const slotId of createdSlotIds) {
      await adminExecute('DELETE FROM slot_daily_offer WHERE slot_id = ?', [slotId]).catch(() => undefined);
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]).catch(() => undefined);
    }
    for (const grantId of createdGrantIds) {
      await adminExecute('DELETE FROM subscribe_grant WHERE id = ?', [grantId]).catch(() => undefined);
    }
    await adminExecute(
      `DELETE FROM notification_record WHERE biz_key LIKE 'subscribe:%' OR biz_key LIKE 'weekly:1:%'`,
    ).catch(() => undefined);
    if (app) {
      await app.close();
    }
  });

  it('B2-1 导入模板 → 预检 → 确认 → 同文件幂等拦截', async () => {
    const templates = await request(app.getHttpServer())
      .get('/api/store/imports/templates')
      .query({ type: 'THEME' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(templates.body.data.columns.map((item: { key: string }) => item.key)).toContain(
      'price_seat_yuan',
    );

    const themeName = `B2主题${suffix}`;
    const themeCsv = [
      'name,type,duration_min,buffer_min,min_players,max_players,price_package_yuan,price_seat_yuan,deposit_value,selling_points',
      `${themeName},SCRIPT,90,30,4,6,888,98,0.3,沉浸搜证`,
    ].join('\n');

    const validated = await request(app.getHttpServer())
      .post('/api/store/imports/validate')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ shopId: '1', importType: 'THEME', fileName: 'themes.csv', content: themeCsv })
      .expect(200);
    const batchNo = validated.body.data.batchNo as string;
    createdBatchNos.push(batchNo);
    expect(validated.body.data.canConfirm).toBe(true);
    expect(validated.body.data.errorRows).toBe(0);

    const confirmed = await request(app.getHttpServer())
      .post(`/api/store/imports/${batchNo}/confirm`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(confirmed.body.data.status).toBe('CONFIRMED');
    expect(confirmed.body.data.created.theme).toBe(1);

    const theme = await db.queryOne<{ id: number; reviewStatus: string }>(
      'SELECT id, review_status AS reviewStatus FROM theme WHERE name = ? AND shop_id = 1',
      [themeName],
    );
    expect(theme?.reviewStatus).toBe('DRAFT');
    createdThemeIds.push(Number(theme?.id));

    // 同文件重复导入拦截
    await request(app.getHttpServer())
      .post('/api/store/imports/validate')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ shopId: '1', importType: 'THEME', fileName: 'themes.csv', content: themeCsv })
      .expect(409);

    // 非法类型行：预检报错，确认拒绝
    const badCsv = [
      'name,type,duration_min,buffer_min,min_players,max_players,price_package_yuan,price_seat_yuan,deposit_value,selling_points',
      `B2坏行${suffix},WRONG,90,30,4,6,888,98,0.3,`,
    ].join('\n');
    const bad = await request(app.getHttpServer())
      .post('/api/store/imports/validate')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ shopId: '1', importType: 'THEME', fileName: 'bad.csv', content: badCsv })
      .expect(200);
    createdBatchNos.push(bad.body.data.batchNo);
    expect(bad.body.data.errorRows).toBe(1);
    expect(bad.body.data.canConfirm).toBe(false);
    await request(app.getHttpServer())
      .post(`/api/store/imports/${bad.body.data.batchNo}/confirm`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(422);

    // 错误行可导出 CSV（BOM + 行号 + 原因）
    const errorsCsv = await request(app.getHttpServer())
      .get(`/api/store/imports/${bad.body.data.batchNo}/errors.csv`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(errorsCsv.text.charCodeAt(0)).toBe(0xfeff);
    expect(errorsCsv.text).toContain('行号,状态,原因');
    expect(errorsCsv.text).toContain('错误');
    expect(errorsCsv.text).toContain('2,错误');

    // 场地与人员导入复用同一套校验
    const roomCsv = ['name,capacity,status,theme_names', `B2厅${suffix},8,IDLE,${themeName}`].join(
      '\n',
    );
    const roomValidated = await request(app.getHttpServer())
      .post('/api/store/imports/validate')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ shopId: '1', importType: 'ROOM', fileName: 'rooms.csv', content: roomCsv })
      .expect(200);
    createdBatchNos.push(roomValidated.body.data.batchNo);
    const roomConfirmed = await request(app.getHttpServer())
      .post(`/api/store/imports/${roomValidated.body.data.batchNo}/confirm`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(roomConfirmed.body.data.created.room).toBe(1);
    const room = await db.queryOne<{ id: number }>('SELECT id FROM room WHERE name = ?', [
      `B2厅${suffix}`,
    ]);
    createdRoomIds.push(Number(room?.id));

    const staffPhone = `137${String(Date.now()).slice(-8)}`;
    const staffCsv = [
      'name,phone,employment_type,skills,theme_names',
      `B2员工${suffix},${staffPhone},PART,DM|NPC,${themeName}`,
    ].join('\n');
    const staffValidated = await request(app.getHttpServer())
      .post('/api/store/imports/validate')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ shopId: '1', importType: 'STAFF', fileName: 'staff.csv', content: staffCsv })
      .expect(200);
    createdBatchNos.push(staffValidated.body.data.batchNo);
    // 手机号在预检响应中脱敏
    expect(staffValidated.body.data.rows[0].values.phone).toContain('****');
    const staffConfirmed = await request(app.getHttpServer())
      .post(`/api/store/imports/${staffValidated.body.data.batchNo}/confirm`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(staffConfirmed.body.data.created.staff).toBe(1);
    const staff = await db.queryOne<{ id: number }>('SELECT id FROM staff WHERE phone = ?', [
      staffPhone,
    ]);
    createdStaffIds.push(Number(staff?.id));

    // 非店长不可导入
    await request(app.getHttpServer())
      .post('/api/store/imports/validate')
      .set('Authorization', `Bearer ${frontToken}`)
      .send({ shopId: '1', importType: 'THEME', fileName: 'themes.csv', content: themeCsv })
      .expect(403);
  }, 60000);

  it('B2-3 周报：指标可算、店长可推、外部通道 EXTERNAL_BLOCKED', async () => {
    const weekly = await request(app.getHttpServer())
      .get('/api/store/reports/weekly')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(typeof weekly.body.data.netRevenueFen).toBe('number');
    expect(typeof weekly.body.data.seatRate).toBe('number');
    expect(weekly.body.data.todo.map((item: { key: string }) => item.key)).toEqual([
      'grouping',
      'diff1',
      'missingDm',
      'pendingStart',
      'refundPending',
    ]);
    expect(weekly.body.data.externalDependencies.wechatSubscribe).toBe('EXTERNAL_BLOCKED');

    // 非法 weekStart 返回 400（不是 500/422）
    await request(app.getHttpServer())
      .get('/api/store/reports/weekly')
      .query({ shopId: '1', weekStart: '2026-02-30' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(400);

    const pushed = await request(app.getHttpServer())
      .post('/api/store/reports/weekly/push')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ shopId: '1' })
      .expect(200);
    expect(pushed.body.data.inAppSent).toBeGreaterThanOrEqual(1);
    expect(pushed.body.data.pushStatus).toBe('SENT');
    expect(pushed.body.data.channels.wechatSubscribe).toBe('EXTERNAL_BLOCKED');
    expect(pushed.body.data.channels.wecom).toBe('EXTERNAL_BLOCKED');

    // 与看板逐日同口径：周报实收 = 本周 7 天看板实收之和
    const weekStart = String(weekly.body.data.weekStart);
    let dashboardSum = 0;
    let dashboardCompleted = 0;
    for (let offset = 0; offset < 7; offset += 1) {
      const date = new Date(`${weekStart}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + offset);
      const day = date.toISOString().slice(0, 10);
      const overview = await request(app.getHttpServer())
        .get('/api/reports/overview')
        .query({ shopId: '1', date: day })
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(200);
      dashboardSum += Number(overview.body.data.kpis.revenue ?? 0);
      dashboardCompleted += Number(overview.body.data.kpis.completedOrders ?? 0);
    }
    expect(weekly.body.data.netRevenueFen).toBe(dashboardSum);
    // 客单价同源：净实收 / 完成订单数（与看板同一公式）
    expect(weekly.body.data.avgTicketFen).toBe(
      dashboardCompleted > 0 ? Math.round(dashboardSum / dashboardCompleted) : 0,
    );

    const records = await db.query<{ status: string; failCode: string | null }>(
      `SELECT status, fail_code AS failCode FROM notification_record
        WHERE scene_code = 'N-16' AND shop_id = 1`,
    );
    const external = records.find((row) => row.failCode === 'EXTERNAL_BLOCKED');
    expect(external?.status).toBe('MOCK_SENT');
    expect(records.some((row) => row.status === 'SENT')).toBe(false);

    // 前台不可见周报
    await request(app.getHttpServer())
      .get('/api/store/reports/weekly')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${frontToken}`)
      .expect(403);
  }, 60000);

  it('B2-4 今日可约：服务端开关、特价下限、限频', async () => {
    const start = new Date(Date.now() + 3 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    const deadline = formatLocal(new Date(Date.now() + 60 * 60 * 1000));
    const startAt = formatLocal(start);
    const offerDate = startAt.slice(0, 10);

    const inserted = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price, status,
                         mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 90, 30, 'GROUP', 4, 8, 100000, 10000, 'PUBLISHED', 1, ?, 0)`,
      [startAt, formatLocal(end), deadline],
    )) as { insertId?: number };
    const slotId = Number(inserted.insertId);
    createdSlotIds.push(slotId);

    await setOfferConfig(0);
    const closed = await request(app.getHttpServer())
      .get('/api/public/daily-offers')
      .query({ shopId: '1', date: offerDate })
      .expect(200);
    expect(closed.body.data).toEqual([]);
    const feature = await request(app.getHttpServer())
      .get('/api/public/daily-offers/feature')
      .query({ shopId: '1' })
      .expect(200);
    expect(feature.body.data.enabled).toBe(false);
    await request(app.getHttpServer())
      .post('/api/shops/1/daily-offers')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ slotId: String(slotId), promoPriceFen: 8000 })
      .expect(422);

    await setOfferConfig(1, 0.5);
    await request(app.getHttpServer())
      .post('/api/shops/1/daily-offers')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ slotId: String(slotId), promoPriceFen: 1000 })
      .expect(422);

    const published = await request(app.getHttpServer())
      .post('/api/shops/1/daily-offers')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ slotId: String(slotId), promoPriceFen: 6000 })
      .expect(201);
    expect(published.body.data.promoPriceFen).toBe(6000);

    const offer = await db.queryOne<{ id: number }>(
      'SELECT id FROM slot_daily_offer WHERE slot_id = ? AND offer_date = ?',
      [slotId, offerDate],
    );
    // 清掉同店当日其他推送，确保限频从 0 开始
    await adminExecute(
      `UPDATE slot_daily_offer SET notified_at = NULL WHERE shop_id = 1 AND notified_at IS NOT NULL`,
    );
    await request(app.getHttpServer())
      .post(`/api/shops/1/daily-offers/${offer?.id}/notify`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/shops/1/daily-offers/${offer?.id}/notify`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(409);
  }, 60000);

  it('B2-5 订阅消息：4 模板、授权去重、拒绝 7 天、发送 EXTERNAL_BLOCKED', async () => {
    const templates = await request(app.getHttpServer())
      .get('/api/public/subscription-templates')
      .expect(200);
    expect(templates.body.data.templates).toHaveLength(4);
    expect(templates.body.data.delivery).toBe('EXTERNAL_BLOCKED');
    expect(
      templates.body.data.templates.every(
        (item: { wxTemplateId: string | null; status: string }) =>
          item.wxTemplateId === null && item.status === 'EXTERNAL_BLOCKED',
      ),
    ).toBe(true);

    const accept = await request(app.getHttpServer())
      .post('/api/mini/subscriptions')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ templateCode: 'N-04', action: 'ACCEPT', sourcePage: 'pay_success' })
      .expect(200);
    createdGrantIds.push(Number(accept.body.data.id));
    const acceptAgain = await request(app.getHttpServer())
      .post('/api/mini/subscriptions')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ templateCode: 'N-04', action: 'ACCEPT', sourcePage: 'pay_success' })
      .expect(200);
    expect(acceptAgain.body.data.duplicated).toBe(true);
    expect(acceptAgain.body.data.id).toBe(accept.body.data.id);

    const reject = await request(app.getHttpServer())
      .post('/api/mini/subscriptions')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ templateCode: 'N-03', action: 'REJECT' })
      .expect(200);
    createdGrantIds.push(Number(reject.body.data.id));
    expect(reject.body.data.rejectUntil).toBeTruthy();
    const rejectAgain = await request(app.getHttpServer())
      .post('/api/mini/subscriptions')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ templateCode: 'N-03', action: 'REJECT' })
      .expect(200);
    expect(rejectAgain.body.data.duplicated).toBe(true);

    const list = await request(app.getHttpServer())
      .get('/api/mini/subscriptions')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(list.body.data.length).toBeGreaterThanOrEqual(2);

    const summary = await request(app.getHttpServer())
      .get('/api/store/notifications/subscriptions')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(summary.body.data.templates).toHaveLength(4);
    expect(summary.body.data.delivery).toBe('EXTERNAL_BLOCKED');

    const sent = await request(app.getHttpServer())
      .post('/api/store/notifications/subscriptions/test')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ templateCode: 'N-04' })
      .expect(200);
    expect(sent.body.data.status).toBe('EXTERNAL_BLOCKED');
    const again = await request(app.getHttpServer())
      .post('/api/store/notifications/subscriptions/test')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ templateCode: 'N-04' })
      .expect(200);
    expect(again.body.data.deduplicated).toBe(true);

    const record = await db.queryOne<{ status: string; failCode: string }>(
      `SELECT status, fail_code AS failCode FROM notification_record
        WHERE biz_key LIKE 'subscribe:N-04:%' ORDER BY id DESC LIMIT 1`,
    );
    expect(record?.status).toBe('MOCK_SENT');
    expect(record?.failCode).toBe('EXTERNAL_BLOCKED');
    expect(wxUserId).toBeTruthy();
  }, 60000);
});
