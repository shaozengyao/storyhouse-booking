import { createHash } from 'crypto';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { addDays, nowLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { OrdersService } from '../orders/orders.service';

export interface TrackEventDto {
  event: string;
  shopId?: string;
  themeId?: string;
  slotId?: string;
  orderId?: string;
  source?: string;
  props?: Record<string, unknown>;
}

export interface ShareVisitDto {
  shareNo: string;
  entryScene?: string;
  visitorKey?: string;
}

export interface QrResolveDto {
  scene: string;
}

@Injectable()
export class PublicService {
  private readonly logger = new Logger('Track');

  constructor(
    private readonly db: DatabaseService,
    private readonly ordersService: OrdersService,
  ) {}

  async getShop(shopId: string) {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, name, city, address, phone, business_open_time AS businessOpenTime,
              business_close_time AS businessCloseTime, status
         FROM shop WHERE id = ? AND status = 'ACTIVE'`,
      [Number(shopId)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '门店不存在或已停用' });
    }
    return { ...row, id: String(row.id) };
  }

  async listThemes(shopId: string) {
    const themes = await this.db.query<Record<string, unknown>>(
      `SELECT t.id, t.name, t.type, t.duration_min AS durationMin, t.min_players AS minPlayers,
              t.max_players AS maxPlayers, t.age_min AS ageMin, t.price_seat AS priceSeat,
              t.price_package AS pricePackage, t.description, t.age_notice AS ageNotice
         FROM theme t JOIN shop sh ON sh.id = t.shop_id
        WHERE t.shop_id = ? AND t.status = 'ACTIVE' AND t.review_status = 'APPROVED'
          AND sh.status = 'ACTIVE'
        ORDER BY t.id`,
      [Number(shopId)],
    );
    if (!themes.length) {
      return [];
    }
    const ids = themes.map((theme) => Number(theme.id));
    const tags = await this.db.query<{ themeId: number; tag: string }>(
      `SELECT theme_id AS themeId, tag FROM theme_tag WHERE theme_id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    const covers = await this.db.query<{ themeId: number; url: string }>(
      `SELECT theme_id AS themeId, url FROM theme_asset
        WHERE asset_type = 'COVER' AND deleted_at IS NULL
          AND theme_id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    const nextSlots = await this.db.query<{ themeId: number; startAt: string }>(
      `SELECT theme_id AS themeId, MIN(start_at) AS startAt FROM slot
        WHERE theme_id IN (${ids.map(() => '?').join(',')})
          AND status IN ('PUBLISHED','LOCKED','CONFIRMED') AND start_at > ?
        GROUP BY theme_id`,
      [...ids, nowLocal()],
    );

    return themes.map((theme) => ({
      id: String(theme.id),
      name: theme.name,
      type: theme.type,
      durationMin: Number(theme.durationMin),
      minPlayers: Number(theme.minPlayers),
      maxPlayers: Number(theme.maxPlayers),
      ageMin: Number(theme.ageMin),
      priceSeat: Number(theme.priceSeat),
      pricePackage: Number(theme.pricePackage),
      description: theme.description,
      ageNotice: theme.ageNotice,
      tags: tags.filter((item) => Number(item.themeId) === Number(theme.id)).map((item) => item.tag),
      coverUrl: covers.find((item) => Number(item.themeId) === Number(theme.id))?.url ?? null,
      nextSlotAt: toIso(
        nextSlots.find((item) => Number(item.themeId) === Number(theme.id))?.startAt ?? null,
      ),
    }));
  }

  async getTheme(themeId: string) {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT t.id, t.shop_id AS shopId, t.name, t.type, t.duration_min AS durationMin,
              t.min_players AS minPlayers, t.max_players AS maxPlayers, t.age_min AS ageMin,
              t.price_seat AS priceSeat, t.price_package AS pricePackage, t.description,
              t.age_notice AS ageNotice, t.filing_status AS filingStatus, t.status,
              t.ai_enabled AS aiEnabled, s.name AS shopName
         FROM theme t JOIN shop s ON s.id = t.shop_id
        WHERE t.id = ? AND t.status = 'ACTIVE' AND t.review_status = 'APPROVED'
          AND s.status = 'ACTIVE'`,
      [Number(themeId)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '主题不存在或已停售' });
    }

    const tags = await this.db.query<{ tag: string }>('SELECT tag FROM theme_tag WHERE theme_id = ?', [
      Number(themeId),
    ]);
    const roles = await this.db.query<Record<string, unknown>>(
      `SELECT role_type AS roleType, SUM(role_count) AS count, difficulty
         FROM theme_role_requirement WHERE theme_id = ? GROUP BY role_type, difficulty`,
      [Number(themeId)],
    );
    const assets = await this.db.query<Record<string, unknown>>(
      `SELECT asset_type AS assetType, url FROM theme_asset
        WHERE theme_id = ? AND deleted_at IS NULL ORDER BY sort_no`,
      [Number(themeId)],
    );
    const slots = await this.listSlots(String(row.shopId), themeId);

    return {
      id: String(row.id),
      shopId: String(row.shopId),
      shopName: row.shopName,
      name: row.name,
      type: row.type,
      durationMin: Number(row.durationMin),
      minPlayers: Number(row.minPlayers),
      maxPlayers: Number(row.maxPlayers),
      ageMin: Number(row.ageMin),
      priceSeat: Number(row.priceSeat),
      pricePackage: Number(row.pricePackage),
      description: row.description,
      ageNotice: row.ageNotice,
      filingStatus: row.filingStatus,
      // 主题级 AI 开关下发给玩家端，用于隐藏入口（D-25）
      aiEnabled: Number(row.aiEnabled ?? 0) === 1,
      tags: tags.map((item) => item.tag),
      roles: roles.map((item) => ({
        roleType: item.roleType,
        count: Number(item.count),
        difficulty: item.difficulty,
      })),
      assets,
      slots,
    };
  }

  async listSlots(shopId: string, themeId?: string, date?: string) {
    const params: unknown[] = [Number(shopId)];
    const filters = [
      "s.status IN ('PUBLISHED','LOCKED','CONFIRMED')",
      's.start_at > ?',
      's.mini_visible = 1',
      "t.status = 'ACTIVE'",
      "t.review_status = 'APPROVED'",
      "sh.status = 'ACTIVE'",
    ];
    params.push(nowLocal());

    if (themeId) {
      filters.push('s.theme_id = ?');
      params.push(Number(themeId));
    }
    if (date) {
      filters.push('DATE(s.start_at) = ?');
      params.push(date);
    } else {
      filters.push('s.start_at < ?');
      params.push(addDays(todayLocal(), 7));
    }

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT s.id, s.theme_id AS themeId, t.name AS themeName, t.type AS themeType,
              r.name AS roomName, s.start_at AS startAt, s.end_at AS endAt,
              s.sale_mode AS saleMode, s.min_players AS minPlayers, s.max_players AS maxPlayers,
              s.package_price AS packagePrice, s.seat_price AS seatPrice,
              s.deposit_type AS depositType, s.deposit_value AS depositValue,
              s.group_deadline AS groupDeadline, s.sold_seats AS soldSeats, s.status
         FROM slot s JOIN theme t ON t.id = s.theme_id JOIN room r ON r.id = s.room_id
         JOIN shop sh ON sh.id = s.shop_id
        WHERE s.shop_id = ? AND ${filters.join(' AND ')}
        ORDER BY s.start_at`,
      params,
    );

    return rows.map((row) => this.mapSlot(row));
  }

  /** 单个场次（小程序确认订单页直达 / 分享链接进入时使用） */
  async getSlot(slotId: string) {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT s.id, s.theme_id AS themeId, t.name AS themeName, t.type AS themeType,
              r.name AS roomName, s.start_at AS startAt, s.end_at AS endAt,
              s.sale_mode AS saleMode, s.min_players AS minPlayers, s.max_players AS maxPlayers,
              s.package_price AS packagePrice, s.seat_price AS seatPrice,
              s.deposit_type AS depositType, s.deposit_value AS depositValue,
              s.group_deadline AS groupDeadline, s.sold_seats AS soldSeats, s.status
         FROM slot s JOIN theme t ON t.id = s.theme_id JOIN room r ON r.id = s.room_id
         JOIN shop sh ON sh.id = s.shop_id
        WHERE s.id = ? AND s.mini_visible = 1 AND sh.status = 'ACTIVE'
          AND t.status = 'ACTIVE' AND t.review_status = 'APPROVED'`,
      [Number(slotId)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '场次不存在或已下架' });
    }
    return this.mapSlot(row);
  }

  private mapSlot(row: Record<string, unknown>) {
    const soldSeats = Number(row.soldSeats);
    const maxPlayers = Number(row.maxPlayers);
    const minPlayers = Number(row.minPlayers);
    return {
      id: String(row.id),
      themeId: String(row.themeId),
      themeName: row.themeName,
      themeType: row.themeType,
      roomName: row.roomName,
      startAt: toIso(row.startAt as string),
      endAt: toIso(row.endAt as string),
      saleMode: row.saleMode,
      minPlayers,
      maxPlayers,
      soldSeats,
      remainingSeats: Math.max(0, maxPlayers - soldSeats),
      packagePrice: Number(row.packagePrice),
      seatPrice: Number(row.seatPrice),
      depositType: row.depositType,
      depositValue: Number(row.depositValue),
      groupDeadline: toIso(row.groupDeadline as string),
      status: row.status,
      groupState: soldSeats >= minPlayers ? 'READY' : soldSeats === 0 ? 'EMPTY' : 'WAITING',
    };
  }

  async getOrder(user: AuthUser, orderId: string) {
    return this.ordersService.detail(user, orderId);
  }

  /** 分享访问归因：写入 share_visit 并累加 share_link 计数（PL-13，异步口径在此同步兜底） */
  async recordShareVisit(dto: ShareVisitDto, user?: AuthUser) {
    const shareNo = String(dto.shareNo ?? '').trim();
    if (!shareNo) {
      throw new NotFoundException({ code: 40400, message: '分享链接不存在' });
    }
    const link = await this.db.queryOne<{
      id: number;
      slotId: number;
      themeId: number;
      shopId: number;
      openCount: number;
      visitorCount: number;
      orderCount: number;
    }>(
      `SELECT id, slot_id AS slotId, theme_id AS themeId, shop_id AS shopId,
              open_count AS openCount, visitor_count AS visitorCount, order_count AS orderCount
         FROM share_link WHERE share_no = ? AND status = 'ACTIVE'`,
      [shareNo],
    );
    if (!link) {
      throw new NotFoundException({ code: 40400, message: '分享链接已失效或被关闭' });
    }

    const rawKey =
      dto.visitorKey?.trim() ||
      (user?.wxUserId ? `wx:${user.wxUserId}` : `anon:${Date.now()}:${Math.random().toString(36).slice(2)}`);
    const visitorKey = createHash('sha256').update(rawKey).digest('hex');
    const existed = await this.db.queryOne<{ id: number }>(
      'SELECT id FROM share_visit WHERE share_link_id = ? AND visitor_key = ? LIMIT 1',
      [link.id, visitorKey],
    );

    await this.db.execute(
      `INSERT INTO share_visit (share_link_id, visitor_key, wx_user_id, is_new_visitor, entry_scene)
       VALUES (?, ?, ?, ?, ?)`,
      [
        link.id,
        visitorKey,
        user?.wxUserId ? Number(user.wxUserId) : null,
        existed ? 0 : 1,
        (dto.entryScene ?? '').slice(0, 64) || null,
      ],
    );
    const isNew = existed ? 0 : 1;
    await this.db.execute(
      'UPDATE share_link SET open_count = open_count + 1, visitor_count = visitor_count + ? WHERE id = ?',
      [isNew, link.id],
    );
    this.logger.log(
      JSON.stringify({
        event: 'share_open',
        shareNo,
        shopId: link.shopId,
        slotId: link.slotId,
        isNewVisitor: Boolean(isNew),
        entryScene: dto.entryScene ?? null,
      }),
    );

    return {
      shareNo,
      shareLinkId: Number(link.id),
      slotId: String(link.slotId),
      themeId: String(link.themeId),
      shopId: String(link.shopId),
      openCount: Number(link.openCount) + 1,
      visitorCount: Number(link.visitorCount) + isNew,
      orderCount: Number(link.orderCount),
    };
  }

  /** 物料码解析：小程序扫码进入时定位门店/主题并记录来路（PRD 2.6） */
  async resolveQr(dto: QrResolveDto, user?: AuthUser) {
    const scene = String(dto.scene ?? '').trim().slice(0, 32);
    if (!scene) {
      throw new NotFoundException({ code: 40400, message: '二维码参数为空' });
    }
    const row = await this.db.queryOne<{
      id: number;
      scene: string;
      shopId: number;
      themeId: number | null;
      material: string;
      channel: string;
      campaignCode: string | null;
    }>(
      `SELECT id, scene, shop_id AS shopId, theme_id AS themeId, material, channel,
              campaign_code AS campaignCode
         FROM qr_code WHERE scene = ? AND status = 'ACTIVE'`,
      [scene],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '二维码无效或已停用' });
    }
    try {
      await this.db.execute(
        `INSERT INTO track_event
           (event_code, app_source, shop_id, wx_user_id, object_type, object_id, props, occurred_at)
         VALUES ('qr_scan', 'MINI', ?, ?, 'qr_code', ?, ?, NOW(3))`,
        [
          row.shopId,
          user?.wxUserId ? Number(user.wxUserId) : null,
          row.id,
          JSON.stringify({ scene: row.scene, material: row.material, channel: row.channel }),
        ],
      );
    } catch {
      // 埋点失败不影响进入主题
    }
    return {
      qrCodeId: String(row.id),
      scene: row.scene,
      shopId: String(row.shopId),
      themeId: row.themeId ? String(row.themeId) : null,
      material: row.material,
      channel: row.channel,
      campaignCode: row.campaignCode,
    };
  }

  track(user: AuthUser | undefined, dto: TrackEventDto) {
    this.logger.log(
      JSON.stringify({
        event: dto.event,
        userId: user?.userId ?? null,
        shopId: dto.shopId ?? null,
        themeId: dto.themeId ?? null,
        slotId: dto.slotId ?? null,
        orderId: dto.orderId ?? null,
        source: dto.source ?? null,
        props: dto.props ?? null,
      }),
    );
    return { tracked: true };
  }
}
