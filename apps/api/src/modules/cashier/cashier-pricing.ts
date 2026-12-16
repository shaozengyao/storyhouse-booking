/**
 * C-01 收银台金额口径（纯函数，便于单测）：
 * - 应收默认取服务端定价：拼场 seatPrice × seats，包场 packagePrice；
 * - 改价只改「实收」，不改定价字段；幅度限制定价 50%–120%，且必须由店长操作并写原因；
 * - 实收不得超过改价后的应收，也不得为负。
 */
export const OVERRIDE_MIN_RATIO = 0.5;
export const OVERRIDE_MAX_RATIO = 1.2;
export const OVERRIDE_REASON_MIN_LENGTH = 5;

export interface PriceOverrideCheck {
  ok: boolean;
  message?: string;
  /** 改价后的应收（分）；未改价时等于定价 */
  expectedAmount: number;
}

export function validatePriceOverride(input: {
  pricingAmount: number;
  overrideAmount?: number | null;
  overrideReason?: string | null;
  canOverride: boolean;
}): PriceOverrideCheck {
  const { pricingAmount, overrideAmount, overrideReason, canOverride } = input;
  if (overrideAmount === undefined || overrideAmount === null) {
    return { ok: true, expectedAmount: pricingAmount };
  }
  if (!canOverride) {
    return { ok: false, message: '当前角色无权改价，请由店长操作', expectedAmount: pricingAmount };
  }
  const reason = (overrideReason ?? '').trim();
  if (reason.length < OVERRIDE_REASON_MIN_LENGTH) {
    return {
      ok: false,
      message: `请说明改价原因（至少 ${OVERRIDE_REASON_MIN_LENGTH} 个字）`,
      expectedAmount: pricingAmount,
    };
  }
  const min = Math.ceil(pricingAmount * OVERRIDE_MIN_RATIO);
  const max = Math.floor(pricingAmount * OVERRIDE_MAX_RATIO);
  if (overrideAmount < min || overrideAmount > max) {
    return {
      ok: false,
      message: '改价幅度超出允许范围（定价 50%–120%）',
      expectedAmount: pricingAmount,
    };
  }
  return { ok: true, expectedAmount: overrideAmount };
}

export interface CollectedAmountCheck {
  ok: boolean;
  message?: string;
  amount: number;
}

/** 实收校验：0 ≤ 实收 ≤ 应收；0 实收仅用于「先锁位后收款」 */
export function validateCollectedAmount(expectedAmount: number, paidAmount: number): CollectedAmountCheck {
  if (!Number.isInteger(paidAmount) || paidAmount < 0) {
    return { ok: false, message: '收款金额需为大于等于 0 的整数（分）', amount: 0 };
  }
  if (paidAmount > expectedAmount) {
    return { ok: false, message: '收款金额超过应收，请核对后再提交', amount: expectedAmount };
  }
  return { ok: true, amount: paidAmount };
}

/** 收款方式 → payment_record.provider（Q-04：现金/转账/团购/其他均计入实收） */
export const PAY_METHOD_PROVIDER: Record<string, string> = {
  WECHAT: 'WECHAT',
  CASH: 'CASH',
  TRANSFER: 'OFFLINE_TRANSFER',
  OFFLINE_TRANSFER: 'OFFLINE_TRANSFER',
  GROUPON: 'GROUPON',
  OTHER: 'OTHER',
};

export function providerOf(payMethod: string): string {
  return PAY_METHOD_PROVIDER[payMethod] ?? 'OTHER';
}
