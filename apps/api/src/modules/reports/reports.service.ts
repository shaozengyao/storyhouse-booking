import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { addDays, nowLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';

@Injectable()
export class ReportsService {
  constructor(private readonly db: DatabaseService) {}

  async overview(user: AuthUser, shopId: string, date?: string) {
    assertShopAccess(user, shopId);
    const day = date ?? todayLocal();
    const numericShopId = Number(shopId);

    const slots = await this.db.query<Record<string, unknown>>(
      `SELECT s.id, s.start_at AS startAt, s.end_at AS endAt, s.status, s.sold_seats AS soldSeats,
              s.max_players AS maxPlayers, s.min_players AS minPlayers, s.group_deadline AS groupDeadline,
              s.sale_mode AS saleMode, t.name AS themeName, r.name AS roomName,
              (SELECT COUNT(*) FROM task k WHERE k.slot_id = s.id AND k.status = 'PENDING') AS pendingTasks,
              (SELECT COUNT(*) FROM booking_order o WHERE o.slot_id = s.id
                 AND o.status NOT IN ('CANCELLED','REFUNDED')) AS orderCount
         FROM slot s JOIN theme t ON t.id = s.theme_id JOIN room r ON r.id = s.room_id
        WHERE s.shop_id = ? AND DATE(s.start_at) = ?
        ORDER BY s.start_at`,
      [numericShopId, day],
    );

    const slotIds = slots.map((slot) => Number(slot.id));
    const attendanceRows = slotIds.length
      ? await this.db.query<{ total: number }>(
          `SELECT COALESCE(SUM(seats),0) AS total FROM booking_order
            WHERE slot_id IN (${slotIds.map(() => '?').join(',')})
              AND status IN ('CHECKED_IN','IN_PROGRESS','COMPLETED')`,
          slotIds,
        )
      : [{ total: 0 }];

    const opened = slots.filter((slot) =>
      ['IN_PROGRESS', 'RESETTING', 'DONE'].includes(String(slot.status)),
    );
    const capacity = opened.reduce((sum, slot) => sum + Number(slot.maxPlayers), 0);
    const attendance = Number(attendanceRows[0]?.total ?? 0);

    const orderStats = await this.db.queryOne<{
      total: number;
      completed: number;
      groupTotal: number;
      groupConfirmed: number;
      revenue: number;
    }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN o.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed,
              SUM(CASE WHEN o.mode = 'GROUP' THEN 1 ELSE 0 END) AS groupTotal,
              SUM(CASE WHEN o.mode = 'GROUP' AND o.status IN ('CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED') THEN 1 ELSE 0 END) AS groupConfirmed,
              COALESCE(SUM(CASE WHEN DATE(o.paid_at) = ? THEN o.paid_amount ELSE 0 END), 0) AS revenue
         FROM booking_order o JOIN slot s ON s.id = o.slot_id
        WHERE s.shop_id = ? AND DATE(s.start_at) = ?`,
      [day, numericShopId, day],
    );

    // 实收 = 支付 − 退款（PRD v2 R-27 / D-07）
    const refundStats = await this.db.queryOne<{ refunded: number }>(
      `SELECT COALESCE(SUM(r.amount), 0) AS refunded
         FROM refund_record r JOIN booking_order o ON o.id = r.order_id
        WHERE o.shop_id = ? AND r.status = 'SUCCESS'
          AND DATE(COALESCE(r.finished_at, r.created_at)) = ?`,
      [numericShopId, day],
    );

    const pendingGroup = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(DISTINCT o.slot_id) AS total FROM booking_order o
        WHERE o.shop_id = ? AND o.status = 'PENDING_GROUP'`,
      [numericShopId],
    );

    const pendingDispatch = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(DISTINCT c.slot_id) AS total
         FROM v_slot_role_coverage c JOIN slot s ON s.id = c.slot_id
        WHERE s.shop_id = ? AND s.status IN ('PUBLISHED','LOCKED','CONFIRMED') AND c.gap_count > 0
          AND DATE(s.start_at) BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 2 DAY)`,
      [numericShopId],
    );

    const pendingConfirm = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE s.shop_id = ? AND k.status = 'PENDING'`,
      [numericShopId],
    );

    const pendingOpen = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM slot s
        WHERE s.shop_id = ? AND s.status = 'CONFIRMED' AND DATE(s.start_at) = ?
          AND NOT EXISTS (SELECT 1 FROM checklist_record c
                           WHERE c.slot_id = s.id AND c.type = 'OPEN' AND c.status = 'COMPLETED')`,
      [numericShopId, day],
    );

    const pendingReset = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM slot WHERE shop_id = ? AND status = 'RESETTING'`,
      [numericShopId],
    );

    const refundFailed = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM refund_record r
        JOIN booking_order o ON o.id = r.order_id
       WHERE o.shop_id = ? AND r.status = 'FAILED'`,
      [numericShopId],
    );

    const todaySlots = slots.length;
    const publishedSlots = slots.filter((slot) => slot.status !== 'DRAFT').length;
    const grossRevenue = Number(orderStats?.revenue ?? 0);
    const refundAmount = Number(refundStats?.refunded ?? 0);
    const netRevenue = Math.max(0, grossRevenue - refundAmount);
    const completedOrders = Number(orderStats?.completed ?? 0);

    return {
      date: day,
      kpis: {
        todaySlots,
        publishedSlots,
        todayOrders: Number(orderStats?.total ?? 0),
        occupancyRate: capacity ? Math.round((attendance / capacity) * 1000) / 10 : 0,
        groupSuccessRate: Number(orderStats?.groupTotal ?? 0)
          ? Math.round((Number(orderStats?.groupConfirmed ?? 0) / Number(orderStats?.groupTotal ?? 1)) * 1000) / 10
          : 0,
        grossRevenue,
        refundAmount,
        revenue: netRevenue,
        completedOrders,
        // 客单价分母为已完成订单，不是全部订单（D-07）
        avgTicket: completedOrders ? Math.round(netRevenue / completedOrders) : 0,
      },
      pending: {
        pendingGroup: Number(pendingGroup?.total ?? 0),
        pendingDispatch: Number(pendingDispatch?.total ?? 0),
        pendingConfirm: Number(pendingConfirm?.total ?? 0),
        pendingOpen: Number(pendingOpen?.total ?? 0),
        pendingReset: Number(pendingReset?.total ?? 0),
        refundFailed: Number(refundFailed?.total ?? 0),
      },
      timeline: slots.map((slot) => ({
        id: String(slot.id),
        themeName: slot.themeName,
        roomName: slot.roomName,
        startAt: toIso(slot.startAt as string),
        endAt: toIso(slot.endAt as string),
        status: slot.status,
        soldSeats: Number(slot.soldSeats),
        maxPlayers: Number(slot.maxPlayers),
        saleMode: slot.saleMode,
        orderCount: Number(slot.orderCount ?? 0),
        pendingTasks: Number(slot.pendingTasks ?? 0),
      })),
    };
  }

  async occupancy(user: AuthUser, shopId: string, from?: string, to?: string) {
    assertShopAccess(user, shopId);
    const start = from ?? this.daysAgo(6);
    const end = to ?? todayLocal();

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT DATE(s.start_at) AS date,
              COUNT(*) AS slots,
              SUM(CASE WHEN s.status IN ('IN_PROGRESS','RESETTING','DONE') THEN 1 ELSE 0 END) AS openedSlots,
              SUM(CASE WHEN s.status = 'CANCELLED' THEN 1 ELSE 0 END) AS cancelledSlots,
              SUM(CASE WHEN s.status IN ('IN_PROGRESS','RESETTING','DONE') THEN s.max_players ELSE 0 END) AS capacity,
              SUM(CASE WHEN s.status = 'CANCELLED' THEN 0 ELSE s.sold_seats END) AS soldSeats
         FROM slot s
        WHERE s.shop_id = ? AND DATE(s.start_at) BETWEEN ? AND ?
        GROUP BY DATE(s.start_at) ORDER BY date`,
      [Number(shopId), start, end],
    );

    const attendance = await this.db.query<Record<string, unknown>>(
      `SELECT DATE(s.start_at) AS date, COALESCE(SUM(o.seats),0) AS attendance
         FROM booking_order o JOIN slot s ON s.id = o.slot_id
        WHERE s.shop_id = ? AND DATE(s.start_at) BETWEEN ? AND ?
          AND o.status IN ('CHECKED_IN','IN_PROGRESS','COMPLETED')
        GROUP BY DATE(s.start_at)`,
      [Number(shopId), start, end],
    );

    return rows.map((row) => {
      const capacity = Number(row.capacity ?? 0);
      const attended = Number(
        attendance.find((item) => String(item.date) === String(row.date))?.attendance ?? 0,
      );
      const slots = Number(row.slots ?? 0);
      return {
        date: String(row.date).slice(0, 10),
        slots,
        openedSlots: Number(row.openedSlots ?? 0),
        cancelledSlots: Number(row.cancelledSlots ?? 0),
        capacity,
        soldSeats: Number(row.soldSeats ?? 0),
        attendance: attended,
        occupancyRate: capacity ? Math.round((attended / capacity) * 1000) / 10 : 0,
        emptyRate: slots ? Math.round((Number(row.cancelledSlots ?? 0) / slots) * 1000) / 10 : 0,
      };
    });
  }

  async groups(user: AuthUser, shopId: string, from?: string, to?: string) {
    assertShopAccess(user, shopId);
    const start = from ?? this.daysAgo(6);
    const end = to ?? todayLocal();

    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT
              SUM(CASE WHEN o.status IN ('CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED') THEN 1 ELSE 0 END) AS confirmed,
              SUM(CASE WHEN o.status IN ('CANCELLED','REFUNDING','REFUNDED') THEN 1 ELSE 0 END) AS failed,
              SUM(CASE WHEN o.status = 'PENDING_GROUP' THEN 1 ELSE 0 END) AS pending
         FROM booking_order o JOIN slot s ON s.id = o.slot_id
        WHERE o.shop_id = ? AND o.mode = 'GROUP' AND DATE(s.start_at) BETWEEN ? AND ?`,
      [Number(shopId), start, end],
    );

    const confirmed = Number(row?.confirmed ?? 0);
    const failed = Number(row?.failed ?? 0);
    const pending = Number(row?.pending ?? 0);
    const total = confirmed + failed + pending;
    return {
      from: start,
      to: end,
      total,
      confirmed,
      failed,
      successRate: total ? Math.round((confirmed / total) * 1000) / 10 : 0,
      pending,
    };
  }

  async themes(user: AuthUser, shopId: string, from?: string, to?: string) {
    assertShopAccess(user, shopId);
    const start = from ?? this.daysAgo(6);
    const end = to ?? todayLocal();

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT t.id AS themeId, t.name AS themeName, t.type,
              COUNT(DISTINCT s.id) AS slots,
              COALESCE(SUM(s.sold_seats),0) AS soldSeats,
              COALESCE(SUM(s.max_players),0) AS capacity,
              COALESCE(SUM((SELECT COALESCE(SUM(o.paid_amount),0) FROM booking_order o
                             WHERE o.slot_id = s.id AND o.status NOT IN ('CANCELLED','REFUNDED'))),0) AS revenue
         FROM theme t LEFT JOIN slot s
           ON s.theme_id = t.id AND DATE(s.start_at) BETWEEN ? AND ?
        WHERE t.shop_id = ?
        GROUP BY t.id, t.name, t.type
        ORDER BY soldSeats DESC, slots DESC`,
      [start, end, Number(shopId)],
    );

    return rows.map((row) => ({
      themeId: String(row.themeId),
      themeName: row.themeName,
      type: row.type,
      slots: Number(row.slots ?? 0),
      soldSeats: Number(row.soldSeats ?? 0),
      capacity: Number(row.capacity ?? 0),
      revenue: Number(row.revenue ?? 0),
      occupancyRate: Number(row.capacity ?? 0)
        ? Math.round((Number(row.soldSeats ?? 0) / Number(row.capacity)) * 1000) / 10
        : 0,
    }));
  }

  async channels(user: AuthUser, shopId: string, from?: string, to?: string) {
    assertShopAccess(user, shopId);
    const start = from ?? this.daysAgo(6);
    const end = to ?? todayLocal();

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT o.channel, COUNT(*) AS total, COALESCE(SUM(o.paid_amount),0) AS amount
         FROM booking_order o JOIN slot s ON s.id = o.slot_id
        WHERE o.shop_id = ? AND DATE(s.start_at) BETWEEN ? AND ?
        GROUP BY o.channel ORDER BY total DESC`,
      [Number(shopId), start, end],
    );
    const total = rows.reduce((sum, row) => sum + Number(row.total ?? 0), 0);
    return rows.map((row) => ({
      channel: row.channel,
      total: Number(row.total ?? 0),
      amount: Number(row.amount ?? 0),
      ratio: total ? Math.round((Number(row.total ?? 0) / total) * 1000) / 10 : 0,
    }));
  }

  private daysAgo(days: number): string {
    return addDays(todayLocal(), -days).slice(0, 10);
  }
}
