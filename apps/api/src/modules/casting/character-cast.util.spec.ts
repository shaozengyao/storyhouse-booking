import {
  castChangeState,
  normalizeReleaseReason,
  releasedSinceLastSubmit,
  resolvePlayerCastState,
  type CastRowLite,
} from './character-cast.util';

function cast(partial: Partial<CastRowLite> = {}): CastRowLite {
  return {
    id: 1,
    characterId: 101,
    status: 'ASSIGNED',
    activeFlag: 1,
    changeRequested: 0,
    changeReason: '',
    releaseCause: 'NONE',
    releaseReason: '',
    assignedAt: '2026-12-18 10:00:00',
    releasedAt: null,
    ...partial,
  };
}

describe('character-cast.util', () => {
  it('未登记 / 已登记：没有分配结果时按意愿数量判定', () => {
    expect(resolvePlayerCastState({ intents: 0, casts: [] }).stateText).toBe('未登记');
    const registered = resolvePlayerCastState({ intents: 2, casts: [] });
    expect(registered.state).toBe('REGISTERED');
    expect(registered.stateText).toBe('已登记');
    expect(registered.hint).toContain('门店还未处理');
  });

  it('已分配 / 已更换：有 active 分配即已分配，申请更换后仍保留角色', () => {
    const assigned = resolvePlayerCastState({ intents: 1, casts: [cast()] });
    expect(assigned.state).toBe('ASSIGNED');
    expect(assigned.activeCharacterId).toBe(101);

    const requested = resolvePlayerCastState({
      intents: 1,
      casts: [cast({ changeRequested: 1 })],
    });
    expect(requested.state).toBe('ASSIGNED');
    expect(requested.changeRequested).toBe(true);
    expect(requested.hint).toContain('仍保留当前角色');

    const changed = resolvePlayerCastState({
      intents: 1,
      casts: [
        cast({ id: 2, characterId: 102, assignedAt: '2026-12-18 12:00:00' }),
        cast({
          id: 1,
          status: 'RELEASED',
          activeFlag: null,
          changeRequested: 1,
          changeReason: '想换阿蘅',
          releaseCause: 'CHANGE',
          releaseReason: '同意更换',
          releasedAt: '2026-12-18 11:00:00',
        }),
      ],
    });
    expect(changed.state).toBe('CHANGED');
    expect(changed.stateText).toBe('已更换');
    expect(changed.changeUsed).toBe(true);
  });

  it('已释放：无 active 分配且释放晚于最后一次意愿提交', () => {
    const released = cast({
      status: 'RELEASED',
      activeFlag: null,
      releaseCause: 'SHOP',
      releaseReason: '本场不开放该角色',
      releasedAt: '2026-12-18 12:00:00',
    });
    const view = resolvePlayerCastState({
      intents: 1,
      casts: [released],
      lastIntentAt: '2026-12-18 09:00:00',
    });
    expect(view.state).toBe('RELEASED');
    expect(view.stateText).toBe('已释放');
    expect(view.hint).toBe('本场不开放该角色');

    // 释放后玩家已重新登记：回到「已登记」
    expect(
      resolvePlayerCastState({
        intents: 1,
        casts: [released],
        lastIntentAt: '2026-12-18 13:00:00',
      }).state,
    ).toBe('REGISTERED');
  });

  it('releasedSinceLastSubmit：有 active 分配时不算释放', () => {
    const row = cast();
    expect(releasedSinceLastSubmit([row], null)).toBe(false);
  });

  it('申请更换窗口：开场前 4 小时截止、每单 1 次、边界按不可改处理', () => {
    const base = {
      slotStartAt: '2026-12-20 19:00:00',
      orderStatus: 'CONFIRMED',
      changeUsed: false,
      hasActiveCast: true,
    };
    const editable = castChangeState({ ...base, now: '2026-12-20 14:59:59' });
    expect(editable.editable).toBe(true);
    expect(editable.deadline).toBe('2026-12-20T15:00:00+08:00');

    // 正好 4 小时按不可改
    expect(castChangeState({ ...base, now: '2026-12-20 15:00:00' }).editable).toBe(false);
    expect(
      castChangeState({ ...base, now: '2026-12-20 15:00:00' }).reason,
    ).toContain('开场准备');

    expect(castChangeState({ ...base, changeUsed: true, now: '2026-12-20 10:00:00' }).reason).toContain(
      '仅可申请更换一次',
    );
    expect(
      castChangeState({ ...base, hasActiveCast: false, now: '2026-12-20 10:00:00' }).editable,
    ).toBe(false);
  });

  it('释放原因至少 2 个字', () => {
    expect(normalizeReleaseReason('').error).toContain('至少 2 个字');
    expect(normalizeReleaseReason('  ').error).toBeDefined();
    expect(normalizeReleaseReason('角色冲突').reason).toBe('角色冲突');
  });
});
