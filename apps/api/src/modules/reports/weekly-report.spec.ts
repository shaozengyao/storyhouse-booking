import { mondayOf } from './weekly-report.service';

describe('B2-3 经营周报周起点', () => {
  it('任意日期归一到周一', () => {
    expect(mondayOf('2026-12-16')).toBe('2026-12-14');
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
    expect(mondayOf('2026-12-20')).toBe('2026-12-14');
  });

  it('跨年周仍以周一为起点', () => {
    expect(mondayOf('2027-01-01')).toBe('2026-12-28');
    expect(mondayOf('2026-01-01')).toBe('2025-12-29');
  });
});
