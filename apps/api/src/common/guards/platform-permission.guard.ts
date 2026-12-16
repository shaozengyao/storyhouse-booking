import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../audit/audit.service';
import { REQUIRE_PERMISSION_KEY } from '../decorators/require-permission.decorator';
import { ErrorCode } from '../enums/error-code.enum';
import { clientIp } from '../utils/request-ip';

interface GuardedRequest {
  user?: AuthUser;
  path?: string;
  url?: string;
  method?: string;
  headers?: Record<string, unknown>;
  ip?: string;
}

/**
 * 平台权限码守卫：端点只声明 @RequirePermission('ops.xxx')，不写角色名。
 * - 仅对 scope=platform 生效；过渡期门店令牌（REGIONAL_OPS）由 @Roles 判定；
 * - 权限码来自登录时 ops_role_permission 写入 JWT 的 permissions；
 * - 权限不足 40300 并写审计。
 */
@Injectable()
export class PlatformPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const raw = this.reflector.getAllAndOverride<string | string[]>(REQUIRE_PERMISSION_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const required = Array.isArray(raw) ? raw.filter(Boolean) : raw ? [raw] : [];
    if (!required.length) {
      return true;
    }

    const request = context.switchToHttp().getRequest<GuardedRequest>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException({
        code: ErrorCode.UNAUTHORIZED,
        message: '登录状态已失效，请重新登录',
      });
    }

    if (user.scope !== 'platform') {
      return true;
    }

    if (required.some((code) => user.permissions?.includes(code))) {
      return true;
    }

    const path = (request.path ?? request.url ?? '').split('?')[0] ?? '';
    void this.audit.write({
      actor: user,
      action: 'OPS_PERMISSION_DENIED',
      objectType: 'ops.auth',
      objectId: Number(user.userId) || 0,
      reason: `缺少权限码 ${required.join(' / ')}`,
      appSource: 'OPS',
      ip: clientIp(request),
      after: {
        operator_type: 'OPS_USER',
        operator_id: Number(user.userId) || 0,
        role_code: user.platformRole ?? user.roles?.[0] ?? null,
        scope: user.scope,
        required_permission: required.join('|'),
        path,
        method: request.method ?? null,
        result: 'DENIED',
      },
    });

    throw new ForbiddenException({
      code: ErrorCode.FORBIDDEN,
      message: '当前平台账号无权限执行该操作',
    });
  }
}
