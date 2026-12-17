import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.setup';

/**
 * B3-3c 版本门禁（未开灰度只读）：
 * - 小程序/员工分包低版本 → 403 + 40301，给升级指引；
 * - 版本探测端点可达，登录豁免；
 * - 门店/平台路径不参与门禁。
 *
 * 本用例不依赖 MySQL：启动前置 DB_ENABLED=false，只验证门禁在守卫层的行为。
 * MINI_* 只在本套件内生效，afterAll 原样还原，避免污染后续套件。
 */
const GATE_ENV: Record<string, string> = {
  DB_ENABLED: 'false',
  MINI_MIN_SUPPORTED_VERSION: '9.9.9',
  MINI_READONLY_MODE: 'false',
  MINI_VERSION_WHITELIST: '',
};

const JWT_SECRET = process.env.JWT_SECRET ?? 'test-only-storyhouse-jwt-secret-0123456789';

function sign(payload: Record<string, unknown>): string {
  return new JwtService({ secret: JWT_SECRET }).sign(payload);
}

const playerToken = sign({
  sub: '1',
  name: '玩家',
  phone: '13900000001',
  roles: ['PLAYER'],
  shopIds: ['1'],
  scope: 'player',
  wxUserId: '1',
});

const staffToken = sign({
  sub: '2',
  name: '员工',
  phone: '13900000002',
  roles: ['DM'],
  shopIds: ['1'],
  scope: 'staff',
  staffId: '2',
  staffShopId: '1',
});

/** 门店端旧令牌（无 scope）：复用 /api/orders 等历史路径，不应被小程序门禁误伤 */
const storeToken = sign({
  sub: '3',
  name: '店长',
  phone: '13900000003',
  roles: ['SHOP_MANAGER'],
  shopIds: ['1'],
});

describe('B3-3c 客户端版本门禁（强制更新）', () => {
  let app: INestApplication;
  const previousEnv: Record<string, string | undefined> = {
    DB_ENABLED: process.env.DB_ENABLED,
    MINI_MIN_SUPPORTED_VERSION: process.env.MINI_MIN_SUPPORTED_VERSION,
    MINI_READONLY_MODE: process.env.MINI_READONLY_MODE,
    MINI_VERSION_WHITELIST: process.env.MINI_VERSION_WHITELIST,
  };

  beforeAll(async () => {
    // env 必须在 AppModule 初始化（ConfigModule 读取）前写入
    Object.assign(process.env, GATE_ENV);
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('版本探测端点：低版本返回强制更新与升级指引', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/mini/client-config')
      .set('x-client-platform', 'mini')
      .set('x-client-version', '1.2.9')
      .expect(200);

    expect(res.body.code).toBe(0);
    expect(res.body.data).toMatchObject({
      platform: 'mini',
      clientVersion: '1.2.9',
      minSupportedVersion: '9.9.9',
      gateEnabled: true,
      blocked: true,
      readOnly: false,
      whitelisted: false,
    });
    expect(res.body.data.upgrade.steps.length).toBeGreaterThan(0);
  });

  it('版本达标：探测返回放行', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/mini/client-config')
      .set('x-client-platform', 'mini')
      .set('x-client-version', '9.9.9')
      .expect(200);

    expect(res.body.data).toMatchObject({ blocked: false, readOnly: false });
  });

  it('玩家端低版本：浏览与下单都在守卫层被拦截（40301）', async () => {
    const read = await request(app.getHttpServer())
      .get('/api/mini/favorites')
      .set('Authorization', `Bearer ${playerToken}`)
      .set('x-client-platform', 'mini')
      .set('x-client-version', '1.2.9')
      .expect(403);
    expect(read.body.code).toBe(40301);

    const write = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${playerToken}`)
      .set('x-client-platform', 'mini')
      .set('x-client-version', '1.2.9')
      .send({})
      .expect(403);
    expect(write.body.code).toBe(40301);
    expect(write.body.message).toContain('最低支持版本');
    expect(write.body.message).toContain('退出小程序后重新进入');
    expect(write.body.data).toMatchObject({ minSupportedVersion: '9.9.9' });
  });

  it('员工分包低版本：即使只读开关关闭也没有降级，直接拦截', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/staff/tasks')
      .set('Authorization', `Bearer ${staffToken}`)
      .set('x-client-platform', 'staff')
      .set('x-client-version', '1.2.9')
      .expect(403);

    expect(res.body.code).toBe(40301);
  });

  it('登录豁免：低版本仍可登录（用于识别白名单内部账号）', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/mini/auth/login')
      .set('x-client-platform', 'mini')
      .set('x-client-version', '1.2.9')
      .send({ code: 'demo' });

    expect(res.status).not.toBe(403);
  });

  it('门店端旧令牌复用 /api/orders 时不参与门禁', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/orders')
      .set('Authorization', `Bearer ${storeToken}`)
      .set('x-client-version', '1.2.9');
    expect(res.status).not.toBe(403);
  });

  it('支付回调（服务端到服务端）豁免门禁，缺签名仍 401', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/payments/callback')
      .send({ outTradeNo: 'x', amount: 1, success: true });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe(40100);
  });

  it('门店/平台路径不参与门禁', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(res.body.code).toBe(0);
  });
});
