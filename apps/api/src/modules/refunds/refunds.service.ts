import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import { diffMinutes, addMinutes, nowLocal, parseLocal, toIso } from '../../common/utils/datetime';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';
import type { Executor } from '../../database/sql-executor';
import { NotificationsService } from '../notifications/notifications.service';
import { SlotsService } from '../slots/slots.service';
import type {
  ApproveRefundDto,
  ManualRefundDto,
  RejectRefundDto,
  RetryRefundDto,
} from './dto/refund.dto';

const STALE_MINUTES = 120;

/**
 * C-03 退款作战台：
 * REQUESTED（待审批）→ PENDING（已批准待执行）→ PROCESSING → SUCCESS / FAILED；
 * REJECTED 为审批驳回。订单主状态不变，退款明细状态独立表达。
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly slotsService: SlotsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly configService: ConfigService<AppConfiguration, true>,
  ) {}

  private get workerEnabled(): boolean {
    return Boolean(this.configService.get('refund.workerEnabled', { infer: true }));
  }

  private get retryLimit(): number {
    return Number(this.configService.get('refund.retryLimit', { infer: true })) || 3;
  }

  async list(
    user: AuthUser,
    query: {
      shopId?: string;
      queue?: string;
      status?: string;
      from?: string;
      to?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    const shopId = Number(query.shopId ?? user.shopIds[0]);
    if (!Number.isFinite(shopId)) {
      throw new UnprocessableEntityException({ code: 42200, message: '请选择门店' });
    }
    assertShopAccess(user, shopId);

    const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? '20', 10) || 20));
    const filters: string[] = ['o.shop_id = ?'];
    const params: unknown[] = [shopId];

    const queue = (query.queue ?? '').toUpperCase();
    if (queue === 'REQUESTED') {
      filters.push("r.status = 'REQUESTED'");
    } else if (queue === 'PROCESSING') {
      filters.push("r.status IN ('PENDING','PROCESSING')");
    } else if (queue === 'FAILED') {
      filters.push("r.status = 'FAILED'");
    } else if (queue === 'STALE') {
      filters.push("r.status IN ('PENDING','PROCESSING')");
      filters.push('r.requested_at < ?');
      params.push(addMinutes(nowLocal(), -STALE_MINUTES));
    }
    if (query.status) {
      filters.push('r.status = ?');
      params.push(query.status);
    }
    if (query.from) {
      filters.push('r.requested_at >= ?');
      params.push(parseLocal(query.from));
    }
    if (query.to) {
      filters.push('r.requested_at < ?');
      params.push(parseLocal(`${query.to} 23:59:59`));
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const totalRow = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM refund_record r JOIN booking_order o ON o.id = r.order_id ${where}`,
      params,
    );
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT r.id AS refundId, r.refund_no AS refundNo, r.amount, r.reason, r.status,
              r.request_source AS requestSource, r.requested_at AS requestedAt,
              r.approved_at AS approvedAt, r.reject_reason AS rejectReason,
              r.retry_count AS retryCount, r.fail_reason AS failReason,
              r.next_retry_at AS nextRetryAt,
              o.id AS orderId, o.order_no AS orderNo, o.status AS orderStatus,
              o.paid_amount AS paidAmount, o.refunded_amount AS refundedAmount,
              o.contact_name AS contactName, o.contact_phone AS contactPhone,
              t.name AS themeName, s.start_at AS slotStartAt
         FROM refund_record r
         JOIN booking_order o ON o.id = r.order_id
         JOIN slot s ON s.id = o.slot_id
         JOIN theme t ON t.id = s.theme_id
         ${where}
        ORDER BY r.requested_at ASC, r.id ASC
        LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize],
    );

    const now = nowLocal();
    return {
      meta: {
        refundWorkerEnabled: this.workerEnabled,
        modeText: this.workerEnabled ? '自动退款已开启' : '当前为人工退款模式',
        retryLimit: this.retryLimit,
        staleMinutes: STALE_MINUTES,
      },
      total: Number(totalRow?.total ?? 0),
      page,
      pageSize,
      list: rows.map((row) => ({
        refundId: String(row.refundId),
        refundNo: String(row.refundNo),
        orderId: String(row.orderId),
        orderNo: String(row.orderNo),
        orderStatus: String(row.orderStatus),
        themeName: String(row.themeName),
        slotStartAt: toIso(row.slotStartAt as string | null),
        amount: Number(row.amount ?? 0),
        paidAmount: Number(row.paidAmount ?? 0),
        refundedAmount: Number(row.refundedAmount ?? 0),
        reason: row.reason ?? null,
        status: String(row.status),
        requestSource: String(row.requestSource ?? 'SHOP'),
        requestedAt: toIso(row.requestedAt as string | null),
        approvedAt: toIso(row.approvedAt as string | null),
        rejectReason: row.rejectReason ?? null,
        waitingMinutes: row.requestedAt
          ? Math.max(0, diffMinutes(String(row.requestedAt), now))
          : 0,
        retryCount: Number(row.retryCount ?? 0),
        failReason: row.failReason ?? null,
        nextRetryAt: toIso(row.nextRetryAt as string | null),
        contactName: String(row.contactName ?? ''),
        contactPhone: String(row.contactPhone ?? ''),
      })),
    };
  }

  async detail(user: AuthUser, refundId: string) {
    const refund = await this.loadRefund(user, refundId);
    const payments = await this.db.query<Record<string, unknown>>(
      `SELECT id, out_trade_no AS outTradeNo, pay_type AS payType, provider, amount, status,
              paid_at AS paidAt, collected_by AS collectedBy, collected_note AS collectedNote
         FROM payment_record WHERE order_id = ? ORDER BY id DESC`,
      [refund.orderId],
    );
    const history = await this.db.query<Record<string, unknown>>(
      `SELECT id, refund_no AS refundNo, amount, reason, status, request_source AS requestSource,
              requested_at AS requestedAt, approved_at AS approvedAt, finished_at AS finishedAt,
              reject_reason AS rejectReason, retry_count AS retryCount, fail_reason AS failReason
         FROM refund_record WHERE order_id = ? ORDER BY id DESC`,
      [refund.orderId],
    );
    return {
      refund,
      payments: payments.map((item) => ({
        ...item,
        id: String(item.id),
        amount: Number(item.amount),
        paidAt: toIso(item.paidAt as string | null),
      })),
      refundHistory: history.map((item) => ({
        ...item,
        id: String(item.id),
        amount: Number(item.amount),
        requestedAt: toIso(item.requestedAt as string | null),
        approvedAt: toIso(item.approvedAt as string | null),
        finishedAt: toIso(item.finishedAt as string | null),
      })),
    };
  }

  async approve(user: AuthUser, refundId: string, dto: ApproveRefundDto) {
    this.assertApprover(user);
    const refund = await this.loadRefund(user, refundId);
    const now = nowLocal();

    await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        'SELECT id, status FROM refund_record WHERE id = ? FOR UPDATE',
        [refund.refundId],
      )) as Array<{ id: number; status: string }>;
      if (!rows[0]) {
        throw new NotFoundException({ code: 40400, message: '退款单不存在' });
      }
      if (rows[0].status !== 'REQUESTED') {
        throw new ConflictException({ code: 40900, message: '这笔退款已被处理，请刷新列表' });
      }
      const updated = (await runner.query(
        `UPDATE refund_record
            SET status = 'PENDING', approved_by = ?, approved_at = ?
          WHERE id = ? AND status = 'REQUESTED'`,
        [Number(user.userId), now, refund.refundId],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '这笔退款已被其他同事处理' });
      }
      await runner.query(
        `UPDATE booking_order SET refund_status = 'PENDING'
          WHERE id = ? AND status NOT IN ('REFUNDED')`,
        [refund.orderId],
      );
    });

    await this.audit.write({
      shopId: refund.shopId,
      actor: user,
      action: 'REFUND_APPROVE',
      objectType: 'refund_record',
      objectId: refund.refundId,
      reason: dto.note ?? null,
      before: { status: 'REQUESTED' },
      after: { status: 'PENDING', amount: refund.amount },
    });

    await this.notifyPlayer(refund, 'PENDING', '门店已通过退款申请，退款处理中');
    return this.detail(user, refundId);
  }

  async reject(user: AuthUser, refundId: string, dto: RejectRefundDto) {
    this.assertApprover(user);
    const refund = await this.loadRefund(user, refundId);
    const reason = dto.reason.trim();
    if (reason.length < 5) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '请填写驳回原因，玩家会看到这段说明',
      });
    }
    const now = nowLocal();

    await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        'SELECT id, status FROM refund_record WHERE id = ? FOR UPDATE',
        [refund.refundId],
      )) as Array<{ id: number; status: string }>;
      if (rows[0]?.status !== 'REQUESTED') {
        throw new ConflictException({ code: 40900, message: '这笔退款已被处理，请刷新列表' });
      }
      const updated = (await runner.query(
        `UPDATE refund_record
            SET status = 'REJECTED', reject_reason = ?, approved_by = ?, approved_at = ?
          WHERE id = ? AND status = 'REQUESTED'`,
        [reason, Number(user.userId), now, refund.refundId],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '这笔退款已被其他同事处理' });
      }
      await this.syncOrderRefundStatus(runner, refund.orderId);
    });

    await this.audit.write({
      shopId: refund.shopId,
      actor: user,
      action: 'REFUND_REJECT',
      objectType: 'refund_record',
      objectId: refund.refundId,
      reason,
      before: { status: 'REQUESTED' },
      after: { status: 'REJECTED' },
    });

    await this.notifyPlayer(refund, 'REJECTED', reason);
    return this.detail(user, refundId);
  }

  async retry(user: AuthUser, refundId: string, dto: RetryRefundDto) {
    this.assertApprover(user);
    const refund = await this.loadRefund(user, refundId);
    if (refund.status !== 'FAILED') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '仅失败的退款单可重试，请刷新列表',
      });
    }
    if (refund.retryCount >= this.retryLimit && dto.confirm !== true) {
      throw new ConflictException({
        code: 40900,
        message: `已重试 ${this.retryLimit} 次，建议转线下处理或生成工单；确认继续请二次提交`,
      });
    }

    const now = nowLocal();
    await this.db.execute(
      `UPDATE refund_record
          SET status = 'PENDING', fail_reason = NULL, next_retry_at = ?
        WHERE id = ? AND status = 'FAILED'`,
      [now, refund.refundId],
    );
    await this.db.execute(
      `UPDATE booking_order SET refund_status = 'PENDING'
        WHERE id = ? AND status NOT IN ('REFUNDED')`,
      [refund.orderId],
    );

    await this.audit.write({
      shopId: refund.shopId,
      actor: user,
      action: 'REFUND_RETRY',
      objectType: 'refund_record',
      objectId: refund.refundId,
      before: { status: 'FAILED', retryCount: refund.retryCount },
      after: { status: 'PENDING', retryCount: refund.retryCount },
    });

    return this.detail(user, refundId);
  }

  /** 线下退款登记：金额必须等于应退，登记后 SUCCESS 且订单回写 */
  async manual(user: AuthUser, refundId: string, dto: ManualRefundDto) {
    this.assertApprover(user);
    const refund = await this.loadRefund(user, refundId);
    if (refund.status === 'SUCCESS') {
      throw new UnprocessableEntityException({ code: 42200, message: '这笔退款已完成，无需重复登记' });
    }
    if (refund.status === 'REJECTED') {
      throw new UnprocessableEntityException({ code: 42200, message: '已驳回的退款单不可登记线下退款' });
    }
    if (dto.amount !== refund.amount) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '登记金额与应退金额不一致，请核对',
      });
    }

    const now = nowLocal();
    await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        `SELECT r.id, r.status, r.amount, o.id AS orderId, o.slot_id AS slotId, o.seats,
                o.status AS orderStatus, o.paid_amount AS paidAmount, o.refunded_amount AS refundedAmount
           FROM refund_record r
           JOIN booking_order o ON o.id = r.order_id
          WHERE r.id = ? FOR UPDATE`,
        [refund.refundId],
      )) as Array<{
        id: number;
        status: string;
        amount: number;
        orderId: number;
        slotId: number;
        seats: number;
        orderStatus: string;
        paidAmount: number;
        refundedAmount: number;
      }>;
      const locked = rows[0];
      if (!locked) {
        throw new NotFoundException({ code: 40400, message: '退款单不存在' });
      }
      if (locked.status === 'SUCCESS') {
        throw new ConflictException({ code: 40900, message: '这笔退款已完成' });
      }
      await runner.query('SELECT id FROM slot WHERE id = ? FOR UPDATE', [Number(locked.slotId)]);

      await runner.query(
        `UPDATE refund_record
            SET status = 'SUCCESS', finished_at = ?, provider_refund_id = ?,
                approved_by = COALESCE(approved_by, ?), approved_at = COALESCE(approved_at, ?)
          WHERE id = ?`,
        [now, `MANUAL${Date.now()}`, Number(user.userId), now, locked.id],
      );

      const fullyRefunded = Number(locked.refundedAmount) + dto.amount >= Number(locked.paidAmount);
      await runner.query(
        `UPDATE booking_order
            SET refunded_amount = refunded_amount + ?, refund_status = 'SUCCESS',
                status = CASE WHEN ? THEN 'REFUNDED' ELSE status END,
                cancelled_at = CASE WHEN ? THEN COALESCE(cancelled_at, ?) ELSE cancelled_at END,
                cancel_reason = CASE WHEN ? THEN COALESCE(cancel_reason, '退款完成') ELSE cancel_reason END,
                cancel_by = CASE WHEN ? THEN COALESCE(cancel_by, 'SHOP') ELSE cancel_by END
          WHERE id = ?`,
        [
          dto.amount,
          fullyRefunded ? 1 : 0,
          fullyRefunded ? 1 : 0,
          now,
          fullyRefunded ? 1 : 0,
          fullyRefunded ? 1 : 0,
          locked.orderId,
        ],
      );
      if (fullyRefunded) {
        await this.slotsService.releaseSeats(Number(locked.slotId), Number(locked.seats), runner);
      }
    });

    await this.audit.write({
      shopId: refund.shopId,
      actor: user,
      action: 'REFUND_MANUAL_REGISTER',
      objectType: 'refund_record',
      objectId: refund.refundId,
      reason: dto.collectedNote ?? '线下退款登记',
      before: { status: refund.status },
      after: { status: 'SUCCESS', amount: dto.amount, payMethod: dto.payMethod ?? 'CASH' },
    });

    await this.notifyPlayer(refund, 'SUCCESS', '退款已完成');
    return this.detail(user, refundId);
  }

  /** 生成工单：同一退款单幂等，不产生第二张 */
  async createTicket(user: AuthUser, refundId: string) {
    this.assertApprover(user);
    const refund = await this.loadRefund(user, refundId);
    const ticketNo = `REF${String(refund.refundId).padStart(8, '0')}`;

    const existing = await this.db.queryOne<{ id: number; ticketNo: string }>(
      'SELECT id, ticket_no AS ticketNo FROM ops_ticket WHERE refund_id = ? LIMIT 1',
      [refund.refundId],
    );
    if (existing) {
      return { ticketId: String(existing.id), ticketNo: existing.ticketNo, duplicated: true };
    }

    const result = await this.db.execute(
      `INSERT INTO ops_ticket
         (ticket_no, type, shop_id, order_id, refund_id, subject, description, amount_fen,
          priority, status, retry_count, source)
       VALUES (?, 'REFUND_FAIL', ?, ?, ?, ?, ?, ?, 'P1', 'OPEN', ?, 'SHOP')`,
      [
        ticketNo,
        refund.shopId,
        refund.orderId,
        refund.refundId,
        `退款异常：${refund.orderNo}`,
        `退款单 ${refund.refundNo} 滞留/失败，需线下处理。原因：${refund.failReason ?? '未提供'}`,
        refund.amount,
        refund.retryCount,
      ],
    );

    await this.audit.write({
      shopId: refund.shopId,
      actor: user,
      action: 'REFUND_TICKET_CREATE',
      objectType: 'refund_record',
      objectId: refund.refundId,
      after: { ticketNo },
    });

    return { ticketId: String(result.insertId), ticketNo, duplicated: false };
  }

  private assertApprover(user: AuthUser): void {
    if (!user.roles.includes(Role.SHOP_MANAGER)) {
      throw new ForbiddenException({ code: 40300, message: '退款审批需要店长角色，请联系店长处理' });
    }
  }

  private async loadRefund(user: AuthUser, refundId: string) {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT r.id AS refundId, r.order_id AS orderId, r.refund_no AS refundNo, r.amount,
              r.reason, r.status, r.request_source AS requestSource,
              r.requested_at AS requestedAt, r.approved_at AS approvedAt,
              r.reject_reason AS rejectReason, r.retry_count AS retryCount,
              r.fail_reason AS failReason, r.next_retry_at AS nextRetryAt,
              r.finished_at AS finishedAt, o.shop_id AS shopId, o.order_no AS orderNo,
              o.status AS orderStatus, o.paid_amount AS paidAmount,
              o.refunded_amount AS refundedAmount, o.user_id AS userId,
              o.contact_phone AS contactPhone, o.slot_id AS slotId
         FROM refund_record r
         JOIN booking_order o ON o.id = r.order_id
        WHERE r.id = ?`,
      [Number(refundId)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '退款单不存在' });
    }
    assertShopAccess(user, Number(row.shopId));
    return {
      refundId: String(row.refundId),
      orderId: Number(row.orderId),
      refundNo: String(row.refundNo),
      amount: Number(row.amount ?? 0),
      reason: row.reason ?? null,
      status: String(row.status),
      requestSource: String(row.requestSource ?? 'SHOP'),
      requestedAt: toIso(row.requestedAt as string | null),
      approvedAt: toIso(row.approvedAt as string | null),
      rejectReason: row.rejectReason ?? null,
      retryCount: Number(row.retryCount ?? 0),
      failReason: row.failReason ?? null,
      nextRetryAt: toIso(row.nextRetryAt as string | null),
      finishedAt: toIso(row.finishedAt as string | null),
      shopId: Number(row.shopId),
      orderNo: String(row.orderNo),
      orderStatus: String(row.orderStatus),
      paidAmount: Number(row.paidAmount ?? 0),
      refundedAmount: Number(row.refundedAmount ?? 0),
      userId: row.userId === null ? null : Number(row.userId),
      contactPhone: (row.contactPhone as string) ?? null,
      slotId: Number(row.slotId),
    };
  }

  /** 订单退款汇总字段按未结退款单聚合刷新（不改主状态） */
  private async syncOrderRefundStatus(runner: Executor, orderId: number): Promise<void> {
    const rows = (await runner.query(
      `SELECT status FROM refund_record WHERE order_id = ? ORDER BY id DESC`,
      [orderId],
    )) as Array<{ status: string }>;
    const active = rows.find((row) => ['REQUESTED', 'PENDING', 'PROCESSING', 'FAILED'].includes(row.status));
    const next = active
      ? active.status === 'REQUESTED'
        ? 'PENDING'
        : active.status === 'FAILED'
          ? 'FAILED'
          : 'PENDING'
      : rows.some((row) => row.status === 'SUCCESS')
        ? 'SUCCESS'
        : 'NONE';
    await runner.query('UPDATE booking_order SET refund_status = ? WHERE id = ?', [next, orderId]);
  }

  private async notifyPlayer(
    refund: { orderId: number; userId: number | null; contactPhone: string | null; shopId: number; slotId: number; amount: number },
    status: string,
    reason: string,
  ): Promise<void> {
    await this.notifications
      .sendWithFallback({
        template: 'REFUND_RESULT',
        shopId: refund.shopId,
        userId: refund.userId ?? undefined,
        phone: refund.contactPhone ?? undefined,
        orderId: refund.orderId,
        slotId: refund.slotId,
        bizKey: `refund-result-${refund.orderId}-${refund.amount}-${status}`,
        data: { orderId: refund.orderId, amount: refund.amount, status, reason },
      })
      .catch(() => undefined);
  }
}
