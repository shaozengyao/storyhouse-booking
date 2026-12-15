export function money(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  const value = Number(cents) / 100;
  return `¥${value.toFixed(value % 1 === 0 ? 0 : 2)}`;
}

export function timeOf(iso: string | null | undefined): string {
  if (!iso) return '--:--';
  return iso.slice(11, 16);
}

export function dateLabel(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const week = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()];
  return `${month}月${day}日 周${week}`;
}

export function dateStr(offsetDays = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function dayChip(offsetDays: number): { date: string; label: string; week: string } {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const week = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()];
  return {
    date: dateStr(offsetDays),
    label: `${date.getMonth() + 1}/${date.getDate()}`,
    week: offsetDays === 0 ? '今天' : offsetDays === 1 ? '明天' : `周${week}`,
  };
}

export const GROUP_STATE_LABELS: Record<string, string> = {
  EMPTY: '可预订',
  WAITING: '拼场中',
  READY: '已成局',
};

export const PLAYER_ORDER_LABELS: Record<string, string> = {
  PENDING_PAY: '待支付',
  PENDING_GROUP: '待成局',
  CONFIRMED: '待到场',
  CHECKED_IN: '已到店',
  IN_PROGRESS: '进行中',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
  NO_SHOW: '未到场',
};
