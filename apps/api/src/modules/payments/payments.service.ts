import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal, toIso } from '../../common/utils/datetime';
import { ensureRefundRecord } from '../../common/utils/refund';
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
      // 锁序：订单行 → slot 行 → payment_record；与取消/流局保持一致。
      const orders = (await runner.query(
        `SELECT id, shop_id AS shopId, slot_id AS slotId, mode, seats, status,
                pay_expire_at AS payExpireAt, group_deadline AS groupDeadline
           FROM booking_order WHERE id = ? FOR UPDATE`,
        [payment.orderId],
      )) as Array<{
        id: number;
        shopId: number;
        slotId: number;
        mode: string;
        seats: number;
        status: string;
        payExpireAt: string | null;
        groupDeadline: string | null;
      }>;
      const order = orders[0];
      if (!order) {
        throw new NotFoundException({ code: 40400, message: '订单不存在' });
      }

      const slots = (await runner.query(
        `SELECT id, status, min_players AS minPlayers, group_deadline AS groupDeadline
           FROM slot WHERE id = ? FOR UPDATE`,
        [Number(order.slotId)],
      )) as Array<{
        id: number;
        status: string;
        minPlayers: number;
        groupDeadline: string | null;
      }>;
      const slot = slots[0];
      if (!slot) {
        throw new NotFoundException({ code: 40400, message: '场次不存在' });
      }

      const payments = (await runner.query(
        `SELECT id, status FROM payment_record WHERE id = ? FOR UPDATE`,
        [payment.id],
      )) as Array<{ id: number; status: string }>;
      if (payments[0]?.status === 'SUCCESS') {
        return { kind: 'duplicate' as const, orderId: String(payment.orderId) };
      }

      const markPaymentSuccess = async (): Promise<void> => {
        const updated = (await runner.query(
          `UPDATE payment_record
              SET status = 'SUCCESS', paid_at = ?, provider_txn_id = ?, raw_callback = ?
            WHERE id = ? AND status <> 'SUCCESS'`,
          [
            now,
            dto.providerTxnId ?? `MOCK${Date.now()}`,
            JSON.stringify({ mock: true, outTradeNo: dto.outTradeNo }),
            payment.id,
          ],
        )) as { affectedRows?: number };
        if (Number(updated.affectedRows ?? 0) !== 1) {
          throw new ConflictException({ code: 40900, message: '支付流水状态已变化，请重试' });
        }
      };

      const refundLatePayment = async (reason: string) => {
        await markPaymentSuccess();
        const updated = (await runner.query(
          `UPDATE booking_order
              SET paid_amount = paid_amount + ?, paid_at = ?,
                  status = 'REFUNDING', refund_status = 'PENDING',
                  cancel_reason = ?, cancel_by = 'SYSTEM'
            WHERE id = ? AND status IN ('PENDING_PAY','CANCELLED','REFUNDING','REFUNDED')`,
          [payment.amount, now, reason, payment.orderId],
        )) as { affectedRows?: number };
        if (Number(updated.affectedRows ?? 0) !== 1) {
          throw new ConflictException({ code: 40900, message: '订单状态已变化，支付未入账' });
        }
        await ensureRefundRecord(runner, {
          orderId: payment.orderId,
          amount: Number(payment.amount),
          reason,
        });
        // 退款订单不占座；无其他有效订单时把场次放回可约，避免僵死
        await this.slotsService.releaseSeats(Number(order.slotId), Number(order.seats), runner);
        return {
          kind: 'late' as const,
          orderId: String(payment.orderId),
          shopId: Number(order.shopId),
          slotId: Number(order.slotId),
          amount: Number(payment.amount),
          reason,
        };
      };

      const slotClosed = ['CANCELLED', 'DONE'].includes(slot.status);
      const payExpired = Boolean(order.payExpireAt && String(order.payExpireAt) <= now);
      const groupExpired = Boolean(slot.groupDeadline && String(slot.groupDeadline) <= now);
      const lateReason = slotClosed
        ? '场次已取消或已结束，支付回调迟到，自动退款'
        : payExpired
          ? '支付超时，支付回调迟到，自动退款'
          : groupExpired && slot.status === 'LOCKED'
            ? '拼场已截止，支付回调迟到，自动退款'
            : null;

      if (order.status !== 'PENDING_PAY') {
        if (['CANCELLED', 'REFUNDING', 'REFUNDED'].includes(order.status)) {
          return refundLatePayment(lateReason ?? '订单已关闭，支付回调迟到，自动退款');
        }
        // 已有有效订单又收到一笔支付：只退这笔钱，不改变订单履约状态。
        await markPaymentSuccess();
        await ensureRefundRecord(runner, {
          orderId: payment.orderId,
          amount: Number(payment.amount),
          reason: '重复支付，自动退款',
        });
        await runner.query(
          `UPDATE booking_order SET refund_status = 'PENDING'
            WHERE id = ? AND status NOT IN ('REFUNDING','REFUNDED')`,
          [payment.orderId],
        );
        return {
          kind: 'duplicatePayment' as const,
          orderId: String(payment.orderId),
          shopId: Number(order.shopId),
          slotId: Number(order.slotId),
          amount: Number(payment.amount),
        };
      }

      if (lateReason) {
        return refundLatePayment(lateReason);
      }

      await markPaymentSuccess();

      const nextStatus = order.mode === 'PACKAGE' ? 'CONFIRMED' : 'PENDING_GROUP';
      const updated = (await runner.query(
        `UPDATE booking_order SET paid_amount = paid_amount + ?, paid_at = ?, status = ?
          WHERE id = ? AND status = 'PENDING_PAY' AND paid_amount + ? <= deposit_amount`,
        [payment.amount, now, nextStatus, payment.orderId, payment.amount],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({
          code: 40900,
          message: '订单状态或金额已变化，本次支付未入账，请刷新订单查看',
        });
      }

      if (order.mode === 'PACKAGE') {
        const confirmed = await this.slotsService.setConfirmed(Number(order.slotId), runner);
        if (!confirmed) {
          throw new ConflictException({ code: 40900, message: '场次状态已变化，本次支付未入账' });
        }
      } else {
        const confirmed = await this.slotsService.tryConfirmGroup(Number(order.slotId), runner);
        if (!confirmed && slot.status === 'CONFIRMED') {
          // 场次已成局后又补进一笔拼场支付：订单直接并入已确认场次。
          await runner.query(
            `UPDATE booking_order SET status = 'CONFIRMED'
              WHERE id = ? AND status = 'PENDING_GROUP'`,
            [payment.orderId],
          );
        }
      }

      const finalOrder = (await runner.query('SELECT status FROM booking_order WHERE id = ?', [
        payment.orderId,
      ])) as Array<{ status: string }>;
      const finalSlot = (await runner.query('SELECT status FROM slot WHERE id = ?', [
        order.slotId,
      ])) as Array<{ status: string }>;

      return {
        kind: 'normal' as const,
        orderStatus: finalOrder[0]?.status as string,
        slotStatus: finalSlot[0]?.status as string,
        shopId: Number(order.shopId),
        slotId: Number(order.slotId),
      };
    });

    if (result.kind === 'duplicate') {
      return { ok: true, duplicate: true, orderId: result.orderId };
    }

    if (result.kind === 'late') {
      await this.audit.write({
        shopId: result.shopId,
        action: 'PAYMENT_LATE_REFUND',
        objectType: 'booking_order',
        objectId: payment.orderId,
        reason: result.reason,
        after: { status: 'REFUNDING', amount: result.amount },
      });
      await this.notifications.sendWithFallback({
        template: 'REFUND_RESULT',
        shopId: result.shopId,
        orderId: payment.orderId,
        slotId: result.slotId,
        bizKey: `late-refund-${payment.orderId}-${payment.id}`,
        data: { orderId: payment.orderId, amount: result.amount, status: 'PENDING', reason: result.reason },
      });
      return {
        ok: true,
        lateRefund: true,
        orderId: result.orderId,
        orderStatus: 'REFUNDING',
        refundReason: result.reason,
        message: '支付成功但订单已取消/超时，退款已发起',
      };
    }

    if (result.kind === 'duplicatePayment') {
      await this.audit.write({
        shopId: result.shopId,
        action: 'PAYMENT_DUPLICATE_REFUND',
        objectType: 'booking_order',
        objectId: payment.orderId,
        reason: '重复支付，自动退款',
        after: { amount: result.amount, status: 'REFUNDING' },
      });
      await this.notifications.sendWithFallback({
        template: 'REFUND_RESULT',
        shopId: result.shopId,
        orderId: payment.orderId,
        slotId: result.slotId,
        bizKey: `duplicate-refund-${payment.orderId}-${payment.id}`,
        data: { orderId: payment.orderId, amount: result.amount, status: 'PENDING', reason: '重复支付，自动退款' },
      });
      return {
        ok: true,
        duplicatePayment: true,
        refunded: true,
        orderId: result.orderId,
        refundReason: '重复支付，自动退款',
      };
    }

    await this.audit.write({
      shopId: result.shopId,
      action: 'PAYMENT_SUCCESS',
      objectType: 'booking_order',
      objectId: payment.orderId,
      after: { amount: payment.amount, orderStatus: result.orderStatus, slotStatus: result.slotStatus },
    });

    // 分享归因支付计数：仅支付成功路径累加，重复回调在上面已提前返回（PL-13）
    try {
      await this.db.execute(
        `UPDATE share_link l JOIN booking_order o ON o.share_link_id = l.id
            SET l.paid_order_count = l.paid_order_count + 1
          WHERE o.id = ?`,
        [payment.orderId],
      );
    } catch {
      // 计数失败由对账任务修正，不阻断支付结果
    }

    // 通知记录落地（V2.0 只落库不真实下发，PRD §7.5 / D-11）
    const contact = await this.db.queryOne<{
      userId: number | null;
      wxUserId: number | null;
      contactPhone: string | null;
    }>(
      'SELECT user_id AS userId, wx_user_id AS wxUserId, contact_phone AS contactPhone FROM booking_order WHERE id = ?',
      [payment.orderId],
    );
    const slotInfo = await this.db.queryOne<{
      themeName: string;
      roomName: string;
      startAt: string;
      groupDeadline: string | null;
    }>(
      `SELECT t.name AS themeName, r.name AS roomName, s.start_at AS startAt, s.group_deadline AS groupDeadline
         FROM slot s JOIN theme t ON t.id = s.theme_id JOIN room r ON r.id = s.room_id
        WHERE s.id = ?`,
      [result.slotId],
    );
    const slotSeats = await this.db.queryOne<{ paidSeats: number; minPlayers: number }>(
      `SELECT
         (SELECT COALESCE(SUM(seats),0) FROM booking_order
           WHERE slot_id = ? AND status IN ('PENDING_GROUP','CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED')) AS paidSeats,
         (SELECT min_players FROM slot WHERE id = ?) AS minPlayers`,
      [result.slotId, result.slotId],
    );
    const grouped = result.orderStatus === 'CONFIRMED';
    const remaining = Math.max(
      0,
      Number(slotSeats?.minPlayers ?? 0) - Number(slotSeats?.paidSeats ?? 0),
    );
    const almostReady = result.orderStatus === 'PENDING_GROUP' && remaining === 1;
    if (grouped || almostReady) {
      const payload = {
        template: grouped ? ('GROUP_SUCCESS' as const) : ('GROUP_ALMOST_READY' as const),
        shopId: result.shopId,
        // 玩家消息中心按 wx_user.id 收件（DBA P1-06）；无微信身份时退回账号维度
        receiverType: (contact?.wxUserId ? 'WX_USER' : 'USER_ACCOUNT') as 'WX_USER' | 'USER_ACCOUNT',
        receiverId: Number(contact?.wxUserId ?? contact?.userId ?? 0),
        phone: contact?.contactPhone ?? undefined,
        orderId: payment.orderId,
        slotId: result.slotId,
        bizKey: `${grouped ? 'group-success' : 'group-almost'}-${payment.orderId}`,
        data: {
          orderId: payment.orderId,
          slotId: result.slotId,
          remaining,
          diff: remaining,
          themeName: slotInfo?.themeName ?? '',
          roomName: slotInfo?.roomName ?? '',
          startAt: toIso(slotInfo?.startAt ?? null) ?? '',
          groupDeadline: toIso(slotInfo?.groupDeadline ?? null) ?? '',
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
