import {
  buildThemeSnapshot,
  diffThemeSnapshot,
  joinSellingPoints,
  mapOverallToRiskLevel,
  splitSellingPoints,
  summarizePrecheck,
} from './theme-review.util';

describe('theme-review.util', () => {
  it('卖点按 | 拆分并限制 3 条', () => {
    expect(splitSellingPoints('悬疑|机制|沉浸|彩蛋')).toEqual(['悬疑', '机制', '沉浸', '彩蛋']);
    expect(joinSellingPoints([' 悬疑 ', '机制', '沉浸', '彩蛋'])).toBe('悬疑|机制|沉浸');
    expect(joinSellingPoints([])).toBeNull();
  });

  it('AI-08 overall / risks 映射为审核风险等级', () => {
    expect(mapOverallToRiskLevel('PASS', [])).toBe('LOW');
    expect(mapOverallToRiskLevel('REVIEW', [])).toBe('MEDIUM');
    expect(mapOverallToRiskLevel('REJECT', [])).toBe('HIGH');
    expect(mapOverallToRiskLevel('REVIEW', [{ level: 'HIGH' }])).toBe('HIGH');
    expect(mapOverallToRiskLevel('', [])).toBe('UNKNOWN');
  });

  it('快照与当前值差异只返回变化的字段', () => {
    const row = {
      name: '雾港谜案',
      type: 'SCRIPT',
      durationMin: 120,
      bufferMin: 30,
      minPlayers: 4,
      maxPlayers: 8,
      ageMin: 16,
      pricePackage: 128800,
      priceSeat: 16800,
      depositType: 'RATE',
      depositValue: 0.3,
      description: '民国港口，一桩离奇失踪案。玩家分为三方还原真相。',
      ageNotice: '建议 16 岁以上',
      sellingPoints: '悬疑|机制',
      horrorLevel: 3,
      difficultyLevel: 3,
      filingStatus: 'FILED',
      filingNo: 'SH-001',
    };
    const snapshot = buildThemeSnapshot(row);
    expect(snapshot.sellingPoints).toEqual(['悬疑', '机制']);
    expect(diffThemeSnapshot(snapshot, buildThemeSnapshot(row))).toEqual([]);

    const changed = buildThemeSnapshot({ ...row, name: '雾港谜案·新版', priceSeat: 17800 });
    expect(diffThemeSnapshot(snapshot, changed)).toEqual(['name', 'priceSeat']);
  });

  it('预检结果摘要兼容 JSON 字符串与对象', () => {
    const result = {
      overall: 'REVIEW',
      risks: [{ type: '恐怖惊吓', level: 'MEDIUM', snippet: '鬼魂', suggestion: '弱化' }],
      checkedAt: '2026-12-16T10:00:00+08:00',
    };
    const fromString = summarizePrecheck(JSON.stringify(result));
    expect(fromString.riskLevel).toBe('MEDIUM');
    expect(fromString.hits).toHaveLength(1);
    expect(fromString.hits[0].snippet).toBe('鬼魂');
    expect(summarizePrecheck(result).checkedAt).toBe(result.checkedAt);
    expect(summarizePrecheck(null).riskLevel).toBe('UNKNOWN');
  });
});
