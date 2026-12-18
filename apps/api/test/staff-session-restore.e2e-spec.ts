import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { adminExecute } from './support/admin-db';

/**
 * 员工会话静默恢复（P1）：已绑定员工在新会话/本地令牌丢失后，
 * 用玩家身份换回员工令牌，保证能直接进入工作台；响应仍不含玩家 PII。
 */
const STAFF_ID = 1;
const STAFF_PHONE = '13800000003';
const FORBIDDEN_KEYS = [
  'customerName',
  'playerName',
  'customerPhone',
  'playerPhone',
  'openid',
  'wxOpenId',
  'faceImage',
  'faceUrl',
  'idCard',
];

describe('员工会话静默恢复 (e2e)', () => {
  let app: INestApplication;
  let playerToken = '';
  let previousStaffFlag: string | undefined;

  async function resetBind(): Promise<void> {
    await adminExecute('DELETE FROM staff_wechat_bind WHERE staff_id = ?', [STAFF_ID]);
  }

  function sessionRequest() {
    return request(app.getHttpServer())
      .post('/api/staff/auth/session')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({});
  }

  beforeAll(async () => {
    previousStaffFlag = process.env.V1_STAFF_NAMESPACE_ENABLED;
    process.env.V1_STAFF_NAMESPACE_ENABLED = 'true';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    await resetBind();
    playerToken = (
      await request(app.getHttpServer())
        .post('/api/mini/auth/login')
        .send({ code: 'demo' })
        .expect(201)
    ).body.data.token;
  });

  afterAll(async () => {
    await resetBind();
    if (app) {
      await app.close();
    }
    if (previousStaffFlag === undefined) {
      delete process.env.V1_STAFF_NAMESPACE_ENABLED;
    } else {
      process.env.V1_STAFF_NAMESPACE_ENABLED = previousStaffFlag;
    }
  });

  it('SR-01 未绑定微信：静默换取返回 401，不签发员工令牌', async () => {
    const response = await sessionRequest().expect(401);

    expect(response.body.code).toBe(40100);
    expect(response.body.message).toContain('未绑定');
    expect(JSON.stringify(response.body)).not.toContain('accessToken');
  });

  it('SR-02 已绑定微信：无员工令牌也能换回，且响应不含玩家 PII', async () => {
    await request(app.getHttpServer())
      .post('/api/staff/auth/bind')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ scene: 'bind:1', phone: STAFF_PHONE, smsCode: '123456' })
      .expect(200);

    const response = await sessionRequest().expect(200);
    const data = response.body.data;

    expect(typeof data.accessToken).toBe('string');
    expect(data.accessToken.length).toBeGreaterThan(20);
    expect(data.tokenType).toBe('Bearer');
    expect(data.expiresIn).toBeGreaterThan(0);
    expect(data.staff.phoneMasked).toMatch(/^1\d{2}\*{4}\d{4}$/);
    expect(data.staff).not.toHaveProperty('phone');
    expect(data).not.toHaveProperty('phone');
    for (const key of FORBIDDEN_KEYS) {
      expect(data).not.toHaveProperty(key);
      expect(data.staff).not.toHaveProperty(key);
    }
    // 只允许脱敏手机号出现
    expect(JSON.stringify(data)).not.toMatch(/1[3-9]\d{9}/);
  });

  it('SR-03 换回的令牌可直接进入工作台（/staff/me 与 /staff/tasks）', async () => {
    const session = await sessionRequest().expect(200);
    const staffToken = session.body.data.accessToken as string;

    const me = await request(app.getHttpServer())
      .get('/api/staff/me')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(me.body.data.staffId).toBe(String(STAFF_ID));

    const tasks = await request(app.getHttpServer())
      .get('/api/staff/tasks')
      .query({ scope: 'today' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(Array.isArray(tasks.body.data.items)).toBe(true);
  });
});
