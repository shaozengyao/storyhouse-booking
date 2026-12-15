/**
 * PS-37 待办 chip → PS-02/目标页筛选的唯一映射。
 * `?todo=` 只认这 6 个 key，避免任意 query 影响筛选。
 */
export interface TodoTarget {
  key: string;
  label: string;
  route: 'orders' | 'dispatch' | 'checklist';
  filter: string;
}

export const TODO_TARGETS: Record<string, TodoTarget> = {
  pendingGroup: { key: 'pendingGroup', label: '待成局', route: 'orders', filter: 'PENDING_GROUP' },
  pendingDispatch: { key: 'pendingDispatch', label: '待派单', route: 'dispatch', filter: 'PENDING' },
  pendingConfirm: { key: 'pendingConfirm', label: '待确认', route: 'dispatch', filter: 'PENDING' },
  pendingOpen: { key: 'pendingOpen', label: '待开场检查', route: 'checklist', filter: 'OPEN' },
  pendingReset: { key: 'pendingReset', label: '待复位', route: 'checklist', filter: 'RESET' },
  refundFailed: { key: 'refundFailed', label: '退款失败', route: 'orders', filter: 'REFUND' },
};

export function resolveTodo(value: unknown): TodoTarget | null {
  const key = typeof value === 'string' ? value : '';
  return TODO_TARGETS[key] ?? null;
}
