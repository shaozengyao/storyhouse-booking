import type { Role } from '../../common/enums/role.enum';

/** 已认证用户上下文（来自 JWT）。 */
export interface AuthUser {
  userId: string;
  name: string;
  phone: string;
  roles: Role[];
  /** 可访问门店，V1 为 1-3 家店 */
  shopIds: string[];
  /** 小程序微信身份（wx_user.id），门店端账号为空 */
  wxUserId?: string;
  /** 身份域：player=玩家小程序，staff=员工令牌；门店账号令牌为空 */
  scope?: 'player' | 'staff';
  /** 员工令牌专有：staff.id（服务端唯一取数依据，禁止入参覆盖） */
  staffId?: string;
  /** 员工令牌专有：绑定门店 */
  staffShopId?: string;
}

/** JWT 载荷：sub 为用户 ID。 */
export interface JwtPayload {
  sub: string;
  name: string;
  phone: string;
  roles: Role[];
  shopIds: string[];
  wxUserId?: string;
  scope?: 'player' | 'staff';
  staffId?: string;
  staffShopId?: string;
}
