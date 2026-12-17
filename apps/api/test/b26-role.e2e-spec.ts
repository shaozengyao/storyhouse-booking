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
 * B2.6 第一阶段验收：角色、服装、选角意愿、无脸模板试装数据面。
 * - 公开主题详情下发角色/服装与含服装开关（默认 false，不承诺含服装）；
 * - 门店端角色/服装全量保存：排序、上下架、尺码、可租、加价；
 * - 选角意愿只登记不锁座，开场前 4 小时窗口内仅可修改一次，门店未确认只显示「已登记」；
 * - 不改订单主状态、不做线上加购、不接生成接口。
 */
describe('B2.6 角色服装与选角意愿 (e2e)', () => {
  let app: INestApplication;
  let playerToken = '';
  let storeToken = '';
  let slotId = 0;
  let orderId = 0;
  const extraCostumeIds: number[] = [];
  let originalCharacters: Array<Record<string, unknown>> = [];

  const http = () => request(app.getHttpServer());

  async function snapshotCharacters() {
    const detail = await http()
      .get('/api/store/themes/1/characters')
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    originalCharacters = detail.body.data.characters.map(
      (item: Record<string, unknown>) => ({
        id: item.id,
        name: item.name,
        genderHint: item.genderHint,
        archetype: item.archetype,
        summary: item.summary,
        bio: item.bio,
        difficulty: item.difficulty,
        fitTags: item.fitTags,
        isCrossGender: item.isCrossGender,
        emotionalLine: item.emotionalLine,
        intimacyLevel: item.intimacyLevel,
        portraitUrl: item.portraitUrl,
        status: item.status,
        costumes: (item.costumes as Array<Record<string, unknown>>).map((costume) => ({
          id: costume.id,
          name: costume.name,
          imageUrl: costume.imageUrl,
          rentable: costume.rentable,
          sizes: costume.sizes,
          priceDelta: costume.priceDelta,
          status: costume.status,
        })),
      }),
    );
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

    // 52 小时后的场次：确保在「开场前 4 小时」窗口之外，可正常登记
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
      .set('Idempotency-Key', `b26-role-${Date.now()}`)
      .send({
        slotId: String(slotId),
        mode: 'GROUP',
        seats: 2,
        contactName: 'B2.6角色测试',
        contactPhone: '13800000009',
        rulesAccepted: true,
      })
      .expect(201);
    orderId = Number(created.body.data.orderId);

    await snapshotCharacters();
  }, 60000);

  afterAll(async () => {
    if (originalCharacters.length) {
      await http()
        .post('/api/store/themes/1/characters')
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ characters: originalCharacters })
        .catch(() => undefined);
    }
    for (const costumeId of extraCostumeIds) {
      await adminExecute('DELETE FROM theme_costume WHERE id = ?', [costumeId]).catch(() => undefined);
    }
    if (orderId) {
      await adminExecute('DELETE FROM theme_character_intent WHERE order_id = ?', [orderId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM payment_record WHERE order_id = ?', [orderId]).catch(() => undefined);
      await adminExecute('DELETE FROM order_participant WHERE order_id = ?', [orderId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]).catch(() => undefined);
    }
    if (slotId) {
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]).catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('公开主题详情带出角色与服装，含服装默认关闭', async () => {
    const detail = await http().get('/api/public/themes/1').expect(200);
    const theme = detail.body.data;
    expect(theme.costumeIncluded).toBe(false);
    expect(Array.isArray(theme.characters)).toBe(true);
    expect(theme.characters.length).toBeGreaterThanOrEqual(3);

    const shen = theme.characters.find((item: { name: string }) => item.name === '沈砚');
    expect(shen).toBeTruthy();
    expect(shen.archetype).toBe('港务稽查');
    expect(shen.difficulty).toBe(4);
    expect(shen.costumeCount).toBeGreaterThanOrEqual(2);
    expect(shen.tryonable).toBe(true);
    expect(Array.isArray(shen.fitTags)).toBe(true);
    // 不暴露员工排班口径，也不下发任何照片/人脸能力字段
    expect(theme).not.toHaveProperty('roles');
    expect(JSON.stringify(theme.characters)).not.toMatch(/face|photo|avatar/i);
  });

  it('角色图鉴与角色详情按门店配置返回服装清单', async () => {
    const list = await http().get('/api/public/themes/1/characters').expect(200);
    expect(list.body.data.themeId).toBe('1');
    expect(list.body.data.costumeIncluded).toBe(false);
    // 演示内容包每个主题 6 个角色；这里只要求不少于 3 个，避免与内容包规模耦合
    expect(list.body.data.characters.length).toBeGreaterThanOrEqual(3);

    const detail = await http().get('/api/public/characters/101').expect(200);
    expect(detail.body.data.name).toBe('沈砚');
    expect(detail.body.data.themeName).toBeTruthy();
    expect(detail.body.data.costumes.length).toBe(2);
    expect(detail.body.data.costumes[0]).toHaveProperty('rentable');
    expect(detail.body.data.costumes[0]).toHaveProperty('sizes');

    await http().get('/api/public/characters/999999').expect(404);
  });

  it('门店端可排序、上下架、改尺码/可租/加价，玩家端即时生效', async () => {
    const before = await http()
      .get('/api/store/themes/1/characters')
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    expect(before.body.data.characters.length).toBeGreaterThanOrEqual(3);

    const characters = before.body.data.characters.map(
      (item: Record<string, unknown>, index: number) => ({
        ...item,
        costumes: (item.costumes as Array<Record<string, unknown>>).map((costume) => ({ ...costume })),
        // 把林望提到第一位，阿蘅下架
        status: item.name === '阿蘅' ? 'OFFLINE' : 'ONLINE',
        __sort: item.name === '林望' ? -1 : index,
      }),
    );
    characters.sort((a: { __sort: number }, b: { __sort: number }) => a.__sort - b.__sort);
    const shen = characters.find((item: { name: string }) => item.name === '沈砚');
    shen.costumes[0] = { ...shen.costumes[0], sizes: 'S / M / L', rentable: true, priceDelta: 2500 };

    const saved = await http()
      .post('/api/store/themes/1/characters')
      .set('Authorization', `Bearer ${storeToken}`)
      .send({
        characters: characters.map((item: Record<string, unknown>) => {
          const { __sort: _sort, ...rest } = item as Record<string, unknown> & { __sort?: number };
          return rest;
        }),
      })
      .expect(201);
    expect(saved.body.data.characters[0].name).toBe('林望');
    expect(saved.body.data.characters.find((item: { name: string }) => item.name === '阿蘅').status).toBe(
      'OFFLINE',
    );

    const publicList = await http().get('/api/public/themes/1/characters').expect(200);
    // 角色集合随演示内容包扩大：只断言排序与上下架结果，不锁定完整名单
    const publicNames = publicList.body.data.characters.map((item: { name: string }) => item.name);
    expect(publicNames[0]).toBe('林望');
    expect(publicNames).toContain('沈砚');
    expect(publicNames).not.toContain('阿蘅');
    const publicShen = publicList.body.data.characters.find(
      (item: { name: string }) => item.name === '沈砚',
    );
    expect(publicShen.costumes[0].sizes).toBe('S / M / L');
    expect(publicShen.costumes[0].rentable).toBe(true);
    expect(publicShen.costumes[0].priceDelta).toBe(2500);

    // 新增服装：未提交的服装只下架，不物理删除
    const shenWithNewCostume = publicList.body.data.characters.find(
      (item: { name: string }) => item.name === '沈砚',
    );
    const added = await http()
      .post('/api/store/themes/1/characters')
      .set('Authorization', `Bearer ${storeToken}`)
      .send({
        characters: publicList.body.data.characters.map((item: Record<string, unknown>) => ({
          ...item,
          status: item.name === '阿蘅' ? 'OFFLINE' : 'ONLINE',
          costumes: (item.costumes as Array<Record<string, unknown>>).map((costume) => ({ ...costume })),
        })).map((item: Record<string, unknown>) => {
          if (item.name !== '沈砚') return item;
          const costumes = (item.costumes as Array<Record<string, unknown>>).concat([
            {
              name: 'e2e-临时披风',
              sizes: '均码',
              rentable: true,
              priceDelta: 0,
              status: 'ONLINE',
            },
          ]) as Array<Record<string, unknown>>;
          // 阿蘅保持下架（上一步已下架，公开列表里没有她）
          return { ...item, costumes };
        }),
      })
      .expect(201);
    const addedCostumes = added.body.data.characters.find(
      (item: { name: string }) => item.name === '沈砚',
    ).costumes as Array<{ id: string; name: string }>;
    expect(addedCostumes.some((item) => item.name === 'e2e-临时披风')).toBe(true);
    expect(shenWithNewCostume.costumes.some((item: { name: string }) => item.name === 'e2e-临时披风')).toBe(
      false,
    );
    const knownCostumeIds = new Set(
      originalCharacters.flatMap((item) =>
        (item.costumes as Array<{ id: number }>).map((costume) => Number(costume.id)),
      ),
    );
    for (const costume of addedCostumes) {
      if (!knownCostumeIds.has(Number(costume.id))) {
        extraCostumeIds.push(Number(costume.id));
      }
    }
    expect(extraCostumeIds.length).toBeGreaterThan(0);
  });

  it('玩家无权修改门店角色配置', async () => {
    const response = await http()
      .post('/api/store/themes/1/characters')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ characters: [] });
    expect(response.status).toBe(403);
  });

  it('选角意愿：登记 2 个顺位角色，只显示已登记且不改订单状态', async () => {
    const beforeOrder = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const statusBefore = beforeOrder.body.data.order.status;

    const saved = await http()
      .post(`/api/mini/orders/${orderId}/character-intents`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ characterIds: ['101', '102'] })
      .expect(201);
    const state = saved.body.data;
    expect(state.editNo).toBe(1);
    expect(state.editable).toBe(true);
    expect(state.intents).toHaveLength(2);
    expect(state.intents[0].characterId).toBe('101');
    expect(state.intents[0].rank).toBe(1);
    expect(state.intents.every((item: { statusText: string }) => item.statusText === '已登记')).toBe(true);

    const afterOrder = await http()
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    expect(afterOrder.body.data.order.status).toBe(statusBefore);
    // 不锁座：订单人数与场次销量不变
    expect(afterOrder.body.data.order.seats).toBe(2);
    const slot = await adminExecute('SELECT sold_seats AS soldSeats FROM slot WHERE id = ?', [slotId]);
    expect(Number((slot as Array<{ soldSeats: number }>)[0].soldSeats)).toBe(2);

    const mine = await http()
      .get('/api/mini/me/character-intents')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(200);
    const target = mine.body.data.list.find((item: { orderId: string }) => item.orderId === String(orderId));
    expect(target).toBeTruthy();
    expect(target.intents[0].name).toBe('沈砚');
    expect(target.intents[0].statusText).toBe('已登记');
  });

  it('选角意愿：锁定后仅可修改一次，再次修改被拒', async () => {
    const changed = await http()
      .post(`/api/mini/orders/${orderId}/character-intents`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ characterIds: ['102'] })
      .expect(201);
    expect(changed.body.data.editNo).toBe(2);
    expect(changed.body.data.intents).toHaveLength(1);
    expect(changed.body.data.intents[0].characterId).toBe('102');
    expect(changed.body.data.editable).toBe(false);

    const rejected = await http()
      .post(`/api/mini/orders/${orderId}/character-intents`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ characterIds: ['101'] })
      .expect(422);
    expect(rejected.body.message).toContain('仅可修改一次');

    const rows = await adminExecute(
      `SELECT character_id AS characterId, status FROM theme_character_intent WHERE order_id = ?`,
      [orderId],
    );
    const list = rows as Array<{ characterId: number; status: string }>;
    expect(list.filter((item) => item.status === 'REGISTERED')).toHaveLength(1);
    expect(list.find((item) => item.status === 'REGISTERED')?.characterId).toBe(102);
  });

  it('选角意愿：数量/归属校验与未登录拦截', async () => {
    // DTO 层数量校验直接 400，业务层归属/窗口校验 422
    await http()
      .post(`/api/mini/orders/${orderId}/character-intents`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ characterIds: ['101', '102', '103', '104'] })
      .expect(400);
    await http()
      .post(`/api/mini/orders/${orderId}/character-intents`)
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ characterIds: ['999999'] })
      .expect(422);
    await http().post(`/api/mini/orders/${orderId}/character-intents`).send({ characterIds: ['101'] }).expect(401);
  });
});
