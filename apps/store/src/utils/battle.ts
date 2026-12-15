import type { Slot } from '@/types/domain';

export type BattleChip = 'grouping' | 'diff1';

export interface BattleChipInput {
  status: string;
  groupDeadline: string | null;
  minPlayers: number;
  soldSeats: number;
}

/**
 * PS-37 拼场/放行 chip 的落页口径（§7.0.1 R1/R3）：
 * 今日 LOCKED、未过截止、差人数 ≥2 / =1，两 chip 互斥。
 */
export function matchesBattleChip(slot: BattleChipInput, chip: BattleChip, now: number): boolean {
  if (slot.status !== 'LOCKED' || !slot.groupDeadline) {
    return false;
  }
  const deadline = new Date(slot.groupDeadline).getTime();
  if (!Number.isFinite(deadline) || deadline <= now) {
    return false;
  }
  const diff = Math.max(0, Number(slot.minPlayers ?? 0) - Number(slot.soldSeats ?? 0));
  return chip === 'grouping' ? diff >= 2 : diff === 1;
}

export function filterByBattleChip(slots: Slot[], chip: BattleChip, now: number): Slot[] {
  return slots.filter((slot) => matchesBattleChip(slot, chip, now));
}
