import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { DatabaseService } from '../../database/database.service';
import { ErrorCode } from '../enums/error-code.enum';
import type { DeniedAuditIntent, DeniedAuditRequest } from '../interfaces/denied-audit.interface';
import { Role } from '../enums/role.enum';
import { appSourceOf } from '../utils/app-source';

interface GuardedRequest extends DeniedAuditRequest {
  user?: AuthUser;
  path?: string;
  url?: string;
  method?: string;
  headers?: Record<string, unknown>;
  ip?: string;
}

/**
 * 身份域隔离（AC-B31-04）：
 * - scope=platform 每次请求校验 ops_user.status，停用后已签发令牌立即 401；
 * - scope=platform 只能访问 /api/ops/**；
 * - 门店/员工/玩家令牌不能访问 /api/ops/**；过渡期 REGIONAL_OPS 仅保留 GET 只读面；
 * - 双向越权一律 40300，并记录专项留痕意图（由 AllExceptionsFilter 统一落一条审计）。
 */
@Injectable()
export class PlatformScopeGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<GuardedRequest>();
    const user = request.user;
    if (!user) {
      return true;
    }

    const path = normalizePath(request.path ?? request.url ?? '');
    if (!path) {
      return true;
    }

    const method = (request.method ?? 'GET').toUpperCase();

    // 公开图片：<image> 请求无法携带令牌，媒体路由不参与身份域隔离
    if (isMediaPath(path) && (method === 'GET' || method === 'HEAD')) {
      return true;
    }

    if (user.scope === 'platform') {
      await this.assertPlatformActive(user, request, path);
      if (isOpsPath(path)) {
        return true;
      }
      this.deny(user, request, path, '平台账号不能访问门店/员工/玩家接口');
    }

    if (isOpsPath(path) && !isRegionalOpsTransitionPath(path, method)) {
      this.deny(user, request, path, '门店/员工账号不能访问平台运营接口');
    }

    return true;
  }

  /** P1-01：令牌有效期内停用账号，下一次请求即失效，不等 8h 过期 */
  private async assertPlatformActive(
    user: AuthUser,
    request: GuardedRequest,
    path: string,
  ): Promise<void> {
    const opsUserId = Number(user.opsUserId ?? user.userId) || 0;
    const row = await this.db.queryOne<{ status: string }>(
      'SELECT status FROM ops_user WHERE id = ? LIMIT 1',
      [opsUserId],
    );
    if (row?.status === 'ACTIVE') {
      return;
    }

    request.deniedAudit = {
      action: 'OPS_TOKEN_REVOKED',
      objectType: 'ops.account',
      objectId: opsUserId,
      reason: '平台账号已停用或不存在',
      appSource: 'OPS',
      after: {
        operator_type: 'OPS_USER',
        operator_id: opsUserId,
        role_code: user.platformRole ?? user.roles?.[0] ?? null,
        scope: 'platform',
        path,
        method: request.method ?? null,
        result: 'REVOKED',
      },
    } satisfies DeniedAuditIntent;

    throw new UnauthorizedException({
      code: ErrorCode.UNAUTHORIZED,
      message: '平台账号已停用或不存在，请重新登录',
    });
  }

  private deny(user: AuthUser, request: GuardedRequest, path: string, message: string): never {
    const operator = auditOperator(user);
    request.deniedAudit = {
      action: 'OPS_SCOPE_DENIED',
      objectType: 'ops.auth',
      objectId: operator.operatorId,
      reason: message,
      appSource: appSourceOf(user),
      after: {
        operator_type: operator.operatorType,
        operator_id: operator.operatorId,
        role_code: user.platformRole ?? user.roles?.[0] ?? null,
        scope: user.scope ?? 'staff',
        path,
        method: request.method ?? null,
        result: 'DENIED',
      },
    } satisfies DeniedAuditIntent;

    throw new ForbiddenException({ code: ErrorCode.FORBIDDEN, message });
  }
}

function normalizePath(raw: string): string {
  return raw.split('?')[0] ?? '';
}

function isOpsPath(path: string): boolean {
  return path === '/api/ops' || path.startsWith('/api/ops/');
}

/** 公开只读媒体（演示图片），任何身份域都可读取 */
function isMediaPath(path: string): boolean {
  return path === '/api/media' || path.startsWith('/api/media/');
}

/** 过渡期保留：REGIONAL_OPS 仅 GET 可看审核与门店（brief §1.4.6），写操作一律 403 */
function isRegionalOpsTransitionPath(path: string, method: string): boolean {
  if (method !== 'GET') {
    return false;
  }
  return (
    path === '/api/ops/shops' ||
    path.startsWith('/api/ops/shops/') ||
    path === '/api/ops/tenants' ||
    path.startsWith('/api/ops/tenants/') ||
    path === '/api/ops/themes' ||
    path.startsWith('/api/ops/themes/')
  );
}

/**
 * 审计 actor 约定（P2-03）：
 * - platform → OPS_USER / ops_user.id
 * - staff    → STAFF / user_account.id
 * - player   → USER_ACCOUNT / user_account.id
 */
function auditOperator(user: AuthUser): {
  operatorType: 'OPS_USER' | 'STAFF' | 'USER_ACCOUNT';
  operatorId: number;
} {
  if (user.scope === 'platform') {
    return {
      operatorType: 'OPS_USER',
      operatorId: Number(user.opsUserId ?? user.userId) || 0,
    };
  }
  if (user.scope === 'staff' || (!user.scope && user.roles.some((role) => role !== Role.PLAYER))) {
    return { operatorType: 'STAFF', operatorId: Number(user.userId) || 0 };
  }
  return { operatorType: 'USER_ACCOUNT', operatorId: Number(user.userId) || 0 };
}
