import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { ErrorCode } from '../../common/enums/error-code.enum';
import { Role } from '../../common/enums/role.enum';
import { addDays, maskPhone, nowLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { avgTicketFen } from '../../common/utils/ticket';
import { DatabaseService } from '../../database/database.service';

const ATTRIBUTION_GROUPS = ['material', 'channel', 'card'] as const;
type AttributionGroup = (typeof ATTRIBUTION_GROUPS)[number];

/** 渠道行固定顺序：自然流量 → 分享 → 线下物料 → 公众号 → 平台 → 线下 */
const SOURCE_CHANNEL_ORDER = [
  'NATURAL',
  'SHARE',
  'QR_MATERIAL',
  'OFFICIAL_ACCOUNT',
  'MEITUAN',
  'DOUYIN',
  'OFFLINE',
];

/** 样本阈值：支付订单 < 30 不展示转化率（UI AC-B1U2-03） */
const ATTRIBUTION_SAMPLE_THRESHOLD = 30;

/** PS-37 五个待办 chip（§7.0.1 R6：保持 5 个，无 pendingReset） */
interface PendingCounts {
  grouping: number;
  diff1: number;
  missingDm: number;
  pendingStart: number;
  refundPending: number;
}

const EMPTY_PENDING_COUNTS: PendingCounts = {
  grouping: 0,
  diff1: 0,
  missingDm: 0,
  pendingStart: 0,
  refundPending: 0,
};

const PENDING_UNITS = {
  grouping: '场次',
  diff1: '场次',
  missingDm: '任务',
  pendingStart: '场次',
  refundPending: '退款单',
} as const;

/** 计数条件标识：前端 tooltip 与落页参数直接引用，避免两套文案 */
const PENDING_CONDITIONS = {
  grouping: 'today LOCKED, deadline>now, diff>=2',
  diff1: 'today LOCKED, deadline>now, diff=1',
  missingDm: "today task PENDING, role=DM",
  pendingStart: 'today CONFIRMED, start<=now+30min',
  refundPending: "refund status in (PENDING,PROCESSING,FAILED)",
} as const;

interface AttributionCell {
  key: string;
  label: string;
  orders: number;
  paidOrders: number;
  confirmedOrders: number;
  confirmRate: number | null;
  insufficientSample: boolean;
  amount?: number;
  netAmount?: number;
}

interface AttributionMatrixRow {
  key: string;
  label: string;
  orders: number;
  paidOrders: number;
  confirmedOrders: number;
  cells: AttributionCell[];
  amount?: number;
  netAmount?: number;
}

interface AttributionTotals {
  orders: number;
  paidOrders: number;
  confirmedOrders: number;
  confirmRate: number | null;
  insufficientSample: boolean;
  netAmount?: number;
}

/** CSV 字段转义：公式注入前缀 + 引号包裹（UI §2.8-5） */
function csvField(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    text = `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** 日期入参校验：非法日期返回 400，不落到 SQL 层变 500 */
function assertIsoDate(value: string | undefined, label: string): void {
  if (value === undefined || value === '') {
    return;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException({
      code: 40000,
      message: `${label} 日期格式应为 YYYY-MM-DD`,
    });
  }
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async overview(user: AuthUser, shopId: string, date?: string) {
    assertShopAccess(user, shopId);
    assertIsoDate(date, 'date');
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

    // PS-37 唯一待办口径（§7.0.1 R1）：chip 数与落页筛选共用 pendingCountsByShop
    const pendingMap = await this.pendingCountsByShop([numericShopId], day);
    const pendingCounts = pendingMap.get(numericShopId) ?? EMPTY_PENDING_COUNTS;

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
        avgTicket: avgTicketFen(netRevenue, completedOrders),
      },
      pending: { ...pendingCounts },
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
    assertIsoDate(from, 'from');
    assertIsoDate(to, 'to');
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
    assertIsoDate(from, 'from');
    assertIsoDate(to, 'to');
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
    assertIsoDate(from, 'from');
    assertIsoDate(to, 'to');
    const start = from ?? this.daysAgo(6);
    const end = to ?? todayLocal();

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT t.id AS themeId, t.name AS themeName, t.type,
              COUNT(DISTINCT s.id) AS slots,
              COALESCE(SUM(s.sold_seats),0) AS soldSeats,
              COALESCE(SUM(s.max_players),0) AS capacity,
              COALESCE(SUM((SELECT COALESCE(SUM(o.paid_amount - o.refunded_amount),0) FROM booking_order o
                             WHERE o.slot_id = s.id)),0) AS revenue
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
    assertIsoDate(from, 'from');
    assertIsoDate(to, 'to');
    const start = from ?? this.daysAgo(6);
    const end = to ?? todayLocal();

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT o.channel, COUNT(*) AS total, COALESCE(SUM(o.paid_amount),0) AS amount,
              COALESCE(SUM(o.paid_amount - o.refunded_amount),0) AS netAmount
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
      netAmount: Number(row.netAmount ?? 0),
      ratio: total ? Math.round((Number(row.total ?? 0) / total) * 1000) / 10 : 0,
    }));
  }

  /**
   * 平台经营数据（OPS 数据看板）：订单 / 核销 / 退款三类统计 + 实收。
   * 口径逐项对齐 PS-02 门店看板：
   * - 订单 = 当日开场场次的订单数（与 overview.todayOrders 同一 WHERE）；
   * - 核销 = 已到店订单数 / 到店人数（与 overview 上座人数同一状态集合）；
   * - 退款 = refund_record 成功单数 / 金额（与 overview.refundAmount 同一日口径）；
   * - 实收 = 当日支付金额 − 当日退款金额（R-27）。
   */
  async platformSummary(date?: string) {
    assertIsoDate(date, 'date');
    const day = date ?? todayLocal();

    const [orderRows, refundRows] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT s.shop_id AS shopId, sh.name AS shopName,
                COUNT(*) AS orders,
                SUM(CASE WHEN o.status IN ('CHECKED_IN','IN_PROGRESS','COMPLETED') THEN 1 ELSE 0 END) AS checkedInOrders,
                SUM(CASE WHEN o.status IN ('CHECKED_IN','IN_PROGRESS','COMPLETED') THEN o.seats ELSE 0 END) AS checkedInSeats,
                SUM(CASE WHEN o.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completedOrders,
                COALESCE(SUM(CASE WHEN DATE(o.paid_at) = ? THEN o.paid_amount ELSE 0 END), 0) AS paidAmount
           FROM booking_order o
           JOIN slot s ON s.id = o.slot_id
           LEFT JOIN shop sh ON sh.id = s.shop_id
          WHERE DATE(s.start_at) = ?
          GROUP BY s.shop_id, sh.name
          ORDER BY s.shop_id`,
        [day, day],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT o.shop_id AS shopId, sh.name AS shopName, COUNT(*) AS refundOrders,
                COALESCE(SUM(r.amount), 0) AS refundAmount
           FROM refund_record r
           JOIN booking_order o ON o.id = r.order_id
           LEFT JOIN shop sh ON sh.id = o.shop_id
          WHERE r.status = 'SUCCESS' AND DATE(COALESCE(r.finished_at, r.created_at)) = ?
          GROUP BY o.shop_id, sh.name`,
        [day],
      ),
    ]);

    const shopMap = new Map<
      number,
      {
        shopId: string;
        shopName: string;
        orders: number;
        checkedInOrders: number;
        checkedInSeats: number;
        completedOrders: number;
        paidAmount: number;
        refundOrders: number;
        refundAmount: number;
      }
    >();

    const ensure = (shopId: number, shopName?: unknown) => {
      let item = shopMap.get(shopId);
      if (!item) {
        item = {
          shopId: String(shopId),
          shopName: shopName ? String(shopName) : '',
          orders: 0,
          checkedInOrders: 0,
          checkedInSeats: 0,
          completedOrders: 0,
          paidAmount: 0,
          refundOrders: 0,
          refundAmount: 0,
        };
        shopMap.set(shopId, item);
      }
      return item;
    };

    for (const row of orderRows) {
      const item = ensure(Number(row.shopId), row.shopName);
      item.orders = Number(row.orders ?? 0);
      item.checkedInOrders = Number(row.checkedInOrders ?? 0);
      item.checkedInSeats = Number(row.checkedInSeats ?? 0);
      item.completedOrders = Number(row.completedOrders ?? 0);
      item.paidAmount = Number(row.paidAmount ?? 0);
    }
    // 只发生退款的店（当日无场次）也要出现在平台列表里，不能漏统计
    for (const row of refundRows) {
      const item = ensure(Number(row.shopId), row.shopName);
      item.refundOrders = Number(row.refundOrders ?? 0);
      item.refundAmount = Number(row.refundAmount ?? 0);
    }

    const shops = [...shopMap.values()]
      .sort((left, right) => Number(left.shopId) - Number(right.shopId))
      .map((item) => ({
        ...item,
        netRevenue: Math.max(0, item.paidAmount - item.refundAmount),
      }));

    const total = shops.reduce(
      (acc, shop) => ({
        orders: acc.orders + shop.orders,
        checkedInOrders: acc.checkedInOrders + shop.checkedInOrders,
        checkedInSeats: acc.checkedInSeats + shop.checkedInSeats,
        completedOrders: acc.completedOrders + shop.completedOrders,
        paidAmount: acc.paidAmount + shop.paidAmount,
        refundOrders: acc.refundOrders + shop.refundOrders,
        refundAmount: acc.refundAmount + shop.refundAmount,
      }),
      {
        orders: 0,
        checkedInOrders: 0,
        checkedInSeats: 0,
        completedOrders: 0,
        paidAmount: 0,
        refundOrders: 0,
        refundAmount: 0,
      },
    );

    return {
      date: day,
      shopCount: shops.length,
      summary: {
        ...total,
        netRevenue: Math.max(0, total.paidAmount - total.refundAmount),
      },
      shops,
      updatedAt: nowLocal(),
    };
  }

  /**
   * B1-1 多店只读总览：一次集合聚合，禁止按店循环（N+1）。
   * 口径与 PS-02 的 reports.overview() 一致：上座分母 = 已开场容量，实收 = 支付 − 退款。
   */
  async multiShopOverview(user: AuthUser, date?: string) {
    const day = date ?? todayLocal();
    assertIsoDate(date, 'date');

    const isRegional = user.roles.includes(Role.REGIONAL_OPS);
    const shopIds = user.shopIds.map((id) => Number(id)).filter((id) => Number.isFinite(id));
    if (!shopIds.length || (!isRegional && shopIds.length <= 1)) {
      throw new ForbiddenException({
        code: ErrorCode.FORBIDDEN,
        message: '多店总览仅对多店账号或区域运营开放',
      });
    }

    const placeholders = shopIds.map(() => '?').join(',');
    const [shopRows, slotRows, attendanceRows, orderRows, refundRows, gapRows] =
      await Promise.all([
        this.db.query<Record<string, unknown>>(
          `SELECT id, name, city FROM shop WHERE id IN (${placeholders}) AND status = 'ACTIVE' ORDER BY id`,
          shopIds,
        ),
        this.db.query<Record<string, unknown>>(
          `SELECT shop_id AS shopId, COUNT(*) AS todaySlots,
                  SUM(CASE WHEN sold_seats = 0 THEN 1 ELSE 0 END) AS emptySlots,
                  SUM(CASE WHEN status IN ('IN_PROGRESS','RESETTING','DONE') THEN max_players ELSE 0 END) AS capacity
             FROM slot
            WHERE shop_id IN (${placeholders}) AND DATE(start_at) = ?
            GROUP BY shop_id`,
          [...shopIds, day],
        ),
        this.db.query<Record<string, unknown>>(
          `SELECT s.shop_id AS shopId, COALESCE(SUM(o.seats),0) AS attendance
             FROM booking_order o JOIN slot s ON s.id = o.slot_id
            WHERE s.shop_id IN (${placeholders}) AND DATE(s.start_at) = ?
              AND o.status IN ('CHECKED_IN','IN_PROGRESS','COMPLETED')
            GROUP BY s.shop_id`,
          [...shopIds, day],
        ),
        this.db.query<Record<string, unknown>>(
          `SELECT s.shop_id AS shopId, COUNT(*) AS todayOrders,
                  COALESCE(SUM(CASE WHEN DATE(o.paid_at) = ? THEN o.paid_amount ELSE 0 END),0) AS grossRevenue
             FROM booking_order o JOIN slot s ON s.id = o.slot_id
            WHERE s.shop_id IN (${placeholders}) AND DATE(s.start_at) = ?
            GROUP BY s.shop_id`,
          [day, ...shopIds, day],
        ),
        this.db.query<Record<string, unknown>>(
          `SELECT o.shop_id AS shopId, COALESCE(SUM(r.amount),0) AS refundAmount
             FROM refund_record r JOIN booking_order o ON o.id = r.order_id
            WHERE o.shop_id IN (${placeholders}) AND r.status = 'SUCCESS'
              AND DATE(COALESCE(r.finished_at, r.created_at)) = ?
            GROUP BY o.shop_id`,
          [...shopIds, day],
        ),
        this.db.query<Record<string, unknown>>(
          `SELECT sl.shop_id AS shopId, COUNT(DISTINCT sl.id) AS gapSlots
             FROM v_slot_role_coverage c JOIN slot sl ON sl.id = c.slot_id
            WHERE sl.shop_id IN (${placeholders})
              AND sl.status IN ('PUBLISHED','LOCKED','CONFIRMED') AND c.gap_count > 0
              AND DATE(sl.start_at) BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 2 DAY)
            GROUP BY sl.shop_id`,
          shopIds,
        ),
      ]);

    const pendingMap = await this.pendingCountsByShop(shopIds, day);

    const find = (rows: Array<Record<string, unknown>>, shopId: number) =>
      rows.find((row) => Number(row.shopId) === shopId);

    const shops = shopRows.map((shop) => {
      const shopId = Number(shop.id);
      const slot = find(slotRows, shopId) ?? {};
      const attendance = Number(find(attendanceRows, shopId)?.attendance ?? 0);
      const order = find(orderRows, shopId) ?? {};
      const refund = Number(find(refundRows, shopId)?.refundAmount ?? 0);
      const gapSlots = Number(find(gapRows, shopId)?.gapSlots ?? 0);
      const pending = pendingMap.get(shopId) ?? EMPTY_PENDING_COUNTS;

      const todaySlots = Number(slot.todaySlots ?? 0);
      const emptySlots = Number(slot.emptySlots ?? 0);
      const capacity = Number(slot.capacity ?? 0);
      const todayOrders = Number(order.todayOrders ?? 0);
      const grossRevenue = Number(order.grossRevenue ?? 0);
      // 缺岗（gap_count）不进 chip，由异常列承载（R4）
      const anomalyFlags: string[] = [];
      if (pending.refundPending > 0) anomalyFlags.push('REFUND_FAILED');
      if (gapSlots > 0) anomalyFlags.push('DISPATCH_GAP');
      if (emptySlots > 0) anomalyFlags.push('EMPTY_SLOT');

      return {
        shopId: String(shopId),
        shopName: shop.name,
        city: shop.city,
        state: todaySlots === 0 ? 'EMPTY' : 'OK',
        todaySlots,
        // 与 PS-02 统一：无已开场容量时按 0%，不返回 null（空店由 state=EMPTY 表达）
        occupancyRate: capacity === 0 ? 0 : Math.round((attendance / capacity) * 1000) / 10,
        emptySlots,
        todayOrders,
        grossRevenue,
        refundAmount: refund,
        netRevenue: Math.max(0, grossRevenue - refund),
        pending,
        // PS-37 待办五项：拼场 / 放行 / 缺 DM / 待开 / 退款（复位不进本页 chip）
        pendingTotal:
          pending.grouping +
          pending.diff1 +
          pending.missingDm +
          pending.pendingStart +
          pending.refundPending,
        anomalyFlags,
      };
    });

    const weighted = await this.db.queryOne<{ attendance: number; capacity: number }>(
      `SELECT COALESCE(SUM(o.seats),0) AS attendance,
              COALESCE((SELECT SUM(sl.max_players) FROM slot sl
                         WHERE sl.shop_id IN (${placeholders})
                           AND DATE(sl.start_at) = ?
                           AND sl.status IN ('IN_PROGRESS','RESETTING','DONE')),0) AS capacity
         FROM booking_order o JOIN slot s ON s.id = o.slot_id
        WHERE s.shop_id IN (${placeholders}) AND DATE(s.start_at) = ?
          AND o.status IN ('CHECKED_IN','IN_PROGRESS','COMPLETED')`,
      [...shopIds, day, ...shopIds, day],
    );
    const summaryCapacity = Number(weighted?.capacity ?? 0);
    const summaryAttendance = Number(weighted?.attendance ?? 0);

    return {
      date: day,
      shopCount: shops.length,
      summary: {
        shopCount: shops.length,
        todaySlots: shops.reduce((sum, shop) => sum + shop.todaySlots, 0),
        // 平均上座 = Σ已到 / Σ已开场容量（加权），不是百分比平均
        avgOccupancy: summaryCapacity
          ? Math.round((summaryAttendance / summaryCapacity) * 1000) / 10
          : 0,
        pendingTotal: shops.reduce((sum, shop) => sum + shop.pendingTotal, 0),
        anomalyShops: shops.filter((shop) => shop.anomalyFlags.length > 0).length,
        updatedAt: nowLocal(),
      },
      shops,
    };
  }

  /**
   * C-01/R1：chip 数与落页筛选唯一口径。
   * 返回 5 个 chip 数 + 单位 + 条件标识；页面用同一条件筛选后行数必须逐条相等。
   */
  async pendingCounts(user: AuthUser, shopId: string, date?: string) {
    assertShopAccess(user, shopId);
    assertIsoDate(date, 'date');
    const day = date ?? todayLocal();
    const numericShopId = Number(shopId);
    const map = await this.pendingCountsByShop([numericShopId], day);
    return {
      shopId: String(shopId),
      date: day,
      pending: map.get(numericShopId) ?? { ...EMPTY_PENDING_COUNTS },
      units: PENDING_UNITS,
      conditions: PENDING_CONDITIONS,
    };
  }

  /** 同一组 WHERE 同时服务 PS-37 chip、PS-02 待办与落页行数（禁止页面各自 array.length） */
  private async pendingCountsByShop(
    shopIds: number[],
    day: string,
  ): Promise<Map<number, PendingCounts>> {
    const map = new Map<number, PendingCounts>(
      shopIds.map((shopId) => [shopId, { ...EMPTY_PENDING_COUNTS }]),
    );
    if (!shopIds.length) {
      return map;
    }
    const placeholders = shopIds.map(() => '?').join(',');

    const [groupRows, dmRows, startRows, refundRows] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT shop_id AS shopId,
                SUM(CASE WHEN diff >= 2 THEN 1 ELSE 0 END) AS groupingCount,
                SUM(CASE WHEN diff = 1 THEN 1 ELSE 0 END) AS diff1Count
           FROM (SELECT shop_id, GREATEST(min_players - sold_seats, 0) AS diff
                   FROM slot
                  WHERE shop_id IN (${placeholders}) AND DATE(start_at) = ?
                    AND status = 'LOCKED' AND group_deadline IS NOT NULL
                    AND group_deadline > NOW()) pending
          GROUP BY shop_id`,
        [...shopIds, day],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT s.shop_id AS shopId, COUNT(*) AS missingDm
           FROM task k JOIN slot s ON s.id = k.slot_id
          WHERE s.shop_id IN (${placeholders}) AND DATE(s.start_at) = ?
            AND k.status = 'PENDING' AND k.role_type = 'DM'
          GROUP BY s.shop_id`,
        [...shopIds, day],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT shop_id AS shopId, COUNT(*) AS pendingStart
           FROM slot
          WHERE shop_id IN (${placeholders}) AND DATE(start_at) = ?
            AND status = 'CONFIRMED'
            AND start_at <= DATE_ADD(NOW(), INTERVAL 30 MINUTE)
          GROUP BY shop_id`,
        [...shopIds, day],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT o.shop_id AS shopId, COUNT(DISTINCT o.id) AS refundPending
           FROM refund_record r JOIN booking_order o ON o.id = r.order_id
          WHERE o.shop_id IN (${placeholders})
            AND r.status IN ('PENDING','PROCESSING','FAILED')
          GROUP BY o.shop_id`,
        shopIds,
      ),
    ]);

    // 别名不得使用 MySQL 8 保留字（如 GROUPING），这里用 groupingCount/diff1Count
    const assign = (
      rows: Array<Record<string, unknown>>,
      key: keyof PendingCounts,
      rowKey: string = key,
    ) => {
      for (const row of rows) {
        const item = map.get(Number(row.shopId));
        if (item) {
          item[key] = Number(row[rowKey] ?? 0);
        }
      }
    };
    assign(groupRows, 'grouping', 'groupingCount');
    assign(groupRows, 'diff1', 'diff1Count');
    assign(dmRows, 'missingDm');
    assign(startRows, 'pendingStart');
    assign(refundRows, 'refundPending');
    return map;
  }

  /** B1-3 渠道 × 物料 × 分享卡归因，数据源 v_order_attribution（零 DDL）。 */
  async attribution(
    user: AuthUser,
    shopId: string,
    from?: string,
    to?: string,
    groupBy: string = 'material',
  ) {
    assertShopAccess(user, shopId);
    assertIsoDate(from, 'from');
    assertIsoDate(to, 'to');
    const dimension = this.normalizeAttributionGroup(groupBy);
    const start = from ?? this.daysAgo(6);
    const end = to ?? todayLocal();

    const groupExpr = this.attributionGroupExpr(dimension);

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT ${groupExpr} AS groupKey,
              COUNT(*) AS orders,
              SUM(CASE WHEN a.paid_amount > 0 THEN 1 ELSE 0 END) AS paidOrders,
              SUM(CASE WHEN a.status IN ('CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED') THEN 1 ELSE 0 END) AS confirmedOrders,
              COALESCE(SUM(a.paid_amount),0) AS amount,
              COALESCE(SUM(a.paid_amount - a.refunded_amount),0) AS netAmount
         FROM v_order_attribution a JOIN slot s ON s.id = a.slot_id
        WHERE a.shop_id = ? AND s.start_at >= ? AND s.start_at < DATE_ADD(?, INTERVAL 1 DAY)
        GROUP BY ${groupExpr} ORDER BY orders DESC, groupKey`,
      [Number(shopId), start, end],
    );

    const labels =
      dimension === 'card'
        ? await this.shareLabels(rows.map((row) => String(row.groupKey)))
        : new Map<string, string>();

    // 前台只做现场接待，不展示金额列（B1-3 验收④）；店长/财务/区域运营可见。
    const amountVisible = this.amountVisible(user);
    const totalOrders = rows.reduce((sum, row) => sum + Number(row.orders ?? 0), 0);

    return {
      from: start,
      to: end,
      groupBy: dimension,
      amountVisible,
      sampleSize: totalOrders,
      insufficientSample: totalOrders < 30,
      updatedAt: nowLocal(),
      rows: rows.map((row) => {
        const orders = Number(row.orders ?? 0);
        const paidOrders = Number(row.paidOrders ?? 0);
        const confirmedOrders = Number(row.confirmedOrders ?? 0);
        const item: Record<string, unknown> = {
          key: String(row.groupKey),
          label:
            labels.get(String(row.groupKey)) ??
            this.attributionLabel(dimension, String(row.groupKey)),
          orders,
          paidOrders,
          confirmedOrders,
          paidRate: orders ? Math.round((paidOrders / orders) * 1000) / 10 : 0,
          confirmRate: orders ? Math.round((confirmedOrders / orders) * 1000) / 10 : 0,
          insufficientSample: orders < 30,
        };
        if (amountVisible) {
          item.amount = Number(row.amount ?? 0);
          item.netAmount = Number(row.netAmount ?? 0);
        }
        return item;
      }),
    };
  }

  /**
   * 分享漏斗（B2.5 C-10，接口 3-14）：分享 → 访问 → 下单 → 支付。
   * 口径（规格 §2.3）：分享数按 share_link.created_at + status='ACTIVE'；
   * 打开数 = share_visit 行数；访问人数 = 区间内 visitor_key 去重；
   * 带来下单/支付取 share_link.order_count / paid_order_count（异步累加，允许 5 分钟延迟）。
   */
  async shareFunnel(user: AuthUser, shopId: string, from?: string, to?: string) {
    assertShopAccess(user, shopId);
    assertIsoDate(from, 'from');
    assertIsoDate(to, 'to');
    const start = from ?? this.daysAgo(6);
    const end = to ?? todayLocal();
    const rangeSql = 'l.created_at >= ? AND l.created_at < DATE_ADD(?, INTERVAL 1 DAY)';

    const [summaryRow, visitRow, byCard, byTheme, byDay] = await Promise.all([
      this.db.queryOne<Record<string, unknown>>(
        `SELECT COUNT(*) AS shares,
                COALESCE(SUM(l.open_count), 0) AS opens,
                COALESCE(SUM(l.visitor_count), 0) AS visitors,
                COALESCE(SUM(l.order_count), 0) AS orders,
                COALESCE(SUM(l.paid_order_count), 0) AS paidOrders
           FROM share_link l
          WHERE l.shop_id = ? AND l.status = 'ACTIVE' AND ${rangeSql}`,
        [Number(shopId), start, end],
      ),
      this.db.queryOne<Record<string, unknown>>(
        `SELECT COUNT(*) AS visits, COUNT(DISTINCT v.visitor_key) AS uniqueVisitors
           FROM share_visit v JOIN share_link l ON l.id = v.share_link_id
          WHERE l.shop_id = ? AND ${rangeSql}`,
        [Number(shopId), start, end],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT COALESCE(NULLIF(l.card_template, ''), 'UNSET') AS cardKey,
                COUNT(*) AS shares,
                COALESCE(SUM(l.open_count), 0) AS opens,
                COALESCE(SUM(l.visitor_count), 0) AS visitors,
                COALESCE(SUM(l.order_count), 0) AS orders,
                COALESCE(SUM(l.paid_order_count), 0) AS paidOrders
           FROM share_link l
          WHERE l.shop_id = ? AND l.status = 'ACTIVE' AND ${rangeSql}
          GROUP BY cardKey ORDER BY shares DESC`,
        [Number(shopId), start, end],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT l.theme_id AS themeId, t.name AS themeName,
                COUNT(*) AS shares,
                COALESCE(SUM(l.visitor_count), 0) AS visitors,
                COALESCE(SUM(l.order_count), 0) AS orders,
                COALESCE(SUM(l.paid_order_count), 0) AS paidOrders
           FROM share_link l JOIN theme t ON t.id = l.theme_id
          WHERE l.shop_id = ? AND l.status = 'ACTIVE' AND ${rangeSql}
          GROUP BY l.theme_id, t.name ORDER BY shares DESC`,
        [Number(shopId), start, end],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT DATE(l.created_at) AS day,
                COUNT(*) AS shares,
                COALESCE(SUM(l.open_count), 0) AS opens,
                COALESCE(SUM(l.order_count), 0) AS orders,
                COALESCE(SUM(l.paid_order_count), 0) AS paidOrders
           FROM share_link l
          WHERE l.shop_id = ? AND l.status = 'ACTIVE' AND ${rangeSql}
          GROUP BY DATE(l.created_at) ORDER BY day`,
        [Number(shopId), start, end],
      ),
    ]);

    const shares = Number(summaryRow?.shares ?? 0);
    const opens = Number(summaryRow?.opens ?? 0);
    const visitors = Number(summaryRow?.visitors ?? 0);
    const orders = Number(summaryRow?.orders ?? 0);
    const paidOrders = Number(summaryRow?.paidOrders ?? 0);
    const visitCount = Number(visitRow?.visits ?? 0);
    const uniqueVisitors = Number(visitRow?.uniqueVisitors ?? 0);
    // 转化率分母统一用访问人数：分享链接计数与 share_visit 去重取较大者，避免漏记入口低估
    const visitorBase = Math.max(visitors, uniqueVisitors);

    return {
      from: start,
      to: end,
      amountVisible: this.amountVisible(user),
      summary: {
        shares,
        opens,
        visits: visitCount,
        visitors,
        uniqueVisitors,
        orders,
        paidOrders,
        /** 支付数 ÷ 访问人数（%） */
        conversionRate: visitorBase ? Math.round((paidOrders / visitorBase) * 1000) / 10 : 0,
        /** 样本 <30 仅作方向参考（规格 §2.3） */
        insufficientSample: shares < 30,
      },
      byCard: byCard.map((row) => this.mapFunnelRow(row, 'cardKey')),
      byTheme: byTheme.map((row) => ({
        ...this.mapFunnelRow(row, 'themeId'),
        themeName: row.themeName,
      })),
      byDay: byDay.map((row) => ({
        day: String(row.day).slice(0, 10),
        shares: Number(row.shares ?? 0),
        opens: Number(row.opens ?? 0),
        orders: Number(row.orders ?? 0),
        paidOrders: Number(row.paidOrders ?? 0),
      })),
      updatedAt: nowLocal(),
    };
  }

  private mapFunnelRow(row: Record<string, unknown>, keyField: string) {
    const visitors = Number(row.visitors ?? 0);
    const paidOrders = Number(row.paidOrders ?? 0);
    return {
      key: String(row[keyField] ?? ''),
      shares: Number(row.shares ?? 0),
      opens: Number(row.opens ?? 0),
      visitors,
      orders: Number(row.orders ?? 0),
      paidOrders,
      conversionRate: visitors ? Math.round((paidOrders / visitors) * 1000) / 10 : 0,
    };
  }

  /**
   * 分享卡标签：按 share_no 补卡号与邀请人昵称。
   * 归因行/列标题只用这里的结果，未命中的卡号回落为「分享卡 · <share_no>」。
   */
  private async shareLabels(keys: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const shareNos = [...new Set(keys.filter((key) => key && key !== 'NO_SHARE'))];
    if (!shareNos.length) {
      return map;
    }
    const rows = await this.db.query<{
      shareNo: string;
      inviterName: string | null;
    }>(
      `SELECT l.share_no AS shareNo, u.nickname AS inviterName
         FROM share_link l LEFT JOIN wx_user u ON u.id = l.inviter_wx_user_id
        WHERE l.share_no IN (${shareNos.map(() => '?').join(',')})`,
      shareNos,
    );
    for (const row of rows) {
      const shareNo = String(row.shareNo);
      map.set(
        shareNo,
        row.inviterName ? `分享卡 · ${row.inviterName}（${shareNo}）` : `分享卡 · ${shareNo}`,
      );
    }
    return map;
  }

  private attributionLabel(groupBy: string, key: string): string {
    const dict: Record<string, Record<string, string>> = {
      material: {
        TABLET: '平板点单',
        DOOR: '门口立牌',
        CASHIER: '收银台',
        POSTER: '海报',
        DM_CARD: 'DM 卡片',
        BANNER: '易拉宝',
        OTHER: '其他物料',
        UNATTRIBUTED: '未归因',
      },
      channel: {
        SELF: '自营线上',
        MINI: '小程序',
        MEITUAN: '美团',
        DOUYIN: '抖音',
        OFFLINE: '线下',
      },
      card: {
        NO_SHARE: '非分享',
      },
    };
    const label = dict[groupBy]?.[key] ?? key;
    // 分享卡维度按 share_link 实例（share_no）分组：未命中的键仍是卡号，不回落成「非分享」
    if (groupBy === 'card' && key !== 'NO_SHARE' && !dict.card[key]) {
      return `分享卡 · ${key}`;
    }
    return label;
  }

  /**
   * B1-3 渠道 × 物料矩阵：一次请求返回全部单元格（禁止前端按单元格请求）。
   * 行 = 来源渠道，列 = 所选分组维度（物料 / 下单渠道 / 分享卡版式）。
   */
  async attributionMatrix(
    user: AuthUser,
    shopId: string,
    from?: string,
    to?: string,
    groupBy: string = 'material',
    channel?: string,
    material?: string,
  ) {
    assertShopAccess(user, shopId);
    assertIsoDate(from, 'from');
    assertIsoDate(to, 'to');
    const dimension = this.normalizeAttributionGroup(groupBy);
    const start = from ?? this.daysAgo(6);
    const end = to ?? todayLocal();
    const numericShopId = Number(shopId);
    const amountVisible = this.amountVisible(user);
    const colExpr = this.attributionGroupExpr(dimension);

    const filters: string[] = [];
    const params: unknown[] = [numericShopId, start, end];
    if (channel) {
      filters.push('a.source_channel = ?');
      params.push(channel);
    }
    if (material) {
      filters.push('a.material = ?');
      params.push(material);
    }

    const cells = await this.db.query<Record<string, unknown>>(
      `SELECT a.source_channel AS rowKey, ${colExpr} AS colKey,
              COUNT(*) AS orders,
              SUM(CASE WHEN a.paid_amount > 0 THEN 1 ELSE 0 END) AS paidOrders,
              SUM(CASE WHEN a.status IN ('CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED') THEN 1 ELSE 0 END) AS confirmedOrders,
              COALESCE(SUM(a.paid_amount),0) AS amount,
              COALESCE(SUM(a.paid_amount - a.refunded_amount),0) AS netAmount
         FROM v_order_attribution a JOIN slot s ON s.id = a.slot_id
        WHERE a.shop_id = ? AND s.start_at >= ? AND s.start_at < DATE_ADD(?, INTERVAL 1 DAY)
          ${filters.length ? `AND ${filters.join(' AND ')}` : ''}
        GROUP BY a.source_channel, ${colExpr}`,
      params,
    );

    const columnKeys = [...new Set(cells.map((cell) => String(cell.colKey)))].sort((left, right) =>
      this.compareAttributionKey(dimension, left, right),
    );
    const cardLabels: Map<string, string> =
      dimension === 'card' ? await this.shareLabels(columnKeys) : new Map<string, string>();
    const labelOf = (key: string): string =>
      cardLabels.get(key) ?? this.attributionLabel(dimension, key);

    const rowMap = new Map<
      string,
      {
        orders: number;
        paidOrders: number;
        confirmedOrders: number;
        amount: number;
        netAmount: number;
        cells: Map<string, AttributionCell>;
      }
    >();
    for (const cell of cells) {
      const rowKey = String(cell.rowKey);
      const colKey = String(cell.colKey);
      const row = rowMap.get(rowKey) ?? {
        orders: 0,
        paidOrders: 0,
        confirmedOrders: 0,
        amount: 0,
        netAmount: 0,
        cells: new Map<string, AttributionCell>(),
      };
      const orders = Number(cell.orders ?? 0);
      const paidOrders = Number(cell.paidOrders ?? 0);
      const confirmedOrders = Number(cell.confirmedOrders ?? 0);
      const amount = Number(cell.amount ?? 0);
      const netAmount = Number(cell.netAmount ?? 0);
      const item: AttributionCell = {
        key: colKey,
        label: labelOf(colKey),
        orders,
        paidOrders,
        confirmedOrders,
        confirmRate:
          paidOrders >= ATTRIBUTION_SAMPLE_THRESHOLD
            ? Math.round((confirmedOrders / paidOrders) * 1000) / 10
            : null,
        insufficientSample: paidOrders < ATTRIBUTION_SAMPLE_THRESHOLD,
      };
      if (amountVisible) {
        item.amount = amount;
        item.netAmount = netAmount;
      }
      row.cells.set(colKey, item);
      row.orders += orders;
      row.paidOrders += paidOrders;
      row.confirmedOrders += confirmedOrders;
      row.amount += amount;
      row.netAmount += netAmount;
      rowMap.set(rowKey, row);
    }

    const rows = [...rowMap.entries()]
      .sort(([left], [right]) => this.compareSourceChannel(left, right))
      .map(([key, value]) => {
        const item: AttributionMatrixRow = {
          key,
          label: this.sourceChannelLabel(key),
          orders: value.orders,
          paidOrders: value.paidOrders,
          confirmedOrders: value.confirmedOrders,
          cells: columnKeys.map(
            (columnKey) =>
              value.cells.get(columnKey) ?? {
                key: columnKey,
                label: labelOf(columnKey),
                orders: 0,
                paidOrders: 0,
                confirmedOrders: 0,
                confirmRate: null,
                insufficientSample: true,
              },
          ),
        };
        if (amountVisible) {
          item.amount = value.amount;
          item.netAmount = value.netAmount;
        }
        return item;
      });

    const totalOrders = rows.reduce((sum, row) => sum + Number(row.orders ?? 0), 0);
    const totalPaid = rows.reduce((sum, row) => sum + Number(row.paidOrders ?? 0), 0);
    const totalConfirmed = rows.reduce((sum, row) => sum + Number(row.confirmedOrders ?? 0), 0);
    const totalNet = rows.reduce((sum, row) => sum + Number(row.netAmount ?? 0), 0);

    const totals: AttributionTotals = {
      orders: totalOrders,
      paidOrders: totalPaid,
      confirmedOrders: totalConfirmed,
      confirmRate:
        totalPaid >= ATTRIBUTION_SAMPLE_THRESHOLD
          ? Math.round((totalConfirmed / totalPaid) * 1000) / 10
          : null,
      insufficientSample: totalPaid < ATTRIBUTION_SAMPLE_THRESHOLD,
    };

    let boardRevenue: number | undefined;
    let revenueDiff: number | undefined;
    if (amountVisible) {
      totals.netAmount = totalNet;
      // 与矩阵同源同日期基准（场次开场日、R-27 实收口径），保证 AC「合计=看板实收，差 0」
      const board = await this.db.queryOne<{ total: number }>(
        `SELECT COALESCE(SUM(a.paid_amount - a.refunded_amount),0) AS total
           FROM v_order_attribution a JOIN slot s ON s.id = a.slot_id
          WHERE a.shop_id = ? AND s.start_at >= ? AND s.start_at < DATE_ADD(?, INTERVAL 1 DAY)`,
        [numericShopId, start, end],
      );
      boardRevenue = Number(board?.total ?? 0);
      // 带渠道/物料筛选时只对切片负责，不做整店对账
      revenueDiff = filters.length ? undefined : totalNet - boardRevenue;
    }

    return {
      from: start,
      to: end,
      groupBy: dimension,
      amountVisible,
      updatedAt: nowLocal(),
      sampleThreshold: ATTRIBUTION_SAMPLE_THRESHOLD,
      columns: columnKeys.map((key) => ({ key, label: labelOf(key) })),
      rows,
      totals,
      boardRevenue,
      revenueDiff,
      consistent: revenueDiff === undefined ? true : revenueDiff === 0,
    };
  }

  /** 归因抽屉：单元格下钻订单，分页 20，手机号脱敏；前台不可用（AC-B1U2-06）。 */
  async attributionOrders(
    user: AuthUser,
    shopId: string,
    from?: string,
    to?: string,
    groupBy: string = 'material',
    rowKey?: string,
    colKey?: string,
    page = 1,
    pageSize = 20,
  ) {
    assertShopAccess(user, shopId);
    if (!this.amountVisible(user)) {
      throw new ForbiddenException({
        code: ErrorCode.FORBIDDEN,
        message: '当前角色不能查看归因明细',
      });
    }
    assertIsoDate(from, 'from');
    assertIsoDate(to, 'to');
    const dimension = this.normalizeAttributionGroup(groupBy);
    const start = from ?? this.daysAgo(6);
    const end = to ?? todayLocal();
    const size = Math.min(Math.max(Number(pageSize) || 20, 1), 100);
    const current = Math.max(Number(page) || 1, 1);
    const offset = (current - 1) * size;
    const colExpr = this.attributionGroupExpr(dimension);

    const where: string[] = [
      'a.shop_id = ?',
      's.start_at >= ?',
      's.start_at < DATE_ADD(?, INTERVAL 1 DAY)',
    ];
    const params: unknown[] = [Number(shopId), start, end];
    if (rowKey) {
      where.push('a.source_channel = ?');
      params.push(rowKey);
    }
    if (colKey) {
      where.push(`${colExpr} = ?`);
      params.push(colKey);
    }
    const whereSql = where.join(' AND ');

    const totals = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total
         FROM v_order_attribution a JOIN slot s ON s.id = a.slot_id
        WHERE ${whereSql}`,
      params,
    );
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT o.order_no AS orderNo, o.created_at AS createdAt, t.name AS themeName, o.seats,
              o.status, o.contact_phone AS contactPhone,
              o.paid_amount - o.refunded_amount AS netAmount,
              a.source_channel AS sourceChannel, ${colExpr} AS groupKey
         FROM v_order_attribution a
         JOIN booking_order o ON o.id = a.order_id
         JOIN slot s ON s.id = a.slot_id
         JOIN theme t ON t.id = s.theme_id
        WHERE ${whereSql}
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT ? OFFSET ?`,
      [...params, size, offset],
    );

    const cardLabels =
      dimension === 'card'
        ? await this.shareLabels(rows.map((row) => String(row.groupKey)))
        : new Map<string, string>();

    return {
      page: current,
      pageSize: size,
      total: Number(totals?.total ?? 0),
      rows: rows.map((row) => ({
        orderNo: String(row.orderNo),
        createdAt: toIso(row.createdAt as string),
        themeName: String(row.themeName ?? ''),
        seats: Number(row.seats ?? 0),
        netAmount: Number(row.netAmount ?? 0),
        status: String(row.status),
        channelLabel: this.sourceChannelLabel(String(row.sourceChannel)),
        groupLabel:
          cardLabels.get(String(row.groupKey)) ??
          this.attributionLabel(dimension, String(row.groupKey)),
        phoneMasked: maskPhone(row.contactPhone ? String(row.contactPhone) : null),
      })),
    };
  }

  /** 当前视图聚合导出（非明细）：同一入参 + format=csv，字段与矩阵一致。 */
  async attributionCsv(
    user: AuthUser,
    shopId: string,
    from?: string,
    to?: string,
    groupBy: string = 'material',
    channel?: string,
    material?: string,
    ip?: string | null,
  ) {
    assertShopAccess(user, shopId);
    if (!this.amountVisible(user)) {
      throw new ForbiddenException({
        code: ErrorCode.FORBIDDEN,
        message: '当前角色不能导出归因数据',
      });
    }
    const dimension = this.normalizeAttributionGroup(groupBy);
    const matrix = await this.attributionMatrix(user, shopId, from, to, dimension, channel, material);
    const shop = await this.db.queryOne<{ name: string }>(`SELECT name FROM shop WHERE id = ?`, [
      Number(shopId),
    ]);

    const groupLabel =
      dimension === 'material' ? '物料' : dimension === 'channel' ? '下单渠道' : '分享卡';
    const filename = `归因_${shop?.name ?? shopId}_${matrix.from.replace(/-/g, '')}-${matrix.to.replace(/-/g, '')}.csv`;

    const lines: string[] = [];
    lines.push([csvField('门店'), csvField(shop?.name ?? '')].join(','));
    lines.push([csvField('区间'), csvField(`${matrix.from} 至 ${matrix.to}`)].join(','));
    lines.push([csvField('分组'), csvField(groupLabel)].join(','));
    lines.push([csvField('生成时间'), csvField(new Date().toISOString())].join(','));
    lines.push([csvField('操作人'), csvField(user.name || user.userId)].join(','));
    lines.push([csvField('行数'), csvField(matrix.rows.length)].join(','));
    lines.push('');
    lines.push(
      ['渠道', groupLabel, '下单', '支付', '成局', '转化率', '实收(元)']
        .map(csvField)
        .join(','),
    );
    for (const row of matrix.rows) {
      for (const cell of row.cells) {
        lines.push(
          [
            row.label,
            cell.label,
            cell.orders,
            cell.paidOrders,
            cell.confirmedOrders,
            cell.confirmRate === null ? '样本不足' : `${cell.confirmRate}%`,
            (Number(cell.netAmount ?? 0) / 100).toFixed(2),
          ]
            .map(csvField)
            .join(','),
        );
      }
    }
    const totals = matrix.totals;
    lines.push(
      [
        '合计',
        '',
        totals.orders,
        totals.paidOrders,
        totals.confirmedOrders,
        totals.confirmRate === null ? '样本不足' : `${totals.confirmRate}%`,
        (Number(totals.netAmount ?? 0) / 100).toFixed(2),
      ]
        .map(csvField)
        .join(','),
    );

    // 审计写失败 → 导出失败（不静默返回文件）
    await this.audit.writeStrict({
      shopId: Number(shopId),
      actor: user,
      action: 'REPORT_ATTRIBUTION_EXPORT',
      objectType: 'report',
      objectId: Number(shopId),
      reason: '归因当前视图聚合导出',
      after: {
        from: matrix.from,
        to: matrix.to,
        groupBy: dimension,
        channel: channel ?? null,
        material: material ?? null,
        rows: matrix.rows.length,
        filename,
      },
      ip: ip ?? null,
    });

    // UTF-8 BOM + CRLF：Excel 打开中文不乱码
    return { filename, content: `\uFEFF${lines.join('\r\n')}\r\n` };
  }

  private normalizeAttributionGroup(groupBy: string): AttributionGroup {
    if (!ATTRIBUTION_GROUPS.includes(groupBy as AttributionGroup)) {
      throw new UnprocessableEntityException({
        code: ErrorCode.UNPROCESSABLE_ENTITY,
        message: 'groupBy 仅支持 material、channel、card',
      });
    }
    return groupBy as AttributionGroup;
  }

  private attributionGroupExpr(groupBy: AttributionGroup): string {
    if (groupBy === 'channel') {
      return 'a.channel';
    }
    if (groupBy === 'card') {
      // 归因键 = 分享实例（share_no），不是卡版式：同一场两个分享号的订单必须分行，
      // 非分享单（share_link_id 为空）才归 NO_SHARE，避免 NULL 与 SHARE 合并。
      return "COALESCE(NULLIF(a.share_no, ''), 'NO_SHARE')";
    }
    return "COALESCE(a.material, 'UNATTRIBUTED')";
  }

  private amountVisible(user: AuthUser): boolean {
    return user.roles.some((role) =>
      [Role.SHOP_MANAGER, Role.FINANCE, Role.REGIONAL_OPS].includes(role),
    );
  }

  private compareAttributionKey(groupBy: AttributionGroup, left: string, right: string): number {
    const unassigned = groupBy === 'card' ? 'NO_SHARE' : 'UNATTRIBUTED';
    if (left === unassigned) return 1;
    if (right === unassigned) return -1;
    return left.localeCompare(right);
  }

  private compareSourceChannel(left: string, right: string): number {
    const leftIndex = SOURCE_CHANNEL_ORDER.indexOf(left);
    const rightIndex = SOURCE_CHANNEL_ORDER.indexOf(right);
    if (leftIndex === -1 && rightIndex === -1) return left.localeCompare(right);
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  }

  private sourceChannelLabel(key: string): string {
    const dict: Record<string, string> = {
      NATURAL: '自然流量',
      SHARE: '分享',
      QR_MATERIAL: '线下物料',
      OFFICIAL_ACCOUNT: '公众号',
      MEITUAN: '美团',
      DOUYIN: '抖音',
      OFFLINE: '线下',
      UNATTRIBUTED: '未归因',
    };
    return dict[key] ?? key;
  }

  private daysAgo(days: number): string {
    return addDays(todayLocal(), -days).slice(0, 10);
  }
}
