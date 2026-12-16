import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import type { DatabaseService } from '../../database/database.service';
import { AuditService } from '../audit/audit.service';
import { PlatformScopeGuard } from './platform-scope.guard';

function contextFor(
  user: AuthUser | undefined,
  path: string,
  method = 'GET',
): ExecutionContext {
  const request = { user, path, method, headers: {}, ip: '10.0.0.9' };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

function platformUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    userId: '7',
    name: '平台管理员',
    phone: '13700000000',
    roles: ['PLATFORM_ADMIN' as never],
    shopIds: [],
    scope: 'platform',
    opsUserId: '7',
    platformRole: 'PLATFORM_ADMIN',
    permissions: ['ops.tenant.read'],
    ...overrides,
  };
}

function staffUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    userId: '5',
    name: '区域运营',
    phone: '13800000005',
    roles: ['REGIONAL_OPS' as never],
    shopIds: ['1'],
    scope: 'staff',
    staffId: '3',
    ...overrides,
  };
}

function dbWithStatus(status: string | null): DatabaseService {
  return {
    queryOne: jest.fn().mockResolvedValue(status ? { status } : null),
  } as unknown as DatabaseService;
}

describe('PlatformScopeGuard（身份域双向隔离）', () => {
  let audit: { write: jest.Mock };

  beforeEach(() => {
    audit = { write: jest.fn().mockResolvedValue(undefined) };
  });

  it('平台令牌只能访问 /api/ops/**', async () => {
    const guard = new PlatformScopeGuard(audit as unknown as AuditService, dbWithStatus('ACTIVE'));

    await expect(guard.canActivate(contextFor(platformUser(), '/api/ops/me'))).resolves.toBe(true);
    await expect(guard.canActivate(contextFor(platformUser(), '/api/ops/tenants'))).resolves.toBe(
      true,
    );

    await expect(
      guard.canActivate(contextFor(platformUser(), '/api/store/orders')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.canActivate(contextFor(platformUser(), '/api/mini/themes')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.canActivate(contextFor(platformUser(), '/api/staff/tasks')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('门店/员工令牌不能访问平台接口（过渡期只保留 GET 只读面）', async () => {
    const guard = new PlatformScopeGuard(audit as unknown as AuditService, dbWithStatus('ACTIVE'));

    await expect(
      guard.canActivate(contextFor(staffUser(), '/api/ops/me')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.canActivate(contextFor(staffUser(), '/api/ops/auth/me')),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      guard.canActivate(contextFor(staffUser(), '/api/ops/themes/reviews')),
    ).resolves.toBe(true);
    await expect(guard.canActivate(contextFor(staffUser(), '/api/ops/shops'))).resolves.toBe(true);
    await expect(guard.canActivate(contextFor(staffUser(), '/api/store/orders'))).resolves.toBe(
      true,
    );
  });

  it('P2-02：REGIONAL_OPS 过渡期写操作一律 403', async () => {
    const guard = new PlatformScopeGuard(audit as unknown as AuditService, dbWithStatus('ACTIVE'));

    await expect(
      guard.canActivate(
        contextFor(staffUser(), '/api/ops/themes/1/take-down', 'POST'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.canActivate(
        contextFor(staffUser(), '/api/ops/themes/reviews/1/decide', 'POST'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('P1-01：平台账号停用后，旧令牌请求立即 401', async () => {
    const guard = new PlatformScopeGuard(
      audit as unknown as AuditService,
      dbWithStatus('DISABLED'),
    );

    await expect(
      guard.canActivate(contextFor(platformUser(), '/api/ops/me')),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'OPS_TOKEN_REVOKED',
        objectId: 7,
        after: expect.objectContaining({
          operator_type: 'OPS_USER',
          operator_id: 7,
          result: 'REVOKED',
        }),
      }),
    );
  });

  it('P2-03：门店令牌越权审计记 STAFF，玩家记 USER_ACCOUNT', async () => {
    const guard = new PlatformScopeGuard(audit as unknown as AuditService, dbWithStatus('ACTIVE'));

    await expect(
      guard.canActivate(contextFor(staffUser(), '/api/ops/me')),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'OPS_SCOPE_DENIED',
        objectId: 5,
        after: expect.objectContaining({
          operator_type: 'STAFF',
          operator_id: 5,
          scope: 'staff',
        }),
      }),
    );

    audit.write.mockClear();
    const player: AuthUser = {
      userId: '12',
      name: '玩家',
      phone: '13900000000',
      roles: ['PLAYER' as never],
      shopIds: [],
      scope: 'player',
      wxUserId: '3',
    };
    await expect(
      guard.canActivate(contextFor(player, '/api/ops/me')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        after: expect.objectContaining({ operator_type: 'USER_ACCOUNT', operator_id: 12 }),
      }),
    );
  });

  it('无令牌请求由 JwtAuthGuard 处理，本守卫放行', async () => {
    const guard = new PlatformScopeGuard(audit as unknown as AuditService, dbWithStatus('ACTIVE'));
    await expect(guard.canActivate(contextFor(undefined, '/api/ops/me'))).resolves.toBe(true);
  });
});
