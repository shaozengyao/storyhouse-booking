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
         FROM theme t WHERE t.shop_id = ? AND t.status = 'ACTIVE' ORDER BY t.id`,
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
        WHERE asset_type = 'COVER' AND theme_id IN (${ids.map(() => '?').join(',')})`,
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
              s.name AS shopName
         FROM theme t JOIN shop s ON s.id = t.shop_id
        WHERE t.id = ? AND t.status = 'ACTIVE'`,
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
      `SELECT asset_type AS assetType, url FROM theme_asset WHERE theme_id = ? ORDER BY sort_no`,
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
    const filters = ["s.status IN ('PUBLISHED','LOCKED','CONFIRMED')", 's.start_at > ?', 's.mini_visible = 1'];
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
        WHERE s.id = ? AND s.mini_visible = 1`,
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
