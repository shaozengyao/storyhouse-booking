import type { Executor } from '../../database/sql-executor';

interface SlotReleaser {
  releaseSeats(slotId: number, seats: number, exec: Executor): Promise<void>;
}

export interface RefundSettlementInput {
  orderId: number;
  amount: number;
  now: string;
  /** 全额退时的订单取消原因，默认「退款完成」 */
  cancelReason?: string;
  /** 操作来源：SHOP / SYSTEM / PLAYER */
  cancelBy?: string;
}

export interface RefundSettlementResult {
  fullyRefunded: boolean;
  releasedSeats: boolean;
  orderStatus: string;
  slotId: number;
  seats: number;
  shopId: number;
  userId: number | null;
  contactPhone: string | null;
  paidAmount: number;
  refundedAmount: number;
}

/**
 * 退款 SUCCESS 的唯一回写口径（人工登记与自动退款 worker 共用）：
 * - refunded_amount += amount，refund_status = SUCCESS；
 * - 全额退 → 订单 REFUNDED、写取消信息、释放名额一次；
 * - 部分退（改签降差）→ 订单状态不变、不释放名额。
 * 调用方必须在同一事务内锁定 refund_record 后再调用本函数。
 */
export async function settleRefundSuccess(
  exec: Executor,
  slots: SlotReleaser,
  input: RefundSettlementInput,
): Promise<RefundSettlementResult> {
  const rows = (await exec.query(
    `SELECT id, shop_id AS shopId, slot_id AS slotId, seats, status,
            paid_amount AS paidAmount, refunded_amount AS refundedAmount,
            user_id AS userId, contact_phone AS contactPhone
       FROM booking_order WHERE id = ? FOR UPDATE`,
    [input.orderId],
  )) as Array<{
    id: number;
    shopId: number;
    slotId: number;
    seats: number;
    status: string;
    paidAmount: number;
    refundedAmount: number;
    userId: number | null;
    contactPhone: string | null;
  }>;
  const order = rows[0];
  if (!order) {
    throw new Error(`退款回写失败：订单 ${input.orderId} 不存在`);
  }

  await exec.query('SELECT id FROM slot WHERE id = ? FOR UPDATE', [Number(order.slotId)]);

  const refundedAmount = Number(order.refundedAmount) + Number(input.amount);
  const fullyRefunded = refundedAmount >= Number(order.paidAmount);
  const releasedSeats = fullyRefunded && order.status !== 'REFUNDED';

  await exec.query(
    `UPDATE booking_order
        SET refunded_amount = ?, refund_status = 'SUCCESS',
            status = CASE WHEN ? THEN 'REFUNDED' ELSE status END,
            cancelled_at = CASE WHEN ? THEN COALESCE(cancelled_at, ?) ELSE cancelled_at END,
            cancel_reason = CASE WHEN ? THEN COALESCE(cancel_reason, ?) ELSE cancel_reason END,
            cancel_by = CASE WHEN ? THEN COALESCE(cancel_by, ?) ELSE cancel_by END
      WHERE id = ?`,
    [
      refundedAmount,
      fullyRefunded ? 1 : 0,
      fullyRefunded ? 1 : 0,
      input.now,
      fullyRefunded ? 1 : 0,
      input.cancelReason ?? '退款完成',
      fullyRefunded ? 1 : 0,
      input.cancelBy ?? 'SHOP',
      order.id,
    ],
  );

  if (releasedSeats) {
    // releaseSeats 会按订单实际状态重算 sold_seats，重复调用不会二次扣减
    await slots.releaseSeats(Number(order.slotId), Number(order.seats), exec);
  }

  return {
    fullyRefunded,
    releasedSeats,
    orderStatus: fullyRefunded ? 'REFUNDED' : order.status,
    slotId: Number(order.slotId),
    seats: Number(order.seats),
    shopId: Number(order.shopId),
    userId: order.userId === null ? null : Number(order.userId),
    contactPhone: order.contactPhone ?? null,
    paidAmount: Number(order.paidAmount),
    refundedAmount,
  };
}
