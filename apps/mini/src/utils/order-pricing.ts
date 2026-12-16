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
 * 包场定金预览：与后端 calcDeposit 同口径（RATE 向上取整到元、FIXED 为每单固定金额，均封顶包场总额）。
 * 后端还会叠加门店定金下限，最终以服务端计算为准。
 */
export function packageDepositPreview(
  slot: Pick<PublicSlot, 'packagePrice' | 'depositType' | 'depositValue'>,
): number {
  const total = Math.max(0, Number(slot.packagePrice) || 0);
  if (!total) return 0;
  if (slot.depositType === 'FIXED') {
    return Math.min(total, Math.max(0, Math.round(Number(slot.depositValue) || 0)));
  }
  const rate = Number(slot.depositValue);
  if (!(rate > 0)) return total;
  return Math.min(total, Math.ceil((total * rate) / 100) * 100);
}
