import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash } from 'bcryptjs';
import { AuditService } from '../../common/audit/audit.service';
import { DatabaseService } from '../../database/database.service';
import { OpsAuthService, PLATFORM_TOKEN_TTL_SECONDS } from './ops-auth.service';

describe('OpsAuthService（平台运营登录）', () => {
  let service: OpsAuthService;
  let jwtService: { signAsync: jest.Mock };
  let db: { queryOne: jest.Mock; query: jest.Mock; execute: jest.Mock };
  let audit: { write: jest.Mock };
  let passwordHash: string;

  const activeRow = {
    id: 7,
    phone: '13700000000',
    name: '平台管理员',
    roleCode: 'PLATFORM_ADMIN',
    status: 'ACTIVE',
    lastLoginAt: null,
    passwordChangedAt: '2026-12-01 09:00:00',
  };

  beforeAll(async () => {
    passwordHash = await hash('ops-pass-123', 4);
  });

  beforeEach(() => {
    jwtService = { signAsync: jest.fn().mockResolvedValue('platform-token') };
    db = {
      queryOne: jest.fn(),
      query: jest.fn().mockResolvedValue([
        { permissionCode: 'ops.tenant.read', accessLevel: 'READ' },
        { permissionCode: 'ops.theme.review', accessLevel: 'WRITE' },
      ]),
      execute: jest.fn().mockResolvedValue({ affectedRows: 1, insertId: 0 }),
    };
    audit = { write: jest.fn().mockResolvedValue(undefined) };

    service = new OpsAuthService(
      jwtService as unknown as JwtService,
      db as unknown as DatabaseService,
      audit as unknown as AuditService,
    );
  });

  it('登录成功：签发 8h platform 令牌并记录登录时间与审计', async () => {
    db.queryOne.mockResolvedValue({ ...activeRow, passwordHash });

    const result = await service.login(
      { phone: '13700000000', password: 'ops-pass-123' },
      '10.0.0.8',
    );

    expect(result.accessToken).toBe('platform-token');
    expect(result.expiresIn).toBe(PLATFORM_TOKEN_TTL_SECONDS);
    expect(result.expiresIn).toBe(28800);
    expect(result.user.platformRole).toBe('PLATFORM_ADMIN');
    expect(result.user.permissions).toEqual(['ops.tenant.read', 'ops.theme.review']);

    expect(jwtService.signAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        sub: '7',
        scope: 'platform',
        opsUserId: '7',
        platformRole: 'PLATFORM_ADMIN',
        permissions: ['ops.tenant.read', 'ops.theme.review'],
        shopIds: [],
      }),
      { expiresIn: 28800 },
    );
    expect(db.execute).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE ops_user SET last_login_at'),
      [expect.any(String), 7],
    );
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'OPS_LOGIN_SUCCESS',
        objectType: 'ops.account',
        objectId: 7,
        appSource: 'OPS',
        ip: '10.0.0.8',
        after: expect.objectContaining({
          operator_type: 'OPS_USER',
          operator_id: 7,
          result: 'SUCCESS',
        }),
      }),
    );
  });

  it('密码错误：统一 401，不区分账号是否存在，并写失败审计', async () => {
    db.queryOne.mockResolvedValue({ ...activeRow, passwordHash });

    await expect(
      service.login({ phone: '13700000000', password: 'wrong-pass' }, '10.0.0.8'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'OPS_LOGIN_FAILED',
        reason: 'PASSWORD_MISMATCH',
        after: expect.objectContaining({ operator_type: 'OPS_USER', operator_id: 7 }),
      }),
    );
  });

  it('账号不存在：同样返回 401，并记录 PHONE_NOT_FOUND', async () => {
    db.queryOne.mockResolvedValue(null);

    await expect(
      service.login({ phone: '13700000009', password: 'any-pass' }, null),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'OPS_LOGIN_FAILED',
        reason: 'PHONE_NOT_FOUND',
        after: expect.objectContaining({ operator_id: 0, phone_masked: '137****0009' }),
      }),
    );
  });

  it('账号停用：返回 401 并写 OPS_LOGIN_DISABLED', async () => {
    db.queryOne.mockResolvedValue({ ...activeRow, passwordHash, status: 'DISABLED' });

    await expect(
      service.login({ phone: '13700000000', password: 'ops-pass-123' }, null),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'OPS_LOGIN_DISABLED', reason: 'ACCOUNT_DISABLED' }),
    );
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('me：以库内当前状态与权限为准', async () => {
    db.queryOne.mockResolvedValue({ ...activeRow, passwordHash });

    const profile = await service.me({
      userId: '7',
      name: '平台管理员',
      phone: '13700000000',
      roles: [],
      shopIds: [],
      scope: 'platform',
      opsUserId: '7',
    });

    expect(profile.opsUserId).toBe('7');
    expect(profile.permissions).toEqual(['ops.tenant.read', 'ops.theme.review']);
    expect(profile.passwordExpired).toBe(false);
  });

  it('me：停用后立即 401，不等令牌过期', async () => {
    db.queryOne.mockResolvedValue({ ...activeRow, passwordHash, status: 'DISABLED' });

    await expect(
      service.me({
        userId: '7',
        name: '平台管理员',
        phone: '13700000000',
        roles: [],
        shopIds: [],
        scope: 'platform',
        opsUserId: '7',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
