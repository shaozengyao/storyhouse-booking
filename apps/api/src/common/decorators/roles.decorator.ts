import { SetMetadata } from '@nestjs/common';
import type { PlatformRole } from '../enums/platform-role';
import type { Role } from '../enums/role.enum';

export const ROLES_KEY = 'roles';

export type RoleCode = Role | PlatformRole;

/** 声明接口允许的角色，满足任意一个即可通过。 */
export const Roles = (...roles: RoleCode[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);
