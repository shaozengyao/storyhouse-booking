import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { Role } from '../enums/role.enum';
import { assertShopAccess } from './shop-access';

function userWith(roles: Role[], shopIds: string[]): AuthUser {
  return { userId: '1', name: '测试', phone: '13800000000', roles, shopIds };
}

function platformWith(permissions: string[]): AuthUser {
  return {
    userId: '7',
    name: '平台运营',
    phone: '13700000000',
    roles: [],
    shopIds: [],
    scope: 'platform',
    opsUserId: '7',
    platformRole: 'PLATFORM_OPS',
    permissions,
  };
}

describe('assertShopAccess', () => {
  it('区域运营也只能访问授权门店，未授权一律 403', () => {
    const regional = userWith([Role.REGIONAL_OPS], ['9101']);
    expect(() => assertShopAccess(regional, '9101')).not.toThrow();
    expect(() => assertShopAccess(regional, '1')).toThrow(ForbiddenException);
    expect(() => assertShopAccess(regional, '9102')).toThrow(ForbiddenException);
  });

  it('单店店长只能访问本店', () => {
    const manager = userWith([Role.SHOP_MANAGER], ['1']);
    expect(() => assertShopAccess(manager, 1)).not.toThrow();
    expect(() => assertShopAccess(manager, '2')).toThrow(ForbiddenException);
  });

  it('平台令牌可跨店只读，不受 shopIds 限制', () => {
    const platform = platformWith(['ops.shop.inspect']);
    expect(() => assertShopAccess(platform, '1')).not.toThrow();
    expect(() => assertShopAccess(platform, '9102')).not.toThrow();
  });

  it('平台写操作必须命中权限码', () => {
    const platform = platformWith(['ops.shop.inspect']);
    expect(() =>
      assertShopAccess(platform, '1', { write: true, permissionCode: 'ops.shop.force' }),
    ).toThrow(ForbiddenException);
    expect(() =>
      assertShopAccess(platform, '1', { write: true, permissionCode: 'ops.shop.inspect' }),
    ).not.toThrow();
  });

  it('平台绝不代店改钱：资金写操作即使有权限也 403', () => {
    const platform = platformWith(['ops.refund.force']);
    expect(() =>
      assertShopAccess(platform, '1', {
        write: true,
        permissionCode: 'ops.refund.force',
        money: true,
      }),
    ).toThrow(ForbiddenException);
  });
});

