import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuthUser, JwtPayload } from '../../auth/interfaces/auth-user.interface';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';
import { AuditService } from '../audit/audit.service';
import {
  type ClientGateDecision,
  type ClientPlatform,
  decideClientGate,
} from './client-gate.policy';
import { normalizeClientVersion } from './client-version';

export interface ClientConfigInput {
  platform: ClientPlatform;
  clientVersion: string | null | undefined;
  user?: AuthUser | null;
}

export interface ClientConfigResult {
  platform: ClientPlatform;
  clientVersion: string;
  minSupportedVersion: string;
  gateEnabled: boolean;
  readOnlyMode: boolean;
  /** 当前请求实际可用的只读降级（仅玩家端低版本且未命中白名单） */
  readOnly: boolean;
  /** 是否应进入强制更新页 */
  blocked: boolean;
  whitelisted: boolean;
  readOnlyReason: string | null;
  upgrade: {
    title: string;
    steps: string[];
    actionLabel: string;
    upgradeUrl: string;
  };
}

const UPGRADE_STEPS = [
  '退出小程序后重新进入，微信会自动加载最新版本',
  '若仍提示版本过低：在微信「发现 → 小程序」中删除本小程序，再重新搜索进入',
  '仍无法更新时请联系门店前台协助升级',
];

/**
 * B3-3c 客户端版本门禁：服务端配置最低版本、灰度只读与白名单。
 *
 * 白名单只对内部账号生效（员工/平台令牌，或手机号命中在职员工档案的玩家账号），
 * 每次实际使用都会写 `CLIENT_VERSION_WHITELIST` 审计；审计失败即不放行（fail-closed）。
 */
@Injectable()
export class ClientGateService {
  constructor(
    private readonly configService: ConfigService<AppConfiguration, true>,
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly jwtService: JwtService,
  ) {}

  get minSupportedVersion(): string {
    return this.configService.get('clientGate.minSupportedVersion', { infer: true }).trim();
  }

  get readOnlyMode(): boolean {
    return this.configService.get('clientGate.readOnlyMode', { infer: true });
  }

  get whitelist(): string[] {
    return this.configService.get('clientGate.whitelist', { infer: true });
  }

  get upgradeUrl(): string {
    return this.configService.get('clientGate.upgradeUrl', { infer: true }).trim();
  }

  get enabled(): boolean {
    return Boolean(this.minSupportedVersion);
  }

  evaluate(input: {
    platform: ClientPlatform;
    clientVersion: string | null | undefined;
    whitelisted: boolean;
    method: string;
  }): ClientGateDecision {
    return decideClientGate({
      platform: input.platform,
      clientVersion: input.clientVersion,
      minSupportedVersion: this.minSupportedVersion,
      readOnlyMode: this.readOnlyMode,
      whitelisted: input.whitelisted,
      method: input.method,
    });
  }

  /** 白名单只认内部账号：员工/平台令牌直接通过，玩家账号需命中在职员工档案。 */
  async isWhitelisted(user?: AuthUser | null): Promise<boolean> {
    if (!user?.phone || !this.whitelist.includes(user.phone)) {
      return false;
    }
    if (user.scope === 'staff' || user.scope === 'platform') {
      return true;
    }
    try {
      const row = await this.db.queryOne<{ id: number }>(
        `SELECT id FROM staff WHERE phone = ? AND status = 'ACTIVE' LIMIT 1`,
        [user.phone],
      );
      return Boolean(row);
    } catch {
      return false;
    }
  }

  /** 白名单每次实际使用都写审计；写失败则按未命中白名单处理（不放行）。 */
  async auditWhitelistUse(
    user: AuthUser,
    input: {
      platform: ClientPlatform;
      clientVersion: string | null | undefined;
      method: string;
      path: string;
      ip?: string | null;
    },
  ): Promise<void> {
    await this.audit.writeStrict({
      actor: user,
      action: 'CLIENT_VERSION_WHITELIST',
      objectType: 'client_version_gate',
      objectId: Number(user.userId) || 0,
      reason: `白名单放行：客户端 ${normalizeClientVersion(input.clientVersion)} 低于最低版本 ${this.minSupportedVersion}`,
      appSource: input.platform === 'staff' ? 'STAFF' : 'MINI',
      ip: input.ip ?? null,
      after: {
        platform: input.platform,
        clientVersion: normalizeClientVersion(input.clientVersion),
        minSupportedVersion: this.minSupportedVersion,
        method: input.method,
        path: input.path,
        at: new Date().toISOString(),
      },
    });
  }

  /** 版本探测端点：启动首个业务请求前由小程序调用。 */
  async buildClientConfig(input: ClientConfigInput): Promise<ClientConfigResult> {
    const whitelisted = await this.isWhitelisted(input.user);
    const decision = this.evaluate({
      platform: input.platform,
      clientVersion: input.clientVersion,
      whitelisted,
      method: 'GET',
    });

    if (whitelisted && decision.kind === 'WHITELIST' && input.user) {
      await this.auditWhitelistUse(input.user, {
        platform: input.platform,
        clientVersion: input.clientVersion,
        method: 'GET',
        path: `/${this.configService.get('apiPrefix', { infer: true })}/mini/client-config`,
      });
    }

    return {
      platform: input.platform,
      clientVersion: decision.effectiveVersion,
      minSupportedVersion: decision.minSupportedVersion,
      gateEnabled: this.enabled,
      readOnlyMode: this.readOnlyMode,
      readOnly: decision.readOnly,
      blocked: decision.kind === 'VERSION_BLOCKED',
      whitelisted,
      readOnlyReason: decision.readOnly
        ? '灰度只读模式：当前仅支持浏览与查看订单，下单/支付/核销请升级后操作'
        : null,
      upgrade: {
        title: '需要更新小程序',
        steps: UPGRADE_STEPS,
        actionLabel: '重新进入小程序',
        upgradeUrl: this.upgradeUrl,
      },
    };
  }

  /** 版本探测允许携带登录态（用于识别白名单），这里只验签不查库。 */
  resolveOptionalUser(authorization?: string): AuthUser | null {
    const token = String(authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return null;
    }
    try {
      return this.toAuthUser(this.jwtService.verify<JwtPayload>(token));
    } catch {
      return null;
    }
  }

  private toAuthUser(payload: JwtPayload): AuthUser {
    return {
      userId: payload.sub,
      name: payload.name,
      phone: payload.phone,
      roles: payload.roles ?? [],
      shopIds: payload.shopIds ?? [],
      ...(payload.scope ? { scope: payload.scope } : {}),
      ...(payload.staffId ? { staffId: payload.staffId } : {}),
      ...(payload.staffShopId ? { staffShopId: payload.staffShopId } : {}),
      ...(payload.opsUserId ? { opsUserId: payload.opsUserId } : {}),
      ...(payload.platformRole ? { platformRole: payload.platformRole } : {}),
    };
  }
}
