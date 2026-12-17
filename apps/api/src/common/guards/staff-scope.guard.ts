import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';

/**
 * 员工令牌只允许访问员工命名空间（A-04）：
 * 员工 token 不得调用玩家订单/支付/核销，也不得调用门店后台接口；
 * 反之玩家 token 不能进 /api/staff/*（由 StaffFeatureGuard 拦截）。
 */
@Injectable()
export class StaffScopeGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ user?: AuthUser; path?: string; url?: string }>();
    const user = request.user;
    if (!user || user.scope !== 'staff') {
      return true;
    }
    const path = (request.path ?? request.url ?? '').split('?')[0];
    if (path.startsWith('/api/staff') || path.startsWith('/api/mini/staff')) {
      return true;
    }
    throw new ForbiddenException({ code: 40300, message: '员工身份不能访问该接口' });
  }
}
