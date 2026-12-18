import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { adminExecute } from './support/admin-db';

/**
 * 商家素材包（门店端主题详情）验收：
 * - 清单按主题实际关联输出封面 / 剧照 / 角色立绘 / 服装参考四类；
 * - 仅店长可读，未登录 401、其他门店角色 403、跨店 403；
 * - 无素材主题返回四类空清单，由前端渲染明确空态。
 */
describe('商家素材包 (e2e)', () => {
  let app: INestApplication;
  let managerToken = '';
  let frontDeskToken = '';
  let playerToken = '';
  let emptyThemeId = 0;
  let otherShopThemeId = 0;
  const otherShopId = 9901;

  const http = () => request(app.getHttpServer());

  async function loginStaff(phone: string): Promise<string> {
    const response = await http()
      .post('/api/auth/login')
      .send({ phone, code: '123456' })
      .expect(200);
    return response.body.data.accessToken;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    managerToken = await loginStaff('13800000000');
    frontDeskToken = await loginStaff('13800000002');

    const playerLogin = await http()
      .post('/api/mini/auth/login')
      .send({ code: 'demo' })
      .expect(201);
    playerToken = playerLogin.body.data.token ?? playerLogin.body.data.accessToken;

    // 空素材主题：本店、无任何 theme_asset / theme_character / theme_costume
    const emptyInsert = (await adminExecute(
      `INSERT INTO theme (shop_id, name, type, duration_min, min_players, max_players, description)
       VALUES (1, ?, 'SCRIPT', 120, 4, 8, '空素材包验收主题，仅用于自动化测试。')`,
      [`素材包空态-${Date.now()}`],
    )) as { insertId?: number };
    emptyThemeId = Number(emptyInsert.insertId);

    // 跨店主题：另一个门店，用于验证 shopId 隔离
    await adminExecute(
      `INSERT INTO shop (id, name, city, address, phone) VALUES (?, ?, '上海', '测试地址', '021-00000000')`,
      [otherShopId, `素材包跨店验证-${Date.now()}`],
    );
    const otherInsert = (await adminExecute(
      `INSERT INTO theme (shop_id, name, type, duration_min, min_players, max_players, description)
       VALUES (?, ?, 'SCRIPT', 120, 4, 8, '跨店隔离验证主题，仅用于自动化测试。')`,
      [otherShopId, `素材包跨店主题-${Date.now()}`],
    )) as { insertId?: number };
    otherShopThemeId = Number(otherInsert.insertId);
  }, 60000);

  afterAll(async () => {
    if (emptyThemeId) {
      await adminExecute('DELETE FROM theme WHERE id = ?', [emptyThemeId]).catch(() => undefined);
    }
    if (otherShopThemeId) {
      await adminExecute('DELETE FROM theme WHERE id = ?', [otherShopThemeId]).catch(() => undefined);
    }
    await adminExecute('DELETE FROM shop WHERE id = ?', [otherShopId]).catch(() => undefined);
    if (app) {
      await app.close();
    }
  });

  it('素材清单：四类齐全、按主题实际关联、文件名可直接落地', async () => {
    const response = await http()
      .get('/api/store/themes/1/asset-pack')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    expect(response.body.code).toBe(0);
    const data = response.body.data;
    expect(data.themeId).toBe('1');
    expect(data.themeName).toBe('雾港谜案');
    expect(data.shopId).toBe('1');
    expect(data.categories.map((item: { key: string }) => item.key)).toEqual([
      'COVER',
      'GALLERY',
      'PORTRAIT',
      'COSTUME',
    ]);
    expect(data.categories.map((item: { label: string }) => item.label)).toEqual([
      '封面',
      '剧照',
      '角色立绘',
      '服装参考',
    ]);

    const stored = (await adminExecute(
      `SELECT asset_type AS assetType, COUNT(*) AS count FROM theme_asset
        WHERE theme_id = 1 AND deleted_at IS NULL AND asset_type IN ('COVER','GALLERY','COSTUME')
        GROUP BY asset_type`,
    )) as Array<{ assetType: string; count: number }>;
    const countOf = (type: string): number =>
      Number(stored.find((item) => item.assetType === type)?.count ?? 0);
    const portraitCount = Number(
      (
        (await adminExecute(
          `SELECT COUNT(*) AS count FROM theme_character
            WHERE theme_id = 1 AND shop_id = 1 AND status = 'ONLINE'
              AND portrait_url IS NOT NULL AND TRIM(portrait_url) <> ''`,
        )) as Array<{ count: number }>
      )[0]?.count ?? 0,
    );
    const costumeCount = Number(
      (
        (await adminExecute(
          `SELECT COUNT(*) AS count FROM theme_costume k
             JOIN theme_character c ON c.id = k.character_id
            WHERE k.theme_id = 1 AND k.shop_id = 1 AND k.status = 'ONLINE'
              AND k.image_url IS NOT NULL AND TRIM(k.image_url) <> ''
              AND c.status = 'ONLINE'`,
        )) as Array<{ count: number }>
      )[0]?.count ?? 0,
    );

    const category = (key: string) =>
      data.categories.find((item: { key: string }) => item.key === key).items as Array<{
        id: string;
        name: string;
        fileName: string;
        url: string;
      }>;

    expect(category('COVER')).toHaveLength(countOf('COVER'));
    expect(category('GALLERY')).toHaveLength(countOf('GALLERY'));
    expect(category('PORTRAIT')).toHaveLength(portraitCount);
    expect(category('COSTUME')).toHaveLength(countOf('COSTUME') + costumeCount);
    expect(countOf('COVER')).toBeGreaterThan(0);
    expect(countOf('GALLERY')).toBeGreaterThan(0);
    expect(portraitCount).toBeGreaterThan(0);
    expect(costumeCount).toBeGreaterThan(0);
    expect(data.totalCount).toBe(
      countOf('COVER') + countOf('GALLERY') + portraitCount + countOf('COSTUME') + costumeCount,
    );

    const items = data.categories.flatMap(
      (item: { items: Array<{ id: string; fileName: string; url: string }> }) => item.items,
    );
    const fileNames = items.map((item: { fileName: string }) => item.fileName);
    expect(new Set(fileNames).size).toBe(fileNames.length);
    for (const item of items) {
      expect(item.url).toMatch(/^\/api\/media\/sh-demo\//);
      expect(item.fileName).toMatch(/\.(webp|png|jpe?g|svg)$/i);
      expect(item.fileName).not.toMatch(/[\\/:*?"<>|]/);
    }
  });

  it('权限：未登录 401、前台/玩家 403、跨店 403、不存在 404', async () => {
    await http().get('/api/store/themes/1/asset-pack').expect(401);

    await http()
      .get('/api/store/themes/1/asset-pack')
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .expect(403);

    await http()
      .get('/api/store/themes/1/asset-pack')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(403);

    await http()
      .get(`/api/store/themes/${otherShopThemeId}/asset-pack`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    await http()
      .get('/api/store/themes/99999999/asset-pack')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(404);
  });

  it('空态：无素材主题返回四类空清单，不报错也不编造资源', async () => {
    const response = await http()
      .get(`/api/store/themes/${emptyThemeId}/asset-pack`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    expect(response.body.code).toBe(0);
    const data = response.body.data;
    expect(data.themeId).toBe(String(emptyThemeId));
    expect(data.totalCount).toBe(0);
    expect(data.categories).toHaveLength(4);
    for (const category of data.categories) {
      expect(category.items).toEqual([]);
      expect(category.label).toBeTruthy();
    }
  });
});
