import {
  CREDIT_DEFAULT,
  CREDIT_DELTA,
  CREDIT_MAX,
  CREDIT_MIN,
  counterColumnOf,
  creditLevel,
  isOnTime,
  nextScore,
  sortCandidates,
} from './staff-credit.util';

describe('出勤信用口径（B2.5 ⑤）', () => {
  it('四类核心事件与迟到扩展分值固定', () => {
    expect(CREDIT_DELTA.ACCEPT).toBe(1);
    expect(CREDIT_DELTA.DECLINE).toBe(-2);
    expect(CREDIT_DELTA.NO_SHOW).toBe(-5);
    expect(CREDIT_DELTA.ON_TIME).toBe(2);
    expect(CREDIT_DELTA.LATE).toBe(-1);
  });

  it('加分上限 120、扣分下限 0', () => {
    expect(nextScore(CREDIT_MAX, 'ON_TIME')).toBe(120);
    expect(nextScore(119, 'ACCEPT')).toBe(120);
    expect(nextScore(CREDIT_MIN, 'NO_SHOW')).toBe(0);
    expect(nextScore(2, 'DECLINE')).toBe(0);
    expect(nextScore(100, 'DECLINE')).toBe(98);
  });

  it('异常分值按默认 100 兜底，不产生 NaN', () => {
    expect(nextScore(Number.NaN, 'ACCEPT')).toBe(101);
  });

  it('事件与计数器列一一对应', () => {
    expect(counterColumnOf('ACCEPT')).toBe('accept_count');
    expect(counterColumnOf('DECLINE')).toBe('decline_count');
    expect(counterColumnOf('NO_SHOW')).toBe('no_show_count');
    expect(counterColumnOf('ON_TIME')).toBe('on_time_count');
    expect(counterColumnOf('LATE')).toBe('late_count');
  });

  it('档位只用于展示，不与分数脱钩', () => {
    expect(creditLevel(112)).toBe('PRIORITY');
    expect(creditLevel(100)).toBe('NORMAL');
    expect(creditLevel(89)).toBe('RISK');
  });

  describe('准时判定', () => {
    it('宽限 10 分钟内算准时', () => {
      expect(isOnTime('2026-12-20 17:00:00', '2026-12-20 17:00:00')).toBe(true);
      expect(isOnTime('2026-12-20 17:10:00', '2026-12-20 17:00:00')).toBe(true);
      expect(isOnTime('2026-12-20 17:11:00', '2026-12-20 17:00:00')).toBe(false);
      expect(isOnTime('2026-12-20 16:30:00', '2026-12-20 17:00:00')).toBe(true);
    });

    it('缺 call time 时不臆造结论', () => {
      expect(isOnTime('2026-12-20 17:00:00', null)).toBeNull();
      expect(isOnTime('', '2026-12-20 17:00:00')).toBeNull();
      expect(isOnTime('not-a-time', '2026-12-20 17:00:00')).toBeNull();
    });
  });

  describe('候选池排序（AC-NPC-03）', () => {
    it('信用分降序，同分按最近出勤降序', () => {
      const sorted = sortCandidates([
        { staffId: 1, name: '甲', score: 100, lastAttendAt: '2026-12-10T19:00:00' },
        { staffId: 2, name: '乙', score: 105, lastAttendAt: null },
        { staffId: 3, name: '丙', score: 100, lastAttendAt: '2026-12-15T19:00:00' },
        { staffId: 4, name: '丁', score: 100, lastAttendAt: null },
      ]);
      expect(sorted.map((item) => item.staffId)).toEqual([2, 3, 1, 4]);
    });

    it('默认 100 分的新人不会排在最后', () => {
      const sorted = sortCandidates([
        { staffId: 1, name: '老人', score: 92, lastAttendAt: '2026-12-15T19:00:00' },
        { staffId: 2, name: '接到邀请就拒', score: 88, lastAttendAt: null },
        { staffId: 3, name: '新人', score: CREDIT_DEFAULT, lastAttendAt: null },
      ]);
      expect(sorted[0].staffId).toBe(3);
      expect(sorted[sorted.length - 1].staffId).toBe(2);
    });

    it('完全同分同出勤时按姓名与 staffId 稳定排序', () => {
      const sorted = sortCandidates([
        { staffId: 9, name: '乙', score: 100, lastAttendAt: null },
        { staffId: 8, name: '甲', score: 100, lastAttendAt: null },
      ]);
      expect(sorted.map((item) => item.staffId)).toEqual([8, 9]);
    });

    it('不修改入参数组', () => {
      const input = [
        { staffId: 1, name: '甲', score: 90, lastAttendAt: null },
        { staffId: 2, name: '乙', score: 110, lastAttendAt: null },
      ];
      sortCandidates(input);
      expect(input.map((item) => item.staffId)).toEqual([1, 2]);
    });
  });
});
