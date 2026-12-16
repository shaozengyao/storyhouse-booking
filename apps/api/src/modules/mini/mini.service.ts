import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuthService } from '../../auth/auth.service';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal, toIso } from '../../common/utils/datetime';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';

const DEMO_PLAYER_PHONE = '13900000001';
const DEMO_LOGIN_CODE = 'demo';
const APP_ID = 'mini';
const PHONE_PATTERN = /^1[3-9]\d{9}$/;
/** 注销二次确认文本（PL-22 / AC-B25-3-19） */
const ACCOUNT_CLOSE_CONFIRM_TEXT = '注销账号';
/** AC-B31-10 玩家端运营位：位置白名单与展示数量上限（服务端强制收敛） */
const BANNER_POSITIONS = ['MINI_HOME', 'MINI_SHOP', 'MINI_ACTIVITY'] as const;
const DEFAULT_BANNER_LIMIT = 3;
const MAX_BANNER_LIMIT = 10;

interface PromoBannerRow {
  id: number;
  scopeType: string;
  position: string;
  title: string;
  imageUrl: string;
  linkType: string;
  linkValue: string | null;
  sortNo: number;
  startAt: string | Date;
  endAt: string | Date;
}

export interface FavoriteToggleDto {
  targetType: 'SHOP' | 'THEME';
  targetId: string;
}

@Injectable()
export class MiniService {
  constructor(
    private readonly authService: AuthService,
    private readonly db: DatabaseService,
    private readonly configService: ConfigService<AppConfiguration, true>,
    private readonly audit: AuditService,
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

  // ------------------------------------------------------------ B2.5 C-11 关注门店（PL-26）

  /** 关注列表：V1 只支持关注门店，取消关注后立即消失（软删除 removed_at IS NULL） */
  async listFavorites(user: AuthUser, type = 'SHOP') {
    const wxUserId = this.requireWxUser(user, '仅小程序玩家可查看关注');
    if (!this.db.enabled) {
      return { list: [], total: 0 };
    }
    const targetType = String(type ?? 'SHOP').toUpperCase() === 'THEME' ? 'THEME' : 'SHOP';
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT f.target_id AS targetId, f.shop_id AS shopId, s.name, s.city, s.address,
              f.created_at AS createdAt
         FROM customer_favorite f JOIN shop s ON s.id = f.shop_id
        WHERE f.wx_user_id = ? AND f.target_type = ? AND f.removed_at IS NULL
          AND s.status = 'ACTIVE'
        ORDER BY f.created_at DESC, f.id DESC`,
      [wxUserId, targetType],
    );
    return {
      type: targetType,
      list: rows.map((row) => ({
        targetId: String(row.targetId),
        shopId: String(row.shopId),
        name: row.name,
        city: row.city,
        address: row.address,
        createdAt: toIso(row.createdAt as string),
      })),
      total: rows.length,
    };
  }

  /** 关注/取消关注：唯一键幂等，重复请求返回同一结果；写审计 */
  async toggleFavorite(user: AuthUser, dto: FavoriteToggleDto, ip?: string | null) {
    const wxUserId = this.requireWxUser(user, '仅小程序玩家可关注门店');
    if (String(dto.targetType ?? '').toUpperCase() !== 'SHOP') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '当前仅支持关注门店',
      });
    }
    const shop = await this.db.queryOne<{ id: number; status: string }>(
      'SELECT id, status FROM shop WHERE id = ?',
      [Number(dto.targetId)],
    );
    if (!shop) {
      throw new NotFoundException({ code: 40400, message: '门店不存在' });
    }
    if (shop.status !== 'ACTIVE') {
      throw new UnprocessableEntityException({ code: 42200, message: '门店暂停营业，暂不可关注' });
    }

    const existing = await this.db.queryOne<{ id: number; removedAt: string | null }>(
      `SELECT id, removed_at AS removedAt FROM customer_favorite
        WHERE wx_user_id = ? AND target_type = 'SHOP' AND target_id = ?`,
      [wxUserId, shop.id],
    );
    const favorited = !existing || existing.removedAt !== null;
    if (!existing) {
      await this.db.execute(
        `INSERT INTO customer_favorite (wx_user_id, target_type, target_id, shop_id)
         VALUES (?, 'SHOP', ?, ?)`,
        [wxUserId, shop.id, shop.id],
      );
    } else if (favorited) {
      // 再次关注：置回 NULL 并刷新时间，列表按最新关注排序
      await this.db.execute(
        'UPDATE customer_favorite SET removed_at = NULL, created_at = ? WHERE id = ?',
        [nowLocal(), existing.id],
      );
    } else {
      // 取消关注走软删除：应用账号无 DELETE 权限
      await this.db.execute('UPDATE customer_favorite SET removed_at = ? WHERE id = ?', [
        nowLocal(),
        existing.id,
      ]);
    }

    await this.audit.write({
      shopId: shop.id,
      actor: user,
      action: favorited ? 'CUSTOMER_FAVORITE_ADD' : 'CUSTOMER_FAVORITE_REMOVE',
      objectType: 'shop',
      objectId: shop.id,
      ip: ip ?? null,
      after: { favorited },
    });

    return {
      favorited,
      targetType: 'SHOP',
      targetId: String(shop.id),
      shopId: String(shop.id),
      message: favorited ? '已关注，新场次开场前会提醒你' : '已取消关注，不再提醒',
    };
  }

  // ------------------------------------------------------------ B2.5 C-09 账号注销（PL-22）

  /** 注销影响预览：只读，不做任何写入 */
  async accountClosePreview(user: AuthUser) {
    const wxUserId = this.requireWxUser(user, '仅小程序玩家可查看注销影响');
    const wx = await this.db.queryOne<{ status: string; cancelledAt: string | null }>(
      'SELECT status, cancelled_at AS cancelledAt FROM wx_user WHERE id = ?',
      [wxUserId],
    );
    if (!wx) {
      throw new NotFoundException({ code: 40400, message: '微信用户不存在' });
    }
    const counts = await this.db.queryOne<{
      orderCount: number;
      pendingOrderCount: number;
    }>(
      `SELECT COUNT(*) AS orderCount,
              SUM(CASE WHEN status IN ('PENDING_PAY','PENDING_GROUP','CONFIRMED','CHECKED_IN','IN_PROGRESS')
                       THEN 1 ELSE 0 END) AS pendingOrderCount
         FROM booking_order WHERE user_id = ? OR wx_user_id = ?`,
      [Number(user.userId), wxUserId],
    );
    const favorite = await this.db.queryOne<{ favoriteCount: number }>(
      'SELECT COUNT(*) AS favoriteCount FROM customer_favorite WHERE wx_user_id = ?',
      [wxUserId],
    );

    return {
      orderCount: Number(counts?.orderCount ?? 0),
      pendingOrderCount: Number(counts?.pendingOrderCount ?? 0),
      favoriteCount: Number(favorite?.favoriteCount ?? 0),
      alreadyClosed: wx.status === 'CANCELLED',
      closedAt: toIso(wx.cancelledAt as string),
      confirmText: ACCOUNT_CLOSE_CONFIRM_TEXT,
      policy: 'IMMEDIATE',
      notice: '注销后无法恢复，历史订单仍保留但手机号将脱敏',
    };
  }

  /**
   * 账号注销（Q-09 默认：立即生效、不可恢复）。
   * 不做物理删除：wx_user 置 CANCELLED、phone 置空、openid 改写为 cancelled_<id>，
   * 订单保留，关注清空；重复提交返回同一结果（幂等）。
   */
  async closeAccount(user: AuthUser, dto: { confirmText?: string }, ip?: string | null) {
    const wxUserId = this.requireWxUser(user, '仅小程序玩家可注销');
    if (String(dto.confirmText ?? '').trim() !== ACCOUNT_CLOSE_CONFIRM_TEXT) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '请输入「注销账号」确认后再提交',
      });
    }
    const wx = await this.db.queryOne<{
      status: string;
      cancelledAt: string | null;
    }>('SELECT status, cancelled_at AS cancelledAt FROM wx_user WHERE id = ?', [wxUserId]);
    if (!wx) {
      throw new NotFoundException({ code: 40400, message: '微信用户不存在' });
    }
    if (wx.status === 'CANCELLED') {
      return {
        alreadyClosed: true,
        closedAt: toIso(wx.cancelledAt as string) ?? nowLocal(),
        favoritesCleared: 0,
        ordersRetained: 0,
      };
    }

    const counts = await this.db.queryOne<{ orderCount: number }>(
      'SELECT COUNT(*) AS orderCount FROM booking_order WHERE user_id = ? OR wx_user_id = ?',
      [Number(user.userId), wxUserId],
    );
    const closedAt = nowLocal();
    let favoritesCleared = 0;
    await this.db.transaction(async (runner) => {
      const cleared = (await runner.query(
        'UPDATE customer_favorite SET removed_at = ? WHERE wx_user_id = ? AND removed_at IS NULL',
        [closedAt, wxUserId],
      )) as { affectedRows?: number };
      favoritesCleared = Number(cleared?.affectedRows ?? 0);
      await runner.query(
        `UPDATE wx_user
            SET status = 'CANCELLED', phone = NULL, openid = ?,
                cancel_requested_at = COALESCE(cancel_requested_at, ?), cancelled_at = ?
          WHERE id = ?`,
        [`cancelled_${wxUserId}`, closedAt, closedAt, wxUserId],
      );
    });

    await this.audit.write({
      actor: user,
      action: 'CUSTOMER_ACCOUNT_CLOSE',
      objectType: 'wx_user',
      objectId: wxUserId,
      reason: '玩家在小程序自助注销',
      ip: ip ?? null,
      after: { favoritesCleared, ordersRetained: Number(counts?.orderCount ?? 0) },
    });

    return {
      alreadyClosed: false,
      closedAt,
      favoritesCleared,
      ordersRetained: Number(counts?.orderCount ?? 0),
    };
  }

  // ------------------------------------------------------------ AC-B31-10 玩家端运营位

  /**
   * 玩家端运营位（只读）：
   * - 仅返回 PUBLISHED 且 start_at <= now <= end_at 的内容，过期与未开始都不下发；
   * - 作用域语义：PLATFORM 全门店可见；TENANT 仅同租户门店可见；SHOP 仅本门店可见；
   * - 按 sort_no 升序，数量上限由服务端强制收敛，避免一次拉全量。
   */
  async listPromoBanners(query: { shopId?: string; position?: string; limit?: string }) {
    const shopId = Number(query.shopId ?? 0);
    if (!Number.isInteger(shopId) || shopId <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '门店 ID 不合法' });
    }
    const position = String(query.position ?? 'MINI_HOME').trim().toUpperCase();
    if (!(BANNER_POSITIONS as readonly string[]).includes(position)) {
      throw new UnprocessableEntityException({ code: 42200, message: '运营位位置不合法' });
    }
    const rawLimit = Number(query.limit ?? DEFAULT_BANNER_LIMIT);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(MAX_BANNER_LIMIT, Math.max(1, Math.trunc(rawLimit)))
      : DEFAULT_BANNER_LIMIT;

    const shop = await this.db.queryOne<{ id: number; tenantId: number | null }>(
      "SELECT id, tenant_id AS tenantId FROM shop WHERE id = ? AND status = 'ACTIVE'",
      [shopId],
    );
    if (!shop) {
      throw new NotFoundException({ code: 40400, message: '门店不存在或已停用' });
    }

    const now = nowLocal();
    const where = `b.status = 'PUBLISHED' AND b.position = ?
        AND b.start_at <= ? AND b.end_at >= ?
        AND (b.scope_type = 'PLATFORM'
          OR (b.scope_type = 'TENANT' AND b.tenant_id = ?)
          OR (b.scope_type = 'SHOP' AND b.shop_id = ?))`;
    const params = [position, now, now, Number(shop.tenantId ?? 0), shop.id];

    const rows = await this.db.query<PromoBannerRow>(
      `SELECT b.id, b.scope_type AS scopeType, b.position, b.title, b.image_url AS imageUrl,
              b.link_type AS linkType, b.link_value AS linkValue, b.sort_no AS sortNo,
              b.start_at AS startAt, b.end_at AS endAt
         FROM promo_banner b
        WHERE ${where}
        ORDER BY b.sort_no ASC, b.id ASC
        LIMIT ${limit}`,
      params,
    );
    const countRows = await this.db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM promo_banner b WHERE ${where}`,
      params,
    );
    const slotThemes = await this.resolveSlotThemes(rows, shop.id);

    return {
      list: rows.map((row) => ({
        id: String(row.id),
        scopeType: row.scopeType,
        position: row.position,
        title: row.title,
        imageUrl: row.imageUrl,
        linkType: row.linkType,
        linkValue: row.linkValue,
        linkThemeId: slotThemes.get(String(row.linkValue ?? '')) ?? null,
        sortNo: Number(row.sortNo ?? 0),
        startAt: toIso(row.startAt),
        endAt: toIso(row.endAt),
      })),
      total: Number(countRows[0]?.total ?? 0),
      position,
      limit,
    };
  }

  /** SLOT 跳转补全：只认属于当前门店的场次，避免跨店或参数拼接越权 */
  private async resolveSlotThemes(
    rows: PromoBannerRow[],
    shopId: number | string,
  ): Promise<Map<string, string>> {
    const slotIds = rows
      .filter((row) => row.linkType === 'SLOT' && /^\d+$/.test(String(row.linkValue ?? '')))
      .map((row) => Number(row.linkValue));
    if (!slotIds.length) {
      return new Map();
    }
    const slots = await this.db.query<{ id: number; themeId: number; shopId: number | string }>(
      `SELECT id, theme_id AS themeId, shop_id AS shopId FROM slot
        WHERE id IN (${slotIds.map(() => '?').join(',')})`,
      slotIds,
    );
    // BIGINT 经 TypeORM 读取为字符串，比较前双方统一转数字
    const currentShopId = Number(shopId);
    return new Map(
      slots
        .filter((slot) => Number(slot.shopId) === currentShopId)
        .map((slot) => [String(slot.id), String(slot.themeId)]),
    );
  }

  /** 小程序玩家身份校验：门店账号没有 wxUserId，不能操作玩家数据 */
  private requireWxUser(user: AuthUser, message: string): number {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!wxUserId) {
      throw new ForbiddenException({ code: 40300, message });
    }
    return wxUserId;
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
