import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal } from '../../common/utils/datetime';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';
import { OrdersService } from '../orders/orders.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SlotsService } from '../slots/slots.service';
import type { MockSettleDto, PaymentCallbackDto, PrepayDto } from './dto/payment.dto';
import {
  signPaymentPayload,
  verifyPaymentSignature,
  type PaymentCallbackStatus,
} from './payment-signature';

/**
 * 支付 V1 为模拟流程（PRD H2 / 10.1）：
 * - prepay 仅在 PAYMENT_PROVIDER=mock 且非生产可用，落 payment_record(INIT)；
 * - callback 必须校验 HMAC 签名、时间戳、支付金额与订单状态，幂等依据 out_trade_no；
 * - 正式接入时替换 prepay 的渠道参数与 callback 的验签实现，其余状态流转不变。
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ordersService: OrdersService,
    private readonly slotsService: SlotsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly configService: ConfigService<AppConfiguration, true>,
  ) {}

  private get isProduction(): boolean {
    return this.configService.get('nodeEnv', { infer: true }) === 'production';
  }

  /** mock 支付只在 PAYMENT_PROVIDER=mock 且非生产可用；其他情况一律失败关闭。 */
  private assertMockPaymentEnabled(): void {
    if (this.configService.get('payment.provider', { infer: true }) !== 'mock') {
      throw new ServiceUnavailableException({
        code: 50100,
        message: '真实支付通道尚未接入，请联系门店线下支付',
      });
    }
    if (this.isProduction) {
      throw new ServiceUnavailableException({
        code: 50300,
        message: '生产环境已禁用模拟支付',
      });
    }
  }

  async prepay(user: AuthUser, dto: PrepayDto) {
    this.assertMockPaymentEnabled();
    const order = await this.ordersService.loadOrder(Number(dto.orderId), user);
    if (order.status === 'PENDING_PAY' && this.isExpired(order)) {
      await this.ordersService.expireDueOrders({ shopIds: [order.shopId] });
      throw new UnprocessableEntityException({
        code: 42200,
        message: '订单已超过支付时限并自动关闭，请重新选择场次下单',
      });
    }
    if (order.status !== 'PENDING_PAY') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单当前状态无需支付，请刷新订单查看最新状态',
      });
    }

    const amount = order.depositAmount - order.paidAmount;
    if (amount <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '该订单定金已支付完成' });
    }

    const outTradeNo = `PAY${Date.now()}${order.orderId}`.slice(0, 32);
    await this.db.execute(
      `INSERT INTO payment_record (order_id, out_trade_no, pay_type, provider, amount, status)
       VALUES (?, ?, 'DEPOSIT', 'WECHAT', ?, 'INIT')`,
      [order.orderId, outTradeNo, amount],
    );

    return {
      outTradeNo,
      orderId: String(order.orderId),
      orderNo: order.orderNo,
      amount,
      payType: 'DEPOSIT',
      provider: 'MOCK',
      prepayId: `mock_prepay_${outTradeNo}`,
      mock: true,
      tip: '演示环境由服务端模拟支付完成，不产生真实扣款',
    };
  }

  /** 回调验签：签名、时间戳、防重放缺一不可。 */
  private assertCallbackSignature(
    dto: PaymentCallbackDto,
    headers: { timestamp?: string; signature?: string },
  ): void {
    const timestamp = String(headers.timestamp ?? '').trim();
    if (!/^\d+$/.test(timestamp)) {
      throw new UnauthorizedException({
        code: 40100,
        message: '支付回调缺少有效时间戳',
      });
    }

    const tolerance = this.configService.get('payment.toleranceSeconds', { infer: true });
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - Number(timestamp)) > tolerance) {
      throw new UnauthorizedException({
        code: 40100,
        message: '支付回调时间戳已过期，请重新发起',
      });
    }

    const status: PaymentCallbackStatus = dto.success === false ? 'FAILED' : 'SUCCESS';
    const secret = this.configService.get('payment.callbackSecret', { infer: true });
    const valid = verifyPaymentSignature(
      secret,
      { outTradeNo: dto.outTradeNo, amount: Number(dto.amount), status, timestamp },
      String(headers.signature ?? ''),
    );
    if (!valid) {
      throw new UnauthorizedException({
        code: 40100,
        message: '支付回调验签失败',
      });
    }
  }

  async callback(
    dto: PaymentCallbackDto,
    headers: { timestamp?: string; signature?: string } = {},
  ) {
    this.assertCallbackSignature(dto, headers);

    const payment = await this.db.queryOne<{
      id: number;
      orderId: number;
      amount: number;
      status: string;
    }>(
      `SELECT id, order_id AS orderId, amount, status FROM payment_record WHERE out_trade_no = ?`,
      [dto.outTradeNo],
    );
    if (!payment) {
      throw new NotFoundException({ code: 40400, message: '支付流水不存在，请核对商户单号' });
    }

    // 金额以服务端支付流水为准，回调金额不一致直接拒绝，避免改价支付
    if (Number(payment.amount) !== Number(dto.amount)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '支付金额与订单不一致，本次支付未入账',
      });
    }

    if (payment.status === 'SUCCESS') {
      return { ok: true, duplicate: true, orderId: String(payment.orderId) };
    }

    if (dto.success === false) {
      await this.db.execute(
        `UPDATE payment_record SET status = 'FAILED', fail_reason = ? WHERE id = ?`,
        ['支付失败', payment.id],
      );
      return { ok: false, orderId: String(payment.orderId), status: 'PENDING_PAY' };
    }

    const now = nowLocal();
    const result = await this.db.transaction(async (runner) => {
      const orders = await runner.query(
        `SELECT id, shop_id AS shopId, slot_id AS slotId, mode, seats, status,
                pay_expire_at AS payExpireAt, group_deadline AS groupDeadline
           FROM booking_order WHERE id = ? FOR UPDATE`,
        [payment.orderId],
      );
      const order = orders[0] as
        | {
            id: number;
            shopId: number;
            slotId: number;
            mode: string;
            seats: number;
            status: string;
            payExpireAt: string | null;
            groupDeadline: string | null;
          }
        | undefined;
      if (!order) {
        throw new NotFoundException({ code: 40400, message: '订单不存在' });
      }

      if (order.status !== 'PENDING_PAY') {
        await runner.query(
          `UPDATE payment_record SET status = 'FAILED', fail_reason = ? WHERE id = ? AND status = 'INIT'`,
          ['订单已关闭或已支付，本次支付未入账', payment.id],
        );
        return {
          closed: true,
          orderStatus: order.status,
          shopId: Number(order.shopId),
          slotId: Number(order.slotId),
        };
      }

      const payExpired = Boolean(order.payExpireAt && String(order.payExpireAt) <= now);
      const groupExpired = Boolean(order.groupDeadline && String(order.groupDeadline) <= now);
      if (payExpired || groupExpired) {
        const reason = groupExpired ? '拼场已截止，系统自动关闭订单' : '支付超时，系统自动关单';
        await runner.query(
          `UPDATE booking_order SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?,
                  cancel_by = 'SYSTEM'
            WHERE id = ? AND status = 'PENDING_PAY'`,
          [now, reason, payment.orderId],
        );
        await runner.query(
          `UPDATE payment_record SET status = 'CLOSED', fail_reason = ? WHERE id = ?`,
          [reason, payment.id],
        );
        await this.slotsService.releaseSeats(Number(order.slotId), Number(order.seats), runner);
        return {
          expired: true,
          reason,
          shopId: Number(order.shopId),
          slotId: Number(order.slotId),
        };
      }

      await runner.query(
        `UPDATE payment_record SET status = 'SUCCESS', paid_at = ?, provider_txn_id = ?, raw_callback = ?
          WHERE id = ? AND status <> 'SUCCESS'`,
        [now, dto.providerTxnId ?? `MOCK${Date.now()}`, JSON.stringify({ mock: true, outTradeNo: dto.outTradeNo }), payment.id],
      );

      const nextStatus = order.mode === 'PACKAGE' ? 'CONFIRMED' : 'PENDING_GROUP';
      const updated = await runner.query(
        `UPDATE booking_order SET paid_amount = paid_amount + ?, paid_at = ?, status = ?
          WHERE id = ? AND status = 'PENDING_PAY'`,
        [payment.amount, now, nextStatus, payment.orderId],
      );
      if (Number(updated.affectedRows ?? 0) === 0) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '订单状态已变化，本次支付未入账，请刷新订单查看',
        });
      }

      if (order.mode === 'PACKAGE') {
        await this.slotsService.setConfirmed(Number(order.slotId), runner);
      } else {
        await this.slotsService.tryConfirmGroup(Number(order.slotId), runner);
      }

      const finalOrder = await runner.query(
        'SELECT status FROM booking_order WHERE id = ?',
        [payment.orderId],
      );
      const finalSlot = await runner.query('SELECT status FROM slot WHERE id = ?', [order.slotId]);

      return {
        orderStatus: finalOrder[0]?.status as string,
        slotStatus: finalSlot[0]?.status as string,
        shopId: Number(order.shopId),
        slotId: Number(order.slotId),
      };
    });

    if ('expired' in result && result.expired) {
      await this.audit.write({
        shopId: result.shopId,
        action: 'PAYMENT_REJECT_EXPIRED',
        objectType: 'booking_order',
        objectId: payment.orderId,
        reason: result.reason,
        after: { status: 'CANCELLED' },
      });
      throw new UnprocessableEntityException({
        code: 42200,
        message: '订单已超过支付时限，无法支付，请重新选择场次下单',
      });
    }

    if ('closed' in result && result.closed) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '订单已关闭或已支付，本次支付未入账，请刷新订单查看',
        data: { orderStatus: result.orderStatus },
      });
    }

    await this.audit.write({
      shopId: result.shopId,
      action: 'PAYMENT_SUCCESS',
      objectType: 'booking_order',
      objectId: payment.orderId,
      after: { amount: payment.amount, orderStatus: result.orderStatus, slotStatus: result.slotStatus },
    });

    // 通知记录落地（V2.0 只落库不真实下发，PRD §7.5 / D-11）
    const contact = await this.db.queryOne<{ userId: number | null; contactPhone: string | null }>(
      'SELECT user_id AS userId, contact_phone AS contactPhone FROM booking_order WHERE id = ?',
      [payment.orderId],
    );
    const slotSeats = await this.db.queryOne<{ soldSeats: number; minPlayers: number }>(
      'SELECT sold_seats AS soldSeats, min_players AS minPlayers FROM slot WHERE id = ?',
      [result.slotId],
    );
    const grouped = result.orderStatus === 'CONFIRMED';
    const almostReady =
      result.orderStatus === 'PENDING_GROUP' &&
      Number(slotSeats?.minPlayers ?? 0) - Number(slotSeats?.soldSeats ?? 0) === 1;
    if (grouped || almostReady) {
      const payload = {
        template: grouped ? ('GROUP_SUCCESS' as const) : ('GROUP_ALMOST_READY' as const),
        shopId: result.shopId,
        userId: contact?.userId === null ? undefined : Number(contact?.userId),
        phone: contact?.contactPhone ?? undefined,
        orderId: payment.orderId,
        slotId: result.slotId,
        bizKey: `${grouped ? 'group-success' : 'group-almost'}-${payment.orderId}`,
        data: {
          orderId: payment.orderId,
          slotId: result.slotId,
          remaining: Math.max(
            0,
            Number(slotSeats?.minPlayers ?? 0) - Number(slotSeats?.soldSeats ?? 0),
          ),
        },
      };
      // 成局走站内 + 短信兜底；还差 1 人仅站内提醒
      if (grouped) {
        await this.notifications.sendWithFallback(payload);
      } else {
        await this.notifications.send(payload);
      }
    }

    return {
      ok: true,
      orderId: String(payment.orderId),
      orderStatus: result.orderStatus,
      slotStatus: result.slotStatus,
      paidAmount: payment.amount,
    };
  }

  /**
   * 演示环境模拟支付：由服务端用回调密钥自签，客户端始终拿不到签名密钥。
   * 仅登录玩家可对本人订单发起，且仅 PAYMENT_PROVIDER=mock 且非生产可用。
   */
  async mockSettle(user: AuthUser, dto: MockSettleDto) {
    this.assertMockPaymentEnabled();
    const order = await this.ordersService.loadOrder(Number(dto.orderId), user);
    const payment = await this.db.queryOne<{ outTradeNo: string; amount: number; status: string }>(
      `SELECT out_trade_no AS outTradeNo, amount, status
         FROM payment_record WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
      [order.orderId],
    );
    if (!payment) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '请先发起支付后再模拟支付',
      });
    }
    if (payment.status === 'SUCCESS') {
      return { ok: true, duplicate: true, orderId: String(order.orderId) };
    }
    if (payment.status !== 'INIT') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该支付流水已关闭，请重新发起支付',
      });
    }

    const timestamp = String(Math.floor(Date.now() / 1000));
    const secret = this.configService.get('payment.callbackSecret', { infer: true });
    const signature = signPaymentPayload(secret, {
      outTradeNo: payment.outTradeNo,
      amount: Number(payment.amount),
      status: 'SUCCESS',
      timestamp,
    });
    return this.callback(
      {
        outTradeNo: payment.outTradeNo,
        amount: Number(payment.amount),
        success: true,
        providerTxnId: `MOCK${Date.now()}`,
      },
      { timestamp, signature },
    );
  }

  private isExpired(order: { status: string; payExpireAt: string | null; groupDeadline: string | null }): boolean {
    const now = nowLocal();
    if (order.status === 'PENDING_PAY' && order.payExpireAt && order.payExpireAt <= now) {
      return true;
    }
    return Boolean(order.groupDeadline && order.groupDeadline <= now);
  }
}
