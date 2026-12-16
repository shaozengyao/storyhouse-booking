/** 展示辅助：金额、时间与状态字典（与 DBA 的 dict_item 口径一致） */

export function money(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) {
    return '—';
  }
  const value = Number(cents) / 100;
  return `¥${value.toFixed(value % 1 === 0 ? 0 : 2)}`;
}

export function toDate(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const date = new Date(value.length === 10 ? `${value}T00:00:00+08:00` : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function timeOf(value: string | null | undefined): string {
  const date = toDate(value);
  if (!date) {
    return '—';
  }
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function dateTime(value: string | null | undefined): string {
  const date = toDate(value);
  if (!date) {
    return '—';
  }
  return `${date.getMonth() + 1}月${date.getDate()}日 ${timeOf(value)}`;
}

/** 运营端统一时间：YYYY-MM-DD HH:mm（Asia/Shanghai，显示到分钟） */
export function stamp(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  return value.replace('T', ' ').slice(0, 16);
}

export function dayLabel(value: string): string {
  const date = toDate(value);
  if (!date) {
    return value;
  }
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()];
  return `${date.getMonth() + 1}/${date.getDate()} ${week}`;
}

export function todayStr(): string {
  const now = new Date();
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export function addDaysStr(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00+08:00`);
  date.setDate(date.getDate() + days);
  return new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function nowHour(): number {
  const shifted = new Date(Date.now() + 8 * 3600 * 1000);
  return shifted.getUTCHours() + shifted.getUTCMinutes() / 60;
}

export type TagType = 'primary' | 'success' | 'warning' | 'danger' | 'info';

export const SLOT_STATUS: Record<string, { label: string; type: TagType }> = {
  DRAFT: { label: '草稿', type: 'info' },
  PUBLISHED: { label: '可约', type: 'primary' },
  LOCKED: { label: '待成局', type: 'warning' },
  CONFIRMED: { label: '已成局', type: 'primary' },
  IN_PROGRESS: { label: '进行中', type: 'success' },
  RESETTING: { label: '待复位', type: 'info' },
  DONE: { label: '已完成', type: 'info' },
  CANCELLED: { label: '已取消', type: 'info' },
  CONFLICT: { label: '冲突', type: 'danger' },
};

/** 状态语义：门店 / 排期块 / 小程序三处同值，样式只由 data-status 驱动 */
export type StatusSemantic =
  | 'available'
  | 'pending'
  | 'confirmed'
  | 'in_progress'
  | 'resetting'
  | 'conflict'
  | 'neutral';

const SLOT_SEMANTIC: Record<string, StatusSemantic> = {
  PUBLISHED: 'available',
  LOCKED: 'pending',
  CONFIRMED: 'confirmed',
  IN_PROGRESS: 'in_progress',
  RESETTING: 'resetting',
  CONFLICT: 'conflict',
};

const ORDER_SEMANTIC: Record<string, StatusSemantic> = {
  PENDING_PAY: 'pending',
  PENDING_GROUP: 'pending',
  CONFIRMED: 'confirmed',
  CHECKED_IN: 'in_progress',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'neutral',
  NO_SHOW: 'conflict',
  CANCELLED: 'neutral',
  REFUNDING: 'pending',
  REFUNDED: 'neutral',
};

export function slotSemantic(status: string): StatusSemantic {
  return SLOT_SEMANTIC[status] ?? 'neutral';
}

export function orderSemantic(status: string): StatusSemantic {
  return ORDER_SEMANTIC[status] ?? 'neutral';
}

export const ORDER_STATUS: Record<string, { label: string; type: TagType }> = {
  PENDING_PAY: { label: '待支付', type: 'warning' },
  PENDING_GROUP: { label: '待成局', type: 'warning' },
  CONFIRMED: { label: '已成局', type: 'primary' },
  CHECKED_IN: { label: '已核销', type: 'success' },
  IN_PROGRESS: { label: '进行中', type: 'success' },
  COMPLETED: { label: '已完成', type: 'info' },
  NO_SHOW: { label: '未到店', type: 'danger' },
  CANCELLED: { label: '已取消', type: 'info' },
  REFUNDING: { label: '退款中', type: 'warning' },
  REFUNDED: { label: '已退款', type: 'info' },
};

export const TASK_STATUS: Record<string, { label: string; type: TagType }> = {
  OPEN: { label: '待派单', type: 'info' },
  PENDING: { label: '待确认', type: 'warning' },
  CONFIRMED: { label: '已确认', type: 'primary' },
  DECLINED: { label: '已拒单', type: 'danger' },
  CHECKED_IN: { label: '已到场', type: 'success' },
  DONE: { label: '已完成', type: 'info' },
  ABSENT: { label: '缺席', type: 'danger' },
  REPLACED: { label: '已换人', type: 'info' },
};

export const ROLE_TYPE_LABELS: Record<string, string> = {
  DM: 'DM',
  NPC: 'NPC',
  CONTROL: '场控',
  MAKEUP: '妆造',
};

export const THEME_TYPE_LABELS: Record<string, string> = {
  SCRIPT: '剧本杀',
  ESCAPE: '剧情密室',
  NPC_HALL: 'NPC 互动馆',
};

export const SALE_MODE_LABELS: Record<string, string> = {
  PACKAGE: '包场',
  GROUP: '拼场',
  MIXED: '拼场/包场',
};

export const CHANNEL_LABELS: Record<string, string> = {
  SELF: '自营线上',
  MINI: '小程序',
  MEITUAN: '美团',
  DOUYIN: '抖音',
  OFFLINE: '线下',
};

export function statusOf(
  map: Record<string, { label: string; type: TagType }>,
  status: string,
): { label: string; type: TagType } {
  return map[status] ?? { label: status, type: 'info' };
}
