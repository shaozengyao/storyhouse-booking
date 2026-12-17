import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import type { DeniedAuditRequest } from '../interfaces/denied-audit.interface';
import { PlatformPermissionGuard } from './platform-permission.guard';

function contextFor(user: AuthUser | undefined, path = '/api/ops/tenants'): ExecutionContext {
  const request = { user, path, method: 'GET', headers: {}, ip: '10.0.0.9' };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

function platformUser(permissions: string[]): AuthUser {
  return {
    userId: '9',
    name: '平台财务',
    phone: '13700000009',
    roles: ['PLATFORM_FINANCE' as never],
    shopIds: [],
    scope: 'platform',
    opsUserId: '9',
    platformRole: 'PLATFORM_FINANCE',
    permissions,
  };
}

function reflectorRequiring(code: string | undefined): Reflector {
  return { getAllAndOverride: () => code } as unknown as Reflector;
}

describe('PlatformPermissionGuard（权限码守卫）', () => {
  it('权限码命中时放行', () => {
    const context = contextFor(platformUser(['ops.tenant.read']));
    const guard = new PlatformPermissionGuard(reflectorRequiring('ops.tenant.read'));

    expect(guard.canActivate(context)).toBe(true);
    expect((context.switchToHttp().getRequest() as DeniedAuditRequest).deniedAudit).toBeUndefined();
  });

  it('权限码不足时 403 并记录专项留痕意图（由过滤器统一落库）', () => {
    const context = contextFor(platformUser(['ops.ticket.handle']));
    const guard = new PlatformPermissionGuard(reflectorRequiring('ops.tenant.read'));

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);

    expect((context.switchToHttp().getRequest() as DeniedAuditRequest).deniedAudit).toEqual(
      expect.objectContaining({
        action: 'OPS_PERMISSION_DENIED',
        objectType: 'ops.auth',
        reason: '缺少权限码 ops.tenant.read',
        after: expect.objectContaining({
          operator_type: 'OPS_USER',
          operator_id: 9,
          required_permission: 'ops.tenant.read',
          result: 'DENIED',
        }),
      }),
    );
  });

  it('未声明权限码或门店令牌不受该守卫影响', () => {
    const noMeta = new PlatformPermissionGuard(reflectorRequiring(undefined));
    expect(noMeta.canActivate(contextFor(platformUser([])))).toBe(true);

    const withMeta = new PlatformPermissionGuard(reflectorRequiring('ops.tenant.read'));
    const staff: AuthUser = {
      userId: '5',
      name: '区域运营',
      phone: '13800000005',
      roles: ['REGIONAL_OPS' as never],
      shopIds: ['1'],
    };
    expect(withMeta.canActivate(contextFor(staff))).toBe(true);
  });
});
