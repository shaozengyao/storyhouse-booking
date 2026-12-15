import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { ErrorCode } from '../enums/error-code.enum';
import { Role } from '../enums/role.enum';

/**
 * 门店数据范围校验（PRD 3.3 / R20）：
 * 区域运营可访问授权门店；其余店员只能访问自己绑定的门店；玩家不进入门店后台接口。
 */
export function assertShopAccess(user: AuthUser, shopId: number | string): void {
  const target = String(shopId);
  const allowed = user.shopIds.map(String);

  if (user.roles.includes(Role.REGIONAL_OPS) || allowed.includes(target)) {
    return;
  }

  throw new ForbiddenException({
    code: ErrorCode.FORBIDDEN,
    message: '当前账号无权访问该门店数据',
  });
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
