import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import type { AppConfiguration } from '../../config/configuration';
import { ErrorCode } from '../enums/error-code.enum';
import {
  CLIENT_PLATFORM_HEADER,
  CLIENT_VERSION_HEADER,
  isClientGateExemptPath,
  resolveClientPlatform,
} from './client-gate.policy';
import { ClientGateService } from './client-gate.service';
import { isClientVersionBelow, normalizeClientVersion } from './client-version';

const UPGRADE_GUIDE =
  '退出小程序后重新进入即可加载最新版本；仍无效时请在微信「发现 → 小程序」中删除本小程序后重新搜索进入。';

/**
 * 全局版本门禁（B3-3c，AC-B33-08/09）：
 * - 位于 JwtAuthGuard 之后，可识别登录态做白名单判断；
 * - 只作用于小程序（玩家端）与员工分包；门店端/平台端请求不参与；
 * - 员工分包不提供只读降级；
 * - 白名单每次放行写审计，审计失败不放行。
 */
@Injectable()
export class ClientGateGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService<AppConfiguration, true>,
    private readonly clientGate: ClientGateService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.clientGate.enabled) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const method = String(request.method ?? 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      return true;
    }

    const apiPrefix = this.configService.get('apiPrefix', { infer: true });
    const path = String(request.path ?? request.originalUrl ?? '').split('?')[0] ?? '';
    if (isClientGateExemptPath(path, apiPrefix)) {
      return true;
    }

    const platform = resolveClientPlatform(
      this.headerValue(request, CLIENT_PLATFORM_HEADER),
      path,
      apiPrefix,
    );
    if (!platform) {
      return true;
    }

    const user = request.user ?? null;
    // 门店端旧令牌（无 scope）会复用 /api/orders、/api/payments 等历史路径，
    // 它们不是小程序客户端，不参与门禁；新版小程序令牌均带 scope=player/staff。
    if (!this.headerValue(request, CLIENT_PLATFORM_HEADER) && user && !user.scope) {
      return true;
    }

    const clientVersion = this.headerValue(request, CLIENT_VERSION_HEADER);
    const minSupportedVersion = this.clientGate.minSupportedVersion;
    const belowMinimum = isClientVersionBelow(clientVersion, minSupportedVersion);
    const whitelisted =
      belowMinimum && user ? await this.clientGate.isWhitelisted(user) : false;

    const decision = this.clientGate.evaluate({
      platform,
      clientVersion,
      whitelisted,
      method,
    });

    if (!decision.allowed) {
      const readOnlyBlocked = decision.kind === 'READONLY_BLOCKED';
      const message = readOnlyBlocked
        ? `灰度只读模式：当前仅支持浏览与查看订单，下单/支付/核销请升级至 ${minSupportedVersion} 后操作`
        : `当前客户端版本 ${decision.effectiveVersion} 低于最低支持版本 ${minSupportedVersion}，请升级后继续使用。${UPGRADE_GUIDE}`;

      throw new ForbiddenException({
        code: readOnlyBlocked
          ? ErrorCode.MINI_READONLY_MODE
          : ErrorCode.CLIENT_VERSION_UNSUPPORTED,
        message,
        data: {
          minSupportedVersion,
          clientVersion: decision.effectiveVersion,
          platform,
          readOnly: readOnlyBlocked,
          upgradeUrl: this.clientGate.upgradeUrl || null,
        },
      });
    }

    if (decision.kind === 'WHITELIST' && user) {
      await this.clientGate.auditWhitelistUse(user, {
        platform,
        clientVersion: normalizeClientVersion(clientVersion),
        method,
        path,
        ip: request.ip ?? null,
      });
    }

    return true;
  }

  private headerValue(request: Request, name: string): string | undefined {
    const raw = request.headers[name];
    return Array.isArray(raw) ? raw[0] : raw;
  }
}
