import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createServer, type Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * B3-4b AI 试装链路加固 e2e（mock + 假网关，不依赖真实供应商）：
 * - 网关超时：AI_TIMEOUT_MS 真正生效并落 FAILED/TIMEOUT；
 * - 网关失败：mock 注入失败落 FAILED，成功率可计算；
 * - 月度预算熔断：AI_MONTHLY_BUDGET_CNY 命中后拒绝生成；
 * - 限流：materials/compliance-check 补齐后第 N+1 次返回 429。
 */
describe('B3-4b AI 试装链路加固 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let staffToken = '';
  let frontToken = '';
  let playerToken = '';
  const originalEnv = { ...process.env };

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    const staff = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);
    staffToken = staff.body.data.accessToken;

    const front = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000002', code: '123456' })
      .expect(200);
    frontToken = front.body.data.accessToken;

    const player = await http()
      .post('/api/auth/login')
      .send({ phone: '13900000001', code: '123456', accountType: 'PLAYER' })
      .expect(200);
    playerToken = player.body.data.accessToken;
  }, 60000);

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  afterAll(async () => {
    await app?.close();
  });

  it('mock 注入失败落 FAILED，成功/失败同表可算成功率', async () => {
    process.env.AI_PROVIDER = 'mock';
    process.env.AI_IMAGE_PROVIDER = 'mock';
    process.env.AI_MOCK_DELAY_MS = '0';
    process.env.AI_MOCK_FAIL_RATE = '1';

    const failed = await http()
      .post('/api/ai/tryon-tasks')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ themeId: '1', role: '沈砚', style: '电影感' })
      .expect(503);
    expect(failed.body.code).toBe(50300);

    const row = await db.queryOne<{
      status: string;
      degradeReason: string | null;
      errorCode: string | null;
    }>(
      `SELECT status, degrade_reason AS degradeReason, error_code AS errorCode
         FROM ai_request_log
        WHERE capability = 'AI-01' AND status = 'FAILED'
        ORDER BY id DESC LIMIT 1`,
    );
    expect(row?.status).toBe('FAILED');
    expect(row?.degradeReason).toBe('MODEL_ERROR');
    expect(row?.errorCode).toBe('50300');

    process.env.AI_MOCK_FAIL_RATE = '0';
    await http()
      .post('/api/ai/tryon-tasks')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ themeId: '1', role: '沈砚', style: '电影感' })
      .expect(201);

    const stats = await db.queryOne<{ total: number; succeeded: number }>(
      `SELECT COUNT(*) AS total,
              SUM(status = 'SUCCEEDED') AS succeeded
         FROM ai_request_log
        WHERE capability = 'AI-01' AND shop_id = 1`,
    );
    expect(Number(stats?.total)).toBeGreaterThanOrEqual(2);
    expect(Number(stats?.succeeded)).toBeGreaterThanOrEqual(1);
  });

  it('AI_TIMEOUT_MS 生效：假网关挂起时超时降级并记录 TIMEOUT', async () => {
    const gateway: Server = createServer(() => {
      // 故意不返回，模拟供应商挂起
    });
    await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
    const address = gateway.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    process.env.AI_PROVIDER = 'openai-compatible';
    process.env.AI_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.AI_API_KEY = 'test-only-key';
    process.env.AI_TIMEOUT_MS = '200';

    try {
      const startedAt = Date.now();
      const failed = await http()
        .post('/api/ai/compliance-check')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ themeId: '1', text: '雾港夜航，失踪的货船' })
        .expect(503);
      expect(failed.body.code).toBe(50300);
      expect(Date.now() - startedAt).toBeLessThan(5000);

      const row = await db.queryOne<{ degradeReason: string | null; errorCode: string | null }>(
        `SELECT degrade_reason AS degradeReason, error_code AS errorCode
           FROM ai_request_log
          WHERE capability = 'AI-08' AND status = 'FAILED'
          ORDER BY id DESC LIMIT 1`,
      );
      expect(row?.degradeReason).toBe('TIMEOUT');
      expect(row?.errorCode).toBe('50300');
    } finally {
      await new Promise<void>((resolve) => gateway.close(() => resolve()));
    }
  });

  it('月度预算命中后熔断，不再生成', async () => {
    const requestId = `e2e_budget_${Date.now()}`;
    await adminExecute(
      `INSERT INTO ai_request_log (request_id, capability, shop_id, status, cost_fen, created_at)
       VALUES (?, 'AI-01', 1, 'SUCCEEDED', 100, NOW())`,
      [requestId],
    );
    process.env.AI_PROVIDER = 'mock';
    process.env.AI_IMAGE_PROVIDER = 'mock';
    process.env.AI_MOCK_DELAY_MS = '0';
    process.env.AI_MONTHLY_BUDGET_CNY = '1';

    try {
      const failed = await http()
        .post('/api/ai/tryon-tasks')
        .set('Authorization', `Bearer ${playerToken}`)
        .send({ themeId: '1', role: '沈砚' })
        .expect(503);
      expect(failed.body.code).toBe(50300);
      expect(String(failed.body.message)).toContain('预算');
    } finally {
      await adminExecute('DELETE FROM ai_request_log WHERE request_id = ?', [requestId]);
    }
  });

  it('materials/compliance-check 补齐限流，超限返回 429', async () => {
    process.env.AI_PROVIDER = 'mock';
    process.env.AI_MOCK_DELAY_MS = '0';
    process.env.AI_MOCK_FAIL_RATE = '0';
    process.env.AI_MONTHLY_BUDGET_CNY = '200';

    for (let index = 0; index < 6; index += 1) {
      await http()
        .post('/api/ai/materials')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ themeId: '1', players: 6, durationMin: 120 })
        .expect(201);
    }
    const limited = await http()
      .post('/api/ai/materials')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ themeId: '1', players: 6, durationMin: 120 })
      .expect(429);
    expect(limited.body.code).toBe(42900);

    // compliance-check 同样补齐限流：换前台账号独立计数
    for (let index = 0; index < 6; index += 1) {
      await http()
        .post('/api/ai/compliance-check')
        .set('Authorization', `Bearer ${frontToken}`)
        .send({ themeId: '1', text: '雾港夜航，失踪的货船' })
        .expect(201);
    }
    const complianceLimited = await http()
      .post('/api/ai/compliance-check')
      .set('Authorization', `Bearer ${frontToken}`)
      .send({ themeId: '1', text: '雾港夜航，失踪的货船' })
      .expect(429);
    expect(complianceLimited.body.code).toBe(42900);
  });
});
