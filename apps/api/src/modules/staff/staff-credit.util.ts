/**
 * 出勤信用口径（B2.5 ⑤ / AC-NPC-03、AC-NPC-07）：
 * - 默认 100 分，区间 0–120；新人没有流水也按 100 分参与排序（不会排到最后）；
 * - 四类核心事件：接受 +1 / 拒绝 −2 / 爽约 −5 / 准时打卡 +2；
 * - 迟到单列 LATE(−1)：规格 AC-NPC-07 只列 4 类，本批按需求补充迟到记分，
 *   属于对 AC 的扩展项，已在交付说明中标注，待产品确认后固化；
 * - 信用分仅用于候选排序与展示，不做任何自动惩罚（不封单、不扣钱、不改可用性）。
 */

export const CREDIT_DEFAULT = 100;
export const CREDIT_MAX = 120;
export const CREDIT_MIN = 0;

/** 准时判定宽限：到岗时间 ≤ call time + 10 分钟视为准时 */
export const ON_TIME_GRACE_MIN = 10;

export type CreditEvent = 'ACCEPT' | 'DECLINE' | 'NO_SHOW' | 'ON_TIME' | 'LATE';

export const CREDIT_EVENTS: CreditEvent[] = ['ACCEPT', 'DECLINE', 'NO_SHOW', 'ON_TIME', 'LATE'];

export const CREDIT_DELTA: Record<CreditEvent, number> = {
  ACCEPT: 1,
  DECLINE: -2,
  NO_SHOW: -5,
  ON_TIME: 2,
  LATE: -1,
};

export const CREDIT_EVENT_LABEL: Record<CreditEvent, string> = {
  ACCEPT: '接受补位',
  DECLINE: '拒绝补位',
  NO_SHOW: '爽约未到岗',
  ON_TIME: '准时到岗',
  LATE: '迟到到岗',
};

export interface CreditCounters {
  acceptCount?: number;
  declineCount?: number;
  noShowCount?: number;
  onTimeCount?: number;
  lateCount?: number;
}

/** 把变动应用到分数上，结果夹在 [0,120]，避免负分或无限加分 */
export function nextScore(score: number, event: CreditEvent): number {
  const base = Number.isFinite(score) ? Math.round(score) : CREDIT_DEFAULT;
  const next = base + CREDIT_DELTA[event];
  return Math.min(CREDIT_MAX, Math.max(CREDIT_MIN, next));
}

/** 事件对应的计数器列名，供 SQL 累加时复用，避免两处口径漂移 */
export function counterColumnOf(event: CreditEvent): string | null {
  switch (event) {
    case 'ACCEPT':
      return 'accept_count';
    case 'DECLINE':
      return 'decline_count';
    case 'NO_SHOW':
      return 'no_show_count';
    case 'ON_TIME':
      return 'on_time_count';
    case 'LATE':
      return 'late_count';
    default:
      return null;
  }
}

/** 信用档位（仅展示用）：≥110 优先，90–109 正常，<90 需关注 */
export function creditLevel(score: number): 'PRIORITY' | 'NORMAL' | 'RISK' {
  const value = Number.isFinite(score) ? score : CREDIT_DEFAULT;
  if (value >= 110) {
    return 'PRIORITY';
  }
  if (value >= 90) {
    return 'NORMAL';
  }
  return 'RISK';
}

export const CREDIT_LEVEL_LABEL: Record<'PRIORITY' | 'NORMAL' | 'RISK', string> = {
  PRIORITY: '优先',
  NORMAL: '正常',
  RISK: '需关注',
};

/** 本地时间（YYYY-MM-DD HH:mm[:ss]）→ 分钟数，用于差值比较；无法解析返回 null */
function toMinutes(local: string): number | null {
  const matched = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(local ?? '');
  if (!matched) {
    return null;
  }
  const [, y, mo, d, h, mi] = matched;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi)) / 60_000;
}

/**
 * 到岗是否准时：arrivedAt 与 callTime 都按门店本地时间（YYYY-MM-DD HH:mm[:ss]）比较，
 * 不做时区换算（与仓库其它时间口径一致）。缺任一时间视为无法判定，返回 null。
 */
export function isOnTime(arrivedAt: string | null | undefined, callTime: string | null | undefined): boolean | null {
  const arrived = toMinutes(arrivedAt ?? '');
  const call = toMinutes(callTime ?? '');
  if (arrived === null || call === null) {
    return null;
  }
  return arrived - call <= ON_TIME_GRACE_MIN;
}

export interface CandidateSortKey {
  score: number;
  lastAttendAt: string | null;
  name: string;
  staffId: number;
}

/**
 * 候选池排序（AC-NPC-03）：信用分降序 → 最近出勤降序 → 姓名升序 → staffId 升序。
 * 纯函数，便于单测覆盖「同分不同出勤」「新人不排最后」等边界。
 */
export function sortCandidates<T extends CandidateSortKey>(list: T[]): T[] {
  const time = (value: string | null): number => {
    if (!value) {
      return 0;
    }
    const parsed = Date.parse(`${value.replace(' ', 'T')}+08:00`);
    return Number.isNaN(parsed) ? 0 : parsed;
  };
  return [...list].sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    const diff = time(b.lastAttendAt) - time(a.lastAttendAt);
    if (diff !== 0) {
      return diff;
    }
    const byName = a.name.localeCompare(b.name, 'zh-Hans-CN');
    return byName !== 0 ? byName : a.staffId - b.staffId;
  });
}
