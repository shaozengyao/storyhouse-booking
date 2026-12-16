import { ConflictException, ForbiddenException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import {
  addDays,
  addMinutes,
  calcDeposit,
  nowLocal,
  parseLocal,
  toIso,
  todayLocal,
} from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OrdersService } from '../orders/orders.service';
import { ShopsService } from '../shops/shops.service';
import { SlotsService } from '../slots/slots.service';
import type { CashierCreateOrderDto, RegisterPaymentDto } from './dto/cashier.dto';
import {
  providerOf,
  validateCollectedAmount,
  validatePriceOverride,
} from './cashier-pricing';

/**
 * C-01 收银台（解冻最小版）：
 * - 场次选择、代客开单（channel=OFFLINE、user_id 为空）、收款登记、改价审计；
 * - 建单复用 OrdersService.create 的全部门店/主题/场次/人数校验，不另写一套；
 * - 收款与订单金额在同一事务内更新；只用 INSERT/UPDATE，不依赖 DELETE 权限。
 */
@Injectable()
export class CashierService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ordersService: OrdersService,
    private readonly slotsService: SlotsService,
    private readonly shopsService: ShopsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** 1-1 收银台可选场次（今日 / 近 7 天） */
  async listSlots(
    user: AuthUser,
    query: {
      shopId?: string;
      from?: string;
      to?: string;
      keyword?: string;
      includeFull?: string;
    },
  ) {
    const shopId = Number(query.shopId ?? user.shopIds[0]);
    if (!Number.isFinite(shopId)) {
      throw new UnprocessableEntityException({ code: 42200, message: '请选择门店' });
    }
    assertShopAccess(user, shopId);
    const rules = await this.shopsService.getRules(shopId);

    const from = query.from ? parseLocal(query.from) : parseLocal(todayLocal());
    const to = query.to ? addDays(parseLocal(query.to), 1) : addDays(from, 7);
    const includeFull = query.includeFull === '1' || query.includeFull === 'true';
    const keyword = (query.keyword ?? '').trim();

    const filters = [
      's.shop_id = ?',
      's.start_at >= ?',
      's.start_at < ?',
      "s.status IN ('PUBLISHED','LOCKED')",
      's.start_at > ?',
    ];
    const params: unknown[] = [shopId, from, to, nowLocal()];
    if (keyword) {
      filters.push('(t.name LIKE ? OR r.name LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`);
    }
    if (!includeFull) {
      filters.push('s.sold_seats < s.max_players');
    }

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT s.id AS slotId, s.theme_id AS themeId, t.name AS themeName, t.type AS themeType,
              r.name AS roomName, s.start_at AS startAt, s.end_at AS endAt,
              s.sale_mode AS saleMode, s.min_players AS minPlayers, s.max_players AS maxPlayers,
              s.package_price AS packagePrice, s.seat_price AS seatPrice,
              s.deposit_type AS depositType, s.deposit_value AS depositValue,
              s.sold_seats AS soldSeats, s.status, s.group_deadline AS groupDeadline
         FROM slot s
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
        WHERE ${filters.join(' AND ')}
        ORDER BY s.start_at ASC, s.id ASC
        LIMIT 100`,
      params,
    );

    return {
      list: rows.map((row) => {
        const packagePrice = Number(row.packagePrice);
        const seatPrice = Number(row.seatPrice);
        const maxPlayers = Number(row.maxPlayers);
        const saleMode = String(row.saleMode);
        const rate = Number(row.depositValue) || rules.depositRate;
        return {
          slotId: String(row.slotId),
          themeId: String(row.themeId),
          themeName: String(row.themeName),
          themeType: String(row.themeType),
          roomName: String(row.roomName),
          startAt: toIso(row.startAt as string),
          endAt: toIso(row.endAt as string),
          saleMode,
          minPlayers: Number(row.minPlayers),
          maxPlayers,
          packagePrice,
          seatPrice,
          soldSeats: Number(row.soldSeats),
          remaining: Math.max(0, maxPlayers - Number(row.soldSeats)),
          status: String(row.status),
          groupDeadline: toIso(row.groupDeadline as string | null),
          depositRate: rate,
          depositAmount: calcDeposit(
            saleMode === 'PACKAGE' ? packagePrice : seatPrice * maxPlayers,
            maxPlayers,
            rate,
            rules.minDepositPerPerson,
          ),
        };
      }),
      from: from.slice(0, 10),
      to: to.slice(0, 10),
    };
  }

  /** 1-2 代客开单 + 可选即时收款（整单幂等：同 Key 重放返回首次结果，不重复收款） */
  async createOrder(user: AuthUser, dto: CashierCreateOrderDto, idempotencyKey?: string) {
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '缺少 Idempotency-Key，请刷新页面后重试',
      });
    }
    const slot = await this.slotsService.loadSlot(Number(dto.slotId));
    assertShopAccess(user, slot.shopId);

    return this.runIdempotent(
      'POST:/api/store/cashier/orders',
      key,
      { shopId: slot.shopId, operatorId: user.userId, dto },
      () => this.executeCreateOrder(user, dto, slot, key),
      async (replayed) => {
        // 重放也要走门店隔离：订单必须属于当前操作人可访问的门店
        await this.ordersService.loadOrder(Number(replayed.orderId), user);
      },
    );
  }

  private async executeCreateOrder(
    user: AuthUser,
    dto: CashierCreateOrderDto,
    slot: Awaited<ReturnType<SlotsService['loadSlot']>>,
    idempotencyKey: string,
  ) {
    // 改价是店长能力：前台带 overrideAmount 直接 40300（而不是金额校验的 42200）
    if (
      (dto.overrideAmount !== undefined && dto.overrideAmount !== null) &&
      !user.roles.includes(Role.SHOP_MANAGER)
    ) {
      throw new ForbiddenException({
        code: 40300,
        message: '当前角色无权改价，请由店长操作',
      });
    }
    const pricingAmount =
      dto.mode === 'PACKAGE' ? slot.packagePrice : slot.seatPrice * dto.seats;
    const override = validatePriceOverride({
      pricingAmount,
      overrideAmount: dto.overrideAmount,
      overrideReason: dto.overrideReason,
      canOverride: user.roles.includes(Role.SHOP_MANAGER),
    });
    if (!override.ok) {
      throw new UnprocessableEntityException({ code: 42200, message: override.message });
    }

    const expectedAmount = override.expectedAmount;
    const immediate = dto.collectMode === 'IMMEDIATE';
    const collected = immediate ? (dto.paidAmount ?? expectedAmount) : 0;
    const amountCheck = validateCollectedAmount(expectedAmount, collected);
    if (!amountCheck.ok) {
      throw new UnprocessableEntityException({ code: 42200, message: amountCheck.message });
    }
    if (immediate && collected <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '请填写实收金额后再确认开单' });
    }

    const created = await this.ordersService.create(
      user,
      {
        slotId: String(slot.slotId),
        mode: dto.mode,
        seats: dto.seats,
        contactName: dto.contactName,
        contactPhone: dto.contactPhone,
        channel: 'OFFLINE',
        participants: [{ name: dto.contactName, phone: dto.contactPhone }],
        remark: dto.remark,
      },
      idempotencyKey,
    );
    const orderId = Number(created.orderId);

    if (override.expectedAmount !== pricingAmount) {
      await this.audit.write({
        shopId: slot.shopId,
        actor: user,
        action: 'ORDER_PRICE_OVERRIDE',
        objectType: 'booking_order',
        objectId: orderId,
        reason: dto.overrideReason?.trim(),
        before: { pricingAmount, expectedAmount },
        after: { overrideAmount: override.expectedAmount, mode: dto.mode, seats: dto.seats },
      });
    }

    if (!immediate) {
      // Q-17：先锁位后收款保留 30 分钟，与玩家支付超时一致
      await this.db.execute(
        'UPDATE booking_order SET pay_expire_at = ? WHERE id = ? AND status = ?',
        [addMinutes(nowLocal(), 30), orderId, 'PENDING_PAY'],
      );
      return {
        orderId: String(orderId),
        orderNo: created.orderNo,
        status: 'PENDING_PAY',
        paidAmount: 0,
        totalAmount: pricingAmount,
        expectedAmount,
        immediate: false,
        tip: '已锁位，30 分钟内完成收款，超时自动关单',
      };
    }

    const payment = await this.registerPayment(user, String(orderId), {
      payType: collected >= expectedAmount ? 'FULL' : 'DEPOSIT',
      payMethod: dto.payMethod ?? 'CASH',
      amount: collected,
      collectedNote: dto.note,
    });

    return {
      orderId: String(orderId),
      orderNo: created.orderNo,
      status: payment.orderStatus,
      paidAmount: payment.paidAmount,
      totalAmount: pricingAmount,
      expectedAmount,
      immediate: true,
    };
  }

  /** 1-3 登记收款（定金/尾款/补差）；带 Key 时同一收款不会重复入账 */
  async registerPayment(
    user: AuthUser,
    orderId: string,
    dto: RegisterPaymentDto,
    idempotencyKey?: string,
  ) {
    const order = await this.ordersService.loadOrder(Number(orderId), user);
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      return this.applyPayment(user, order, dto);
    }
    return this.runIdempotent(
      `POST:/api/store/orders/${orderId}/payments`,
      key,
      { orderId: String(orderId), operatorId: user.userId, dto },
      () => this.applyPayment(user, order, dto),
      async () => {
        await this.ordersService.loadOrder(Number(orderId), user);
      },
    );
  }

  private async applyPayment(
    user: AuthUser,
    order: Awaited<ReturnType<OrdersService['loadOrder']>>,
    dto: RegisterPaymentDto,
  ) {
    if (['CANCELLED', 'REFUNDED', 'REFUNDING', 'COMPLETED', 'NO_SHOW'].includes(order.status)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单当前状态不可登记收款',
      });
    }
    if (!Number.isInteger(dto.amount) || dto.amount <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '收款金额需大于 0' });
    }

    const now = nowLocal();
    const provider = providerOf(dto.payMethod);
    const outTradeNo = `CSH${Date.now()}${order.orderId}${Math.floor(Math.random() * 100)}`.slice(0, 32);

    const result = await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        `SELECT id, shop_id AS shopId, slot_id AS slotId, mode, seats, total_amount AS totalAmount,
                deposit_amount AS depositAmount, paid_amount AS paidAmount, status
           FROM booking_order WHERE id = ? FOR UPDATE`,
        [order.orderId],
      )) as Array<{
        id: number;
        shopId: number;
        slotId: number;
        mode: string;
        seats: number;
        totalAmount: number;
        depositAmount: number;
        paidAmount: number;
        status: string;
      }>;
      const locked = rows[0];
      if (!locked) {
        throw new UnprocessableEntityException({ code: 42200, message: '订单不存在' });
      }
      if (Number(locked.paidAmount) + dto.amount > Number(locked.totalAmount)) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '收款金额超过应收，请核对后再提交',
        });
      }
      if (['CANCELLED', 'REFUNDED', 'REFUNDING', 'COMPLETED', 'NO_SHOW'].includes(locked.status)) {
        throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
      }

      await runner.query('SELECT id FROM slot WHERE id = ? FOR UPDATE', [Number(locked.slotId)]);

      const inserted = (await runner.query(
        `INSERT INTO payment_record
           (order_id, out_trade_no, pay_type, provider, amount, status, paid_at,
            provider_txn_id, collected_by, collected_note, raw_callback)
         VALUES (?, ?, ?, ?, ?, 'SUCCESS', ?, ?, ?, ?, ?)`,
        [
          order.orderId,
          outTradeNo,
          dto.payType,
          provider,
          dto.amount,
          now,
          `CSH${Date.now()}`,
          Number(user.userId),
          dto.collectedNote ?? null,
          JSON.stringify({ offline: true, payMethod: dto.payMethod }),
        ],
      )) as { insertId?: number };

      const updated = (await runner.query(
        `UPDATE booking_order
            SET paid_amount = paid_amount + ?, paid_at = COALESCE(paid_at, ?)
          WHERE id = ? AND paid_amount + ? <= total_amount`,
        [dto.amount, now, order.orderId, dto.amount],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '订单金额已变化，本次收款未入账' });
      }

      let nextStatus = locked.status;
      if (locked.status === 'PENDING_PAY') {
        nextStatus = locked.mode === 'PACKAGE' ? 'CONFIRMED' : 'PENDING_GROUP';
        await runner.query(
          'UPDATE booking_order SET status = ? WHERE id = ? AND status = ?',
          [nextStatus, order.orderId, 'PENDING_PAY'],
        );
      }
      if (locked.mode === 'PACKAGE' && nextStatus === 'CONFIRMED') {
        await this.slotsService.setConfirmed(Number(locked.slotId), runner);
      } else if (nextStatus === 'PENDING_GROUP' || locked.mode === 'GROUP') {
        await this.slotsService.tryConfirmGroup(Number(locked.slotId), runner);
      }

      const finalRow = (await runner.query('SELECT status, paid_amount AS paidAmount FROM booking_order WHERE id = ?', [
        order.orderId,
      ])) as Array<{ status: string; paidAmount: number }>;

      return {
        paymentId: String(inserted.insertId ?? ''),
        paidAmount: Number(finalRow[0]?.paidAmount ?? locked.paidAmount + dto.amount),
        orderStatus: finalRow[0]?.status ?? nextStatus,
      };
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'PAYMENT_COLLECT',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason: dto.collectedNote ?? null,
      before: { paidAmount: order.paidAmount, status: order.status },
      after: {
        amount: dto.amount,
        payType: dto.payType,
        provider,
        paidAmount: result.paidAmount,
        status: result.orderStatus,
      },
    });

    if (result.orderStatus === 'CONFIRMED' && order.status === 'PENDING_GROUP') {
      await this.notifications
        .sendWithFallback({
          template: 'GROUP_SUCCESS',
          shopId: order.shopId,
          userId: order.userId ?? undefined,
          phone: order.contactPhone ?? undefined,
          orderId: order.orderId,
          slotId: order.slotId,
          bizKey: `group-success-${order.orderId}`,
          data: { orderId: order.orderId, slotId: order.slotId },
        })
        .catch(() => undefined);
    }

    return result;
  }

  /** 1-4 收款明细 */
  async listPayments(user: AuthUser, orderId: string) {
    const order = await this.ordersService.loadOrder(Number(orderId), user);
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT p.id, p.out_trade_no AS outTradeNo, p.pay_type AS payType, p.provider,
              p.amount, p.status, p.paid_at AS paidAt, p.collected_by AS collectedBy,
              p.collected_note AS collectedNote, u.nickname AS collectedByName
         FROM payment_record p
         LEFT JOIN user_account u ON u.id = p.collected_by
        WHERE p.order_id = ?
        ORDER BY p.id DESC`,
      [order.orderId],
    );
    return {
      orderId: String(order.orderId),
      orderNo: order.orderNo,
      totalAmount: order.totalAmount,
      paidAmount: order.paidAmount,
      refundedAmount: order.refundedAmount,
      list: rows.map((row) => ({
        ...row,
        id: String(row.id),
        amount: Number(row.amount),
        paidAt: toIso(row.paidAt as string | null),
      })),
    };
  }

  /**
   * 通用写接口幂等（PRD R19 / 块① AC-02）：
   * - 同 scope+key+同请求体：直接返回首次成功结果，不再触发任何资金写入；
   * - 同 key 不同请求体：42200；
   * - PROCESSING 并发：40900；
   * - 首次失败允许原 key 重试（FAILED → PROCESSING），成功结果永久复用。
   */
  private async runIdempotent<T extends Record<string, unknown>>(
    scope: string,
    key: string,
    payload: unknown,
    run: () => Promise<T>,
    onReplay?: (response: T) => Promise<void>,
  ): Promise<T> {
    const requestHash = createHash('sha256').update(stableStringify(payload)).digest('hex');
    const existing = await this.db.queryOne<{
      id: number;
      status: string;
      requestHash: string | null;
      responseBody: unknown;
    }>(
      `SELECT id, status, request_hash AS requestHash, response_body AS responseBody
         FROM idempotency_record WHERE request_scope = ? AND idempotency_key = ?`,
      [scope, key],
    );

    if (existing) {
      if (existing.requestHash && existing.requestHash !== requestHash) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '同一 Idempotency-Key 已用于不同请求，请刷新页面后重试',
        });
      }
      if (existing.status === 'SUCCESS') {
        const replayed = parseStoredBody<T>(existing.responseBody);
        if (replayed) {
          if (onReplay) {
            await onReplay(replayed);
          }
          return replayed;
        }
      }
      if (existing.status === 'PROCESSING') {
        throw new ConflictException({
          code: 40900,
          message: '这笔操作正在处理中，请稍后刷新查看结果',
        });
      }
      // FAILED：允许同 key 重试，重置为 PROCESSING
      const reset = await this.db.execute(
        `UPDATE idempotency_record
            SET status = 'PROCESSING', request_hash = ?, response_code = NULL, response_body = NULL,
                expire_at = ?, updated_at = NOW()
          WHERE id = ? AND status = 'FAILED'`,
        [requestHash, addMinutes(nowLocal(), 72 * 60), existing.id],
      );
      if (Number(reset.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '这笔操作正在处理中，请稍后刷新' });
      }
    } else {
      try {
        await this.db.execute(
          `INSERT INTO idempotency_record
             (request_scope, idempotency_key, request_hash, status, expire_at)
           VALUES (?, ?, ?, 'PROCESSING', ?)`,
          [scope, key, requestHash, addMinutes(nowLocal(), 72 * 60)],
        );
      } catch (error) {
        // 并发同 Key：唯一键挡住第二次，交由先到者返回结果
        if ((error as { code?: string }).code === 'ER_DUP_ENTRY') {
          throw new ConflictException({
            code: 40900,
            message: '这笔操作正在处理中，请稍后刷新查看结果',
          });
        }
        throw error;
      }
    }

    try {
      const result = await run();
      await this.db.execute(
        `UPDATE idempotency_record
            SET status = 'SUCCESS', response_code = 201, response_body = ?, resource_type = 'booking_order',
                updated_at = NOW()
          WHERE request_scope = ? AND idempotency_key = ?`,
        [JSON.stringify(result), scope, key],
      );
      return result;
    } catch (error) {
      await this.db.execute(
        `UPDATE idempotency_record
            SET status = 'FAILED', response_code = ?, response_body = ?, updated_at = NOW()
          WHERE request_scope = ? AND idempotency_key = ?`,
        [
          Number((error as { status?: number }).status ?? 500),
          JSON.stringify({ message: (error as Error).message }),
          scope,
          key,
        ],
      );
      throw error;
    }
  }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

function parseStoredBody<T>(body: unknown): T | null {
  if (!body) return null;
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as T;
    } catch {
      return null;
    }
  }
  return body as T;
}
