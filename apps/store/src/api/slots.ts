import { http } from './http';
import type { Room, Slot, SlotDetail } from '@/types/domain';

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
};

export type { Room };
