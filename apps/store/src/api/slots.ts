import { http } from './http';
import type { Room, Slot, SlotDetail } from '@/types/domain';

/** 本场选角工作台（B2.6 二期） */
export interface CastingBoardCast {
  castId: string;
  orderId: string;
  orderNo: string;
  playerName: string;
  characterId: string;
  characterName: string;
  changeRequested: boolean;
  changeRejected?: boolean;
  changeReason: string;
  changeRejectReason?: string;
  /** INTENT / MANUAL / ONSITE / AUTO */
  source: string;
  autoBatch: string | null;
  assignedAt: string | null;
}

export interface CastingBoardCharacter {
  id: string;
  name: string;
  archetype: string;
  difficulty: number;
  portraitUrl?: string | null;
  cast: CastingBoardCast | null;
}

export interface CastingBoardOrder {
  orderId: string;
  orderNo: string;
  playerName: string;
  orderStatus: string;
  seats: number;
  intents: Array<{ characterId: string; name: string; archetype: string; rank: number }>;
  cast: CastingBoardCast | null;
  stateText: string;
  payStatus: 'UNPAID' | 'PARTIAL' | 'PAID';
  paidAmount: number | null;
  totalAmount: number | null;
  rejected: boolean;
  rejectReason: string;
}

export interface CastingAutoAssignResult {
  autoBatchId: string | null;
  overrideReject: boolean;
  assigned: Array<{
    orderId: string;
    orderNo: string;
    playerName: string;
    characterId: string;
    characterName: string;
    rank: number;
  }>;
  conflicts: Array<{
    orderId: string;
    orderNo: string;
    playerName: string;
    characterId: string;
    characterName: string;
    rank: number;
    reason: string;
  }>;
  /** 门店已拒绝的单：默认跳过，需 overrideReject 二次确认才覆盖 */
  skippedRejected: Array<{
    orderId: string;
    orderNo: string;
    playerName: string;
    characterId: string;
    characterName: string;
    rank: number;
    reason: string;
  }>;
  stats: { assignedCount: number; conflictCount: number; skippedRejectedCount: number };
}

export interface CastingUndoResult {
  autoBatchId: string;
  undone: Array<{ orderId: string; characterId: string; characterName: string }>;
  stats: { undoneCount: number };
}

export interface CastingBoard {
  slot: {
    id: string;
    shopId: string;
    themeId: string;
    themeName: string;
    roomName: string;
    startAt: string | null;
    status: string;
    soldSeats: number;
    maxPlayers: number;
  };
  window: { operable: boolean; blockedReason: string | null; changeDeadline: string | null };
  autoBatchId: string | null;
  stats: {
    characterCount: number;
    assignedCount: number;
    orderCount: number;
    pendingOrderCount: number;
    unmatchedOrderCount: number;
  };
  characters: CastingBoardCharacter[];
  orders: CastingBoardOrder[];
}

export interface SlotListResult {
  list: Slot[];
  rooms: Array<{ id: string; name: string }>;
  from: string;
  to: string;
}

export interface SlotConflictResult {
  roomConflicts: Array<{
    id: string;
    startAt: string;
    endAt: string;
    bufferEndAt: string;
    status: string;
  }>;
  staffConflicts: Array<Record<string, unknown>>;
  checklist: { status: string };
  roleCoverage: Array<{ roleType: string; required: number; confirmed: number; gap: number }>;
}

export interface CreateSlotPayload {
  shopId: string;
  themeId: string;
  roomId: string;
  startAt: string;
  saleMode: string;
  packagePrice: number;
  seatPrice: number;
  depositType?: string;
  depositValue?: number;
  bufferMin?: number;
  minPlayers?: number;
  maxPlayers?: number;
  groupDeadline?: string;
  note?: string;
}

export const slotsApi = {
  list: (
    shopId: string,
    params: { from?: string; to?: string; themeId?: string; status?: string },
  ): Promise<SlotListResult> => http.get<SlotListResult>(`/shops/${shopId}/slots`, params),
  detail: (slotId: string): Promise<SlotDetail> => http.get<SlotDetail>(`/slots/${slotId}`),
  conflicts: (slotId: string): Promise<SlotConflictResult> =>
    http.get<SlotConflictResult>(`/slots/${slotId}/conflicts`),
  create: (payload: CreateSlotPayload): Promise<SlotDetail> =>
    http.post<SlotDetail>('/slots', payload),
  publish: (slotId: string): Promise<SlotDetail> => http.post<SlotDetail>(`/slots/${slotId}/publish`),
  cancel: (slotId: string, reason?: string): Promise<SlotDetail> =>
    http.post<SlotDetail>(`/slots/${slotId}/cancel`, { reason }),
  start: (slotId: string): Promise<SlotDetail> => http.post<SlotDetail>(`/slots/${slotId}/start`),
  complete: (slotId: string): Promise<SlotDetail> =>
    http.post<SlotDetail>(`/slots/${slotId}/complete`),
  assign: (
    slotId: string,
    payload: {
      roleType: string;
      staffId: string;
      characterName?: string;
      difficulty?: string;
      feeType?: string;
      feeAmount?: number;
    },
  ): Promise<{ taskId: string; status: string }> =>
    http.post<{ taskId: string; status: string }>(`/slots/${slotId}/assign`, payload),
  forceConfirm: (slotId: string, reason: string): Promise<SlotDetail> =>
    http.post<SlotDetail>(`/slots/${slotId}/force-confirm`, { reason }),
  dissolve: (slotId: string, reason?: string): Promise<SlotDetail> =>
    http.post<SlotDetail>(`/slots/${slotId}/dissolve`, { reason }),

  // ---------- B2.6 二期：选角工作台（分配 / 改派 / 释放） ----------
  castingBoard: (slotId: string): Promise<CastingBoard> =>
    http.get<CastingBoard>(`/store/slots/${slotId}/casting`),
  castingAssign: (
    slotId: string,
    payload: { characterId: string; orderId: string },
  ): Promise<CastingBoard> => http.post<CastingBoard>(`/store/slots/${slotId}/casting/assign`, payload),
  castingRelease: (
    slotId: string,
    payload: { orderId: string; reason: string },
  ): Promise<CastingBoard> => http.post<CastingBoard>(`/store/slots/${slotId}/casting/release`, payload),
  /** 拒绝并说明：原因 ≥5 字，玩家端显示「未匹配 + 原因」 */
  castingReject: (
    slotId: string,
    payload: { orderId: string; reason: string },
  ): Promise<CastingBoard> => http.post<CastingBoard>(`/store/slots/${slotId}/casting/reject`, payload),
  /** 处理玩家更换申请：同意（释放旧角色，玩家可重新登记或门店改派） */
  castingApproveChange: (
    slotId: string,
    payload: { orderId: string; reason?: string },
  ): Promise<CastingBoard> =>
    http.post<CastingBoard>(`/store/slots/${slotId}/casting/change-request/approve`, payload),
  /** 处理玩家更换申请：拒绝（保留角色，原因 ≥5 字且玩家可见） */
  castingRejectChange: (
    slotId: string,
    payload: { orderId: string; reason: string },
  ): Promise<CastingBoard> =>
    http.post<CastingBoard>(`/store/slots/${slotId}/casting/change-request/reject`, payload),
  /** 一键按第一意愿分配；overrideReject=true 表示店长二次确认覆盖已拒绝的单 */
  castingAutoAssign: (
    slotId: string,
    payload: { overrideReject?: boolean } = {},
  ): Promise<CastingAutoAssignResult> =>
    http.post<CastingAutoAssignResult>(`/store/slots/${slotId}/casting/auto-assign`, payload),
  /** 撤销一键分配：只撤 source=AUTO 的批次，人工分配不受影响 */
  castingUndoAutoAssign: (
    slotId: string,
    payload: { autoBatchId?: string } = {},
  ): Promise<CastingUndoResult> =>
    http.post<CastingUndoResult>(`/store/slots/${slotId}/casting/auto-assign/undo`, payload),
};

export type { Room };
