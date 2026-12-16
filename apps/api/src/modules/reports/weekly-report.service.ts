import { BadRequestException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { avgTicketFen } from '../../common/utils/ticket';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ShopsService } from '../shops/shops.service';

interface WeekMetrics {
  weekStart: string;
  weekEnd: string;
  slotCount: number;
  completedSlotCount: number;
  emptySlotCount: number;
  emptyRate: number;
  seatRate: number;
  attendance: number;
  capacity: number;
  groupOrderCount: number;
  groupSuccessCount: number;
  groupSuccessRate: number;
  grossPaidFen: number;
  refundedFen: number;
  netRevenueFen: number;
  orderCount: number;
  completedOrderCount: number;
  avgTicketFen: number;
}

interface TopTheme {
  themeId: string;
  name: string;
  orders: number;
  grossPaidFen: number;
}

interface WeeklyTodo {
  key: 'grouping' | 'diff1' | 'missingDm' | 'pendingStart' | 'refundPending';
  label: string;
  count: number;
  landing: string;
}

function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 周一为一周起点（与 shop_weekly_report.week_start 注释一致） */
export function mondayOf(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return shiftDay(day, -((weekday + 6) % 7));
}

function ratio(value: number, total: number): number {
  if (!total) {
    return 0;
  }
  return Math.round((value / total) * 10000) / 10000;
}

function cents(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/**
 * B2-3 经营周报（PS-31）：
 * - 指标与门店看板同口径：场次按开场日、实收 = 支付 − 退款（R-27）；
 * - 无数据周返回“本周无经营数据”，不臆造指标；
 * - 真实订阅消息/企微未接入，推送只落站内消息并标记外部依赖。
 */
@Injectable()
export class WeeklyReportService {
  constructor(
    private readonly db: DatabaseService,
    private readonly shops: ShopsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async get(user: AuthUser, shopId: string, weekStart?: string) {
    assertShopAccess(user, shopId);
    const start = this.resolveWeekStart(weekStart);
    const report = await this.generate(Number(shopId), start);
    return {
      ...report,
      externalDependencies: {
        wechatSubscribe: 'EXTERNAL_BLOCKED',
        wecom: 'EXTERNAL_BLOCKED',
        note: '真实订阅消息/企微模板未过审，当前只落站内消息',
      },
    };
  }

  async push(user: AuthUser, shopId: string, weekStart?: string) {
    assertShopAccess(user, shopId);
    const rules = await this.shops.getRules(shopId);
    if (!rules.weeklyReportEnabled) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '门店已关闭经营周报推送，可先查看页面或到设置中开启',
      });
    }
    const start = this.resolveWeekStart(weekStart);
    const report = await this.generate(Number(shopId), start);

    const managers = await this.db.query<{ userId: number; name: string | null }>(
      `SELECT u.id AS userId, COALESCE(u.nickname, u.phone) AS name
         FROM shop_member m JOIN user_account u ON u.id = m.user_id
        WHERE m.shop_id = ? AND m.role_code = 'SHOP_MANAGER' AND m.status = 'ACTIVE'
          AND u.status = 'ACTIVE'
        ORDER BY u.id`,
      [Number(shopId)],
    );

    const data = {
      weekStart: report.weekStart,
      weekEnd: report.weekEnd,
      slotCount: report.slotCount,
      emptySlotCount: report.emptySlotCount,
      groupSuccessRate: `${Math.round(report.groupSuccessRate * 1000) / 10}%`,
      netRevenue: `¥${(report.netRevenueFen / 100).toFixed(2)}`,
    };

    let inAppSent = 0;
    let externalBlocked = 0;
    for (const manager of managers) {
      const result = await this.notifications.send({
        template: 'WEEKLY_REPORT',
        channel: 'IN_APP',
        shopId: Number(shopId),
        receiverType: 'USER_ACCOUNT',
        receiverId: Number(manager.userId),
        receiverName: manager.name ?? undefined,
        bizKey: `weekly:${shopId}:${report.weekStart}:${manager.userId}`,
        data,
      });
      if (result.notificationId) {
        inAppSent += 1;
      }

      // 真实订阅消息/企微未接入：只落 EXTERNAL_BLOCKED 记录，不伪造 SENT
      const external = await this.notifications.send({
        template: 'WEEKLY_REPORT',
        channel: 'WECHAT_SUBSCRIBE',
        provider: 'MOCK',
        shopId: Number(shopId),
        receiverType: 'USER_ACCOUNT',
        receiverId: Number(manager.userId),
        receiverName: manager.name ?? undefined,
        bizKey: `weekly:${shopId}:${report.weekStart}:wechat:${manager.userId}`,
        data,
      });
      if (external.externalBlocked) {
        externalBlocked += 1;
      }
    }

    const pushStatus = inAppSent > 0 ? 'SENT' : 'FAILED';
    await this.db.execute(
      `UPDATE shop_weekly_report SET push_status = ?, pushed_at = ? WHERE shop_id = ? AND week_start = ?`,
      [pushStatus, nowLocal(), Number(shopId), report.weekStart],
    );
    await this.audit.write({
      shopId: Number(shopId),
      actor: user,
      action: 'WEEKLY_REPORT_PUSH',
      objectType: 'shop',
      objectId: Number(shopId),
      after: {
        weekStart: report.weekStart,
        inAppSent,
        pushStatus,
        wechatSubscribe: 'EXTERNAL_BLOCKED',
        externalBlocked,
      },
    });

    return {
      shopId: String(shopId),
      weekStart: report.weekStart,
      pushStatus,
      inAppSent,
      channels: {
        inApp: inAppSent > 0 ? 'SENT' : 'FAILED',
        wechatSubscribe: 'EXTERNAL_BLOCKED',
        wecom: 'EXTERNAL_BLOCKED',
      },
      retryable: pushStatus !== 'SENT',
      externalDependency: '订阅消息/企微模板未过审，站内消息已送达',
    };
  }

  private resolveWeekStart(value?: string): string {
    if (value) {
      const parsed = new Date(`${value}T00:00:00Z`);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        Number.isNaN(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== value
      ) {
        throw new BadRequestException({
          code: 40000,
          message: 'weekStart 日期格式应为 YYYY-MM-DD',
        });
      }
    }
    return mondayOf(value || todayLocal());
  }

  private async generate(shopId: number, weekStart: string) {
    const metrics = await this.computeMetrics(shopId, weekStart);
    const prev = await this.computeMetrics(shopId, shiftDay(weekStart, -7));
    const topThemes = await this.topThemes(shopId, weekStart);
    const todo = await this.buildTodo(shopId);
    const suggestion = this.buildSuggestion(metrics, todo);

    await this.db.execute(
      `INSERT INTO shop_weekly_report
         (shop_id, week_start, week_end, slot_count, completed_slot_count, empty_slot_count,
          seat_rate, group_order_count, group_success_count, group_success_rate,
          gross_paid_fen, refunded_fen, net_revenue_fen, order_count, avg_ticket_fen,
          prev_week, top_themes, todo, suggestion, generated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
         week_end = VALUES(week_end), slot_count = VALUES(slot_count),
         completed_slot_count = VALUES(completed_slot_count), empty_slot_count = VALUES(empty_slot_count),
         seat_rate = VALUES(seat_rate), group_order_count = VALUES(group_order_count),
         group_success_count = VALUES(group_success_count), group_success_rate = VALUES(group_success_rate),
         gross_paid_fen = VALUES(gross_paid_fen), refunded_fen = VALUES(refunded_fen),
         net_revenue_fen = VALUES(net_revenue_fen), order_count = VALUES(order_count),
         avg_ticket_fen = VALUES(avg_ticket_fen), prev_week = VALUES(prev_week),
         top_themes = VALUES(top_themes), todo = VALUES(todo), suggestion = VALUES(suggestion),
         generated_at = NOW(), version = version + 1`,
      [
        shopId,
        weekStart,
        metrics.weekEnd,
        metrics.slotCount,
        metrics.completedSlotCount,
        metrics.emptySlotCount,
        metrics.seatRate,
        metrics.groupOrderCount,
        metrics.groupSuccessCount,
        metrics.groupSuccessRate,
        metrics.grossPaidFen,
        metrics.refundedFen,
        metrics.netRevenueFen,
        metrics.orderCount,
        metrics.avgTicketFen,
        JSON.stringify(prev),
        JSON.stringify(topThemes),
        JSON.stringify(todo),
        suggestion,
      ],
    );

    const saved = await this.db.queryOne<Record<string, unknown>>(
      `SELECT push_status AS pushStatus, generated_at AS generatedAt, version
         FROM shop_weekly_report WHERE shop_id = ? AND week_start = ?`,
      [shopId, weekStart],
    );

    return {
      shopId: String(shopId),
      ...metrics,
      emptyRate: metrics.emptyRate,
      prevWeek: {
        weekStart: prev.weekStart,
        weekEnd: prev.weekEnd,
        netRevenueFen: prev.netRevenueFen,
        seatRate: prev.seatRate,
        groupSuccessRate: prev.groupSuccessRate,
        slotCount: prev.slotCount,
      },
      topThemes,
      todo,
      suggestion,
      hasData: metrics.slotCount > 0,
      emptyMessage: metrics.slotCount > 0 ? null : '本周无经营数据',
      pushStatus: String(saved?.pushStatus ?? 'PENDING'),
      generatedAt: toIso(saved?.generatedAt as string) ?? nowLocal(),
      version: Number(saved?.version ?? 1),
    };
  }

  private async computeMetrics(shopId: number, weekStart: string): Promise<WeekMetrics> {
    const weekEnd = shiftDay(weekStart, 6);
    const nextStart = shiftDay(weekStart, 7);
    const startAt = `${weekStart} 00:00:00`;
    const endAt = `${nextStart} 00:00:00`;

    const slot = await this.db.queryOne<Record<string, unknown>>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'DONE' THEN 1 ELSE 0 END) AS completed,
              SUM(CASE WHEN sold_seats = 0 AND status <> 'CANCELLED' THEN 1 ELSE 0 END) AS emptyCount,
              SUM(CASE WHEN status IN ('IN_PROGRESS','RESETTING','DONE') THEN max_players ELSE 0 END) AS capacity
         FROM slot WHERE shop_id = ? AND start_at >= ? AND start_at < ?`,
      [shopId, startAt, endAt],
    );

    const attendance = await this.db.queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(o.seats), 0) AS total
         FROM booking_order o JOIN slot s ON s.id = o.slot_id
        WHERE s.shop_id = ? AND s.start_at >= ? AND s.start_at < ?
          AND o.status IN ('CHECKED_IN','IN_PROGRESS','COMPLETED')`,
      [shopId, startAt, endAt],
    );

    const orders = await this.db.queryOne<Record<string, unknown>>(
      `SELECT COUNT(*) AS orderCount,
              SUM(CASE WHEN o.status = 'COMPLETED' THEN 1 ELSE 0 END) AS completedOrders,
              SUM(CASE WHEN o.mode = 'GROUP' THEN 1 ELSE 0 END) AS groupOrderCount,
              SUM(CASE WHEN o.mode = 'GROUP'
                        AND o.status IN ('CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED')
                       THEN 1 ELSE 0 END) AS groupSuccessCount,
              COALESCE(SUM(o.paid_amount), 0) AS grossPaid
         FROM booking_order o JOIN slot s ON s.id = o.slot_id
        WHERE s.shop_id = ? AND s.start_at >= ? AND s.start_at < ?`,
      [shopId, startAt, endAt],
    );

    // 与看板 overview 完全同一公式：逐日 = 场次开场日命中 AND 支付日命中，
    // 因此周汇总必须再加 DATE(paid_at)=DATE(start_at)，否则跨日预付订单会虚增。
    const paid = await this.db.queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(o.paid_amount), 0) AS total
         FROM booking_order o JOIN slot s ON s.id = o.slot_id
        WHERE s.shop_id = ? AND s.start_at >= ? AND s.start_at < ?
          AND o.paid_at >= ? AND o.paid_at < ?
          AND DATE(o.paid_at) = DATE(s.start_at)`,
      [shopId, startAt, endAt, startAt, endAt],
    );

    const refund = await this.db.queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(r.amount), 0) AS total
         FROM refund_record r JOIN booking_order o ON o.id = r.order_id
        WHERE o.shop_id = ? AND r.status = 'SUCCESS'
          AND COALESCE(r.finished_at, r.created_at) >= ? AND COALESCE(r.finished_at, r.created_at) < ?`,
      [shopId, startAt, endAt],
    );

    const slotCount = Number(slot?.total ?? 0);
    const capacity = Number(slot?.capacity ?? 0);
    const attended = Number(attendance?.total ?? 0);
    const orderCount = Number(orders?.orderCount ?? 0);
    const completedOrderCount = Number(orders?.completedOrders ?? 0);
    const groupOrderCount = Number(orders?.groupOrderCount ?? 0);
    const groupSuccessCount = Number(orders?.groupSuccessCount ?? 0);
    const grossPaidFen = cents(Number(paid?.total ?? orders?.grossPaid ?? 0));
    const refundedFen = cents(Number(refund?.total ?? 0));
    const netRevenueFen = cents(grossPaidFen - refundedFen);

    return {
      weekStart,
      weekEnd,
      slotCount,
      completedSlotCount: Number(slot?.completed ?? 0),
      emptySlotCount: Number(slot?.emptyCount ?? 0),
      emptyRate: ratio(Number(slot?.emptyCount ?? 0), slotCount),
      seatRate: ratio(attended, capacity),
      attendance: attended,
      capacity,
      groupOrderCount,
      groupSuccessCount,
      groupSuccessRate: ratio(groupSuccessCount, groupOrderCount),
      grossPaidFen,
      refundedFen,
      netRevenueFen,
      orderCount,
      completedOrderCount,
      // 客单价与看板同一 helper：净实收（支付 − 退款）/ 完成订单数
      avgTicketFen: avgTicketFen(netRevenueFen, completedOrderCount),
    };
  }

  private async topThemes(shopId: number, weekStart: string): Promise<TopTheme[]> {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT t.id AS themeId, t.name,
              COUNT(*) AS orders, COALESCE(SUM(o.paid_amount), 0) AS grossPaid
         FROM booking_order o
         JOIN slot s ON s.id = o.slot_id
         JOIN theme t ON t.id = s.theme_id
        WHERE s.shop_id = ? AND s.start_at >= ? AND s.start_at < ?
          AND o.status NOT IN ('CANCELLED')
        GROUP BY t.id, t.name
        ORDER BY orders DESC, grossPaid DESC
        LIMIT 3`,
      [shopId, `${weekStart} 00:00:00`, `${shiftDay(weekStart, 7)} 00:00:00`],
    );
    return rows.map((row) => ({
      themeId: String(row.themeId),
      name: String(row.name),
      orders: Number(row.orders ?? 0),
      grossPaidFen: cents(Number(row.grossPaid ?? 0)),
    }));
  }

  /**
   * 待办直接复用 B1 的 5 个待办 key 与同一 WHERE，保证周报与 PS-37 chip 同口径：
   * grouping / diff1 / missingDm / pendingStart / refundPending（无 pendingReset）。
   */
  private async buildTodo(shopId: number): Promise<WeeklyTodo[]> {
    const day = todayLocal();
    const [groupRow, dmRow, startRow, refundRow] = await Promise.all([
      this.db.queryOne<{ groupingCount: number; diff1Count: number }>(
        `SELECT SUM(CASE WHEN diff >= 2 THEN 1 ELSE 0 END) AS groupingCount,
                SUM(CASE WHEN diff = 1 THEN 1 ELSE 0 END) AS diff1Count
           FROM (SELECT GREATEST(min_players - sold_seats, 0) AS diff
                   FROM slot
                  WHERE shop_id = ? AND DATE(start_at) = ?
                    AND status = 'LOCKED' AND group_deadline IS NOT NULL
                    AND group_deadline > NOW()) pending`,
        [shopId, day],
      ),
      this.db.queryOne<{ total: number }>(
        `SELECT COUNT(*) AS total FROM task k JOIN slot s ON s.id = k.slot_id
          WHERE s.shop_id = ? AND DATE(s.start_at) = ?
            AND k.status = 'PENDING' AND k.role_type = 'DM'`,
        [shopId, day],
      ),
      this.db.queryOne<{ total: number }>(
        `SELECT COUNT(*) AS total FROM slot
          WHERE shop_id = ? AND DATE(start_at) = ?
            AND status = 'CONFIRMED'
            AND start_at <= DATE_ADD(NOW(), INTERVAL 30 MINUTE)`,
        [shopId, day],
      ),
      this.db.queryOne<{ total: number }>(
        `SELECT COUNT(DISTINCT o.id) AS total
           FROM refund_record r JOIN booking_order o ON o.id = r.order_id
          WHERE o.shop_id = ? AND r.status IN ('PENDING','PROCESSING','FAILED')`,
        [shopId],
      ),
    ]);

    return [
      {
        key: 'grouping',
        label: '待成局',
        count: Number(groupRow?.groupingCount ?? 0),
        landing: '/orders?view=group&filter=grouping',
      },
      {
        key: 'diff1',
        label: '可放行',
        count: Number(groupRow?.diff1Count ?? 0),
        landing: '/orders?view=group&filter=diff1',
      },
      {
        key: 'missingDm',
        label: '缺 DM 任务',
        count: Number(dmRow?.total ?? 0),
        landing: '/dispatch?filter=pending&role=DM',
      },
      {
        key: 'pendingStart',
        label: '待开',
        count: Number(startRow?.total ?? 0),
        landing: '/dashboard?filter=pending-start',
      },
      {
        key: 'refundPending',
        label: '退款待处理',
        count: Number(refundRow?.total ?? 0),
        landing: '/orders?refund=pending',
      },
    ];
  }

  private buildSuggestion(metrics: WeekMetrics, todo: WeeklyTodo[]): string {
    if (!metrics.slotCount) {
      return '本周无经营数据：下周排期尚未产生场次，建议先确认主题可售与场地可用。';
    }
    if (metrics.emptyRate >= 0.2) {
      return `本周空场 ${metrics.emptySlotCount} 场（${Math.round(metrics.emptyRate * 100)}%），建议下周把余位场次放入今日可约，并把拼场截止提前 30 分钟。`;
    }
    if (metrics.groupOrderCount >= 3 && metrics.groupSuccessRate < 0.6) {
      return `拼场成功率 ${Math.round(metrics.groupSuccessRate * 100)}% 偏低，建议在截止前 2 小时主动提醒并开放 1 人差额放行。`;
    }
    const pending = todo.reduce((sum, item) => sum + item.count, 0);
    if (pending > 0) {
      return `本周节奏正常，当前有 ${pending} 项待办（待成局/可放行/缺 DM/待开/退款），建议先清空待办再排新场。`;
    }
    return '本周节奏正常，保持当前排期密度即可。';
  }
}
