import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from 'bcryptjs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addMinutes, nowLocal } from '../src/common/utils/datetime';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * AC-B31-10 玩家端运营位 e2e：
 * 生效期内可见、过期/未开始/非发布不可见、PLATFORM/TENANT/SHOP 作用域过滤、
 * sortNo 排序与展示数量上限、玩家令牌 scope 隔离。
 * 前置：MySQL 已执行 db-v2/bootstrap.sh（含 seed）。
 */
describe('AC-B31-10 玩家端运营位 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;

  const suffix = String(Date.now()).slice(-6);
  const city = `运营位城${suffix.slice(-3)}`;
  const createdBannerIds: number[] = [];
  const createdOpsUserIds: number[] = [];

  let playerToken = '';
  let playerUserId = 0;
  let staffToken = '';
  let platformToken = '';
  let platformUserId = 0;
  let tenantId = 0;
  let shopId = 0;
  let otherTenantId = 0;
  let sameShopSlotId = 0;
  let sameShopThemeId = 0;
  let crossShopSlotId = 0;

  const PINNED_TITLES = {
    platform15: `B31C-${suffix}-平台15`,
    platform25: `B31C-${suffix}-平台25`,
    platform35: `B31C-${suffix}-平台35`,
    tenant45: `B31C-${suffix}-租户45`,
    shop55: `B31C-${suffix}-门店55`,
    slotSame: `B31C-${suffix}-同店场次`,
    slotCross: `B31C-${suffix}-跨店场次`,
    otherTenant: `B31C-${suffix}-异租户`,
    otherShop: `B31C-${suffix}-异门店`,
    expired: `B31C-${suffix}-已过期`,
    future: `B31C-${suffix}-未开始`,
    draft: `B31C-${suffix}-草稿`,
    offline: `B31C-${suffix}-已下线`,
    homePosition: `B31C-${suffix}-首页位`,
  };

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    const player = await http().post('/api/mini/auth/login').send({ code: 'demo' }).expect(201);
    playerToken = player.body.data.token ?? player.body.data.accessToken;
    playerUserId = Number(player.body.data.user?.userId ?? 0);

    staffToken = (
      await http()
        .post('/api/auth/login')
        .send({ phone: '13800000000', code: '123456' })
        .expect(200)
    ).body.data.accessToken;

    // 专用租户 + 门店：避免与其它套件的运营位数据互相干扰
    const tenant = (await adminExecute(
      `INSERT INTO tenant (tenant_no, code, name, status, note)
       VALUES (?, ?, ?, 'ACTIVE', 'b31c-e2e')`,
      [`T${suffix}`, `b31c-${suffix}`, `运营位测试商户${suffix.slice(-3)}`],
    )) as { insertId: number };
    tenantId = Number(tenant.insertId);
    const shop = (await adminExecute(
      `INSERT INTO shop (tenant_id, name, city, address, phone, business_open_time, business_close_time, status)
       VALUES (?, ?, ?, '运营位测试路 1 号', '02112345678', '10:00:00', '22:00:00', 'ACTIVE')`,
      [tenantId, `运营位测试店${suffix.slice(-3)}`, city],
    )) as { insertId: number };
    shopId = Number(shop.insertId);

    const otherTenant = await db.queryOne<{ id: number }>(
      'SELECT id FROM tenant WHERE id <> ? ORDER BY id LIMIT 1',
      [tenantId],
    );
    otherTenantId = Number(otherTenant?.id ?? 0);
    expect(otherTenantId).toBeGreaterThan(0);

    // 同店场次：用于验证 SLOT 运营位补全 linkThemeId（BIGINT 读取为字符串的回归）
    const theme = (await adminExecute(
      `INSERT INTO theme (shop_id, name, type, duration_min, min_players, max_players, description)
       VALUES (?, ?, 'SCRIPT', 90, 2, 8, '运营位跳转测试主题')`,
      [shopId, `运营位主题${suffix.slice(-3)}`],
    )) as { insertId: number };
    sameShopThemeId = Number(theme.insertId);
    const room = (await adminExecute(
      `INSERT INTO room (shop_id, name, capacity) VALUES (?, ?, 8)`,
      [shopId, `运营位场地${suffix.slice(-3)}`],
    )) as { insertId: number };
    const slot = (await adminExecute(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, sale_mode,
          min_players, max_players, seat_price, status)
       VALUES (?, ?, ?, ?, ?, 90, 'GROUP', 2, 8, 12800, 'PUBLISHED')`,
      [
        shopId,
        sameShopThemeId,
        Number(room.insertId),
        addMinutes(nowLocal(), 180),
        addMinutes(nowLocal(), 270),
      ],
    )) as { insertId: number };
    sameShopSlotId = Number(slot.insertId);

    // 跨店场次：取种子中其它门店的场次，用于验证不补全 linkThemeId
    const crossSlot = await db.queryOne<{ id: number }>(
      'SELECT id FROM slot WHERE shop_id <> ? ORDER BY id LIMIT 1',
      [shopId],
    );
    crossShopSlotId = Number(crossSlot?.id ?? 0);
    expect(crossShopSlotId).toBeGreaterThan(0);

    const platformPassword = 'ops-pass-123';
    await adminExecute(
      `INSERT IGNORE INTO ops_role (code, name, status) VALUES ('PLATFORM_ADMIN','平台超管','ACTIVE')`,
    );
    const opsUser = (await adminExecute(
      `INSERT INTO ops_user (phone, name, password_hash, role_code, status, password_changed_at)
       VALUES (?, '运营位平台账号', ?, 'PLATFORM_ADMIN', 'ACTIVE', ?)`,
      [`1370000${suffix.slice(-4)}`, await hash(platformPassword, 4), nowLocal()],
    )) as { insertId: number };
    platformUserId = Number(opsUser.insertId);
    createdOpsUserIds.push(platformUserId);
    platformToken = (
      await http()
        .post('/api/ops/auth/login')
        .send({ phone: `1370000${suffix.slice(-4)}`, password: platformPassword })
        .expect(200)
    ).body.data.accessToken;

    // 作用域命中：PLATFORM 三条 + 本租户一条 + 本门店一条
    await insertBanner('PLATFORM', PINNED_TITLES.platform15, 15, { status: 'PUBLISHED' });
    await insertBanner('PLATFORM', PINNED_TITLES.platform25, 25, { status: 'PUBLISHED' });
    await insertBanner('PLATFORM', PINNED_TITLES.platform35, 35, { status: 'PUBLISHED' });
    await insertBanner('TENANT', PINNED_TITLES.tenant45, 45, {
      tenantId,
      status: 'PUBLISHED',
    });
    await insertBanner('SHOP', PINNED_TITLES.shop55, 55, { shopId, status: 'PUBLISHED' });
    // SLOT 跳转：同店场次应补全主题，跨店场次不得补全
    await insertBanner('SHOP', PINNED_TITLES.slotSame, 65, {
      shopId,
      status: 'PUBLISHED',
      linkType: 'SLOT',
      linkValue: String(sameShopSlotId),
    });
    await insertBanner('SHOP', PINNED_TITLES.slotCross, 75, {
      shopId,
      status: 'PUBLISHED',
      linkType: 'SLOT',
      linkValue: String(crossShopSlotId),
    });

    // 作用域不命中：其它租户 / 其它门店（sortNo 更小，若泄漏会排在最前）
    await insertBanner('TENANT', PINNED_TITLES.otherTenant, 5, {
      tenantId: otherTenantId,
      status: 'PUBLISHED',
    });
    await insertBanner('SHOP', PINNED_TITLES.otherShop, 6, { shopId: 1, status: 'PUBLISHED' });

    // 时间与状态不命中
    await insertBanner('PLATFORM', PINNED_TITLES.expired, 1, {
      status: 'PUBLISHED',
      startAt: addMinutes(nowLocal(), -120),
      endAt: addMinutes(nowLocal(), -60),
    });
    await insertBanner('PLATFORM', PINNED_TITLES.future, 2, {
      status: 'PUBLISHED',
      startAt: addMinutes(nowLocal(), 60),
      endAt: addMinutes(nowLocal(), 120),
    });
    await insertBanner('PLATFORM', PINNED_TITLES.draft, 3, { status: 'DRAFT' });
    await insertBanner('PLATFORM', PINNED_TITLES.offline, 4, { status: 'OFFLINE' });

    // 位置不命中：首页位不出现在活动位查询里
    await insertBanner('PLATFORM', PINNED_TITLES.homePosition, 0, {
      position: 'MINI_HOME',
      status: 'PUBLISHED',
    });
  }, 60000);

  afterAll(async () => {
    const ids = (list: number[]) => (list.length ? list.join(',') : '0');
    await adminExecute(`DELETE FROM promo_banner WHERE id IN (${ids(createdBannerIds)})`);
    await adminExecute(
      `DELETE FROM audit_log WHERE object_type LIKE 'ops.%' AND object_id IN (${ids(createdOpsUserIds)})`,
    );
    await adminExecute(
      `DELETE FROM audit_log WHERE action = 'OPS_SCOPE_DENIED' AND object_id = ?`,
      [playerUserId],
    );
    if (createdOpsUserIds.length) {
      await adminExecute(`DELETE FROM ops_user WHERE id IN (${ids(createdOpsUserIds)})`);
    }
    await adminExecute('DELETE FROM slot WHERE shop_id = ?', [shopId]);
    await adminExecute('DELETE FROM room WHERE shop_id = ?', [shopId]);
    await adminExecute('DELETE FROM theme WHERE shop_id = ?', [shopId]);
    await adminExecute('DELETE FROM shop WHERE id = ?', [shopId]);
    await adminExecute('DELETE FROM tenant WHERE id = ?', [tenantId]);
    await app.close();
  });

  async function insertBanner(
    scopeType: 'PLATFORM' | 'TENANT' | 'SHOP',
    title: string,
    sortNo: number,
    options: {
      status?: 'DRAFT' | 'PUBLISHED' | 'OFFLINE';
      position?: 'MINI_HOME' | 'MINI_SHOP' | 'MINI_ACTIVITY';
      tenantId?: number;
      shopId?: number;
      startAt?: string;
      endAt?: string;
      linkType?: 'NONE' | 'THEME' | 'SLOT' | 'ACTIVITY' | 'PAGE';
      linkValue?: string | null;
    } = {},
  ): Promise<number> {
    const startAt = options.startAt ?? addMinutes(nowLocal(), -30);
    const endAt = options.endAt ?? addMinutes(nowLocal(), 30);
    const result = (await adminExecute(
      `INSERT INTO promo_banner
         (scope_type, tenant_id, shop_id, position, title, image_url, link_type, link_value,
          start_at, end_at, sort_no, status)
       VALUES (?, ?, ?, ?, ?, 'https://cdn.example.com/b31c.png', ?, ?, ?, ?, ?, ?)`,
      [
        scopeType,
        options.tenantId ?? (scopeType === 'TENANT' ? tenantId : null),
        options.shopId ?? (scopeType === 'SHOP' ? shopId : null),
        options.position ?? 'MINI_ACTIVITY',
        title,
        options.linkType ?? 'NONE',
        options.linkValue ?? null,
        startAt,
        endAt,
        sortNo,
        options.status ?? 'PUBLISHED',
      ],
    )) as { insertId: number };
    const id = Number(result.insertId);
    createdBannerIds.push(id);
    return id;
  }

  function queryBanners(query: Record<string, string | number> = {}) {
    return http()
      .get('/api/mini/promo-banners')
      .query({ shopId: String(shopId), position: 'MINI_ACTIVITY', ...query })
      .set('Authorization', `Bearer ${playerToken}`);
  }

  it('有效期内可见：只返回已发布、时间窗内且作用域命中的运营位', async () => {
    const response = await queryBanners({ limit: 10 }).expect(200);

    expect(response.body.code).toBe(0);
    expect(response.body.data.position).toBe('MINI_ACTIVITY');
    expect(response.body.data.total).toBe(7);
    expect(response.body.data.list.map((row: { title: string }) => row.title)).toEqual([
      PINNED_TITLES.platform15,
      PINNED_TITLES.platform25,
      PINNED_TITLES.platform35,
      PINNED_TITLES.tenant45,
      PINNED_TITLES.shop55,
      PINNED_TITLES.slotSame,
      PINNED_TITLES.slotCross,
    ]);
    const first = response.body.data.list[0];
    expect(first).toMatchObject({
      scopeType: 'PLATFORM',
      position: 'MINI_ACTIVITY',
      linkType: 'NONE',
      sortNo: 15,
    });
    expect(first.startAt).toMatch(/\+08:00$/);
    expect(first.endAt).toMatch(/\+08:00$/);
  });

  it('过期、未开始、草稿、已下线、异租户、异门店、其它位置都不可见', async () => {
    const response = await queryBanners({ limit: 10 }).expect(200);
    const titles = response.body.data.list.map((row: { title: string }) => row.title);
    for (const hidden of [
      PINNED_TITLES.expired,
      PINNED_TITLES.future,
      PINNED_TITLES.draft,
      PINNED_TITLES.offline,
      PINNED_TITLES.otherTenant,
      PINNED_TITLES.otherShop,
      PINNED_TITLES.homePosition,
    ]) {
      expect(titles).not.toContain(hidden);
    }
    expect(response.body.data.total).toBe(7);
  });

  it('SLOT 跳转：同店场次补全 linkThemeId，跨店场次不补全', async () => {
    const response = await queryBanners({ limit: 10 }).expect(200);
    const list = response.body.data.list as Array<{
      title: string;
      linkType: string;
      linkValue: string | null;
      linkThemeId: string | null;
    }>;

    const same = list.find((row) => row.title === PINNED_TITLES.slotSame);
    expect(same).toMatchObject({
      linkType: 'SLOT',
      linkValue: String(sameShopSlotId),
      linkThemeId: String(sameShopThemeId),
    });

    const cross = list.find((row) => row.title === PINNED_TITLES.slotCross);
    expect(cross).toMatchObject({
      linkType: 'SLOT',
      linkValue: String(crossShopSlotId),
      linkThemeId: null,
    });
  });

  it('按 sortNo 升序，limit 截断且默认展示 3 条', async () => {
    const limited = await queryBanners({ limit: 2 }).expect(200);
    expect(limited.body.data.list).toHaveLength(2);
    expect(limited.body.data.limit).toBe(2);
    expect(limited.body.data.total).toBe(7);
    expect(limited.body.data.list.map((row: { sortNo: number }) => row.sortNo)).toEqual([15, 25]);

    const byDefault = await queryBanners().expect(200);
    expect(byDefault.body.data.limit).toBe(3);
    expect(byDefault.body.data.list).toHaveLength(3);

    // 超过上限时服务端收敛到 10，不返回全量
    const clamped = await queryBanners({ limit: 99 }).expect(200);
    expect(clamped.body.data.limit).toBe(10);
    expect(clamped.body.data.list).toHaveLength(7);

    // 不传 position 时默认小程序首页位
    const home = await http()
      .get('/api/mini/promo-banners')
      .query({ shopId: String(shopId) })
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(home.body.data.position).toBe('MINI_HOME');
    expect(home.body.data.list.map((row: { title: string }) => row.title)).toContain(
      PINNED_TITLES.homePosition,
    );
  });

  it('scope 越权拒绝：匿名 401，员工/平台令牌 403，玩家令牌不能进平台接口', async () => {
    await http()
      .get('/api/mini/promo-banners')
      .query({ shopId: String(shopId), position: 'MINI_ACTIVITY' })
      .expect(401);

    await http()
      .get('/api/mini/promo-banners')
      .query({ shopId: String(shopId), position: 'MINI_ACTIVITY' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403)
      .expect((res) => expect(res.body.code).toBe(40300));

    await http()
      .get('/api/mini/promo-banners')
      .query({ shopId: String(shopId), position: 'MINI_ACTIVITY' })
      .set('Authorization', `Bearer ${platformToken}`)
      .expect(403)
      .expect((res) => expect(res.body.code).toBe(40300));

    await http()
      .get('/api/ops/banners')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(403);
  });

  it('参数校验：位置非法 42200，门店不存在 40400', async () => {
    await queryBanners({ position: 'NOT_A_POSITION' })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe(42200));

    await http()
      .get('/api/mini/promo-banners')
      .query({ shopId: '99999999', position: 'MINI_ACTIVITY' })
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(404)
      .expect((res) => expect(res.body.code).toBe(40400));
  });
});
