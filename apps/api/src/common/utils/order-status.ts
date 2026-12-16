/**
 * 玩家端对外状态映射（PRD v2 §7.2）：内部 10 态 → 对外 7 态，
 * 退款作为「已取消 / 待到场」的子态，内部枚举不外泄。
 * B2.5 C-04：退款子态扩为 6 值，区分「已申请待审批」与「已批准待执行」。
 */
export type PlayerOrderStatus =
  | 'TO_PAY'
  | 'GROUPING'
  | 'UPCOMING'
  | 'ONGOING'
  | 'FINISHED'
  | 'MISSED'
  | 'CLOSED';

export type PlayerRefundSubStatus =
  | 'NONE'
  | 'REQUESTED'
  | 'PENDING'
  | 'DONE'
  | 'FAILED'
  | 'REJECTED';

export interface PlayerOrderStatusView {
  status: PlayerOrderStatus;
  statusText: string;
  refundSubStatus: PlayerRefundSubStatus;
  refundSubStatusText: string | null;
}

const REFUND_TEXT: Record<Exclude<PlayerRefundSubStatus, 'NONE'>, string> = {
  REQUESTED: '申请已提交，等待门店确认',
  PENDING: '退款处理中',
  DONE: '已退款',
  FAILED: '退款异常，门店会尽快联系你',
  REJECTED: '申请未通过',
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

/**
 * @param latestRefundStatus refund_record 最新一条状态（REQUESTED/REJECTED 只存在于明细表）
 */
export function toPlayerOrderStatus(
  internalStatus: string,
  refundStatus?: string | null,
  latestRefundStatus?: string | null,
  latestRejectReason?: string | null,
): PlayerOrderStatusView {
  const mapped = MAP[internalStatus] ?? { status: 'CLOSED' as PlayerOrderStatus, statusText: '已取消' };
  const detailStatus = latestRefundStatus ?? refundStatus ?? '';
  let refundSubStatus: PlayerRefundSubStatus = 'NONE';

  if (internalStatus === 'REFUNDING') {
    refundSubStatus = refundStatus === 'SUCCESS' ? 'DONE' : 'PENDING';
  } else if (internalStatus === 'REFUNDED') {
    refundSubStatus = 'DONE';
  } else if (detailStatus === 'FAILED') {
    refundSubStatus = 'FAILED';
  } else if (internalStatus === 'CANCELLED') {
    if (detailStatus === 'SUCCESS') {
      refundSubStatus = 'DONE';
    } else if (['PENDING', 'PROCESSING'].includes(detailStatus)) {
      refundSubStatus = 'PENDING';
    }
  } else if (internalStatus === 'CONFIRMED' || internalStatus === 'PENDING_GROUP') {
    // 待到场/待成局：仅表达退款申请进度，订单主状态保持不变
    if (detailStatus === 'REQUESTED') {
      refundSubStatus = 'REQUESTED';
    } else if (['PENDING', 'PROCESSING'].includes(detailStatus)) {
      refundSubStatus = 'PENDING';
    } else if (detailStatus === 'REJECTED' && latestRejectReason !== '玩家撤回申请') {
      refundSubStatus = 'REJECTED';
    } else if (detailStatus === 'FAILED') {
      refundSubStatus = 'FAILED';
    }
    // SUCCESS = 改签降差等部分退款已完成，订单仍有效，不展示为「已退款」
  }

  return {
    ...mapped,
    refundSubStatus,
    refundSubStatusText:
      refundSubStatus === 'NONE'
        ? null
        : refundSubStatus === 'REJECTED' && latestRejectReason
          ? `${REFUND_TEXT.REJECTED}：${latestRejectReason}`
          : REFUND_TEXT[refundSubStatus],
  };
}

/** 退款明细对外文案（用于把 detail.refunds 的内部枚举转成玩家可读状态） */
export function toPlayerRefundStatus(status: string): {
  status: PlayerRefundSubStatus;
  statusText: string;
} {
  if (status === 'REQUESTED') {
    return { status: 'REQUESTED', statusText: REFUND_TEXT.REQUESTED };
  }
  if (status === 'REJECTED') {
    return { status: 'REJECTED', statusText: REFUND_TEXT.REJECTED };
  }
  if (status === 'SUCCESS') {
    return { status: 'DONE', statusText: REFUND_TEXT.DONE };
  }
  if (status === 'FAILED') {
    return { status: 'FAILED', statusText: REFUND_TEXT.FAILED };
  }
  return { status: 'PENDING', statusText: REFUND_TEXT.PENDING };
}
