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
import {
  insertAddonRefundItems,
  insertFullOrderRefundItems,
  mapRefundItems,
  refreshRefundRecordAmount,
  RefundItemConflictError,
  settleRefundRecordSuccess,
} from '../../common/utils/refund-item';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';
import type { Executor } from '../../database/sql-executor';
import { NotificationsService } from '../notifications/notifications.service';
import { SlotsService } from '../slots/slots.service';
import type {
  ApproveRefundDto,
  CreateItemizedRefundDto,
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
              r.next_retry_at AS nextRetryAt, r.item_mode AS itemMode,
              r.refunded_amount AS recordRefundedAmount,
              (SELECT GROUP_CONCAT(i.item_name ORDER BY i.id SEPARATOR ' / ')
                 FROM refund_item i WHERE i.refund_id = r.id) AS itemNames,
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
        itemMode: String(row.itemMode ?? 'LEGACY'),
        itemNames: row.itemNames ? String(row.itemNames) : '',
        recordRefundedAmount: Number(row.recordRefundedAmount ?? 0),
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
    const itemRows = await this.db.query<Record<string, unknown>>(
      `SELECT id, item_type AS itemType, ref_id AS refId, sku_type AS skuType,
              item_name AS itemName, rule_code AS ruleCode, rule_text AS ruleText,
              base_amount AS baseAmount, amount, status, reject_reason AS rejectReason,
              fail_reason AS failReason, approved_at AS approvedAt, finished_at AS finishedAt
         FROM refund_item WHERE refund_id = ? ORDER BY id`,
      [refund.refundId],
    );
    return {
      refund,
      items: mapRefundItems(
        itemRows.map((item) => ({
          ...item,
          approvedAt: toIso(item.approvedAt as string | null),
          finishedAt: toIso(item.finishedAt as string | null),
        })),
        { player: false },
      ),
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
      // B2.7-2：整单审批即批准全部分项（分项级审批走 items/:itemId/approve）
      await runner.query(
        `UPDATE refund_item SET status = 'APPROVED', approved_by = ?, approved_at = ?
          WHERE refund_id = ? AND status = 'REQUESTED'`,
        [Number(user.userId), now, refund.refundId],
      );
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
      // B2.7-2：整单驳回即驳回全部分项，并重算应退金额
      await runner.query(
        `UPDATE refund_item SET status = 'REJECTED', reject_reason = ?, approved_by = ?, approved_at = ?
          WHERE refund_id = ? AND status IN ('REQUESTED','APPROVED')`,
        [reason, Number(user.userId), now, refund.refundId],
      );
      await refreshRefundRecordAmount(runner, Number(refund.refundId));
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
    const retried = await this.db.execute(
      `UPDATE refund_record
          SET status = 'PENDING', fail_reason = NULL, next_retry_at = ?,
              retry_count = retry_count + 1
        WHERE id = ? AND status = 'FAILED'`,
      [now, refund.refundId],
    );
    if (Number(retried.affectedRows ?? 0) !== 1) {
      throw new ConflictException({ code: 40900, message: '这笔退款已被处理，请刷新后重试' });
    }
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
      after: { status: 'PENDING', retryCount: refund.retryCount + 1 },
    });

    return this.detail(user, refundId);
  }

  /** 线下退款登记：金额必须等于应退，登记后 SUCCESS 且订单回写（店长/财务均可） */
  async manual(user: AuthUser, refundId: string, dto: ManualRefundDto) {
    if (!user.roles.includes(Role.SHOP_MANAGER) && !user.roles.includes(Role.FINANCE)) {
      throw new ForbiddenException({
        code: 40300,
        message: '线下退款登记需要店长或财务角色',
      });
    }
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
    try {
      await this.db.transaction(async (runner) => {
        const rows = (await runner.query(
          `SELECT r.id, r.status, r.amount, o.id AS orderId, o.slot_id AS slotId
             FROM refund_record r
             JOIN booking_order o ON o.id = r.order_id
            WHERE r.id = ? FOR UPDATE`,
          [refund.refundId],
        )) as Array<{ id: number; status: string; amount: number; orderId: number; slotId: number }>;
        const locked = rows[0];
        if (!locked) {
          throw new NotFoundException({ code: 40400, message: '退款单不存在' });
        }
        if (locked.status === 'SUCCESS') {
          throw new ConflictException({ code: 40900, message: '这笔退款已完成' });
        }
        await runner.query('SELECT id FROM slot WHERE id = ? FOR UPDATE', [Number(locked.slotId)]);

        // 线下登记视为门店已确认：仍待审批的分项一并批准，再走统一分项结算
        await runner.query(
          `UPDATE refund_item SET status = 'APPROVED', approved_by = ?, approved_at = ?
            WHERE refund_id = ? AND status = 'REQUESTED'`,
          [Number(user.userId), now, locked.id],
        );

        await settleRefundRecordSuccess(runner, this.slotsService, {
          refundId: locked.id,
          orderId: Number(locked.orderId),
          now,
          cancelReason: '退款完成',
          cancelBy: 'SHOP',
          providerRefundId: dto.voucherNo?.trim() || `MANUAL${Date.now()}`,
          approvedBy: Number(user.userId),
        });
      });
    } catch (error) {
      if (error instanceof RefundItemConflictError) {
        throw new UnprocessableEntityException({ code: 42200, message: error.message });
      }
      throw error;
    }

    await this.audit.write({
      shopId: refund.shopId,
      actor: user,
      action: 'REFUND_MANUAL_REGISTER',
      objectType: 'refund_record',
      objectId: refund.refundId,
      reason: dto.note ?? dto.collectedNote ?? dto.voucherNo ?? '线下退款登记',
      before: { status: refund.status },
      after: {
        status: 'SUCCESS',
        amount: dto.amount,
        payMethod: dto.payMethod ?? 'CASH',
        voucherNo: dto.voucherNo ?? null,
      },
    });

    await this.notifyPlayer(refund, 'SUCCESS', '退款已完成');
    return this.detail(user, refundId);
  }

  /**
   * B2.7-2 门店新建分项退款：
   * - scope=FULL：票款 + 所有已收未退的加购项（押金单列仅展示）；
   * - scope=ADDON：只退指定加购项，票款与角色不受影响；
   * - 同一分项已在退款流程中（REQUESTED/APPROVED/SUCCESS）或金额已退完 → 422。
   */
  async createItemized(user: AuthUser, dto: CreateItemizedRefundDto) {
    this.assertApprover(user);
    const orderId = Number(dto.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '订单参数不合法' });
    }
    const order = await this.db.queryOne<{ shopId: number; status: string }>(
      'SELECT shop_id AS shopId, status FROM booking_order WHERE id = ?',
      [orderId],
    );
    if (!order) {
      throw new NotFoundException({ code: 40400, message: '订单不存在' });
    }
    assertShopAccess(user, Number(order.shopId));
    if (['REFUNDED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'].includes(String(order.status))) {
      throw new UnprocessableEntityException({ code: 42200, message: '该订单当前状态不可退款' });
    }
    const addonIds = (dto.addonIds ?? [])
      .map((item) => Number(item))
      .filter((item) => Number.isInteger(item) && item > 0);
    if (dto.scope === 'ADDON' && !addonIds.length) {
      throw new UnprocessableEntityException({ code: 42200, message: '请选择要退款的加购项' });
    }
    const reason = dto.reason?.trim() || (dto.scope === 'FULL' ? '门店整单退款' : '门店加购退款');
    const now = nowLocal();

    let refundId = 0;
    try {
      refundId = await this.db.transaction(async (runner) => {
        const locked = (await runner.query(
          `SELECT id, status FROM booking_order WHERE id = ? FOR UPDATE`,
          [orderId],
        )) as Array<{ id: number; status: string }>;
        const head = locked[0];
        if (!head) {
          throw new NotFoundException({ code: 40400, message: '订单不存在' });
        }
        if (['REFUNDED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'].includes(String(head.status))) {
          throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
        }
        const active = (await runner.query(
          `SELECT id FROM refund_record
            WHERE order_id = ? AND status IN ('REQUESTED','PENDING','PROCESSING') LIMIT 1`,
          [orderId],
        )) as Array<{ id: number }>;
        if (active.length) {
          throw new ConflictException({
            code: 40900,
            message: '该订单已有进行中的退款单，请先在退款队列处理',
          });
        }

        if (dto.scope === 'ADDON') {
          const marks = addonIds.map(() => '?').join(',');
          const valid = (await runner.query(
            `SELECT id FROM order_addon
              WHERE order_id = ? AND id IN (${marks}) AND paid_amount - refunded_amount > 0
                AND status NOT IN ('DONE','IN_SERVICE')`,
            [orderId, ...addonIds],
          )) as Array<{ id: number }>;
          if (valid.length !== addonIds.length) {
            throw new UnprocessableEntityException({
              code: 42200,
              message: '部分加购项已履约或已退款，请刷新后重试',
            });
          }
          for (const addonId of addonIds) {
            const dup = (await runner.query(
              `SELECT id FROM refund_item
                WHERE order_id = ? AND item_type = 'ADDON' AND ref_id = ?
                  AND status IN ('REQUESTED','APPROVED','SUCCESS') LIMIT 1`,
              [orderId, addonId],
            )) as Array<{ id: number }>;
            if (dup.length) {
              throw new UnprocessableEntityException({
                code: 42200,
                message: '所选加购项已在退款流程中，请勿重复申请',
              });
            }
          }
        } else {
          const dupTicket = (await runner.query(
            `SELECT id FROM refund_item
              WHERE order_id = ? AND item_type = 'TICKET'
                AND status IN ('REQUESTED','APPROVED','SUCCESS') LIMIT 1`,
            [orderId],
          )) as Array<{ id: number }>;
          if (dupTicket.length) {
            throw new UnprocessableEntityException({
              code: 42200,
              message: '票款已在退款流程中，请勿重复申请',
            });
          }
        }

        const refundNo = `RFS${Date.now()}${orderId}`.slice(0, 32);
        const inserted = (await runner.query(
          `INSERT INTO refund_record
             (order_id, refund_no, amount, reason, status, requested_by, request_source, item_mode)
           VALUES (?, ?, 1, ?, 'REQUESTED', ?, 'SHOP', ?)`,
          [orderId, refundNo, reason, Number(user.userId), dto.scope],
        )) as { insertId?: number };
        const newId = Number(inserted.insertId ?? 0);
        if (dto.scope === 'FULL') {
          await insertFullOrderRefundItems(runner, {
            refundId: newId,
            orderId,
            now,
            itemStatus: 'REQUESTED',
          });
        } else {
          await insertAddonRefundItems(runner, {
            refundId: newId,
            orderId,
            addonIds,
            now,
            itemStatus: 'REQUESTED',
          });
        }
        const amount = await refreshRefundRecordAmount(runner, newId);
        if (amount <= 0) {
          throw new UnprocessableEntityException({
            code: 42200,
            message: '按退款规则当前没有可退金额，请核对时间窗与履约状态',
          });
        }
        await runner.query(
          `UPDATE booking_order SET refund_status = 'PENDING'
            WHERE id = ? AND status <> 'REFUNDED'`,
          [orderId],
        );
        return newId;
      });
    } catch (error) {
      if (error instanceof RefundItemConflictError) {
        throw new UnprocessableEntityException({ code: 42200, message: error.message });
      }
      throw error;
    }

    await this.audit.write({
      shopId: Number(order.shopId),
      actor: user,
      action: 'REFUND_REQUEST',
      objectType: 'refund_record',
      objectId: refundId,
      reason,
      after: { orderId: String(orderId), scope: dto.scope, addonIds: addonIds.map(String) },
    });

    return this.detail(user, String(refundId));
  }

  /** 分项审批：只批准一项，全部分项处理完后退款单转 PENDING 等待执行 */
  async approveItem(user: AuthUser, refundId: string, itemId: string, dto: ApproveRefundDto) {
    this.assertApprover(user);
    const refund = await this.loadRefund(user, refundId);
    const now = nowLocal();

    await this.db.transaction(async (runner) => {
      const record = (await runner.query(
        'SELECT id, status FROM refund_record WHERE id = ? FOR UPDATE',
        [refund.refundId],
      )) as Array<{ id: number; status: string }>;
      if (!record[0]) {
        throw new NotFoundException({ code: 40400, message: '退款单不存在' });
      }
      if (['SUCCESS', 'REJECTED'].includes(String(record[0].status))) {
        throw new ConflictException({ code: 40900, message: '这笔退款已处理，请刷新列表' });
      }
      const item = (await runner.query(
        'SELECT id, status FROM refund_item WHERE id = ? AND refund_id = ? FOR UPDATE',
        [Number(itemId), refund.refundId],
      )) as Array<{ id: number; status: string }>;
      if (!item[0]) {
        throw new NotFoundException({ code: 40400, message: '退款分项不存在' });
      }
      if (item[0].status !== 'REQUESTED') {
        throw new ConflictException({ code: 40900, message: '该分项已处理，请刷新列表' });
      }
      const updated = (await runner.query(
        `UPDATE refund_item SET status = 'APPROVED', approved_by = ?, approved_at = ?
          WHERE id = ? AND status = 'REQUESTED'`,
        [Number(user.userId), now, Number(itemId)],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '该分项已被其他同事处理' });
      }
      await this.finalizeItemDecision(runner, Number(refund.refundId), Number(refund.orderId), Number(user.userId), now);
    });

    await this.audit.write({
      shopId: refund.shopId,
      actor: user,
      action: 'REFUND_APPROVE',
      objectType: 'refund_item',
      objectId: Number(itemId),
      reason: dto.note ?? null,
      before: { status: 'REQUESTED' },
      after: { status: 'APPROVED' },
    });

    return this.detail(user, refundId);
  }

  /** 分项驳回：原因 ≥5 字，驳回后重算应退金额；全部分项驳回时退款单转 REJECTED */
  async rejectItem(user: AuthUser, refundId: string, itemId: string, dto: RejectRefundDto) {
    this.assertApprover(user);
    const reason = dto.reason.trim();
    if (reason.length < 5) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '请填写驳回原因，玩家会看到这段说明',
      });
    }
    const refund = await this.loadRefund(user, refundId);
    const now = nowLocal();

    await this.db.transaction(async (runner) => {
      const record = (await runner.query(
        'SELECT id, status FROM refund_record WHERE id = ? FOR UPDATE',
        [refund.refundId],
      )) as Array<{ id: number; status: string }>;
      if (!record[0]) {
        throw new NotFoundException({ code: 40400, message: '退款单不存在' });
      }
      if (['SUCCESS', 'REJECTED'].includes(String(record[0].status))) {
        throw new ConflictException({ code: 40900, message: '这笔退款已处理，请刷新列表' });
      }
      const item = (await runner.query(
        'SELECT id, status FROM refund_item WHERE id = ? AND refund_id = ? FOR UPDATE',
        [Number(itemId), refund.refundId],
      )) as Array<{ id: number; status: string }>;
      if (!item[0]) {
        throw new NotFoundException({ code: 40400, message: '退款分项不存在' });
      }
      if (!['REQUESTED', 'APPROVED'].includes(String(item[0].status))) {
        throw new ConflictException({ code: 40900, message: '该分项已处理，请刷新列表' });
      }
      const updated = (await runner.query(
        `UPDATE refund_item SET status = 'REJECTED', reject_reason = ?, approved_by = ?, approved_at = ?
          WHERE id = ? AND status IN ('REQUESTED','APPROVED')`,
        [reason, Number(user.userId), now, Number(itemId)],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '该分项已被其他同事处理' });
      }
      await this.finalizeItemDecision(runner, Number(refund.refundId), Number(refund.orderId), Number(user.userId), now);
    });

    await this.audit.write({
      shopId: refund.shopId,
      actor: user,
      action: 'REFUND_REJECT',
      objectType: 'refund_item',
      objectId: Number(itemId),
      reason,
      before: { status: 'REQUESTED' },
      after: { status: 'REJECTED' },
    });

    return this.detail(user, refundId);
  }

  /** 分项全部有结论后推进退款单状态（不改订单主状态机） */
  private async finalizeItemDecision(
    runner: Executor,
    refundId: number,
    orderId: number,
    userId: number,
    now: string,
  ): Promise<void> {
    const rows = (await runner.query(
      'SELECT status, amount FROM refund_item WHERE refund_id = ?',
      [refundId],
    )) as Array<{ status: string; amount: number }>;
    await refreshRefundRecordAmount(runner, refundId);
    if (rows.some((row) => row.status === 'REQUESTED')) {
      return;
    }
    const approved = rows.some((row) => row.status === 'APPROVED' && Number(row.amount) > 0);
    if (!approved) {
      // 金额保留审批前的应退金额（check 约束要求 > 0），状态转 REJECTED
      await runner.query(
        `UPDATE refund_record
            SET status = 'REJECTED', reject_reason = COALESCE(reject_reason, '全部分项已驳回'),
                approved_by = COALESCE(approved_by, ?), approved_at = COALESCE(approved_at, ?)
          WHERE id = ? AND status IN ('REQUESTED','PENDING')`,
        [userId, now, refundId],
      );
    } else {
      await runner.query(
        `UPDATE refund_record
            SET status = 'PENDING', approved_by = COALESCE(approved_by, ?),
                approved_at = COALESCE(approved_at, ?)
          WHERE id = ? AND status = 'REQUESTED'`,
        [userId, now, refundId],
      );
      await runner.query(
        `UPDATE booking_order SET refund_status = 'PENDING'
          WHERE id = ? AND status <> 'REFUNDED'`,
        [orderId],
      );
    }
    await this.syncOrderRefundStatus(runner, orderId);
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
              r.finished_at AS finishedAt, r.item_mode AS itemMode,
              r.refunded_amount AS recordRefundedAmount,
              o.shop_id AS shopId, o.order_no AS orderNo,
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
      itemMode: String(row.itemMode ?? 'LEGACY'),
      recordRefundedAmount: Number(row.recordRefundedAmount ?? 0),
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
    const receiver = await this.notifications.resolvePlayerReceiver(refund.orderId, {
      userId: refund.userId,
      phone: refund.contactPhone,
    });
    await this.notifications
      .sendWithFallback({
        template: 'REFUND_RESULT_B25',
        shopId: refund.shopId,
        receiverType: receiver.receiverType,
        receiverId: receiver.receiverId,
        phone: receiver.phone,
        orderId: refund.orderId,
        slotId: refund.slotId,
        bizKey: `refund-result-${refund.orderId}-${refund.amount}-${status}`,
        data: { orderId: refund.orderId, amount: refund.amount, status, reason },
      })
      .catch(() => undefined);
  }
}
