import { describe, expect, it } from 'vitest';
import { resolveTodo, TODO_TARGETS } from './todo';

describe('PS-37 待办 → 筛选映射', () => {
  it('6 个待办 key 都能落到目标页与筛选值', () => {
    expect(Object.keys(TODO_TARGETS)).toHaveLength(6);
    expect(resolveTodo('pendingDispatch')).toEqual({
      key: 'pendingDispatch',
      label: '待派单',
      route: 'dispatch',
      filter: 'PENDING',
    });
    expect(resolveTodo('pendingGroup')?.filter).toBe('PENDING_GROUP');
    expect(resolveTodo('pendingOpen')).toMatchObject({ route: 'checklist', filter: 'OPEN' });
    expect(resolveTodo('pendingReset')).toMatchObject({ route: 'checklist', filter: 'RESET' });
    expect(resolveTodo('refundFailed')).toMatchObject({ route: 'orders', filter: 'REFUND' });
    expect(resolveTodo('pendingConfirm')?.route).toBe('dispatch');
  });

  it('未知或缺失的 todo 不改变页面筛选', () => {
    expect(resolveTodo(undefined)).toBeNull();
    expect(resolveTodo('')).toBeNull();
    expect(resolveTodo('anything')).toBeNull();
  });
});
