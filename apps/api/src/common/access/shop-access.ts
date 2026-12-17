import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { ErrorCode } from '../enums/error-code.enum';
import { Role } from '../enums/role.enum';

export interface ShopAccessOptions {
  /** 写操作：平台账号需显式具备对应权限码 */
  write?: boolean;
  /** 写操作所需平台权限码，例如 ops.shop.inspect */
  permissionCode?: string;
  /** 资金类写操作：平台账号一律拒绝，绝不代店改钱 */
  money?: boolean;
}

/**
 * 门店数据范围校验（PRD 3.3 / R20）：
 * - 门店 / 区域运营令牌：只能访问 user.shopIds 中授权的门店；
 * - 平台令牌（scope=platform）：可跨店只读；写操作需 permissionCode 命中；
 *   资金类写操作（money=true）一律拒绝。
 */
export function assertShopAccess(
  user: AuthUser,
  shopId: number | string,
  options: ShopAccessOptions = {},
): void {
  if (user.scope === 'platform') {
    assertPlatformShopAccess(user, options);
    return;
  }

  const target = String(shopId);
  const allowed = user.shopIds.map(String);

  if (allowed.includes(target)) {
    return;
  }

  throw new ForbiddenException({
    code: ErrorCode.FORBIDDEN,
    message: '当前账号无权访问该门店数据',
  });
}

/** 平台跨店边界：只读放行；写需权限码；资金写一律拒绝 */
export function assertPlatformShopAccess(
  user: AuthUser,
  options: ShopAccessOptions = {},
): void {
  if (options.money) {
    throw new ForbiddenException({
      code: ErrorCode.FORBIDDEN,
      message: '平台账号不得直接变更门店资金数据，请走退款/工单流程',
    });
  }

  if (!options.write) {
    return;
  }

  if (!options.permissionCode || !hasPermission(user, options.permissionCode)) {
    throw new ForbiddenException({
      code: ErrorCode.FORBIDDEN,
      message: '平台账号缺少该门店写操作权限',
    });
  }
}

/** 平台令牌权限码判断；非平台令牌返回 false（避免误把门店角色当平台权限） */
export function hasPermission(user: AuthUser, code: string): boolean {
  return user.scope === 'platform' && Boolean(user.permissions?.includes(code));
}

export function isStaff(user: AuthUser): boolean {
  return user.roles.some((role) => role !== Role.PLAYER);
}

export function hasRole(user: AuthUser, ...roles: Role[]): boolean {
  return roles.some((role) => user.roles.includes(role));
}

/**
 * 手机号完整可见：店长/财务直接可见；前台默认脱敏，查看明文需走查看接口并写审计（PRD v2 §5.4）。
 */
export function canViewPhone(user: AuthUser): boolean {
  return hasRole(user, Role.SHOP_MANAGER, Role.FINANCE);
}

/** 前台可通过「查看明文」接口临时查看，且必须留审计 */
export function canRevealPhone(user: AuthUser): boolean {
  return hasRole(user, Role.SHOP_MANAGER, Role.FRONT_DESK, Role.FINANCE);
}

/** 订单金额可见：店长/前台/财务/区域运营；场地、DM/NPC 不可见金额（PRD v2 §5.4） */
export function canViewOrderAmount(user: AuthUser): boolean {
  return hasRole(user, Role.SHOP_MANAGER, Role.FRONT_DESK, Role.FINANCE, Role.REGIONAL_OPS);
}

/**
 * 仅执行类角色（DM/NPC）且不带任何管理角色时，订单可见范围收敛为「本人任务相关场次」，
 * 同时不返回营收金额（PRD 3.2 / 3.3）。
 */
export function isRestrictedStaff(user: AuthUser): boolean {
  const executor = hasRole(user, Role.DM, Role.NPC);
  const manager = hasRole(
    user,
    Role.SHOP_MANAGER,
    Role.FRONT_DESK,
    Role.FINANCE,
    Role.REGIONAL_OPS,
    Role.VENUE,
  );
  return executor && !manager;
}
