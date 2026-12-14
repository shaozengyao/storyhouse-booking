import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

describe('App (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/health 返回统一响应与数据库跳过状态', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);

    expect(response.body.code).toBe(0);
    expect(response.body.message).toBe('ok');
    expect(response.body.data.status).toBe('ok');
    expect(response.body.data.db.status).toBe('skipped');
    expect(response.body.traceId).toBeTruthy();
    expect(response.headers['x-trace-id']).toBe(response.body.traceId);
  });

  it('POST /api/auth/login 验证码错误时返回 40100', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '000000' })
      .expect(401);

    expect(response.body.code).toBe(40100);
    expect(response.body.data).toBeNull();
  });

  it('POST /api/auth/login 成功后可用 Token 访问 /api/auth/me', async () => {
    const loginResponse = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone: '13800000000', code: '123456' })
      .expect(200);

    const { accessToken, user } = loginResponse.body.data;
    expect(accessToken).toBeTruthy();
    expect(user.phone).toBe('13800000000');

    const meResponse = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(meResponse.body.data.userId).toBe(user.userId);
  });

  it('GET /api/auth/me 未登录时返回 40100', async () => {
    const response = await request(app.getHttpServer()).get('/api/auth/me').expect(401);

    expect(response.body.code).toBe(40100);
  });
});
