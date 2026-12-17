import { addMinutes } from '../../common/utils/datetime';

/**
 * B2.7-1 加购口径（纯函数，便于单测）：
 * - 妆造/基础换装的时间窗固定在开场前 90 分钟（写死，不允许各自发挥）；
 * - 跟拍时间窗 = [开场, 场次结束 + 30 分钟]；
 * - 服装租赁取件当天、次日 12:00 前归还；精修线上交付无服务时间窗；
 * - 建议到场时间 = 开场 −（时长 + 20 分钟缓冲），向下取整到 5 分钟；
 * - 退款规则码按 SKU 类型给默认值，门店可覆盖，但退款执行留 B2.7-2。
 */
export const ADDON_SKU_TYPES = [
  'COSTUME_BASIC',
  'MAKEUP_LIGHT',
  'MAKEUP_FULL',
  'MAKEUP_PRO',
  'PHOTO_SHOOT',
  'PHOTO_RETOUCH',
  'COSTUME_RENTAL',
] as const;
export type AddonSkuType = (typeof ADDON_SKU_TYPES)[number];

export const ADDON_RESOURCE_TYPES = ['MAKEUP_CHAIR', 'PHOTOGRAPHER', 'FITTING_ROOM'] as const;
export type AddonResourceType = (typeof ADDON_RESOURCE_TYPES)[number];

export const REFUND_RULE_CODES = [
  'R_TICKET',
  'R_24H',
  'R_48H',
  'R_AFTER_DELIVERY',
  'R_RENTAL',
  'R_NO_REFUND',
] as const;
export type RefundRuleCode = (typeof REFUND_RULE_CODES)[number];

/** 妆造 / 基础换装的可用时间窗：开场前 90 分钟 */
export const MAKEUP_WINDOW_MINUTES = 90;
/** 跟拍收尾缓冲：场次结束后 30 分钟内完成 */
export const PHOTO_WINDOW_AFTER_MINUTES = 30;
/** 建议到场缓冲：时长 + 20 分钟 */
export const SUGGEST_BUFFER_MINUTES = 20;
/** 建议到场时间取整粒度（分钟） */
export const SUGGEST_ROUND_MINUTES = 5;
/** 妆造窗内每工位可服务轮次（90 ÷ 45）；资源位兜底容量口径 */
export const MAKEUP_TURNS_PER_RESOURCE = 2;
/** 换装间每间每场轮次 */
export const FITTING_TURNS_PER_RESOURCE = 2;
/**
 * B2.7-3 线上预订保留宽限：开场后 30 分钟仍未到店/未确认，按未到店释放容量。
 * 与门店默认 no-show 口径一致；未收款，不生成退款单。
 */
export const RESERVATION_GRACE_MINUTES = 30;

/** 线上预订保留截止时间 = 开场 + 宽限（纯函数，便于单测与改期迁移复用） */
export function reservationExpireAt(slotStartAt: string): string {
  return addMinutes(String(slotStartAt).slice(0, 19), RESERVATION_GRACE_MINUTES);
}

export const SKU_TYPE_LABELS: Record<AddonSkuType, string> = {
  COSTUME_BASIC: '基础换装',
  MAKEUP_LIGHT: '精妆',
  MAKEUP_FULL: '主题全妆',
  MAKEUP_PRO: 'coser 级妆造',
  PHOTO_SHOOT: '跟拍',
  PHOTO_RETOUCH: '精修',
  COSTUME_RENTAL: '服装租赁',
};

export const REFUND_RULE_LABELS: Record<RefundRuleCode, string> = {
  R_TICKET: '随票款退改规则',
  R_24H: '开场前 24 小时免费退，之后不退',
  R_48H: '开场前 48 小时免费退，之后不退',
  R_AFTER_DELIVERY: '交付后不退',
  R_RENTAL: '取件前 24 小时免费退，取件后不退（押金另计）',
  R_NO_REFUND: '已履约，不退',
};

export const RESOURCE_TYPE_LABELS: Record<AddonResourceType, string> = {
  MAKEUP_CHAIR: '化妆位',
  PHOTOGRAPHER: '摄影位',
  FITTING_ROOM: '换装间',
};

/** 默认退款规则：与规格 §3.2 的表格一致 */
const DEFAULT_REFUND_RULE: Record<AddonSkuType, RefundRuleCode> = {
  COSTUME_BASIC: 'R_TICKET',
  MAKEUP_LIGHT: 'R_24H',
  MAKEUP_FULL: 'R_24H',
  MAKEUP_PRO: 'R_48H',
  PHOTO_SHOOT: 'R_48H',
  PHOTO_RETOUCH: 'R_AFTER_DELIVERY',
  COSTUME_RENTAL: 'R_RENTAL',
};

/** 默认资源类型：精修与服装租赁不占资源位（租赁按件数走每场容量） */
const DEFAULT_RESOURCE_TYPE: Record<AddonSkuType, AddonResourceType | null> = {
  COSTUME_BASIC: 'FITTING_ROOM',
  MAKEUP_LIGHT: 'MAKEUP_CHAIR',
  MAKEUP_FULL: 'MAKEUP_CHAIR',
  MAKEUP_PRO: 'MAKEUP_CHAIR',
  PHOTO_SHOOT: 'PHOTOGRAPHER',
  PHOTO_RETOUCH: null,
  COSTUME_RENTAL: null,
};

export function defaultRefundRule(type: AddonSkuType): RefundRuleCode {
  return DEFAULT_REFUND_RULE[type];
}

export function defaultResourceType(type: AddonSkuType): AddonResourceType | null {
  return DEFAULT_RESOURCE_TYPE[type];
}

/** 妆造类（含基础换装）走「开场前完成」的时间算法 */
export function isBeforeShowType(type: AddonSkuType): boolean {
  return (
    type === 'COSTUME_BASIC' ||
    type === 'MAKEUP_LIGHT' ||
    type === 'MAKEUP_FULL' ||
    type === 'MAKEUP_PRO'
  );
}

export function isMakeupType(type: AddonSkuType): boolean {
  return type === 'MAKEUP_LIGHT' || type === 'MAKEUP_FULL' || type === 'MAKEUP_PRO';
}

/** 本地时间向下取整到 5 分钟 */
export function roundDownToFive(local: string): string {
  const text = local.slice(0, 19);
  const minute = Number(text.slice(14, 16));
  const rounded = minute - (minute % SUGGEST_ROUND_MINUTES);
  return `${text.slice(0, 14)}${String(rounded).padStart(2, '0')}:00`;
}

export interface ServiceWindowInput {
  skuType: AddonSkuType;
  durationMin: number;
  slotStartAt: string;
  slotEndAt: string;
}

export interface ServiceWindowPlan {
  ok: boolean;
  /** 阻塞原因（ok=false 时给玩家/前台看） */
  message?: string;
  serviceStartAt: string | null;
  serviceEndAt: string | null;
  /** 建议到场时间：仅妆造/基础换装给出 */
  suggestArriveAt: string | null;
}

/**
 * 折算服务时间窗：
 * - 妆造/基础换装：[开场 − 时长, 开场]，时长超过 90 分钟直接拒绝（不静默接受）；
 * - 跟拍：[开场, 开场 + 时长]，不得超过「场次结束 + 30 分钟」；
 * - 服装租赁：取件 = 开场当天开场时间，归还 = 次日 12:00；
 * - 精修：无服务时间窗（线上交付）。
 */
export function planServiceWindow(input: ServiceWindowInput): ServiceWindowPlan {
  const { skuType, durationMin, slotStartAt, slotEndAt } = input;
  const startAt = slotStartAt.slice(0, 19);
  const endAt = slotEndAt.slice(0, 19);

  if (isBeforeShowType(skuType)) {
    if (durationMin > MAKEUP_WINDOW_MINUTES) {
      return {
        ok: false,
        message: '该场妆造时间不足，建议选更短的妆造或到店咨询',
        serviceStartAt: null,
        serviceEndAt: null,
        suggestArriveAt: null,
      };
    }
    const serviceEndAt = startAt;
    const serviceStartAt = addMinutes(startAt, -durationMin);
    const suggestArriveAt = roundDownToFive(
      addMinutes(startAt, -(durationMin + SUGGEST_BUFFER_MINUTES)),
    );
    if (suggestArriveAt < addMinutes(startAt, -MAKEUP_WINDOW_MINUTES)) {
      return {
        ok: false,
        message: '该场妆造时间不足，建议选更短的妆造或到店咨询',
        serviceStartAt: null,
        serviceEndAt: null,
        suggestArriveAt: null,
      };
    }
    return { ok: true, serviceStartAt, serviceEndAt, suggestArriveAt };
  }

  if (skuType === 'PHOTO_SHOOT') {
    const serviceStartAt = startAt;
    const serviceEndAt = addMinutes(startAt, durationMin);
    const limit = addMinutes(endAt, PHOTO_WINDOW_AFTER_MINUTES);
    if (serviceEndAt > limit) {
      return {
        ok: false,
        message: '本场跟拍时间不足，建议选更短的跟拍或到店咨询',
        serviceStartAt: null,
        serviceEndAt: null,
        suggestArriveAt: null,
      };
    }
    return { ok: true, serviceStartAt, serviceEndAt, suggestArriveAt: null };
  }

  if (skuType === 'COSTUME_RENTAL') {
    const serviceStartAt = startAt;
    const serviceEndAt = `${addMinutes(startAt, 24 * 60).slice(0, 10)} 12:00:00`;
    return { ok: true, serviceStartAt, serviceEndAt, suggestArriveAt: null };
  }

  // PHOTO_RETOUCH：线上交付，不占场次时间
  return { ok: true, serviceStartAt: null, serviceEndAt: null, suggestArriveAt: null };
}

/**
 * 资源位兜底容量（每场）：
 * - MAKEUP_CHAIR：Σ工位 × 2（90 分钟妆造窗 ÷ 45 分钟一档）；
 * - FITTING_ROOM：Σ换装间 × 2；
 * - PHOTOGRAPHER：Σ机位 × floor((场次时长 + 30) / 30)，至少 1 轮。
 */
export function resourceCapacityFor(input: {
  resourceType: AddonResourceType;
  totalCapacity: number;
  slotDurationMin: number;
}): number {
  const units = Math.max(0, Math.floor(input.totalCapacity));
  if (!units) {
    return 0;
  }
  if (input.resourceType === 'PHOTOGRAPHER') {
    const turns = Math.max(
      1,
      Math.floor((input.slotDurationMin + PHOTO_WINDOW_AFTER_MINUTES) / 30),
    );
    return units * turns;
  }
  if (input.resourceType === 'FITTING_ROOM') {
    return units * FITTING_TURNS_PER_RESOURCE;
  }
  return units * MAKEUP_TURNS_PER_RESOURCE;
}

/** 门店配置期参考轮次（用于「同资源类型容量之和 ≤ 资源上限」校验） */
export function referenceResourceCapacity(
  resourceType: AddonResourceType,
  totalCapacity: number,
): number {
  return resourceCapacityFor({ resourceType, totalCapacity, slotDurationMin: 120 });
}
