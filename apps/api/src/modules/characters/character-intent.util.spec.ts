import {
  intentEditState,
  joinFitTags,
  nextEditNo,
  normalizeCharacterIds,
  splitFitTags,
} from './character-intent.util';

describe('character-intent.util', () => {
  it('适配标签按 | 拆分、去空、最多 5 条', () => {
    expect(splitFitTags('推理| 机制 ||沉浸|阵营|情感|多余')).toEqual([
      '推理',
      '机制',
      '沉浸',
      '阵营',
      '情感',
    ]);
    expect(splitFitTags(null)).toEqual([]);
    expect(joinFitTags(['推理', '推理', ' 机制 ', ''])).toBe('推理|机制');
  });

  it('意愿角色：1-3 个、去重、非法值直接报错', () => {
    expect(normalizeCharacterIds(['1', 2, '2']).ids).toEqual([1, 2]);
    expect(normalizeCharacterIds(['1', '2', '3', '4']).error).toContain('1-3');
    expect(normalizeCharacterIds([]).error).toContain('1-3');
    expect(normalizeCharacterIds(['abc']).error).toBe('角色参数不合法');
    expect(normalizeCharacterIds('1').error).toContain('1-3');
  });

  it('意愿窗口：开场前 4 小时截止，首次可登记、修改一次后锁定', () => {
    const slotStartAt = '2026-12-20 19:00:00';
    expect(intentEditState({ slotStartAt, orderStatus: 'CONFIRMED', editNo: 0, now: '2026-12-20 14:00:00' })).toEqual({
      editable: true,
      reason: null,
      deadline: '2026-12-20T15:00:00+08:00',
    });
    const used = intentEditState({
      slotStartAt,
      orderStatus: 'CONFIRMED',
      editNo: 2,
      now: '2026-12-20 14:00:00',
    });
    expect(used.editable).toBe(false);
    expect(used.reason).toContain('仅可修改一次');
  });

  it('意愿窗口：过期、已取消订单给出禁用原因', () => {
    const late = intentEditState({
      slotStartAt: '2026-12-20 19:00:00',
      orderStatus: 'CONFIRMED',
      editNo: 0,
      now: '2026-12-20 16:30:00',
    });
    expect(late.editable).toBe(false);
    expect(late.reason).toContain('4 小时');

    const closed = intentEditState({
      slotStartAt: '2026-12-20 19:00:00',
      orderStatus: 'CANCELLED',
      editNo: 0,
      now: '2026-12-20 10:00:00',
    });
    expect(closed.editable).toBe(false);
    expect(closed.reason).toContain('取消');
  });

  // 二期 2a 修复：门店释放后必须能重新登记，且不消耗玩家的修改次数
  it('门店释放后可重新登记，且不再受 editNo>=2 限制', () => {
    const params = {
      slotStartAt: '2026-12-20 19:00:00',
      orderStatus: 'CONFIRMED',
      editNo: 2,
      now: '2026-12-20 14:00:00',
    };
    expect(intentEditState(params).editable).toBe(false);
    expect(intentEditState({ ...params, releasedSinceSubmit: true }).editable).toBe(true);
    // 释放后的重新登记保持 edit_no，不消耗唯一一次修改
    expect(nextEditNo({ currentEditNo: 2, releasedSinceSubmit: true })).toBe(2);
    expect(nextEditNo({ currentEditNo: 1 })).toBe(2);
    expect(nextEditNo({ currentEditNo: 0 })).toBe(1);
    // 4 小时硬边界优先于释放豁免
    expect(
      intentEditState({
        ...params,
        now: '2026-12-20 15:00:00',
        releasedSinceSubmit: true,
      }).editable,
    ).toBe(false);
  });
});
