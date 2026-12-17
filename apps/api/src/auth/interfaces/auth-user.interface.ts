import type { Role } from '../../common/enums/role.enum';

/** 身份域：platform=平台运营（ops_user），staff=门店员工，player=玩家小程序 */
export type AuthScope = 'player' | 'staff' | 'platform';

/** 已认证用户上下文（来自 JWT）。 */
export interface AuthUser {
  userId: string;
  name: string;
  phone: string;
  roles: Role[];
  /** 可访问门店，V1 为 1-3 家店；平台账号为空（跨店由 scope=platform 表达） */
  shopIds: string[];
  /** 小程序微信身份（wx_user.id），门店端账号为空 */
  wxUserId?: string;
  /** 身份域：player=玩家小程序，staff=员工令牌，platform=平台运营令牌；门店账号令牌为空 */
  scope?: AuthScope;
  /** 员工令牌专有：staff.id（服务端唯一取数依据，禁止入参覆盖） */
  staffId?: string;
  /** 员工令牌专有：绑定门店 */
  staffShopId?: string;
  /** 平台令牌专有：ops_user.id（与 sub 相同，显式字段便于审计） */
  opsUserId?: string;
  /** 平台令牌专有：ops_user.role_code */
  platformRole?: string;
  /** 平台令牌专有：与 platformRole 同值，兼容 roleCode 命名 */
  roleCode?: string;
  /** 平台令牌专有：ops_role_permission 解析出的权限码 */
  permissions?: string[];
}

/** JWT 载荷：sub 为用户 ID。 */
export interface JwtPayload {
  sub: string;
  name: string;
  phone: string;
  roles: Role[];
  shopIds: string[];
  wxUserId?: string;
  scope?: AuthScope;
  staffId?: string;
  staffShopId?: string;
  opsUserId?: string;
  platformRole?: string;
  roleCode?: string;
  permissions?: string[];
}
