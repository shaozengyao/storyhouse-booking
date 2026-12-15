import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuthService } from '../../auth/auth.service';
import { nowLocal } from '../../common/utils/datetime';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';

const DEMO_PLAYER_PHONE = '13900000001';
const DEMO_LOGIN_CODE = 'demo';
const APP_ID = 'mini';
const PHONE_PATTERN = /^1[3-9]\d{9}$/;

@Injectable()
export class MiniService {
  constructor(
    private readonly authService: AuthService,
    private readonly db: DatabaseService,
    private readonly configService: ConfigService<AppConfiguration, true>,
  ) {}

  async login(input: { code?: string }) {
    if (!this.configService.get('wechat.mockEnabled', { infer: true })) {
      // 真实接入点：用 code 调微信 code2session，换取 openid/unionid 后再签发会话。
      throw new ServiceUnavailableException({
        code: 50100,
        message: '真实微信登录尚未接入，请联系门店使用其他方式登录',
      });
    }

    const phone = this.resolveMockPhone(input.code);
    if (!phone) {
      throw new UnauthorizedException({
        code: 40100,
        message: '微信登录 code 无效或已过期，请重新登录',
      });
    }

    const result = await this.authService.loginMockPlayer(phone);
    const openid = `mock_openid_${result.user.userId}`;
    const wxUserId = await this.upsertWxUser(openid, phone, result.user.name);

    const user = { ...result.user, wxUserId: String(wxUserId) };
    // 重新签发带 wxUserId 的 Token，后续下单直接归因到 wx_user。
    const token = await this.authService.signToken(user, result.expiresIn);

    return {
      ...result,
      user,
      accessToken: token,
      token,
      openid,
      wxUserId: String(wxUserId),
      unionid: null,
      mock: true,
      loginCode: input.code ?? DEMO_LOGIN_CODE,
      notice: '开发期微信登录占位：openid 与 wx_user 为 mock 记录，后续用 code2session 替换',
    };
  }

  async recordConsent(
    user: AuthUser,
    dto: {
      consentType: string;
      version: string;
      granted: boolean;
      scene?: string;
      orderId?: string;
    },
    ip?: string,
  ) {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!wxUserId) {
      throw new ForbiddenException({ code: 40300, message: '仅小程序玩家可记录授权' });
    }
    if (dto.orderId) {
      const owned = await this.db.queryOne<{ ok: number }>(
        'SELECT 1 AS ok FROM booking_order WHERE id = ? AND wx_user_id = ?',
        [Number(dto.orderId), wxUserId],
      );
      if (!owned) {
        throw new ForbiddenException({ code: 40300, message: '订单不属于当前微信用户' });
      }
    }

    // 同一主体/类型/版本/结果只留一条；撤回（granted=0）是新证据，允许追加。
    const result = await this.db.execute(
      `INSERT INTO user_consent
         (wx_user_id, order_id, consent_type, version, granted, scene, ip)
       SELECT ?, ?, ?, ?, ?, ?, ?
        FROM DUAL
        WHERE NOT EXISTS (
          SELECT 1 FROM user_consent
           WHERE wx_user_id = ? AND consent_type = ? AND version = ? AND granted = ?
             AND (order_id <=> ?))`,
      [
        wxUserId,
        dto.orderId ? Number(dto.orderId) : null,
        dto.consentType,
        dto.version,
        dto.granted ? 1 : 0,
        dto.scene ?? null,
        ip ?? null,
        wxUserId,
        dto.consentType,
        dto.version,
        dto.granted ? 1 : 0,
        dto.orderId ? Number(dto.orderId) : null,
      ],
    );

    return {
      recorded: result.affectedRows === 1,
      consentType: dto.consentType,
      version: dto.version,
      granted: dto.granted,
    };
  }

  async recordSubscribeGrant(
    user: AuthUser,
    dto: { templateCode: string; sceneCode?: string; scope: 'ONCE' | 'LONG'; sourcePage?: string },
  ) {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!wxUserId) {
      throw new ForbiddenException({ code: 40300, message: '仅小程序玩家可记录订阅授权' });
    }

    const result = await this.db.execute(
      `INSERT INTO subscribe_grant
         (wx_user_id, template_code, scene_code, scope, status, granted_at, source_page)
       SELECT ?, ?, ?, ?, 'ACCEPT', NOW(), ?
        FROM DUAL
        WHERE NOT EXISTS (
          SELECT 1 FROM subscribe_grant
           WHERE wx_user_id = ? AND template_code = ? AND status = 'ACCEPT'
             AND (expire_at IS NULL OR expire_at > NOW()))`,
      [
        wxUserId,
        dto.templateCode,
        dto.sceneCode ?? null,
        dto.scope,
        dto.sourcePage ?? null,
        wxUserId,
        dto.templateCode,
      ],
    );

    const existing =
      result.affectedRows === 1
        ? null
        : await this.db.queryOne<{ id: number }>(
            `SELECT id FROM subscribe_grant
              WHERE wx_user_id = ? AND template_code = ? AND status = 'ACCEPT'
                AND (expire_at IS NULL OR expire_at > NOW())
              ORDER BY id DESC LIMIT 1`,
            [wxUserId, dto.templateCode],
          );

    return {
      id: String(result.affectedRows === 1 ? result.insertId : existing?.id ?? 0),
      status: 'ACCEPT',
      duplicated: result.affectedRows !== 1,
    };
  }

  /**
   * 只允许受控 code 映射到指定手机号：
   * - demo 固定使用演示玩家；
   * - 其他 code 必须命中 WECHAT_MOCK_PHONE_MAP，未命中直接拒绝；
   * - 空 code 一律拒绝；客户端传入的 phone 字段不会参与解析，避免冒充他人。
   */
  private resolveMockPhone(code?: string): string | null {
    const normalized = String(code ?? '').trim();
    if (!normalized) {
      return null;
    }
    if (normalized === DEMO_LOGIN_CODE) {
      return DEMO_PLAYER_PHONE;
    }
    return this.parsePhoneMap(this.configService.get('wechat.mockPhoneMap', { infer: true })).get(
      normalized,
    ) ?? null;
  }

  private parsePhoneMap(raw: string): Map<string, string> {
    const map = new Map<string, string>();
    for (const pair of String(raw ?? '').split(',')) {
      const [code, phone] = pair.split(':').map((item) => item.trim());
      if (code && phone && PHONE_PATTERN.test(phone)) {
        map.set(code, phone);
      }
    }
    return map;
  }

  private async upsertWxUser(openid: string, phone: string, nickname: string): Promise<number> {
    const existing = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM wx_user WHERE app_id = ? AND openid = ?`,
      [APP_ID, openid],
    );
    if (existing) {
      await this.db.execute(
        `UPDATE wx_user SET phone = ?, phone_bound_at = COALESCE(phone_bound_at, ?),
                nickname = COALESCE(nickname, ?), last_login_at = ?, status = 'ACTIVE'
          WHERE id = ?`,
        [phone, nowLocal(), nickname, nowLocal(), existing.id],
      );
      return Number(existing.id);
    }

    const inserted = await this.db.execute(
      `INSERT INTO wx_user (app_id, openid, phone, phone_bound_at, nickname, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [APP_ID, openid, phone, nowLocal(), nickname, nowLocal()],
    );
    return Number(inserted.insertId);
  }
}
