import type { PublicSlot } from '@storyhouse/types';

export type OrderMode = 'GROUP' | 'PACKAGE';

/**
 * C-07：售卖模式 → 下单模式。
 * 只有 PACKAGE 走包场；GROUP / MIXED 一律按拼场（MIXED 不在小程序开放包场入口）。
 */
export function orderModeOf(saleMode: PublicSlot['saleMode'] | string | null | undefined): OrderMode {
  return saleMode === 'PACKAGE' ? 'PACKAGE' : 'GROUP';
}

/** 包场人数固定为满员，不可由玩家修改 */
export function packageSeats(slot: Pick<PublicSlot, 'maxPlayers'>): number {
  return Math.max(0, Number(slot.maxPlayers) || 0);
}

/**
 * 定金预览：与后端 calcDeposit 同口径（RATE 向上取整到元、FIXED 为每单固定金额，均封顶总额）。
 * 后端还会叠加门店定金下限，最终以服务端返回的 depositAmount 为准。
 */
export function depositPreview(
  total: number,
  depositType: string | null | undefined,
  depositValue: number | string | null | undefined,
): number {
  const amount = Math.max(0, Number(total) || 0);
  if (!amount) return 0;
  if (depositType === 'FIXED') {
    return Math.min(amount, Math.max(0, Math.round(Number(depositValue) || 0)));
  }
  const rate = Number(depositValue);
  if (!(rate > 0)) return amount;
  return Math.min(amount, Math.ceil((amount * rate) / 100) * 100);
}

/**
 * 包场定金预览：与后端 calcDeposit 同口径（RATE 向上取整到元、FIXED 为每单固定金额，均封顶包场总额）。
 * 后端还会叠加门店定金下限，最终以服务端计算为准。
 */
export function packageDepositPreview(
  slot: Pick<PublicSlot, 'packagePrice' | 'depositType' | 'depositValue'>,
): number {
  return depositPreview(
    Number(slot.packagePrice) || 0,
    slot.depositType,
    slot.depositValue,
  );
}

/**
 * 尾款 = 总价 − 定金（不为负）。
 * 1 人单与多人单共用同一口径，禁止再按人数分支给出「尾款=总价」。
 */
export function balanceOf(total: number, deposit: number): number {
  return Math.max(0, (Number(total) || 0) - Math.max(0, Number(deposit) || 0));
}

export interface OrderAmountSummary {
  /** 订单总价 */
  total: number;
  /** 线上定金（应付/已付的线上部分） */
  deposit: number;
  /** 到店尾款 */
  balance: number;
  /** 实际已支付金额 */
  paid: number;
  /** 待付金额：已支付为 0，待支付为定金 */
  payable: number;
}

/** 票根/订单详情/成功页统一的金额四件套口径 */
export function amountSummaryOf(input: {
  totalAmount?: number | null;
  depositAmount?: number | null;
  paidAmount?: number | null;
}): OrderAmountSummary {
  const total = Math.max(0, Number(input.totalAmount) || 0);
  const deposit = Math.min(total, Math.max(0, Number(input.depositAmount) || 0));
  const paid = Math.max(0, Number(input.paidAmount) || 0);
  return {
    total,
    deposit,
    balance: balanceOf(total, deposit),
    paid,
    payable: paid > 0 ? 0 : deposit,
  };
}
