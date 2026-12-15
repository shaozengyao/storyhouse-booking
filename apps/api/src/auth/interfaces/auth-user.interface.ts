import type { Role } from '../../common/enums/role.enum';

/** 已认证用户上下文（来自 JWT）。 */
export interface AuthUser {
  userId: string;
  name: string;
  phone: string;
  roles: Role[];
  /** 可访问门店，V1 为 1-3 家店 */
  shopIds: string[];
}

/** JWT 载荷：sub 为用户 ID。 */
export interface JwtPayload {
  sub: string;
  name: string;
  phone: string;
  roles: Role[];
  shopIds: string[];
}
