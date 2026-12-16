import { describe, expect, it } from 'vitest';
import { matchesBattleChip } from './battle';

const NOW = new Date('2026-12-15T12:00:00+08:00').getTime();

function slot(overrides: Partial<Parameters<typeof matchesBattleChip>[0]> = {}) {
  return {
    status: 'LOCKED',
    groupDeadline: '2026-12-15T13:00:00+08:00',
    minPlayers: 6,
    soldSeats: 3,
    ...overrides,
  };
}

describe('PS-37 拼场/放行落页口径（C-01/R3）', () => {
  it('拼场 = LOCKED 未过截止且差 ≥2', () => {
    expect(matchesBattleChip(slot({ minPlayers: 6, soldSeats: 3 }), 'grouping', NOW)).toBe(true);
    expect(matchesBattleChip(slot({ minPlayers: 4, soldSeats: 3 }), 'grouping', NOW)).toBe(false);
  });

  it('放行 = LOCKED 未过截止且差恰好 1，与拼场互斥', () => {
    const diff1 = slot({ minPlayers: 4, soldSeats: 3 });
    expect(matchesBattleChip(diff1, 'diff1', NOW)).toBe(true);
    expect(matchesBattleChip(diff1, 'grouping', NOW)).toBe(false);
  });

  it('非 LOCKED、无截止或已过截止都不计入任何 chip', () => {
    expect(matchesBattleChip(slot({ status: 'PUBLISHED' }), 'grouping', NOW)).toBe(false);
    expect(matchesBattleChip(slot({ groupDeadline: null }), 'grouping', NOW)).toBe(false);
    expect(matchesBattleChip(slot({ groupDeadline: '2026-12-15T11:59:00+08:00' }), 'diff1', NOW)).toBe(
      false,
    );
  });
});
