import type { ScheduleItem, SettlementItem } from './staff-api';

/** ISO(+08:00) → HH:mm；空值返回 '--:--' */
export function clockOf(iso: string | null | undefined): string {
  return iso && iso.length >= 16 ? iso.slice(11, 16) : '--:--';
}

/** 分钟数 → 「1 小时 20 分钟」/「45 分钟」/「—」 */
export function durationText(minutes: number): string {
  const value = Math.max(0, Math.round(Number(minutes) || 0));
  if (!value) {
    return '—';
  }
  const hour = Math.floor(value / 60);
  const minute = value % 60;
  if (!hour) {
    return `${minute} 分钟`;
  }
  return minute ? `${hour} 小时 ${minute} 分钟` : `${hour} 小时`;
}

export interface TimelineStep {
  key: string;
  label: string;
  time: string;
  done: boolean;
}

/**
 * 场次时间轴（我的场次卡片）：call time → 妆造 → 开演 → 收工。
 * 等戏单独展示（可多段），不混进主轴，避免出现「两个开演时间」。
 *
 * 取舍：这里只做排期引导，不校验先后顺序。实际时序以任务详情的
 * 「时间记录」为准（服务端 appendEvent 已用 validateEvent 拦截乱序），
 * 前端不重复一套规则，避免两处口径漂移；缺时间的节点不标记为已完成。
 */
export function timelineOf(item: Pick<ScheduleItem, 'callTime' | 'makeupEndAt' | 'showAt' | 'releaseAt'>): TimelineStep[] {
  return [
    { key: 'call', label: '到场', time: clockOf(item.callTime), done: Boolean(item.callTime) },
    { key: 'makeup', label: '妆造', time: clockOf(item.makeupEndAt), done: Boolean(item.makeupEndAt) },
    { key: 'show', label: '开演', time: clockOf(item.showAt), done: Boolean(item.showAt) },
    { key: 'release', label: '收工', time: clockOf(item.releaseAt), done: false },
  ];
}

/** 等戏展示：进行中显示起算时刻，已结束显示累计时长 */
export function standbyText(item: Pick<ScheduleItem, 'standbyMinutes' | 'standbyOngoing' | 'standbySince'>): string {
  if (item.standbyOngoing && item.standbySince) {
    return `等戏中 · 自 ${clockOf(item.standbySince)} 起`;
  }
  if (item.standbyMinutes > 0) {
    return `等戏 ${durationText(item.standbyMinutes)}`;
  }
  return '无等戏';
}

/**
 * 合计校验（E-09 同口径）：合计必须等于明细之和，且后端未标记不一致。
 * 不一致时页面不渲染金额，避免给员工看错数。
 */
export function statementConsistent(input: {
  total: number;
  detailSum?: number;
  items?: Array<{ amount?: number; total?: number }>;
  consistent?: boolean;
}): boolean {
  if (input.consistent === false) {
    return false;
  }
  if (typeof input.detailSum === 'number' && input.detailSum !== input.total) {
    return false;
  }
  if (input.items) {
    const sum = input.items.reduce((total, item) => total + Number(item.amount ?? item.total ?? 0), 0);
    return sum === input.total;
  }
  return true;
}

/** 结算单口径文案：只列计入项，等戏单独说明不计费 */
export function statementFormula(item: Pick<SettlementItem, 'feeBase' | 'feeMakeup' | 'feeTransport' | 'total' | 'waitMinutes' | 'waitReference'>): string {
  const parts = [
    `场费 ${(item.feeBase / 100).toFixed(2)}`,
    `妆造 ${(item.feeMakeup / 100).toFixed(2)}`,
    `交通 ${(item.feeTransport / 100).toFixed(2)}`,
  ];
  const base = `${parts.join(' + ')} = ${(item.total / 100).toFixed(2)} 元`;
  if (item.waitMinutes > 0) {
    return `${base}；等戏 ${durationText(item.waitMinutes)} 参考 ${(item.waitReference / 100).toFixed(2)} 元，默认不计费`;
  }
  return base;
}

/** 任务状态 → 卡片色带（与 staff.scss 的 st-tag 语义一致） */
export function taskTone(status: string): string {
  switch (status) {
    case 'OPEN':
      return 'open';
    case 'ACCEPTED':
      return 'accepted';
    case 'CHECKED_IN':
      return 'checked';
    case 'DONE':
      return 'done';
    case 'PENDING_REASSIGN':
    case 'ABSENT':
      return 'reassign';
    default:
      return 'done';
  }
}
