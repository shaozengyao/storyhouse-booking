import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';

/** 绑定接口允许玩家令牌（绑定动作本身发生在玩家身份下） */
export const STAFF_PLAYER_ALLOWED = 'staff:playerAllowed';
export const AllowPlayerInStaff = (): MethodDecorator => SetMetadata(STAFF_PLAYER_ALLOWED, true);

/**
 * 员工命名空间开关（产品 B2-1 §0.6）：默认关闭 → 整个 /api/staff/* 返回 404，
 * 避免"半开"状态被探测；开启后玩家令牌一律 403，员工/店长令牌放行。
 * 开关只控制"是否暴露"，不控制数据范围。
 */
@Injectable()
export class StaffFeatureGuard implements CanActivate {
  constructor(private readonly reflector?: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (!StaffFeatureGuard.enabled()) {
      throw new NotFoundException({ code: 40400, message: '员工功能未开放' });
    }
    const playerAllowed = this.reflector?.getAllAndOverride<boolean>(STAFF_PLAYER_ALLOWED, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<{ user?: AuthUser }>();
    const user = request.user;
    if (!playerAllowed && user && user.scope === 'player') {
      throw new ForbiddenException({ code: 40300, message: '玩家身份不能访问员工接口' });
    }
    return true;
  }

  static enabled(): boolean {
    return (process.env.V1_STAFF_NAMESPACE_ENABLED ?? 'false').toLowerCase() === 'true';
  }
}
