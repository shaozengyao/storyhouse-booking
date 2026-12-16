import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { adminExecute } from './support/admin-db';

/**
 * 玩家体验合成 P0：「内容真相层」验收
 * - P0-1 主题详情不再把员工排班（DM/NPC/HOST + A/B/C）下发玩家
 * - P0-2 公开接口透出恐怖度/难度/卖点/备案号
 * - P0-3 素材（COVER/GALLERY）随详情下发，列表带封面
 * - 埋点 8 事件可落 POST /public/events
 */
describe('P0 内容真相层 (e2e)', () => {
  let app: INestApplication;
  const assetUrls = ['https://example.com/p0-cover.jpg', 'https://example.com/p0-gallery-1.jpg'];
  let themeSnapshot: {
    horrorLevel: number;
    difficultyLevel: number;
    sellingPoints: string | null;
    filingStatus: string;
    filingNo: string | null;
  } | null = null;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    // 记录并在用例期间注入可断言的字段值，结束后原样还原
    const rows = await adminExecute(
      `SELECT horror_level AS horrorLevel, difficulty_level AS difficultyLevel,
              selling_points AS sellingPoints, filing_status AS filingStatus, filing_no AS filingNo
         FROM theme WHERE id = 1`,
    );
    themeSnapshot = (rows as Array<typeof themeSnapshot>)[0] ?? null;
    await adminExecute(
      `UPDATE theme
          SET horror_level = 4, difficulty_level = 3, selling_points = '悬疑|机制|沉浸',
              filing_status = 'FILED', filing_no = 'SH-P0-E2E'
        WHERE id = 1`,
    );
    for (const [index, url] of assetUrls.entries()) {
      await adminExecute(
        `INSERT INTO theme_asset (theme_id, asset_type, url, sort_no) VALUES (1, ?, ?, ?)`,
        [index === 0 ? 'COVER' : 'GALLERY', url, index + 1],
      );
    }
  }, 60000);

  afterAll(async () => {
    if (themeSnapshot) {
      await adminExecute(
        `UPDATE theme
            SET horror_level = ?, difficulty_level = ?, selling_points = ?,
                filing_status = ?, filing_no = ?
          WHERE id = 1`,
        [
          themeSnapshot.horrorLevel,
          themeSnapshot.difficultyLevel,
          themeSnapshot.sellingPoints,
          themeSnapshot.filingStatus,
          themeSnapshot.filingNo,
        ],
      );
    }
    await adminExecute('DELETE FROM theme_asset WHERE url IN (?, ?)', assetUrls);
    if (app) {
      await app.close();
    }
  });

  it('P0-1 详情不下发 roles，只保留演职人员数量', async () => {
    const detail = await request(app.getHttpServer()).get('/api/public/themes/1').expect(200);
    expect(detail.body.data).not.toHaveProperty('roles');
    expect(detail.body.data.castSummary.count).toBeGreaterThanOrEqual(1);

    const json = JSON.stringify(detail.body.data);
    expect(json).not.toContain('roleType');
    expect(json).not.toMatch(/"difficulty":"[ABC]"/);
    expect(json).not.toContain('NPC');
  });

  it('P0-2 详情透出恐怖度/难度/卖点/备案号，空值不造 0 或 —', async () => {
    const detail = await request(app.getHttpServer()).get('/api/public/themes/1').expect(200);
    expect(detail.body.data.horrorLevel).toBe(4);
    expect(detail.body.data.difficultyLevel).toBe(3);
    expect(detail.body.data.sellingPoints).toEqual(['悬疑', '机制', '沉浸']);
    expect(detail.body.data.filingStatus).toBe('FILED');
    expect(detail.body.data.filingNo).toBe('SH-P0-E2E');

    // 未备案时不下发编号（页面据此不渲染备案信息）
    await adminExecute(`UPDATE theme SET filing_status = 'NOT_FILED' WHERE id = 1`);
    const notFiled = await request(app.getHttpServer()).get('/api/public/themes/1').expect(200);
    expect(notFiled.body.data.filingNo).toBeNull();
    await adminExecute(`UPDATE theme SET filing_status = 'FILED' WHERE id = 1`);
  });

  it('P0-2 列表透出恐怖度/难度/卖点/备案号', async () => {
    const list = await request(app.getHttpServer()).get('/api/public/shops/1/themes').expect(200);
    const theme = list.body.data.find((item: { id: string }) => item.id === '1');
    expect(theme).toMatchObject({
      horrorLevel: 4,
      difficultyLevel: 3,
      sellingPoints: ['悬疑', '机制', '沉浸'],
      filingNo: 'SH-P0-E2E',
      coverUrl: assetUrls[0],
    });
  });

  it('P0-3 详情返回 COVER/GALLERY 素材，可支撑封面与剧照横滑', async () => {
    const detail = await request(app.getHttpServer()).get('/api/public/themes/1').expect(200);
    const assets = detail.body.data.assets as Array<{ assetType: string; url: string }>;
    expect(assets).toEqual(
      expect.arrayContaining([
        { assetType: 'COVER', url: assetUrls[0] },
        { assetType: 'GALLERY', url: assetUrls[1] },
      ]),
    );
  });

  it('P0-4 到场须知字段与门店档案逐字一致', async () => {
    const shop = await request(app.getHttpServer()).get('/api/public/shops/1').expect(200);
    expect(shop.body.data.address).toBe('上海市静安区愚园路 88 号 3F');
    expect(shop.body.data.phone).toBe('021-55660088');
    expect(String(shop.body.data.businessOpenTime)).toContain('10:00');
    expect(String(shop.body.data.businessCloseTime)).toContain('23:30');
  });

  it('贯穿埋点 8 事件全部可在 POST /public/events 落库', async () => {
    const events: Array<{ event: string; props?: Record<string, unknown> }> = [
      { event: 'theme_view', props: { entryScene: 'home' } },
      { event: 'theme_slot_click', props: { position: 'bottom' } },
      { event: 'content_notice_open', props: { code: ['DARK'] } },
      { event: 'gallery_view', props: { index: 0 } },
      { event: 'share_poster_save', props: { shareNo: 'e2e' } },
      { event: 'share_click', props: { channel: 'friend' } },
      { event: 'pre_show_open', props: { shopId: '1' } },
      { event: 'slot_order_click', props: { slotId: '1', mode: 'GROUP' } },
    ];
    for (const item of events) {
      const res = await request(app.getHttpServer())
        .post('/api/public/events')
        .send({ event: item.event, themeId: '1', shopId: '1', source: 'mini', props: item.props })
        .expect(201);
      expect(res.body.data.tracked).toBe(true);
    }
  });
});
