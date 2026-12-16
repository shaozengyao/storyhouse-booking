import { ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import { addDays, nowLocal, parseLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { SlotsService } from '../slots/slots.service';

interface DailyRow {
  bizDate: string;
  shouldReceive: number;
  orderNet: number;
  flowNet: number;
  diff: number;
}

/**
 * C-02 实收口径与只读对账：
 * - 应收 = SUM(total_amount)，按 created_at 归日；
 * - 订单实收 = SUM(paid_amount - refunded_amount)，按 paid_at 归日（现状口径，保留）；
 * - 流水实收 = payment SUCCESS（paid_at） - refund SUCCESS（finished_at）；
 * - 差异 = 订单实收 - 流水实收，同一 shop_id + biz_date。
 * 口径统一落在视图 v_finance_daily，页面不临时计算。
 */
@Injectable()
export class FinanceService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly slotsService: SlotsService,
  ) {}

  async reconciliation(
    user: AuthUser,
    query: { shopId?: string; from?: string; to?: string },
  ) {
    const { shopId, from, to } = await this.resolveScope(user, query);
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT DATE_FORMAT(biz_date, '%Y-%m-%d') AS bizDate,
              SUM(should_receive) AS shouldReceive,
              SUM(order_net) AS orderNet,
              SUM(flow_net) AS flowNet
         FROM v_finance_daily
        WHERE shop_id = ? AND biz_date BETWEEN ? AND ?
        GROUP BY biz_date
        ORDER BY biz_date ASC`,
      [shopId, from, to],
    );

    const byDate = new Map<string, DailyRow>();
    for (const row of rows) {
      const date = String(row.bizDate);
      byDate.set(date, {
        bizDate: date,
        shouldReceive: Number(row.shouldReceive ?? 0),
        orderNet: Number(row.orderNet ?? 0),
        flowNet: Number(row.flowNet ?? 0),
        diff: Number(row.orderNet ?? 0) - Number(row.flowNet ?? 0),
      });
    }

    const days: DailyRow[] = [];
    for (let cursor = parseLocal(from); cursor <= parseLocal(to); cursor = addDays(cursor, 1)) {
      const date = cursor.slice(0, 10);
      days.push(
        byDate.get(date) ?? {
          bizDate: date,
          shouldReceive: 0,
          orderNet: 0,
          flowNet: 0,
          diff: 0,
        },
      );
    }

    const summary = days.reduce(
      (acc, day) => ({
        shouldReceive: acc.shouldReceive + day.shouldReceive,
        orderNet: acc.orderNet + day.orderNet,
        flowNet: acc.flowNet + day.flowNet,
        diff: acc.diff + day.diff,
      }),
      { shouldReceive: 0, orderNet: 0, flowNet: 0, diff: 0 },
    );

    const diffDays = days.filter((day) => day.diff !== 0).length;
    return {
      shopId: String(shopId),
      from,
      to,
      summary,
      byDay: days,
      diffDays,
      note:
        '应收按订单创建日；订单实收按支付日；流水实收=支付成功−退款成功（各自发生日）。跨日退款会形成差异，属正常口径差。',
      updatedAt: toIso(nowLocal()),
    };
  }

  async reconciliationOrders(
    user: AuthUser,
    query: { shopId?: string; date?: string; page?: string; pageSize?: string },
  ) {
    const { shopId } = await this.resolveScope(user, { shopId: query.shopId, from: query.date, to: query.date });
    const date = this.normalizeDate(query.date ?? addDays(todayLocal(), -1));
    const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? '20', 10) || 20));

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT t.*, (t.order_net - t.flow_net) AS diff
         FROM (
           SELECT o.id AS orderId, o.order_no AS orderNo, o.status,
                  o.paid_amount AS paidAmount, o.refunded_amount AS refundedAmount,
                  o.total_amount AS totalAmount, o.reschedule_count AS rescheduleCount,
                  o.paid_at AS paidAt,
                  CASE WHEN DATE(o.paid_at) = ? THEN o.paid_amount - o.refunded_amount ELSE 0 END AS order_net,
                  COALESCE(pay.amt, 0) - COALESCE(rf.amt, 0) AS flow_net,
                  COALESCE(pay.amt, 0) AS payFlow,
                  COALESCE(rf.amt, 0) AS refundFlow,
                  (SELECT COALESCE(SUM(amount), 0) FROM payment_record
                    WHERE order_id = o.id AND status = 'SUCCESS') AS allPay,
                  (SELECT COALESCE(SUM(amount), 0) FROM refund_record
                    WHERE order_id = o.id AND status = 'SUCCESS') AS allRefund,
                  (SELECT MAX(finished_at) FROM refund_record
                    WHERE order_id = o.id AND status = 'SUCCESS') AS refundFinishedAt
             FROM booking_order o
             LEFT JOIN (
               SELECT order_id, SUM(amount) AS amt FROM payment_record
                WHERE status = 'SUCCESS' AND DATE(paid_at) = ?
                GROUP BY order_id
             ) pay ON pay.order_id = o.id
             LEFT JOIN (
               SELECT order_id, SUM(amount) AS amt FROM refund_record
                WHERE status = 'SUCCESS' AND DATE(finished_at) = ?
                GROUP BY order_id
             ) rf ON rf.order_id = o.id
            WHERE o.shop_id = ?
              AND (DATE(o.paid_at) = ? OR pay.amt IS NOT NULL OR rf.amt IS NOT NULL)
         ) t
        WHERE t.order_net <> t.flow_net
        ORDER BY ABS(t.order_net - t.flow_net) DESC, t.orderId DESC`,
      [date, date, date, shopId, date],
    );

    const list = rows.map((row) => {
      const orderNet = Number(row.order_net ?? 0);
      const flowNet = Number(row.flow_net ?? 0);
      const paidAt = row.paidAt ? String(row.paidAt).slice(0, 10) : null;
      const refundAt = row.refundFinishedAt ? String(row.refundFinishedAt).slice(0, 10) : null;
      const allPay = Number(row.allPay ?? 0);
      const allRefund = Number(row.allRefund ?? 0);
      const refundedAmount = Number(row.refundedAmount ?? 0);
      let reasonHint = '流水与订单金额不一致';
      if (refundAt && paidAt && refundAt !== paidAt) {
        reasonHint = '跨日退款';
      } else if (Number(row.paidAmount ?? 0) > allPay) {
        reasonHint = '线下收款未登记';
      } else if (allRefund > refundedAmount) {
        reasonHint = '退款成功但订单未回写';
      } else if (Number(row.rescheduleCount ?? 0) > 0) {
        reasonHint = '改签差价';
      }
      return {
        orderId: String(row.orderId),
        orderNo: String(row.orderNo),
        status: String(row.status),
        orderNet,
        flowNet,
        diff: orderNet - flowNet,
        paidAmount: Number(row.paidAmount ?? 0),
        refundedAmount,
        totalAmount: Number(row.totalAmount ?? 0),
        paidAt: toIso(row.paidAt as string | null),
        reasonHint,
      };
    });

    const start = (page - 1) * pageSize;
    return {
      shopId: String(shopId),
      date,
      total: list.length,
      page,
      pageSize,
      list: list.slice(start, start + pageSize),
      dateDiff: list.reduce((sum, row) => sum + row.diff, 0),
    };
  }

  async transactions(
    user: AuthUser,
    query: {
      shopId?: string;
      from?: string;
      to?: string;
      type?: string;
      payMethod?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    const { shopId, from, to } = await this.resolveScope(user, query);
    const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? '20', 10) || 20));
    const type = (query.type ?? '').toUpperCase();
    const payMethod = (query.payMethod ?? '').toUpperCase();

    const filters: string[] = ['x.shop_id = ?', 'x.at >= ?', 'x.at < ?'];
    const params: unknown[] = [shopId, parseLocal(from), addDays(parseLocal(to), 1)];
    if (type === 'PAY' || type === 'REFUND') {
      filters.push('x.type = ?');
      params.push(type);
    }
    if (payMethod) {
      filters.push('x.method = ?');
      params.push(payMethod);
    }

    const base = `FROM (
        SELECT o.shop_id, p.out_trade_no AS tradeNo, 'PAY' AS type, p.amount, p.provider AS method,
               p.status, p.paid_at AS at, o.order_no AS orderNo,
               p.collected_by AS collectedBy, p.collected_note AS collectedNote,
               u.nickname AS collectedByName
          FROM payment_record p
          JOIN booking_order o ON o.id = p.order_id
          LEFT JOIN user_account u ON u.id = p.collected_by
        UNION ALL
        SELECT o.shop_id, r.refund_no, 'REFUND', r.amount, 'ORIGINAL',
               r.status, COALESCE(r.finished_at, r.requested_at), o.order_no,
               r.approved_by, r.reject_reason, ua.nickname
          FROM refund_record r
          JOIN booking_order o ON o.id = r.order_id
          LEFT JOIN user_account ua ON ua.id = r.approved_by
      ) x WHERE ${filters.join(' AND ')}`;

    const totalRow = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total ${base}`,
      params,
    );
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT x.* ${base} ORDER BY x.at DESC, x.tradeNo DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize],
    );

    return {
      shopId: String(shopId),
      from,
      to,
      total: Number(totalRow?.total ?? 0),
      page,
      pageSize,
      list: rows.map((row) => ({
        tradeNo: String(row.tradeNo),
        type: String(row.type),
        amount: Number(row.amount ?? 0),
        method: String(row.method),
        status: String(row.status),
        at: toIso(row.at as string | null),
        orderNo: String(row.orderNo),
        collectedBy: row.collectedBy === null ? null : String(row.collectedBy),
        collectedByName: row.collectedByName ?? null,
        collectedNote: row.collectedNote ?? null,
      })),
    };
  }

  /**
   * AC-11 差异修复：以流水为准回写订单金额与状态（仅店长，写审计）。
   * 只修复「退款成功但订单未回写」「支付成功但订单未记账」两类，不篡改流水。
   */
  async repairOrder(user: AuthUser, orderId: string) {
    if (!user.roles.includes(Role.SHOP_MANAGER)) {
      throw new ForbiddenException({ code: 40300, message: '差异修复仅店长可操作' });
    }
    const order = await this.db.queryOne<{
      id: number;
      shopId: number;
      slotId: number;
      status: string;
      paidAmount: number;
      refundedAmount: number;
      totalAmount: number;
    }>(
      `SELECT id, shop_id AS shopId, slot_id AS slotId, status,
              paid_amount AS paidAmount, refunded_amount AS refundedAmount, total_amount AS totalAmount
         FROM booking_order WHERE id = ?`,
      [Number(orderId)],
    );
    if (!order) {
      throw new NotFoundException({ code: 40400, message: '订单不存在' });
    }
    assertShopAccess(user, order.shopId);

    const flow = await this.db.queryOne<{ paid: number; refunded: number }>(
      `SELECT
         (SELECT COALESCE(SUM(amount), 0) FROM payment_record
           WHERE order_id = ? AND status = 'SUCCESS') AS paid,
         (SELECT COALESCE(SUM(amount), 0) FROM refund_record
           WHERE order_id = ? AND status = 'SUCCESS') AS refunded`,
      [order.id, order.id],
    );
    const paid = Math.min(Number(flow?.paid ?? 0), order.totalAmount);
    const refunded = Math.min(Number(flow?.refunded ?? 0), paid);

    const now = nowLocal();
    const nextStatus = await this.db.transaction(async (runner) => {
      await runner.query('SELECT id FROM slot WHERE id = ? FOR UPDATE', [order.slotId]);
      const fullyRefunded = paid > 0 && refunded >= paid;
      await runner.query(
        `UPDATE booking_order
            SET paid_amount = ?, refunded_amount = ?,
                refund_status = ?,
                status = CASE WHEN ? THEN 'REFUNDED' ELSE status END,
                cancelled_at = CASE WHEN ? THEN COALESCE(cancelled_at, ?) ELSE cancelled_at END,
                cancel_reason = CASE WHEN ? THEN COALESCE(cancel_reason, '对账修复：退款回写') ELSE cancel_reason END
          WHERE id = ?`,
        [
          paid,
          refunded,
          refunded > 0 ? 'SUCCESS' : 'NONE',
          fullyRefunded ? 1 : 0,
          fullyRefunded ? 1 : 0,
          now,
          fullyRefunded ? 1 : 0,
          order.id,
        ],
      );
      if (fullyRefunded) {
        await this.slotsService.releaseSeats(order.slotId, 0, runner);
      }
      const row = (await runner.query('SELECT status FROM booking_order WHERE id = ?', [order.id])) as Array<{
        status: string;
      }>;
      return row[0]?.status ?? order.status;
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'FINANCE_RECONCILE_REPAIR',
      objectType: 'booking_order',
      objectId: order.id,
      reason: '对账差异修复',
      before: {
        paidAmount: order.paidAmount,
        refundedAmount: order.refundedAmount,
        status: order.status,
      },
      after: { paidAmount: paid, refundedAmount: refunded, status: nextStatus },
    });

    return {
      orderId: String(order.id),
      paidAmount: paid,
      refundedAmount: refunded,
      status: nextStatus,
      diff: paid - refunded,
    };
  }

  private normalizeDate(value: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new UnprocessableEntityException({ code: 42200, message: '日期格式需为 YYYY-MM-DD' });
    }
    return value;
  }

  private async resolveScope(
    user: AuthUser,
    query: { shopId?: string; from?: string; to?: string },
  ): Promise<{ shopId: number; from: string; to: string }> {
    const shopId = Number(query.shopId ?? user.shopIds[0]);
    if (!Number.isFinite(shopId)) {
      throw new UnprocessableEntityException({ code: 42200, message: '请选择门店' });
    }
    assertShopAccess(user, shopId);
    const yesterday = addDays(todayLocal(), -1);
    const from = this.normalizeDate(query.from || yesterday);
    const to = this.normalizeDate(query.to || query.from || yesterday);
    if (from > to) {
      throw new UnprocessableEntityException({ code: 42200, message: '开始日期不能晚于结束日期' });
    }
    return { shopId, from, to };
  }
}
