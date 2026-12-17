import { addMinutes, nowLocal, toIso } from '../../common/utils/datetime';

/** 选角意愿：开场前 4 小时为最后可改时点（Q-09 拍板） */
export const INTENT_EDIT_WINDOW_MINUTES = 240;

/** 一单最多登记 3 个意愿角色 */
export const INTENT_MAX_CHARACTERS = 3;

/** 只有未开场且未关闭的订单允许登记/修改意愿 */
export const INTENT_ALLOWED_ORDER_STATUS = ['PENDING_PAY', 'PENDING_GROUP', 'CONFIRMED'] as const;

export type IntentEditState = {
  editable: boolean;
  /** 不可编辑时的原因文案（可直接下发玩家端，禁用必须给原因） */
  reason: string | null;
  /** 最后可改时间（ISO 8601，+08:00） */
  deadline: string | null;
};

/** 适配标签以 `|` 分隔，空值不占位，最多 5 条 */
export function splitFitTags(raw: string | null | undefined): string[] {
  return String(raw ?? '')
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 5);
}

export function joinFitTags(tags: Array<string | null | undefined> | undefined): string {
  return [...new Set((tags ?? []).map((item) => String(item ?? '').trim()).filter(Boolean))]
    .slice(0, 5)
    .join('|');
}

/** 意愿角色 ID：1-3 个、去重、必须为正整数 */
export function normalizeCharacterIds(raw: unknown): { ids: number[]; error?: string } {
  if (!Array.isArray(raw)) {
    return { ids: [], error: '请选择 1-3 个角色' };
  }
  const ids: number[] = [];
  for (const item of raw) {
    const id = Number(item);
    if (!Number.isInteger(id) || id <= 0) {
      return { ids: [], error: '角色参数不合法' };
    }
    if (!ids.includes(id)) {
      ids.push(id);
    }
  }
  if (!ids.length || ids.length > INTENT_MAX_CHARACTERS) {
    return { ids: [], error: `请选择 1-${INTENT_MAX_CHARACTERS} 个角色` };
  }
  return { ids };
}

/**
 * 意愿可编辑性：订单未关闭 + 距开场仍大于 4 小时 + 未用掉唯一一次修改。
 * 首次登记不受 editNo 影响（editNo=0 表示尚未登记）。
 *
 * 二期修复的死角：门店释放角色不消耗玩家的修改次数，且释放后必须允许重新登记，
 * 否则会出现「角色没了、`editNo>=2` 又不能再选」的死局。
 * 因此 `releasedSinceSubmit=true`（释放发生在最后一次提交之后）时，即使 `editNo>=2`
 * 也放行，且调用方不得再增加 `editNo`（见 CharactersService.saveOrderIntents）。
 */
export function intentEditState(params: {
  slotStartAt: string | null | undefined;
  orderStatus: string;
  editNo: number;
  now?: string;
  /** 门店释放是否发生在最后一次意愿提交之后（重新登记不消耗修改次数） */
  releasedSinceSubmit?: boolean;
}): IntentEditState {
  const startAt = params.slotStartAt ? String(params.slotStartAt).slice(0, 19) : '';
  const deadlineLocal = startAt ? addMinutes(startAt, -INTENT_EDIT_WINDOW_MINUTES) : '';
  const deadline = deadlineLocal ? toIso(deadlineLocal) : null;
  const current = params.now ?? nowLocal();

  if (!(INTENT_ALLOWED_ORDER_STATUS as readonly string[]).includes(params.orderStatus)) {
    return { editable: false, reason: '订单已结束或已取消，无法登记角色意愿', deadline };
  }
  if (!deadlineLocal) {
    return { editable: false, reason: '场次时间缺失，暂时无法登记', deadline };
  }
  if (current >= deadlineLocal) {
    return { editable: false, reason: '已过开场前 4 小时，意愿不可再修改', deadline };
  }
  if (params.editNo >= 2 && !params.releasedSinceSubmit) {
    return { editable: false, reason: '每单仅可修改一次意愿，已使用', deadline };
  }
  return { editable: true, reason: null, deadline };
}

/**
 * 提交后应写入的 `edit_no`：
 * - 首次登记 → 1；
 * - 门店释放后的重新登记 → 保持当前值（释放责任不在玩家，不消耗修改次数）；
 * - 玩家主动修改 → +1（先用掉唯一一次修改）。
 */
export function nextEditNo(params: {
  currentEditNo: number;
  releasedSinceSubmit?: boolean;
}): number {
  if (params.currentEditNo === 0) {
    return 1;
  }
  return params.releasedSinceSubmit ? params.currentEditNo : params.currentEditNo + 1;
}
