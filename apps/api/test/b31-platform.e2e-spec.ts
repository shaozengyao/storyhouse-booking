import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from 'bcryptjs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * B3-1a 平台运营地基 e2e：
 * 登录成功/失败/停用、scope 双向 403、权限码不足 403、平台跨店、审计 actor 约定。
 * 前置：MySQL 已执行 schema / db-v2 迁移与 seed（含 ops_role / sys_permission）。
 */
describe('B3-1a 平台运营身份、权限与审计 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;

  const suffix = String(Date.now()).slice(-6);
  const adminPhone = `1370000${suffix.slice(-4)}`;
  const financePhone = `1370001${suffix.slice(-4)}`;
  const disabledPhone = `1370002${suffix.slice(-4)}`;
  const revokedPhone = `1370003${suffix.slice(-4)}`;
  const password = 'ops-pass-123';
  const createdOpsUserIds: number[] = [];

  let adminToken = '';
  let financeToken = '';
  let staffToken = '';
  let revokedToken = '';
  let adminId = 0;
  let financeId = 0;
  let revokedId = 0;
  let staffAccountId = 0;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    // 角色与权限码由 seed 提供；这里只保证测试所需映射存在/不存在
    await adminExecute(
      `INSERT IGNORE INTO sys_permission (code, name, module, sort_no)
       VALUES ('ops.shop.read','门店只读查看','ops_shop',345)`,
    );
    await adminExecute(
      `INSERT IGNORE INTO ops_role (code, name, status) VALUES
         ('PLATFORM_ADMIN','平台超管','ACTIVE'), ('PLATFORM_FINANCE','平台财务','ACTIVE')`,
    );
    await adminExecute(
      `INSERT IGNORE INTO ops_role_permission (role_code, permission_code, access_level)
       VALUES ('PLATFORM_ADMIN','ops.tenant.read','WRITE'),
              ('PLATFORM_ADMIN','ops.shop.read','READ'),
              ('PLATFORM_FINANCE','ops.shop.read','READ')`,
    );
    await adminExecute(
      `DELETE FROM ops_role_permission
        WHERE role_code = 'PLATFORM_FINANCE'
          AND permission_code IN ('ops.tenant.read','ops.theme.review')`,
    );

    const passwordHash = await hash(password, 4);
    adminId = await createOpsUser(adminPhone, '平台超管测试', 'PLATFORM_ADMIN', passwordHash);
    financeId = await createOpsUser(financePhone, '平台财务测试', 'PLATFORM_FINANCE', passwordHash);
    await createOpsUser(disabledPhone, '停用账号测试', 'PLATFORM_ADMIN', passwordHash, 'DISABLED');
    revokedId = await createOpsUser(revokedPhone, '停用令牌测试', 'PLATFORM_ADMIN', passwordHash);

    const revokedLogin = await http()
      .post('/api/ops/auth/login')
      .send({ phone: revokedPhone, password })
      .expect(200);
    revokedToken = revokedLogin.body.data.accessToken;

    const staff = await http()
      .post('/api/auth/login')
      .send({ phone: '13800000005', code: '123456' })
      .expect(200);
    staffToken = staff.body.data.accessToken;

    const staffRow = await db.queryOne<{ id: number }>(
      `SELECT id FROM user_account WHERE phone = '13800000005' LIMIT 1`,
    );
    staffAccountId = Number(staffRow?.id ?? 0);
  }, 60000);

  afterAll(async () => {
    if (createdOpsUserIds.length) {
      const placeholders = createdOpsUserIds.map(() => '?').join(',');
      await adminExecute(
        `DELETE FROM audit_log
          WHERE action LIKE 'OPS_%'
            AND (object_id IN (${placeholders}) OR actor_id IN (${placeholders}))`,
        [...createdOpsUserIds, ...createdOpsUserIds],
      );
      await adminExecute(`DELETE FROM ops_user WHERE id IN (${placeholders})`, createdOpsUserIds);
    }
    await app.close();
  });

  async function createOpsUser(
    phone: string,
    name: string,
    roleCode: string,
    passwordHash: string,
    status = 'ACTIVE',
  ): Promise<number> {
    const result = await adminExecute(
      `INSERT INTO ops_user (phone, name, password_hash, role_code, status, password_changed_at)
       VALUES (?, ?, ?, ?, ?, NOW())`,
      [phone, name, passwordHash, roleCode, status],
    );
    const id = Number((result as { insertId?: number }).insertId);
    createdOpsUserIds.push(id);
    return id;
  }

  it('登录成功：8h platform 令牌，载荷含 opsUserId/roleCode/permissions', async () => {
    const response = await http()
      .post('/api/ops/auth/login')
      .send({ phone: adminPhone, password })
      .expect(200);

    expect(response.body.code).toBe(0);
    expect(response.body.data.expiresIn).toBe(28800);
    expect(response.body.data.user.platformRole).toBe('PLATFORM_ADMIN');
    expect(response.body.data.user.permissions).toContain('ops.tenant.read');
    adminToken = response.body.data.accessToken;

    const payload = JSON.parse(
      Buffer.from(adminToken.split('.')[1], 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    expect(payload.scope).toBe('platform');
    expect(payload.opsUserId).toBe(String(adminId));
    expect(payload.platformRole).toBe('PLATFORM_ADMIN');
    expect(payload.roleCode).toBe('PLATFORM_ADMIN');
    expect(Array.isArray(payload.permissions)).toBe(true);
    expect(payload.shopIds).toEqual([]);
    expect(Number(payload.exp)).toBeGreaterThan(Number(payload.iat));
  });

  it('GET /api/ops/auth/me 与 /api/ops/me 返回平台身份，停用账号立即 401', async () => {
    await http()
      .get('/api/ops/auth/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
      .expect((res) => {
        expect(res.body.data.opsUserId).toBe(String(adminId));
        expect(res.body.data.platformRole).toBe('PLATFORM_ADMIN');
      });

    await http()
      .get('/api/ops/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
      .expect((res) => {
        expect(res.body.data.opsUserId).toBe(String(adminId));
      });

    await http()
      .post('/api/ops/auth/login')
      .send({ phone: disabledPhone, password })
      .expect(401)
      .expect((res) => {
        expect(res.body.code).toBe(40100);
      });
  });

  it('P1-01：登录后停用账号，旧令牌访问 /api/ops/** 立即 401', async () => {
    await http()
      .get('/api/ops/me')
      .set('Authorization', `Bearer ${revokedToken}`)
      .expect(200);

    await adminExecute(`UPDATE ops_user SET status = 'DISABLED' WHERE id = ?`, [revokedId]);

    await http()
      .get('/api/ops/me')
      .set('Authorization', `Bearer ${revokedToken}`)
      .expect(401)
      .expect((res) => expect(res.body.code).toBe(40100));

    await http()
      .get('/api/ops/tenants')
      .set('Authorization', `Bearer ${revokedToken}`)
      .expect(401)
      .expect((res) => expect(res.body.code).toBe(40100));
  });

  it('登录失败：密码错误与账号不存在都返回同一 40100', async () => {
    await http()
      .post('/api/ops/auth/login')
      .send({ phone: adminPhone, password: 'wrong-pass-123' })
      .expect(401)
      .expect((res) => expect(res.body.code).toBe(40100));

    await http()
      .post('/api/ops/auth/login')
      .send({ phone: '13799999999', password })
      .expect(401)
      .expect((res) => expect(res.body.code).toBe(40100));
  });

  it('scope 双向 403：平台令牌不能进门店接口，员工令牌不能进平台接口', async () => {
    await http()
      .get('/api/store/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);

    await http()
      .get('/api/ops/auth/me')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);
  });

  it('P2-02：REGIONAL_OPS 过渡期只读，POST take-down 一律 403', async () => {
    await http()
      .get('/api/ops/shops')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    await http()
      .post('/api/ops/themes/1/take-down')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ reason: '过渡期越权测试' })
      .expect(403);
  });

  it('权限码不足 403：平台财务无 ops.tenant.read', async () => {
    const login = await http()
      .post('/api/ops/auth/login')
      .send({ phone: financePhone, password })
      .expect(200);
    financeToken = login.body.data.accessToken;
    expect(login.body.data.user.permissions).not.toContain('ops.tenant.read');
    expect(login.body.data.user.permissions).not.toContain('ops.theme.review');
    expect(login.body.data.user.permissions).toContain('ops.shop.read');

    await http()
      .get('/api/ops/tenants')
      .set('Authorization', `Bearer ${financeToken}`)
      .expect(403);

    // P2-04：门店只读使用独立权限码，财务有 ops.shop.read 即可查看
    await http()
      .get('/api/ops/shops')
      .set('Authorization', `Bearer ${financeToken}`)
      .expect(200);

    await http()
      .get('/api/ops/tenants')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
      .expect((res) => {
        expect(Array.isArray(res.body.data.list)).toBe(true);
      });
  });

  it('平台跨店只读：/ops/shops 返回所有门店，不受 shopIds 限制', async () => {
    await http()
      .get('/api/ops/shops')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
      .expect((res) => {
        expect(Array.isArray(res.body.data.list)).toBe(true);
      });
  });

  it('退出登录返回 204（无状态）', async () => {
    await http()
      .post('/api/ops/auth/logout')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(204);
  });

  it('审计：登录成功/失败/越权均落 audit_log，actor 约定 operator_type=OPS_USER', async () => {
    await wait(80);

    const rows = await db.query<{
      action: string;
      actorId: number | null;
      actorRole: string | null;
      appSource: string;
      afterData: unknown;
    }>(
      `SELECT action, actor_id AS actorId, actor_role AS actorRole,
              app_source AS appSource, after_data AS afterData
         FROM audit_log
        WHERE object_type IN ('ops.account','ops.auth')
          AND (actor_id IN (?, ?) OR object_id IN (?, ?))
        ORDER BY id DESC
        LIMIT 20`,
      [adminId, financeId, adminId, financeId],
    );

    const actions = rows.map((row) => row.action);
    expect(actions).toContain('OPS_LOGIN_SUCCESS');
    expect(actions).toContain('OPS_LOGIN_FAILED');
    expect(actions).toContain('OPS_SCOPE_DENIED');
    expect(actions).toContain('OPS_PERMISSION_DENIED');

    const success = rows.find(
      (row) => row.action === 'OPS_LOGIN_SUCCESS' && Number(row.actorId) === adminId,
    );
    expect(Number(success?.actorId)).toBe(adminId);
    expect(success?.actorRole).toBe('PLATFORM_ADMIN');
    expect(success?.appSource).toBe('OPS');
    const parsed =
      typeof success?.afterData === 'string' ? JSON.parse(success.afterData) : success?.afterData;
    expect(parsed).toMatchObject({ operator_type: 'OPS_USER', operator_id: adminId });

    // P2-03：门店令牌越权不能记成 OPS_USER
    const staffRows = await db.query<{ afterData: unknown }>(
      `SELECT after_data AS afterData
         FROM audit_log
        WHERE action = 'OPS_SCOPE_DENIED' AND actor_id = ?
        ORDER BY id DESC
        LIMIT 1`,
      [staffAccountId],
    );
    expect(staffRows.length).toBe(1);
    const staffParsed =
      typeof staffRows[0].afterData === 'string'
        ? JSON.parse(staffRows[0].afterData)
        : staffRows[0].afterData;
    expect(staffParsed).toMatchObject({
      operator_type: 'STAFF',
      operator_id: staffAccountId,
    });

    // P1-01：停用后旧令牌请求写 OPS_TOKEN_REVOKED
    const revokedRows = await db.query<{ action: string }>(
      `SELECT action FROM audit_log
        WHERE action = 'OPS_TOKEN_REVOKED' AND object_id = ?
        LIMIT 1`,
      [revokedId],
    );
    expect(revokedRows.length).toBe(1);
  });

  it('sh_app 最小授权：平台相关表无 1142', async () => {
    if (process.env.DB_USERNAME !== 'sh_app') {
      // 本地/CI 若用 owner 账号跑 e2e，无法代表应用账号权限
      return;
    }

    // 实际访问（不是只看 information_schema），确保没有 1142
    await expect(db.query('SELECT id FROM ops_user LIMIT 1')).resolves.toBeDefined();
    await expect(db.query('SELECT code FROM ops_role LIMIT 1')).resolves.toBeDefined();
    await expect(db.query('SELECT role_code FROM ops_role_permission LIMIT 1')).resolves.toBeDefined();
    await expect(db.query('SELECT id FROM shop_inspection LIMIT 1')).resolves.toBeDefined();
    await expect(db.query('SELECT id FROM shop_inspection_item LIMIT 1')).resolves.toBeDefined();
    await expect(db.query('SELECT id FROM promo_banner LIMIT 1')).resolves.toBeDefined();
    await expect(
      db.execute('UPDATE ops_user SET last_login_at = last_login_at WHERE id = ?', [adminId]),
    ).resolves.toBeDefined();

    const grants = await db.query<{ tableName: string; privilegeType: string }>(
      `SELECT table_name AS tableName, privilege_type AS privilegeType
         FROM information_schema.table_privileges
        WHERE table_schema = DATABASE()
          AND table_name IN ('ops_user','ops_role','ops_role_permission',
                             'shop_inspection','shop_inspection_item','promo_banner')`,
    );
    const pairs = new Set(grants.map((row) => `${row.tableName}:${row.privilegeType}`));
    for (const required of [
      'ops_user:SELECT',
      'ops_user:UPDATE',
      'ops_role:SELECT',
      'ops_role_permission:SELECT',
      'shop_inspection:SELECT',
      'shop_inspection:INSERT',
      'shop_inspection_item:SELECT',
      'shop_inspection_item:INSERT',
      'promo_banner:SELECT',
      'promo_banner:INSERT',
      'promo_banner:UPDATE',
    ]) {
      expect(pairs.has(required)).toBe(true);
    }
    expect([...pairs].some((pair) => pair.endsWith(':DELETE'))).toBe(false);
  });
});

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
