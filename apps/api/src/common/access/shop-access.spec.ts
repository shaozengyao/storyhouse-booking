import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { Role } from '../enums/role.enum';
import { assertShopAccess } from './shop-access';

function userWith(roles: Role[], shopIds: string[]): AuthUser {
  return { userId: '1', name: '测试', phone: '13800000000', roles, shopIds };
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
});
