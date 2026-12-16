import { addMinutes, nowLocal, toIso } from '../../common/utils/datetime';
import { INTENT_ALLOWED_ORDER_STATUS } from '../characters/character-intent.util';

/** 玩家申请更换角色的最后时点：开场前 4 小时（与意愿窗口同一硬边界） */
export const CAST_CHANGE_WINDOW_MINUTES = 240;

/** 门店释放原因至少 2 个字，玩家端会原样看到 */
export const RELEASE_REASON_MIN_LENGTH = 2;

/** 玩家端 5 态（B-01 采用 C：门店分配即生效，玩家只保留 1 次申请更换） */
export type PlayerCastState =
  | 'NOT_REGISTERED'
  | 'REGISTERED'
  | 'ASSIGNED'
  | 'CHANGED'
  | 'RELEASED';

export const PLAYER_CAST_STATE_TEXT: Record<PlayerCastState, string> = {
  NOT_REGISTERED: '未登记',
  REGISTERED: '已登记',
  ASSIGNED: '已分配',
  CHANGED: '已更换',
  RELEASED: '已释放',
};

export interface CastRowLite {
  id: number;
  characterId: number;
  status: string;
  activeFlag: number | null;
  changeRequested: number;
  changeReason: string;
  /** 门店拒绝更换申请的原因；非空表示已处理且角色仍保留 */
  changeRejectReason?: string;
  releaseCause: string;
  releaseReason: string;
  assignedAt: string;
  releasedAt: string | null;
  /** 拒绝原因（status=REJECTED 时有值），玩家端「未匹配」可见 */
  rejectReason?: string;
  rejectedAt?: string | null;
}

export interface PlayerCastResolution {
  state: PlayerCastState;
  stateText: string;
  /** 状态补充说明，玩家端直接展示（释放原因 / 更换申请进度） */
  hint: string;
  activeCastId: number | null;
  activeCharacterId: number | null;
  /** 玩家是否已用掉唯一一次「申请更换」 */
  changeUsed: boolean;
  /** 当前分配是否已提交更换申请（角色仍保留，不悬空） */
  changeRequested: boolean;
  /** 门店拒绝且未分配：5 态之外的结果标签「未匹配」（D4：不改状态机命名） */
  unmatched: boolean;
  unmatchedReason: string;
}

/**
 * 门店释放是否发生在最后一次意愿提交之后。
 * 用于修复一期 `intentEditState()` 的死角：释放后必须允许重新登记，且不消耗修改次数。
 * 已有 active 分配时不算（此时玩家不需要重新登记）。
 */
export function releasedSinceLastSubmit(
  casts: CastRowLite[],
  lastIntentAt?: string | null,
): boolean {
  if (casts.some((row) => row.activeFlag === 1)) {
    return false;
  }
  const latestReleased = latestReleasedRow(casts);
  if (!latestReleased) {
    return false;
  }
  // 时间为秒级精度：用严格大于，避免「释放后同一秒内重新登记」被误判成仍是已释放
  return !lastIntentAt || String(latestReleased.releasedAt ?? '') > String(lastIntentAt);
}

function latestReleasedRow(casts: CastRowLite[]): CastRowLite | null {
  return (
    [...casts]
      .filter((row) => row.status === 'RELEASED' && row.releasedAt)
      // release_at 为秒级精度，同一秒内多次释放按 id 兜底取最新
      .sort(
        (a, b) =>
          String(b.releasedAt).localeCompare(String(a.releasedAt)) || Number(b.id) - Number(a.id),
      )[0] ?? null
  );
}

/**
 * 订单维度角色状态：优先级为「当前分配 > 最新释放 > 已登记（含未匹配）> 未登记」。
 * - 有 active 分配：曾因玩家申请更换而释放过 → 已更换；否则 → 已分配
 * - 无 active 分配且最新一条是释放、且释放后玩家没再登记 → 已释放
 * - 门店拒绝且拒绝晚于最后一次登记 → 仍属「已登记」，额外打「未匹配」结果标签与原因
 * - 有意愿未分配 → 已登记
 * 全程不改订单主状态，不涉及座位与库存。
 */
export function resolvePlayerCastState(input: {
  intents: number;
  casts: CastRowLite[];
  /** 最后一次意愿提交时间（本地时间字符串） */
  lastIntentAt?: string | null;
}): PlayerCastResolution {
  const active = input.casts.find((row) => row.activeFlag === 1) ?? null;
  const latestReleased = latestReleasedRow(input.casts);
  const changeUsed = input.casts.some((row) => row.changeRequested === 1);

  if (active) {
    const changedByRequest = latestReleased?.releaseCause === 'CHANGE';
    const changeRejected = String(active.changeRejectReason ?? '').trim();
    const changeRequested = active.changeRequested === 1 && !changeRejected;
    const state: PlayerCastState = changedByRequest ? 'CHANGED' : 'ASSIGNED';
    return {
      state,
      stateText: PLAYER_CAST_STATE_TEXT[state],
      hint: changeRequested
        ? '已申请更换，门店处理前仍保留当前角色'
        : changeRejected
          ? `更换申请未通过：${changeRejected}`
          : changedByRequest
            ? '已按你的申请更换角色'
            : '',
      activeCastId: active.id,
      activeCharacterId: active.characterId,
      changeUsed,
      changeRequested,
      unmatched: false,
      unmatchedReason: '',
    };
  }

  if (releasedSinceLastSubmit(input.casts, input.lastIntentAt)) {
    return {
      state: 'RELEASED',
      stateText: PLAYER_CAST_STATE_TEXT.RELEASED,
      hint: latestReleased?.releaseReason || '门店已释放该角色，可重新登记意愿',
      activeCastId: null,
      activeCharacterId: null,
      changeUsed,
      changeRequested: false,
      unmatched: false,
      unmatchedReason: '',
    };
  }

  const rejection = latestRejectionAfterSubmit(input.casts, input.lastIntentAt);
  const state: PlayerCastState = input.intents > 0 ? 'REGISTERED' : 'NOT_REGISTERED';
  return {
    state,
    stateText: PLAYER_CAST_STATE_TEXT[state],
    hint: rejection
      ? `未匹配：${rejection.rejectReason || '门店本场未匹配到合适角色'}`
      : state === 'REGISTERED'
        ? '门店还未处理，处理后会在这里显示结果'
        : '还没有登记角色意愿',
    activeCastId: null,
    activeCharacterId: null,
    changeUsed,
    changeRequested: false,
    unmatched: Boolean(rejection),
    unmatchedReason: rejection?.rejectReason ?? '',
  };
}

/** 最新一条「拒绝且晚于最后一次登记」的记录；重新登记后不再算未匹配 */
export function latestRejectionAfterSubmit(
  casts: CastRowLite[],
  lastIntentAt?: string | null,
): CastRowLite | null {
  const latest = [...casts]
    .filter((row) => row.status === 'REJECTED')
    .sort((a, b) => Number(b.id) - Number(a.id))[0];
  if (!latest) {
    return null;
  }
  return rejectedAfterLastIntent(latest.rejectedAt, lastIntentAt) ? latest : null;
}

/**
 * 拒绝是否发生在最后一次意愿登记之后（毫秒精度，严格大于）。
 * 用于：玩家端「未匹配」判定；门店一键分配时排除已被拒绝的单（避免静默重分配）。
 */
export function rejectedAfterLastIntent(
  rejectedAt: string | null | undefined,
  lastIntentAt: string | null | undefined,
): boolean {
  if (!rejectedAt) {
    return false;
  }
  if (!lastIntentAt) {
    return true;
  }
  return String(rejectedAt) > String(lastIntentAt);
}

export interface CastChangeState {
  editable: boolean;
  reason: string | null;
  /** 最后可申请时间（ISO 8601，+08:00） */
  deadline: string | null;
}

/**
 * 玩家「申请更换」的可用性：订单未关闭 + 距开场大于 4 小时 + 本单未用过更换机会。
 * 边界值（正好 4 小时）按不可改处理。
 */
export function castChangeState(params: {
  slotStartAt: string | null | undefined;
  orderStatus: string;
  changeUsed: boolean;
  hasActiveCast: boolean;
  now?: string;
}): CastChangeState {
  const startAt = params.slotStartAt ? String(params.slotStartAt).slice(0, 19) : '';
  const deadlineLocal = startAt ? addMinutes(startAt, -CAST_CHANGE_WINDOW_MINUTES) : '';
  const deadline = deadlineLocal ? toIso(deadlineLocal) : null;
  const current = params.now ?? nowLocal();

  if (!params.hasActiveCast) {
    return { editable: false, reason: '当前订单还没有分配角色，无需申请更换', deadline };
  }
  if (!(INTENT_ALLOWED_ORDER_STATUS as readonly string[]).includes(params.orderStatus)) {
    return { editable: false, reason: '订单已结束或已取消，无法申请更换', deadline };
  }
  if (!deadlineLocal) {
    return { editable: false, reason: '场次时间缺失，暂时无法申请更换', deadline };
  }
  if (current >= deadlineLocal) {
    return {
      editable: false,
      reason: '已进入开场准备，角色不可再改，可到店与主持沟通',
      deadline,
    };
  }
  if (params.changeUsed) {
    return { editable: false, reason: '每单仅可申请更换一次，已使用', deadline };
  }
  return { editable: true, reason: null, deadline };
}

/** 释放原因校验：非空且 ≥2 字，玩家端可见 */
export function normalizeReleaseReason(raw: unknown): { reason: string; error?: string } {
  const reason = String(raw ?? '').trim();
  if (reason.length < RELEASE_REASON_MIN_LENGTH) {
    return { reason: '', error: `请填写释放原因（至少 ${RELEASE_REASON_MIN_LENGTH} 个字），玩家会看到` };
  }
  return { reason: reason.slice(0, 100) };
}

/** 拒绝原因至少 5 个字：玩家端「未匹配」时会原样看到，必须写清楚 */
export const REJECT_REASON_MIN_LENGTH = 5;

export function normalizeRejectReason(raw: unknown): { reason: string; error?: string } {
  const reason = String(raw ?? '').trim();
  if (reason.length < REJECT_REASON_MIN_LENGTH) {
    return {
      reason: '',
      error: `请填写拒绝原因（至少 ${REJECT_REASON_MIN_LENGTH} 个字），玩家会看到「未匹配」及原因`,
    };
  }
  return { reason: reason.slice(0, 100) };
}
