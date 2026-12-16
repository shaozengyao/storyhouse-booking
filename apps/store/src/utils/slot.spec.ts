import { describe, expect, it } from 'vitest';
import { pickPendingStartSlot } from './slot';

const NOW = new Date('2026-12-15T18:00:00+08:00').getTime();

describe('PS-16 待开场默认选中（C-04）', () => {
  it('无 slotId 时选当前时间最近的待开场（CONFIRMED）', () => {
    const slots = [
      { id: 'a', status: 'CONFIRMED', startAt: '2026-12-15T19:00:00+08:00' },
      { id: 'b', status: 'CONFIRMED', startAt: '2026-12-15T18:10:00+08:00' },
      { id: 'c', status: 'PUBLISHED', startAt: '2026-12-15T18:05:00+08:00' },
    ];
    expect(pickPendingStartSlot(slots, NOW)).toBe('b');
  });

  it('没有待开场场次时返回空串，由页面展示空态', () => {
    expect(
      pickPendingStartSlot(
        [
          { id: 'a', status: 'PUBLISHED', startAt: '2026-12-15T19:00:00+08:00' },
          { id: 'b', status: 'DONE', startAt: '2026-12-15T14:00:00+08:00' },
        ],
        NOW,
      ),
    ).toBe('');
  });
});
