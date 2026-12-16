import { describe, expect, it } from 'vitest';
import type { Slot } from '@/types/domain';
import { buildRoomBlocks, calcPpm } from './schedule';

function slot(startHour: number, startMinute: number, durationMin: number, overrides: Partial<Slot> = {}): Slot {
  const start = new Date(2026, 11, 15, startHour, startMinute, 0);
  const end = new Date(start.getTime() + durationMin * 60_000);
  return {
    id: `${startHour}${startMinute}`,
    shopId: '1',
    themeId: '1',
    roomId: '1',
    themeName: '雾港谜案',
    themeType: 'SCRIPT',
    roomName: 'A厅',
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    bufferEndAt: end.toISOString(),
    durationMin,
    bufferMin: 30,
    saleMode: 'MIXED',
    minPlayers: 4,
    maxPlayers: 8,
    packagePrice: 128800,
    seatPrice: 16800,
    depositType: 'RATE',
    depositValue: 0.3,
    groupDeadline: null,
    soldSeats: 4,
    remainingSeats: 4,
    status: 'CONFIRMED',
    orderCount: 1,
    pendingTaskCount: 0,
    confirmedTaskCount: 0,
    ...overrides,
  };
}

describe('排期 adapter', () => {
  it('同房间重叠场次聚合为一个冲突块，并给出重叠分钟', () => {
    const blocks = buildRoomBlocks(
      [slot(18, 34, 120), slot(19, 0, 120, { id: 'b', status: 'LOCKED' })],
      1.32,
    );

    expect(blocks).toHaveLength(1);
    expect(blocks[0].conflict).toBe(true);
    expect(blocks[0].overlapMin).toBe(94);
    expect(blocks[0].startLabel).toBe('18:34');
    expect(blocks[0].endLabel).toBe('21:00');
    expect(blocks[0].widthPx).toBeCloseTo(146 * 1.32, 1);
    expect(blocks[0].status).toBe('conflict');
  });

  it('首尾相接的连场不标冲突，并标记连场', () => {
    const blocks = buildRoomBlocks(
      [slot(18, 0, 60), slot(19, 0, 120, { id: 'b' })],
      1.32,
    );

    expect(blocks).toHaveLength(2);
    expect(blocks[0].conflict).toBe(false);
    expect(blocks[1].conflict).toBe(false);
    expect(blocks[1].connectedToPrev).toBe(true);
  });

  it('宽度按时长计算，26 分钟块约 34px 且不压下一块', () => {
    const blocks = buildRoomBlocks([slot(19, 0, 26)], calcPpm(1440));

    expect(blocks[0].widthPx).toBeCloseTo(26 * calcPpm(1440), 1);
    expect(blocks[0].tier).toBe('C');
  });

  it('间隙充足时窄块使用 28px 舒适下限，间隙不足时绝不覆盖下一块', () => {
    const roomy = buildRoomBlocks([slot(19, 0, 10), slot(21, 0, 60, { id: 'b' })], 1.32);
    expect(roomy[0].widthPx).toBe(28);

    const tight = buildRoomBlocks([slot(19, 0, 10), slot(19, 12, 60, { id: 'c' })], 1.32);
    expect(tight[0].widthPx).toBeLessThanOrEqual(12 * 1.32);
  });

  it('按宽度分档：≥120 完整、64–119 紧凑、28–63 微型', () => {
    const blocks = buildRoomBlocks(
      [slot(10, 0, 120), slot(13, 0, 60, { id: 'b' }), slot(15, 0, 24, { id: 'c' })],
      1.32,
    );

    expect(blocks.map((item) => item.tier)).toEqual(['A', 'B', 'C']);
  });
});
