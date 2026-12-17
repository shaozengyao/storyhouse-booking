import type { Executor } from '../../database/sql-executor';

/** 占用名额的订单状态（与下单扣减口径一致；不含 CANCELLED/REFUNDING/REFUNDED）。 */
export const OCCUPYING_ORDER_STATUSES =
  "('PENDING_PAY','PENDING_GROUP','CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED')";

export interface EnsureRefundInput {
  orderId: number;
  amount: number;
  reason: string;
  requestedBy?: number | null;
  approvedBy?: number | null;
}

/**
 * 生成确定性退款单并保证幂等：
 * - 单号 RF-{orderId}-{paidSeq}，同一订单同一笔成功支付只会有一张退款单；
 * - 已存在 PENDING/PROCESSING/SUCCESS/FAILED 时不再新建，由退款 worker 重试；
 * - 返回 created=false 表示复用了已有退款单；refundId 供分项退款继续写入。
 */
export async function ensureRefundRecord(
  exec: Executor,
  input: EnsureRefundInput,
): Promise<{ refundNo: string; created: boolean; refundId: number }> {
  const seqRows = (await exec.query(
    `SELECT COUNT(*) AS cnt FROM payment_record WHERE order_id = ? AND status = 'SUCCESS'`,
    [input.orderId],
  )) as Array<{ cnt: number }>;
  const paidSeq = Math.max(1, Number(seqRows[0]?.cnt ?? 0));
  const refundNo = `RF-${input.orderId}-${paidSeq}`;

  const result = (await exec.query(
    `INSERT INTO refund_record
       (order_id, refund_no, amount, reason, status, requested_by, approved_by)
     SELECT ?, ?, ?, ?, 'PENDING', ?, ?
       FROM DUAL
      WHERE NOT EXISTS (SELECT 1 FROM refund_record WHERE refund_no = ?)`,
    [
      input.orderId,
      refundNo,
      input.amount,
      input.reason,
      input.requestedBy ?? null,
      input.approvedBy ?? null,
      refundNo,
    ],
  )) as { affectedRows?: number };

  const rows = (await exec.query('SELECT id FROM refund_record WHERE refund_no = ?', [
    refundNo,
  ])) as Array<{ id: number }>;

  return { refundNo, created: Number(result.affectedRows ?? 0) === 1, refundId: Number(rows[0]?.id ?? 0) };
}

/** 按有效订单重算 sold_seats；调用方必须已持有 slot 行锁。 */
export async function recalcSoldSeats(exec: Executor, slotId: number): Promise<void> {
  await exec.query(
    `UPDATE slot s
        SET s.sold_seats = (
          SELECT COALESCE(SUM(o.seats), 0)
            FROM booking_order o
           WHERE o.slot_id = s.id AND o.status IN ${OCCUPYING_ORDER_STATUSES})
      WHERE s.id = ?`,
    [slotId],
  );
}
