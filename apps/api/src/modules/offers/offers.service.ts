import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { ShopsService } from '../shops/shops.service';
import type { PublishOfferDto } from './dto/offer.dto';

interface OfferRow {
  offerId: number | null;
  offerDate: string | null;
  originalPriceFen: number | null;
  promoPriceFen: number | null;
  offerStatus: 'DRAFT' | 'PUBLISHED' | 'OFFLINE' | 'EXPIRED' | null;
  exposureCount: number | null;
  clickCount: number | null;
  orderCount: number | null;
  slotId: number;
  themeId: number;
  themeName: string;
  themeType: string;
  roomName: string;
  startAt: string;
  endAt: string;
  saleMode: string;
  minPlayers: number;
  maxPlayers: number;
  soldSeats: number;
  groupDeadline: string;
  seatPrice: number;
  packagePrice: number;
  slotStatus: string;
}

/**
 * 今日可约池（PS-30 / PL-23）：
 * - 门店只放「未成局、有余位、未过截止」的场次；
 * - 特价不高于原价，需二次确认并写审计；
 * - 玩家端聚合页只读已放出的场次，并回写曝光/点击。
 */
@Injectable()
export class OffersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly shops: ShopsService,
  ) {}

  /** 玩家端读到的今日可约开关：关闭时不放出任何场次，入口随之隐藏 */
  async publicFeature(shopId: string): Promise<{ enabled: boolean; shopId: string }> {
    const rules = await this.shops.getRules(shopId);
    return { enabled: rules.dailyOfferEnabled, shopId: String(shopId) };
  }

  /** 门店端放量池设置：开关、特价下限比例、推送频率上限 */
  async settings(shopId: string, user: AuthUser) {
    assertShopAccess(user, shopId);
    const rules = await this.shops.getRules(shopId);
    return {
      enabled: rules.dailyOfferEnabled,
      promoMinPriceRatio: rules.promoMinPriceRatio,
      notifyDailyLimit: rules.notifyMarketingDailyLimit,
    };
  }

  private normalizeDate(value?: string): string {
    const text = (value ?? '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : todayLocal();
  }

  private displayStatus(row: OfferRow): 'GROUPABLE' | 'PACKAGE' | 'FULL' | 'CLOSED' | 'GROUPED' {
    const sold = Number(row.soldSeats);
    const max = Number(row.maxPlayers);
    const min = Number(row.minPlayers);
    if (row.slotStatus === 'CONFIRMED' || (min > 0 && sold >= min)) {
      return 'GROUPED';
    }
    if (sold >= max) {
      return 'FULL';
    }
    if (String(row.groupDeadline) <= nowLocal()) {
      return 'CLOSED';
    }
    return row.saleMode === 'PACKAGE' ? 'PACKAGE' : 'GROUPABLE';
  }

  private mapOffer(row: OfferRow) {
    const remaining = Math.max(0, Number(row.maxPlayers) - Number(row.soldSeats));
    return {
      offerId: row.offerId ? String(row.offerId) : null,
      slotId: String(row.slotId),
      themeId: String(row.themeId),
      themeName: row.themeName,
      themeType: row.themeType,
      roomName: row.roomName,
      startAt: toIso(row.startAt),
      endAt: toIso(row.endAt),
      saleMode: row.saleMode,
      minPlayers: Number(row.minPlayers),
      maxPlayers: Number(row.maxPlayers),
      soldSeats: Number(row.soldSeats),
      remainingSeats: remaining,
      groupDeadline: toIso(row.groupDeadline),
      originalPriceFen: Number(row.originalPriceFen ?? row.seatPrice),
      promoPriceFen: Number(row.promoPriceFen ?? row.seatPrice),
      offerStatus: row.offerStatus,
      slotStatus: row.slotStatus,
      displayStatus: this.displayStatus(row),
      exposureCount: Number(row.exposureCount ?? 0),
      clickCount: Number(row.clickCount ?? 0),
      orderCount: Number(row.orderCount ?? 0),
    };
  }

  /** 玩家端：只返回已放出的场次；门店开关关闭时整体不放出（服务端兜底，不依赖前端开关） */
  async publicList(shopId: string, date?: string) {
    const rules = await this.shops.getRules(shopId);
    if (!rules.dailyOfferEnabled) {
      return [];
    }
    const day = this.normalizeDate(date);
    const rows = await this.db.query<OfferRow>(
      `SELECT o.id AS offerId, o.offer_date AS offerDate,
              o.original_price_fen AS originalPriceFen, o.promo_price_fen AS promoPriceFen,
              o.status AS offerStatus, o.exposure_count AS exposureCount,
              o.click_count AS clickCount, o.order_count AS orderCount,
              s.id AS slotId, s.theme_id AS themeId, t.name AS themeName, t.type AS themeType,
              r.name AS roomName, s.start_at AS startAt, s.end_at AS endAt, s.sale_mode AS saleMode,
              s.min_players AS minPlayers, s.max_players AS maxPlayers, s.sold_seats AS soldSeats,
              s.group_deadline AS groupDeadline, s.seat_price AS seatPrice,
              s.package_price AS packagePrice, s.status AS slotStatus
         FROM slot_daily_offer o
         JOIN slot s ON s.id = o.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
        WHERE o.shop_id = ? AND o.offer_date = ? AND o.status = 'PUBLISHED'
          AND s.mini_visible = 1 AND s.status IN ('PUBLISHED','LOCKED','CONFIRMED')
        ORDER BY s.start_at`,
      [Number(shopId), day],
    );
    if (rows.length) {
      try {
        await this.db.execute(
          `UPDATE slot_daily_offer SET exposure_count = exposure_count + 1
            WHERE id IN (${rows.map(() => '?').join(',')})`,
          rows.map((row) => Number(row.offerId)),
        );
      } catch {
        // 曝光计数失败不影响列表
      }
    }
    return rows.map((row) => this.mapOffer(row));
  }

  /** 门店端：今日/明日/后日候选场次（含未放量） */
  async candidates(shopId: string, date: string | undefined, user: AuthUser) {
    assertShopAccess(user, shopId);
    const day = this.normalizeDate(date);
    const rows = await this.db.query<OfferRow & { offerNote: string | null; notifiedAt: string | null }>(
      `SELECT o.id AS offerId, o.offer_date AS offerDate,
              o.original_price_fen AS originalPriceFen, o.promo_price_fen AS promoPriceFen,
              o.status AS offerStatus, o.exposure_count AS exposureCount,
              o.click_count AS clickCount, o.order_count AS orderCount,
              o.note AS offerNote, o.notified_at AS notifiedAt,
              s.id AS slotId, s.theme_id AS themeId, t.name AS themeName, t.type AS themeType,
              r.name AS roomName, s.start_at AS startAt, s.end_at AS endAt, s.sale_mode AS saleMode,
              s.min_players AS minPlayers, s.max_players AS maxPlayers, s.sold_seats AS soldSeats,
              s.group_deadline AS groupDeadline, s.seat_price AS seatPrice,
              s.package_price AS packagePrice, s.status AS slotStatus
         FROM slot s
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
         LEFT JOIN slot_daily_offer o ON o.slot_id = s.id AND o.offer_date = ?
        WHERE s.shop_id = ? AND DATE(s.start_at) = ? AND s.mini_visible = 1
          AND s.status IN ('PUBLISHED','LOCKED')
        ORDER BY s.start_at`,
      [day, Number(shopId), day],
    );

    return rows.map((row) => {
      const displayStatus = this.displayStatus(row);
      const reason = !['GROUPABLE', 'PACKAGE'].includes(displayStatus)
        ? displayStatus === 'GROUPED'
          ? '已成局，不可加入'
          : displayStatus === 'FULL'
            ? '已满场，不可加入'
            : '已过拼场截止'
        : row.offerStatus === 'PUBLISHED'
          ? '已放出'
          : '可加入今日可约';
      return {
        ...this.mapOffer({
          ...row,
          originalPriceFen: row.originalPriceFen ?? Number(row.seatPrice),
          promoPriceFen: row.promoPriceFen ?? Number(row.seatPrice),
        }),
        offerNote: row.offerNote,
        notifiedAt: toIso(row.notifiedAt),
        canJoin: ['GROUPABLE', 'PACKAGE'].includes(displayStatus),
        joinReason: reason,
      };
    });
  }

  /** 加入今日可约池 / 调整特价（二次确认由前端完成，后端校验并审计） */
  async publish(shopId: string, dto: PublishOfferDto, user: AuthUser) {
    assertShopAccess(user, shopId);
    const rules = await this.shops.getRules(shopId);
    if (!rules.dailyOfferEnabled) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '今日可约已在门店设置中关闭，请先开启后再放量',
      });
    }
    const slot = await this.db.queryOne<{
      id: number;
      shopId: number;
      startAt: string;
      groupDeadline: string;
      status: string;
      miniVisible: number;
      saleMode: string;
      minPlayers: number;
      maxPlayers: number;
      soldSeats: number;
      seatPrice: number;
      packagePrice: number;
    }>(
      `SELECT id, shop_id AS shopId, start_at AS startAt, group_deadline AS groupDeadline, status,
              mini_visible AS miniVisible, sale_mode AS saleMode, min_players AS minPlayers,
              max_players AS maxPlayers, sold_seats AS soldSeats, seat_price AS seatPrice,
              package_price AS packagePrice
         FROM slot WHERE id = ? AND shop_id = ?`,
      [Number(dto.slotId), Number(shopId)],
    );
    if (!slot) {
      throw new NotFoundException({ code: 40400, message: '场次不存在或不属于当前门店' });
    }
    if (!['PUBLISHED', 'LOCKED'].includes(slot.status)) {
      throw new UnprocessableEntityException({ code: 42200, message: '仅已发布或锁定的场次可加入今日可约' });
    }
    if (!Number(slot.miniVisible)) {
      throw new UnprocessableEntityException({ code: 42200, message: '该场次未在小程序展示，不能放量' });
    }
    if (String(slot.startAt) <= nowLocal()) {
      throw new UnprocessableEntityException({ code: 42200, message: '场次已开场，不能加入今日可约' });
    }
    if (String(slot.groupDeadline) <= nowLocal()) {
      throw new UnprocessableEntityException({ code: 42200, message: '已过拼场截止时间，不能加入今日可约' });
    }
    const soldSeats = Number(slot.soldSeats);
    if (soldSeats >= Number(slot.maxPlayers)) {
      throw new UnprocessableEntityException({ code: 42200, message: '场次已满，不能加入今日可约' });
    }
    if (soldSeats >= Number(slot.minPlayers)) {
      throw new UnprocessableEntityException({ code: 42200, message: '场次已成局，不能加入今日可约' });
    }

    const originalPriceFen = slot.saleMode === 'PACKAGE' ? Number(slot.packagePrice) : Number(slot.seatPrice);
    const promoPriceFen = Number(dto.promoPriceFen ?? originalPriceFen);
    if (promoPriceFen > originalPriceFen) {
      throw new UnprocessableEntityException({ code: 42200, message: '特价不能高于原价' });
    }
    if (promoPriceFen < 100) {
      throw new UnprocessableEntityException({ code: 42200, message: '特价不能低于 1 元' });
    }
    if (rules.promoMinPriceRatio > 0) {
      const floorFen = Math.ceil(originalPriceFen * rules.promoMinPriceRatio);
      if (promoPriceFen < floorFen) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: `特价不能低于原价的 ${Math.round(rules.promoMinPriceRatio * 100)}%（最低 ${(floorFen / 100).toFixed(2)} 元）`,
        });
      }
    }
    const offerDate = dto.offerDate ?? String(slot.startAt).slice(0, 10);

    const existing = await this.db.queryOne<{ id: number; promoPriceFen: number; status: string }>(
      'SELECT id, promo_price_fen AS promoPriceFen, status FROM slot_daily_offer WHERE slot_id = ? AND offer_date = ?',
      [slot.id, offerDate],
    );
    if (existing) {
      await this.db.execute(
        `UPDATE slot_daily_offer
            SET original_price_fen = ?, promo_price_fen = ?, status = 'PUBLISHED',
                published_at = NOW(), note = ?, added_by = ?
          WHERE id = ?`,
        [originalPriceFen, promoPriceFen, dto.note ?? null, Number(user.userId), existing.id],
      );
    } else {
      await this.db.execute(
        `INSERT INTO slot_daily_offer
           (shop_id, slot_id, offer_date, original_price_fen, promo_price_fen, status,
            added_by, published_at, note)
         VALUES (?, ?, ?, ?, ?, 'PUBLISHED', ?, NOW(), ?)`,
        [Number(shopId), slot.id, offerDate, originalPriceFen, promoPriceFen, Number(user.userId), dto.note ?? null],
      );
    }

    await this.audit.write({
      shopId: Number(shopId),
      actor: user,
      action: 'DAILY_OFFER_PUBLISH',
      objectType: 'slot_daily_offer',
      objectId: existing?.id ?? slot.id,
      before: existing ? { promoPriceFen: Number(existing.promoPriceFen), status: existing.status } : null,
      after: { slotId: slot.id, offerDate, originalPriceFen, promoPriceFen, note: dto.note ?? null },
    });

    return {
      slotId: String(slot.id),
      offerDate,
      originalPriceFen,
      promoPriceFen,
      status: 'PUBLISHED',
      updated: Boolean(existing),
    };
  }

  async offline(shopId: string, offerId: string, user: AuthUser) {
    assertShopAccess(user, shopId);
    const offer = await this.db.queryOne<{ id: number; slotId: number; offerDate: string; status: string }>(
      `SELECT id, slot_id AS slotId, offer_date AS offerDate, status
         FROM slot_daily_offer WHERE id = ? AND shop_id = ?`,
      [Number(offerId), Number(shopId)],
    );
    if (!offer) {
      throw new NotFoundException({ code: 40400, message: '今日可约记录不存在' });
    }
    await this.db.execute(
      `UPDATE slot_daily_offer SET status = 'OFFLINE' WHERE id = ?`,
      [offer.id],
    );
    await this.audit.write({
      shopId: Number(shopId),
      actor: user,
      action: 'DAILY_OFFER_OFFLINE',
      objectType: 'slot_daily_offer',
      objectId: offer.id,
      before: { status: offer.status },
      after: { status: 'OFFLINE' },
    });
    return { offerId: String(offer.id), status: 'OFFLINE' };
  }

  /** 一键通知（mock）：频率上限默认 1 次/天/店；V2.0 不接真实订阅消息 */
  async notify(shopId: string, offerId: string, user: AuthUser) {
    assertShopAccess(user, shopId);
    const rules = await this.shops.getRules(shopId);
    if (!rules.dailyOfferEnabled) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '今日可约已在门店设置中关闭，请先开启后再推送',
      });
    }
    const offer = await this.db.queryOne<{ id: number; status: string; notifiedAt: string | null }>(
      `SELECT id, status, notified_at AS notifiedAt
         FROM slot_daily_offer WHERE id = ? AND shop_id = ?`,
      [Number(offerId), Number(shopId)],
    );
    if (!offer) {
      throw new NotFoundException({ code: 40400, message: '今日可约记录不存在' });
    }
    if (offer.status !== 'PUBLISHED') {
      throw new UnprocessableEntityException({ code: 42200, message: '仅已放出的场次可通知' });
    }
    const today = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM slot_daily_offer
        WHERE shop_id = ? AND notified_at IS NOT NULL AND DATE(notified_at) = ?`,
      [Number(shopId), todayLocal()],
    );
    if (Number(today?.total ?? 0) >= rules.notifyMarketingDailyLimit) {
      throw new ConflictException({
        code: 40900,
        message: `今日已推送过今日可约，按频率上限 ${rules.notifyMarketingDailyLimit} 次/天/店，请明天再试`,
      });
    }
    await this.db.execute('UPDATE slot_daily_offer SET notified_at = NOW() WHERE id = ?', [offer.id]);
    await this.audit.write({
      shopId: Number(shopId),
      actor: user,
      action: 'DAILY_OFFER_NOTIFY',
      objectType: 'slot_daily_offer',
      objectId: offer.id,
      after: { mock: true, channel: 'MINI_SUBSCRIBE' },
    });
    return {
      offerId: String(offer.id),
      notifiedAt: toIso(nowLocal()),
      audienceCount: 0,
      mock: true,
      notice: '演示环境不发送真实订阅消息，仅记录通知时间与审计',
    };
  }

  /** 玩家点击场次：点击计数 + 埋点 */
  async click(offerId: string) {
    const offer = await this.db.queryOne<{ id: number; slotId: number; shopId: number }>(
      'SELECT id, slot_id AS slotId, shop_id AS shopId FROM slot_daily_offer WHERE id = ?',
      [Number(offerId)],
    );
    if (!offer) {
      throw new NotFoundException({ code: 40400, message: '今日可约记录不存在' });
    }
    try {
      await this.db.execute('UPDATE slot_daily_offer SET click_count = click_count + 1 WHERE id = ?', [
        offer.id,
      ]);
      await this.db.execute(
        `INSERT INTO track_event (event_code, app_source, shop_id, object_type, object_id, props, occurred_at)
         VALUES ('today_slot_click', 'MINI', ?, 'slot', ?, ?, NOW(3))`,
        [offer.shopId, offer.slotId, JSON.stringify({ offerId: offer.id })],
      );
    } catch {
      // 计数失败不影响跳转
    }
    return { offerId: String(offer.id), tracked: true };
  }
}
