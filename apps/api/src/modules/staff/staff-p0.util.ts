import { addMinutes, diffMinutes } from '../../common/utils/datetime';

/** 无门店配置时的默认提前量：call time = 开场 - 30 分钟（AC-NPC-06） */
export const DEFAULT_PREP_MIN = 30;

/** 换班发起截止：call time 前 2 小时（Q-NPC-08），之后只能店长改派 */
export const SWAP_CUTOFF_MIN = 120;

export type TaskTimeEvent =
  | 'ARRIVED'
  | 'MAKEUP_START'
  | 'READY'
  | 'STANDBY_START'
  | 'STANDBY_END'
  | 'SHOW_START'
  | 'SHOW_END'
  | 'RELEASED';

export const TASK_TIME_EVENTS: TaskTimeEvent[] = [
  'ARRIVED',
  'MAKEUP_START',
  'READY',
  'STANDBY_START',
  'STANDBY_END',
  'SHOW_START',
  'SHOW_END',
  'RELEASED',
];

export const TASK_EVENT_LABEL: Record<TaskTimeEvent, string> = {
  ARRIVED: '到场',
  MAKEUP_START: '开始妆造',
  READY: '妆造就绪',
  STANDBY_START: '开始等戏',
  STANDBY_END: '结束等戏',
  SHOW_START: '开演',
  SHOW_END: '下场',
  RELEASED: '收工',
};

export interface CallTimeInput {
  startAt: string;
  endAt: string;
  callTime?: string | null;
  makeupMin?: number | null;
  releaseAt?: string | null;
}

export interface CallTimeView {
  callTime: string;
  makeupMin: number;
  makeupEndAt: string;
  showAt: string;
  releaseAt: string;
  /** true = 未配置 call time，按「默认提前 30 分钟」推导 */
  defaulted: boolean;
}

/**
 * 场次时间口径（NPC-03）：
 * call time 优先门店配置；妆造分钟 0 视为未配置，按 30 分钟展示；
 * 妆造结束 = call time + 妆造分钟；收工 = 门店配置值，缺省取场次结束。
 */
export function resolveCallTime(input: CallTimeInput): CallTimeView {
  const defaulted = !input.callTime;
  const callTime = input.callTime ?? addMinutes(input.startAt, -DEFAULT_PREP_MIN);
  const makeupMin = Number(input.makeupMin ?? 0) > 0 ? Number(input.makeupMin) : DEFAULT_PREP_MIN;
  return {
    callTime,
    makeupMin,
    makeupEndAt: addMinutes(callTime, makeupMin),
    showAt: input.startAt,
    releaseAt: input.releaseAt ?? input.endAt,
    defaulted,
  };
}

/**
 * 事件顺序校验：只挡明显不合法的下一步，不做严格链式（门店可更正、可补记）。
 * 返回 null 表示允许，返回字符串为可直接展示的中文原因。
 */
export function validateEvent(current: TaskTimeEvent[], next: TaskTimeEvent): string | null {
  const has = (event: TaskTimeEvent): boolean => current.includes(event);
  if (next === 'ARRIVED') {
    return has('ARRIVED') ? '本场已记录到场' : null;
  }
  if (!has('ARRIVED')) {
    return '请先记录到场，再记录妆造/等戏/开演/收工';
  }
  if (next === 'STANDBY_END' && !hasOpenStandby(current)) {
    return '当前没有进行中的等戏';
  }
  if (next === 'STANDBY_START' && hasOpenStandby(current)) {
    return '已有进行中的等戏，请先结束等戏';
  }
  if (next === 'SHOW_END' && !has('SHOW_START')) {
    return '请先记录开演';
  }
  if (next === 'RELEASED' && has('RELEASED')) {
    return '本场已记录收工';
  }
  return null;
}

/** 以最后一条 STANDBY_START 为界判断是否有未结束的等戏 */
export function hasOpenStandby(events: TaskTimeEvent[]): boolean {
  const lastStart = events.lastIndexOf('STANDBY_START');
  const lastEnd = events.lastIndexOf('STANDBY_END');
  return lastStart > lastEnd;
}

export interface TimeLogLike {
  event: string;
  occurredAt: string;
}

/**
 * 等戏时长（分钟）：累加每段 STANDBY_START → STANDBY_END；
 * 未结束的按 until 截断（展示用，Q-NPC-03 默认不计费）。
 */
export function standbyMinutes(logs: TimeLogLike[], until?: string): number {
  let total = 0;
  let openAt: string | null = null;
  // 入参可能同时是库内本地时间与带 +08:00 的 ISO，比较前统一格式
  const local = (value: string): string => value.replace('T', ' ').slice(0, 19);
  for (const log of logs) {
    if (log.event === 'STANDBY_START') {
      openAt = log.occurredAt;
    } else if (log.event === 'STANDBY_END' && openAt) {
      total += Math.max(0, diffMinutes(openAt, log.occurredAt));
      openAt = null;
    }
  }
  if (openAt && until && local(until) > local(openAt)) {
    total += Math.max(0, diffMinutes(openAt, until));
  }
  return total;
}

export interface SettlementInput {
  feeBase: number;
  feeMakeup: number;
  feeTransport: number;
  /** 等戏参考金额（分）；Q-NPC-03 默认不计费，只展示 */
  feeWait?: number;
  /** 外部传入的合计（用于校验；缺省时合计 = 计入项之和） */
  declaredTotal?: number;
}

export interface SettlementLine {
  key: 'BASE' | 'MAKEUP' | 'WAIT' | 'TRANSPORT';
  label: string;
  amount: number;
  counted: boolean;
  note?: string;
}

export interface SettlementView {
  lines: SettlementLine[];
  /** 计入合计的明细之和（场费 + 妆造 + 交通） */
  detailSum: number;
  total: number;
  waitReference: number;
  /** 合计校验：合计必须等于计入项之和；不一致时前端不渲染金额 */
  consistent: boolean;
}

/**
 * 按场结算口径（NPC-06 / 4.8）：
 * 场费 + 妆造 + 交通计入合计；等戏按 Q-NPC-03 只展示不计费（门店确认后才可能结算）。
 * 所有金额均为整数分，负数按 0 处理，避免门店误配导致负数账单。
 */
export function settlementOf(input: SettlementInput): SettlementView {
  const toAmount = (value: number | undefined): number => {
    const amount = Number(value ?? 0);
    return Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  };
  const feeBase = toAmount(input.feeBase);
  const feeMakeup = toAmount(input.feeMakeup);
  const feeTransport = toAmount(input.feeTransport);
  const feeWait = toAmount(input.feeWait);

  const lines: SettlementLine[] = [
    { key: 'BASE', label: '场费', amount: feeBase, counted: true },
    { key: 'MAKEUP', label: '妆造', amount: feeMakeup, counted: true },
    { key: 'WAIT', label: '等戏', amount: feeWait, counted: false, note: '默认不计费，仅展示' },
    { key: 'TRANSPORT', label: '交通', amount: feeTransport, counted: true },
  ];
  const detailSum = feeBase + feeMakeup + feeTransport;
  const total = input.declaredTotal === undefined ? detailSum : toAmount(input.declaredTotal);
  return {
    lines,
    detailSum,
    total,
    waitReference: feeWait,
    consistent: total === detailSum,
  };
}

/** 等戏参考金额：费率（分/小时）× 分钟数，四舍五入到分；门店未配置费率时为 0 */
export function waitReferenceFee(standbyRate: number, minutes: number): number {
  const rate = Number(standbyRate ?? 0);
  if (!Number.isFinite(rate) || rate <= 0 || minutes <= 0) {
    return 0;
  }
  return Math.round((rate * minutes) / 60);
}

/** 换班截止时刻：call time - 2h */
export function swapCutoffAt(callTime: string): string {
  return addMinutes(callTime, -SWAP_CUTOFF_MIN);
}

/** 门店审批前的换班状态机：仅这两种可审批 */
export const SHIFT_APPROVABLE_STATUS = ['PENDING', 'TARGET_ACCEPTED'] as const;

export const SHIFT_STATUS_LABEL: Record<string, string> = {
  PENDING: '待替班人确认',
  TARGET_ACCEPTED: '待店长审批',
  APPROVED: '已通过',
  REJECTED: '已驳回',
  EXPIRED: '已过期',
  CANCELLED: '已撤销',
};

export const SHIFT_REASON_LABEL: Record<string, string> = {
  TEMPORARY: '临时有事',
  SICK: '身体不适',
  TRANSPORT: '交通原因',
  OTHER: '其他',
};
