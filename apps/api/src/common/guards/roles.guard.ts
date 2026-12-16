import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import type { RoleCode } from '../decorators/roles.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { ErrorCode } from '../enums/error-code.enum';

/**
 * 角色守卫：与 JwtAuthGuard 配合使用。
 * 门店级数据范围（shopIds）在 feature service 内校验，见架构文档「认证与权限」。
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<RoleCode[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles?.length) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{ user?: AuthUser }>();
    const user = request.user;

    if (!user) {
      throw new UnauthorizedException({
        code: ErrorCode.UNAUTHORIZED,
        message: '登录状态已失效，请重新登录',
      });
    }

    const allowed = requiredRoles.some((role) =>
      (user.roles as readonly string[]).includes(role),
    );
    if (!allowed) {
      throw new ForbiddenException({
        code: ErrorCode.FORBIDDEN,
        message: '当前账号无权限执行该操作',
      });
    }

    return true;
  }
}
