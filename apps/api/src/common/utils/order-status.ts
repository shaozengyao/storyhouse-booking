/**
 * 玩家端对外状态映射（PRD v2 §7.2）：内部 10 态 → 对外 7 态，
 * 退款作为「已取消」的子态，内部枚举不外泄。
 */
export type PlayerOrderStatus =
  | 'TO_PAY'
  | 'GROUPING'
  | 'UPCOMING'
  | 'ONGOING'
  | 'FINISHED'
  | 'MISSED'
  | 'CLOSED';

export type PlayerRefundSubStatus = 'NONE' | 'PENDING' | 'DONE' | 'FAILED';

export interface PlayerOrderStatusView {
  status: PlayerOrderStatus;
  statusText: string;
  refundSubStatus: PlayerRefundSubStatus;
  refundSubStatusText: string | null;
}

const REFUND_TEXT: Record<Exclude<PlayerRefundSubStatus, 'NONE'>, string> = {
  PENDING: '退款中',
  DONE: '已退款',
  FAILED: '退款异常，门店会尽快联系你',
};

const MAP: Record<string, { status: PlayerOrderStatus; statusText: string }> = {
  PENDING_PAY: { status: 'TO_PAY', statusText: '待支付' },
  PENDING_GROUP: { status: 'GROUPING', statusText: '待成局' },
  CONFIRMED: { status: 'UPCOMING', statusText: '待到场' },
  CHECKED_IN: { status: 'ONGOING', statusText: '进行中' },
  IN_PROGRESS: { status: 'ONGOING', statusText: '进行中' },
  COMPLETED: { status: 'FINISHED', statusText: '已完成' },
  NO_SHOW: { status: 'MISSED', statusText: '未到场' },
  CANCELLED: { status: 'CLOSED', statusText: '已取消' },
  REFUNDING: { status: 'CLOSED', statusText: '已取消' },
  REFUNDED: { status: 'CLOSED', statusText: '已取消' },
};

export function toPlayerOrderStatus(
  internalStatus: string,
  refundStatus?: string | null,
): PlayerOrderStatusView {
  const mapped = MAP[internalStatus] ?? { status: 'CLOSED' as PlayerOrderStatus, statusText: '已取消' };
  let refundSubStatus: PlayerRefundSubStatus = 'NONE';

  if (internalStatus === 'REFUNDING') {
    refundSubStatus = refundStatus === 'SUCCESS' ? 'DONE' : 'PENDING';
  } else if (internalStatus === 'REFUNDED') {
    refundSubStatus = 'DONE';
  } else if (refundStatus === 'FAILED') {
    refundSubStatus = 'FAILED';
  } else if (refundStatus === 'SUCCESS' && internalStatus === 'CANCELLED') {
    refundSubStatus = 'DONE';
  } else if (refundStatus && ['PENDING', 'PROCESSING'].includes(refundStatus) && internalStatus === 'CANCELLED') {
    refundSubStatus = 'PENDING';
  }

  return {
    ...mapped,
    refundSubStatus,
    refundSubStatusText: refundSubStatus === 'NONE' ? null : REFUND_TEXT[refundSubStatus],
  };
}
