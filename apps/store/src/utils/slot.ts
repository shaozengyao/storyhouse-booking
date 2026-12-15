interface SlotTime {
  id: string;
  status: string;
  startAt: string;
}

/**
 * C-04：PS-16 无 `slotId` 时默认选中「当前时间最近的待开场场次」。
 * 待开场 = 今日 CONFIRMED 且尚未开场；无候选返回空串，由页面给空态。
 */
export function pickPendingStartSlot<T extends SlotTime>(
  slots: T[],
  now = Date.now(),
): string {
  const candidates = slots.filter((slot) => slot.status === 'CONFIRMED');
  if (!candidates.length) {
    return '';
  }
  return candidates.reduce((best, slot) => {
    const bestGap = Math.abs(new Date(best.startAt).getTime() - now);
    const slotGap = Math.abs(new Date(slot.startAt).getTime() - now);
    return slotGap < bestGap ? slot : best;
  }).id;
}
