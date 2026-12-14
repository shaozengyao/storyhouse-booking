import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { OrdersService } from '../orders/orders.service';
import { SlotsService } from '../slots/slots.service';
import type { PaymentCallbackDto, PrepayDto } from './dto/payment.dto';

/**
 * 支付 V1 为模拟流程（PRD H2 / 10.1）：
 * - prepay 返回模拟支付参数并落 payment_record(INIT)；
 * - callback 模拟微信支付回调，幂等依据 out_trade_no；
 * - 正式接入时替换 prepay 的渠道参数与 callback 的验签，其余状态流转不变。
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ordersService: OrdersService,
    private readonly slotsService: SlotsService,
    private readonly audit: AuditService,
  ) {}

  async prepay(user: AuthUser, dto: PrepayDto) {
    const order = await this.ordersService.loadOrder(Number(dto.orderId), user);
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
      tip: 'V1 为模拟支付：点击“模拟支付成功”即可完成定金支付',
    };
  }

  async callback(dto: PaymentCallbackDto) {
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

    if (payment.status === 'SUCCESS') {
      return { ok: true, duplicate: true, orderId: String(payment.orderId) };
    }

    if (dto.success === false) {
      await this.db.execute(
        `UPDATE payment_record SET status = 'FAILED', fail_reason = ? WHERE id = ?`,
        ['模拟支付失败', payment.id],
      );
      return { ok: false, orderId: String(payment.orderId), status: 'PENDING_PAY' };
    }

    const now = nowLocal();
    const result = await this.db.transaction(async (runner) => {
      await runner.query(
        `UPDATE payment_record SET status = 'SUCCESS', paid_at = ?, provider_txn_id = ?, raw_callback = ?
          WHERE id = ? AND status <> 'SUCCESS'`,
        [now, dto.providerTxnId ?? `MOCK${Date.now()}`, JSON.stringify({ mock: true, outTradeNo: dto.outTradeNo }), payment.id],
      );

      const orders = await runner.query(
        `SELECT id, shop_id AS shopId, slot_id AS slotId, mode, status FROM booking_order WHERE id = ? FOR UPDATE`,
        [payment.orderId],
      );
      const order = orders[0];
      if (!order) {
        throw new NotFoundException({ code: 40400, message: '订单不存在' });
      }

      const nextStatus = order.mode === 'PACKAGE' ? 'CONFIRMED' : 'PENDING_GROUP';
      await runner.query(
        `UPDATE booking_order SET paid_amount = paid_amount + ?, paid_at = ?, status = ?
          WHERE id = ? AND status = 'PENDING_PAY'`,
        [payment.amount, now, nextStatus, payment.orderId],
      );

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

    await this.audit.write({
      shopId: result.shopId,
      action: 'PAYMENT_SUCCESS',
      objectType: 'booking_order',
      objectId: payment.orderId,
      after: { amount: payment.amount, orderStatus: result.orderStatus, slotStatus: result.slotStatus },
    });

    return {
      ok: true,
      orderId: String(payment.orderId),
      orderStatus: result.orderStatus,
      slotStatus: result.slotStatus,
      paidAmount: payment.amount,
    };
  }
}
