import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';

/**
 * B3-3c 灰度只读模式（AC-B33-09 / 08 白名单审计）：
 * - 低版本玩家端：浏览/查订单放行，下单/支付/核销 403 + 40302 并给原因；
 * - 员工分包：同策略但无只读降级，403 + 40301；
 * - 白名单只认内部账号（在职员工档案），每次使用写 CLIENT_VERSION_WHITELIST 审计。
 *
 * 本用例用内存替身代替 DatabaseService，不依赖 MySQL；
 * MINI_* 只在本套件内生效，afterAll 原样还原，避免污染后续套件。
 */
const GATE_ENV: Record<string, string> = {
  DB_ENABLED: 'false',
  MINI_MIN_SUPPORTED_VERSION: '9.9.9',
  MINI_READONLY_MODE: 'true',
  MINI_VERSION_WHITELIST: '13900000001',
};

const JWT_SECRET = process.env.JWT_SECRET ?? 'test-only-storyhouse-jwt-secret-0123456789';

function sign(payload: Record<string, unknown>): string {
  return new JwtService({ secret: JWT_SECRET }).sign(payload);
}

const whitelistedToken = sign({
  sub: '1',
  name: '内部测试账号',
  phone: '13900000001',
  roles: ['PLAYER'],
  shopIds: ['1'],
  scope: 'player',
  wxUserId: '1',
});

const playerToken = sign({
  sub: '9',
  name: '普通玩家',
  phone: '13800000009',
  roles: ['PLAYER'],
  shopIds: ['1'],
  scope: 'player',
  wxUserId: '9',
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

const fakeDb = {
  queryOne: jest.fn(async (sql: string, params: unknown[]) =>
    sql.includes('FROM staff') && params[0] === '13900000001' ? { id: 8 } : null,
  ),
  query: jest.fn(async () => {
    throw new Error('e2e 不连接数据库');
  }),
  execute: jest.fn(async () => ({ affectedRows: 1 })),
};

function whitelistAudits(): unknown[][] {
  return (fakeDb.execute as jest.Mock).mock.calls.filter(
    (call) => typeof call[0] === 'string' && call[0].includes('INSERT INTO audit_log'),
  );
}

function hasWhitelistAudit(): boolean {
  return whitelistAudits().some((call) =>
    Array.isArray(call[1]) ? (call[1] as unknown[]).includes('CLIENT_VERSION_WHITELIST') : false,
  );
}

describe('B3-3c 灰度只读模式与白名单审计', () => {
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
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue(fakeDb)
      .compile();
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

  it('版本探测：低版本玩家端进入只读，白名单内部账号放行并写审计', async () => {
    const readOnly = await request(app.getHttpServer())
      .get('/api/mini/client-config')
      .set('x-client-platform', 'mini')
      .set('x-client-version', '1.2.9')
      .expect(200);
    expect(readOnly.body.data).toMatchObject({
      blocked: false,
      readOnly: true,
      whitelisted: false,
    });
    expect(readOnly.body.data.readOnlyReason).toContain('灰度只读');

    const internal = await request(app.getHttpServer())
      .get('/api/mini/client-config')
      .set('Authorization', `Bearer ${whitelistedToken}`)
      .set('x-client-platform', 'mini')
      .set('x-client-version', '1.2.9')
      .expect(200);
    expect(internal.body.data).toMatchObject({
      blocked: false,
      readOnly: false,
      whitelisted: true,
    });
    expect(hasWhitelistAudit()).toBe(true);
  });

  it('只读模式：浏览/查订单不被门禁拦截', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/mini/favorites')
      .set('Authorization', `Bearer ${playerToken}`)
      .set('x-client-platform', 'mini')
      .set('x-client-version', '1.2.9');
    expect(res.status).not.toBe(403);
  });

  it.each([
    ['/api/orders', 'POST'],
    ['/api/payments/prepay', 'POST'],
    ['/api/orders/1/checkin', 'POST'],
  ])('只读模式：%s 被明确拦截并给原因（40302）', async (path) => {
    const res = await request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${playerToken}`)
      .set('x-client-platform', 'mini')
      .set('x-client-version', '1.2.9')
      .send({})
      .expect(403);

    expect(res.body.code).toBe(40302);
    expect(res.body.message).toContain('灰度只读模式');
    expect(res.body.message).toContain('下单/支付/核销');
  });

  it('员工分包：只读开关下依然直接拦截（无降级）', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/staff/tasks')
      .set('Authorization', `Bearer ${staffToken}`)
      .set('x-client-platform', 'staff')
      .set('x-client-version', '1.2.9')
      .expect(403);

    expect(res.body.code).toBe(40301);
  });

  it('白名单每次使用写审计：绕过只读写入也留痕', async () => {
    const before = whitelistAudits().length;
    const res = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${whitelistedToken}`)
      .set('x-client-platform', 'mini')
      .set('x-client-version', '1.2.9')
      .send({});

    expect(res.status).not.toBe(403);
    expect(whitelistAudits().length).toBeGreaterThan(before);
  });
});
