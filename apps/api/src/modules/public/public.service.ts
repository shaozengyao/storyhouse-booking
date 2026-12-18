import { createHash } from 'crypto';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { addDays, nowLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { AddonsService } from '../addons/addons.service';
import { CharactersService } from '../characters/characters.service';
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
    private readonly characters: CharactersService,
    private readonly addons: AddonsService,
  ) {}

  async getShop(shopId: string) {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT s.id, s.name, s.city, s.address, s.phone, s.business_open_time AS businessOpenTime,
              s.business_close_time AS businessCloseTime, s.status,
              (SELECT COUNT(*) FROM theme t
                WHERE t.shop_id = s.id AND t.status = 'ACTIVE' AND t.review_status = 'APPROVED') AS themeCount
         FROM shop s WHERE s.id = ? AND s.status = 'ACTIVE'`,
      [Number(shopId)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '门店不存在或已停用' });
    }
    return { ...row, id: String(row.id), themeCount: Number(row.themeCount ?? 0) };
  }

  async listThemes(shopId: string) {
    const themes = await this.db.query<Record<string, unknown>>(
      `SELECT t.id, t.name, t.type, t.duration_min AS durationMin, t.min_players AS minPlayers,
              t.max_players AS maxPlayers, t.age_min AS ageMin, t.price_seat AS priceSeat,
              t.price_package AS pricePackage, t.description, t.age_notice AS ageNotice,
              t.horror_level AS horrorLevel, t.difficulty_level AS difficultyLevel,
              t.selling_points AS sellingPoints, t.filing_status AS filingStatus,
              t.filing_no AS filingNo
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
      horrorLevel: Number(theme.horrorLevel ?? 0),
      difficultyLevel: Number(theme.difficultyLevel ?? 0),
      sellingPoints: this.splitSellingPoints(theme.sellingPoints),
      filingNo: theme.filingStatus === 'FILED' ? ((theme.filingNo as string | null) ?? null) : null,
      tags: tags
        .filter((item) => Number(item.themeId) === Number(theme.id))
        .map((item) => item.tag),
      coverUrl: covers.find((item) => Number(item.themeId) === Number(theme.id))?.url ?? null,
      nextSlotAt: toIso(
        nextSlots.find((item) => Number(item.themeId) === Number(theme.id))?.startAt ?? null,
      ),
    }));
  }

  /**
   * B2.7-1 可加购项（玩家只读）：
   * - 不传 slotId 时返回主题级可加购项（主题详情用）；
   * - 传 slotId 时附带本场余量、建议到场时间与售罄说明（下单页用）。
   * 玩家端一律不出现可点购买入口，线上开关固定关闭。
   */
  async getThemeAddons(themeId: string, slotId?: string) {
    const theme = await this.db.queryOne<{ id: number; shopId: number }>(
      `SELECT t.id, t.shop_id AS shopId
         FROM theme t JOIN shop s ON s.id = t.shop_id
        WHERE t.id = ? AND t.status = 'ACTIVE' AND t.review_status = 'APPROVED'
          AND s.status = 'ACTIVE'`,
      [Number(themeId)],
    );
    if (!theme) {
      throw new NotFoundException({ code: 40400, message: '主题不存在或已停售' });
    }
    if (slotId) {
      return this.addons.listPublicSlotAddons(Number(theme.id), Number(theme.shopId), slotId);
    }
    const onlineEnabled = await this.addons.getOnlineAddonEnabled(Number(theme.shopId));
    return {
      addons: await this.addons.listPublicThemeAddons(Number(theme.id), Number(theme.shopId)),
      onlinePurchaseEnabled: onlineEnabled,
      notice: onlineEnabled
        ? '在线预订不预付，到店付款；最终以门店确认为准'
        : '加购服务到店在前台办理，本页只做展示，不线上收款',
    };
  }

  async getTheme(themeId: string) {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT t.id, t.shop_id AS shopId, t.name, t.type, t.duration_min AS durationMin,
              t.min_players AS minPlayers, t.max_players AS maxPlayers, t.age_min AS ageMin,
              t.price_seat AS priceSeat, t.price_package AS pricePackage, t.description,
              t.age_notice AS ageNotice, t.filing_status AS filingStatus, t.filing_no AS filingNo, t.status,
              t.horror_level AS horrorLevel, t.difficulty_level AS difficultyLevel,
              t.selling_points AS sellingPoints,
              t.ai_enabled AS aiEnabled, s.name AS shopName
         FROM theme t JOIN shop s ON s.id = t.shop_id
        WHERE t.id = ? AND t.status = 'ACTIVE' AND t.review_status = 'APPROVED'
          AND s.status = 'ACTIVE'`,
      [Number(themeId)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '主题不存在或已停售' });
    }

    const tags = await this.db.query<{ tag: string }>(
      'SELECT tag FROM theme_tag WHERE theme_id = ?',
      [Number(themeId)],
    );
    // 员工排班口径不下发玩家端：只保留「本场共几位演职人员」的数量，供详情页表达阵容规模
    const cast = await this.db.queryOne<Record<string, unknown>>(
      `SELECT COALESCE(SUM(role_count), 0) AS castCount
         FROM theme_role_requirement WHERE theme_id = ?`,
      [Number(themeId)],
    );
    const assets = await this.db.query<Record<string, unknown>>(
      `SELECT asset_type AS assetType, url FROM theme_asset
        WHERE theme_id = ? AND deleted_at IS NULL ORDER BY sort_no`,
      [Number(themeId)],
    );
    const slots = await this.listSlots(String(row.shopId), themeId);
    // B2.6：角色/服装随详情下发；含服装由门店配置决定，默认 false 不对外承诺
    const characters = await this.characters.loadPublicCharacters(Number(themeId));
    const costumeIncluded = await this.characters.getCostumeIncluded(Number(row.shopId));
    // B2.7：可加购项下发；开关开启时标记「在线预订 · 到店付款」，关闭时仅到店加购
    const addons = await this.addons.listPublicThemeAddons(Number(themeId), Number(row.shopId));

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
      horrorLevel: Number(row.horrorLevel ?? 0),
      difficultyLevel: Number(row.difficultyLevel ?? 0),
      sellingPoints: this.splitSellingPoints(row.sellingPoints),
      filingStatus: row.filingStatus,
      // 未备案（NOT_FILED/PENDING）不下发编号，避免页面出现「已备案」暗示
      filingNo: row.filingStatus === 'FILED' ? ((row.filingNo as string | null) ?? null) : null,
      // 主题级 AI 开关下发给玩家端，用于隐藏入口（D-25）
      aiEnabled: Number(row.aiEnabled ?? 0) === 1,
      tags: tags.map((item) => item.tag),
      castSummary: { count: Number(cast?.castCount ?? 0) },
      characters,
      costumeIncluded,
      addons,
      assets: assets.map((item) => ({
        assetType: item.assetType,
        url: item.url,
      })),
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
    const remainingSeats = Math.max(0, maxPlayers - soldSeats);
    const status = String(row.status ?? '');
    const saleMode = String(row.saleMode ?? 'GROUP');
    const startAt = String(row.startAt ?? '');
    const groupDeadline = row.groupDeadline ? String(row.groupDeadline) : null;
    const now = nowLocal();
    const finished = ['CONFIRMED', 'IN_PROGRESS', 'DONE', 'CANCELLED', 'RESETTING'].includes(status);
    const started = Boolean(startAt) && startAt <= now;
    const deadlinePassed = Boolean(groupDeadline && groupDeadline <= now);
    const needPlayers = Math.max(0, minPlayers - soldSeats);
    const isPackage = saleMode === 'PACKAGE';

    // 可订口径与下单校验保持一致：
    // - 拼场首单会把场次置为 LOCKED，但截止前且有余位时仍可加入（文案「待成局」而非「已截止」）；
    // - 包场一旦被订走或非 PUBLISHED 不可加入。
    let orderable = false;
    let orderBlockedReason: string | null = null;
    let stateText = '';
    if (finished || started) {
      stateText = status === 'CANCELLED' ? '已取消' : '已成局';
      orderBlockedReason =
        status === 'CANCELLED' ? '该场次已取消，看看其他场次' : '该场次已成局，看看其他场次';
    } else if (isPackage) {
      orderable = status === 'PUBLISHED' && soldSeats === 0;
      stateText = soldSeats > 0 ? '已被订走' : '整场可包';
      orderBlockedReason = soldSeats > 0 ? '这场包场已被订走' : null;
    } else if (deadlinePassed) {
      stateText = '拼场已截止';
      orderBlockedReason = '拼场已截止，可选择包场或邻近场次';
    } else if (remainingSeats <= 0) {
      stateText = '已满员，待成局';
      orderBlockedReason = '本场已满员，看看其他场次';
    } else {
      orderable = ['PUBLISHED', 'LOCKED'].includes(status);
      stateText = needPlayers > 0 ? `待成局 · 还差 ${needPlayers} 人` : '人数已达标，待成局';
      orderBlockedReason = orderable ? null : '该场次当前不可预订，请选择其他场次';
    }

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
      remainingSeats,
      packagePrice: Number(row.packagePrice),
      seatPrice: Number(row.seatPrice),
      depositType: row.depositType,
      depositValue: Number(row.depositValue),
      groupDeadline: toIso(row.groupDeadline as string),
      status: row.status,
      groupState: soldSeats >= minPlayers ? 'READY' : soldSeats === 0 ? 'EMPTY' : 'WAITING',
      orderable,
      orderBlockedReason,
      stateText,
      needPlayers,
    };
  }

  /**
   * 分享落地（PL-13 / AC-B25-3-03）：免登录返回门店、主题与场次进度。
   * 门店归属只认 share_link.shop_id，不接受 query 覆盖，避免归因污染；
   * 一律不返回内部枚举（review_status / slot.status 原值）与任何订单、玩家信息。
   */
  async getShareLanding(shareNo: string) {
    const no = String(shareNo ?? '').trim();
    if (!no) {
      throw new NotFoundException({ code: 40400, message: '分享链接不存在' });
    }
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT l.share_no AS shareNo, sh.id AS shopId, sh.name AS shopName, sh.address, sh.phone,
              u.nickname AS inviterName,
              t.id AS themeId, t.name AS themeName,
              s.id AS slotId, s.start_at AS startAt, s.sold_seats AS soldSeats,
              s.min_players AS minPlayers, s.max_players AS maxPlayers, s.status AS slotStatus,
              r.name AS roomName,
              (SELECT a.url FROM theme_asset a
                WHERE a.theme_id = t.id AND a.asset_type = 'COVER' AND a.deleted_at IS NULL
                ORDER BY a.sort_no LIMIT 1) AS coverUrl
         FROM share_link l
         JOIN shop sh ON sh.id = l.shop_id
         JOIN theme t ON t.id = l.theme_id
         JOIN slot s ON s.id = l.slot_id
         JOIN room r ON r.id = s.room_id
         LEFT JOIN wx_user u ON u.id = l.inviter_wx_user_id
        WHERE l.share_no = ? AND l.status = 'ACTIVE'
          AND sh.status = 'ACTIVE' AND t.status = 'ACTIVE' AND t.review_status = 'APPROVED'`,
      [no],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '这场戏的邀请已结束，去看看其他场次' });
    }

    const slotStatus = String(row.slotStatus);
    const statusText = this.shareSlotStatusText(slotStatus);
    const minPlayers = Number(row.minPlayers);
    const soldSeats = Number(row.soldSeats);
    const need = Math.max(0, minPlayers - soldSeats);
    const needText = ['CANCELLED'].includes(slotStatus)
      ? '本场已取消'
      : ['CONFIRMED', 'IN_PROGRESS'].includes(slotStatus) || need === 0
        ? '已成局，等你入场'
        : `还差 ${need} 人`;
    return {
      shareNo: no,
      inviterName: (row.inviterName as string | null) || '一位玩家',
      needText,
      shareable: slotStatus !== 'CANCELLED' && slotStatus !== 'DONE',
      shop: {
        id: String(row.shopId),
        name: row.shopName,
        address: row.address,
        phone: row.phone ?? null,
      },
      theme: {
        id: String(row.themeId),
        name: row.themeName,
        coverUrl: row.coverUrl ?? null,
      },
      slot: {
        id: String(row.slotId),
        startAt: toIso(row.startAt as string),
        roomName: row.roomName,
        soldSeats,
        minPlayers,
        remainingSeats: Math.max(0, Number(row.maxPlayers) - soldSeats),
        status: statusText,
      },
    };
  }

  /** 分享文案回写（≤40 字，卡片可编辑后分享） */
  async updateShareCopy(shareNo: string, copy: string) {
    const no = String(shareNo ?? '').trim();
    const text = String(copy ?? '').trim();
    const updated = await this.db.execute(
      `UPDATE share_link SET card_copy = ? WHERE share_no = ? AND status = 'ACTIVE'`,
      [text, no],
    );
    if (!no || Number(updated.affectedRows ?? 0) === 0) {
      throw new NotFoundException({ code: 40400, message: '分享链接不存在或已失效' });
    }
    return { shareNo: no, cardCopy: text };
  }

  /** 场次状态对外文案：内部枚举不外泄（规格 §2.5） */
  private shareSlotStatusText(status: string): string {
    if (status === 'CANCELLED') return '已取消';
    if (status === 'DONE') return '已结束';
    if (['CONFIRMED', 'IN_PROGRESS'].includes(status)) return '已成局';
    return '可拼场';
  }

  /** 卖点字段按 `|` 拆分，最多 3 条，空值不占位（AC-B25-3-07） */
  private splitSellingPoints(raw: unknown): string[] {
    return String(raw ?? '')
      .split('|')
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 3);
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
      (user?.wxUserId
        ? `wx:${user.wxUserId}`
        : `anon:${Date.now()}:${Math.random().toString(36).slice(2)}`);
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
    const scene = String(dto.scene ?? '')
      .trim()
      .slice(0, 32);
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

  /** 关键埋点落 track_event（只追加），失败不静默：授权缺失时由 e2e/告警暴露 */
  async track(user: AuthUser | undefined, dto: TrackEventDto) {
    const eventCode = String(dto.event ?? '')
      .trim()
      .slice(0, 40);
    if (!eventCode) {
      return { tracked: false };
    }
    const source = String(dto.source ?? 'mini').toUpperCase();
    const appSource = ['MINI', 'STORE', 'OPS', 'STAFF', 'SYSTEM'].includes(source)
      ? source
      : 'MINI';

    // 归因对象只取一个主对象，其余 ID 留在 props，避免 object_id 语义漂移
    let objectType: string | null = null;
    let objectId: number | null = null;
    if (dto.slotId) {
      objectType = 'slot';
      objectId = Number(dto.slotId);
    } else if (dto.orderId) {
      objectType = 'order';
      objectId = Number(dto.orderId);
    } else if (dto.themeId) {
      objectType = 'theme';
      objectId = Number(dto.themeId);
    } else if (dto.shopId) {
      objectType = 'shop';
      objectId = Number(dto.shopId);
    }

    const props = JSON.stringify({
      ...(dto.props ?? {}),
      shopId: dto.shopId ?? null,
      themeId: dto.themeId ?? null,
      slotId: dto.slotId ?? null,
      orderId: dto.orderId ?? null,
      source: dto.source ?? 'mini',
    });

    const result = await this.db.execute(
      `INSERT INTO track_event
         (event_code, app_source, shop_id, wx_user_id, object_type, object_id, props, occurred_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW(3))`,
      [
        eventCode,
        appSource,
        dto.shopId ? Number(dto.shopId) : null,
        user?.wxUserId ? Number(user.wxUserId) : null,
        objectType,
        objectId !== null && Number.isFinite(objectId) ? objectId : null,
        props,
      ],
    );
    return { tracked: true, eventId: String(result.insertId) };
  }
}
