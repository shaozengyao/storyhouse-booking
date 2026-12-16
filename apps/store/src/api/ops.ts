import { http } from './http';
import type {
  AttributionMatrix,
  AttributionOrdersResult,
  AttributionResult,
  ChecklistDetail,
  MultiShopOverview,
  ShareFunnelResult,
  SlotReminderLog,
  SlotReminderState,
  TaskItem,
} from '@/types/domain';
import type {
  ComplianceRecord,
  ComplianceResult,
  DailyOffer,
  MaterialDraftResult,
  MaterialReviewResult,
} from '@storyhouse/types';

export interface TaskListResult {
  list: TaskItem[];
  summary: { pending: number; confirmed: number; declined: number; held?: number };
}

export const tasksApi = {
  list: (params: Record<string, unknown>): Promise<TaskListResult> =>
    http.get<TaskListResult>('/tasks', params),
  accept: (taskId: string): Promise<{ taskId: string; status: string }> =>
    http.post(`/tasks/${taskId}/accept`),
  decline: (taskId: string, reason: string): Promise<{ taskId: string; status: string }> =>
    http.post(`/tasks/${taskId}/decline`, { reason }),
  checkin: (taskId: string): Promise<{ taskId: string; status: string }> =>
    http.post(`/tasks/${taskId}/checkin`),
  /** PS-08 冲突挂起：店长确认接单 */
  confirmHold: (taskId: string): Promise<{ taskId: string; status: string; staffId: string }> =>
    http.post(`/tasks/${taskId}/hold/confirm`),
  /** PS-08 冲突挂起：店长改派他人 */
  reassignHold: (taskId: string): Promise<{ taskId: string; status: string; replacementTaskId: string }> =>
    http.post(`/tasks/${taskId}/hold/reassign`),
};

/** 门店端员工打卡码（AC-13） */
export interface StaffAttendanceCode {
  shopId: string;
  shopName: string;
  date: string;
  code: string;
  scene: string;
  expiresAt: string;
  /** 员工绑定邀请码（6 位，30 分钟轮换） */
  inviteCode?: string;
  inviteExpiresAt?: string;
}

export const staffCodeApi = {
  attendanceCode: (shopId: string): Promise<StaffAttendanceCode> =>
    http.get<StaffAttendanceCode>('/store/staff/attendance-code', { shopId }),
};

export const checklistsApi = {
  get: (slotId: string, type = 'OPEN'): Promise<ChecklistDetail> =>
    http.get<ChecklistDetail>(`/checklists/${slotId}`, { type }),
  save: (
    slotId: string,
    type: string,
    items: Array<{ itemKey: string; checked: boolean; note?: string; photoUrl?: string }>,
  ): Promise<ChecklistDetail> => http.post<ChecklistDetail>(`/checklists/${slotId}/save`, { type, items }),
  complete: (slotId: string, type: string): Promise<ChecklistDetail> =>
    http.post<ChecklistDetail>(`/checklists/${slotId}/complete`, { type }),
};

export const reportsApi = {
  overview: (shopId: string, date?: string) =>
    http.get('/reports/overview', { shopId, date }),
  occupancy: (shopId: string, from?: string, to?: string) =>
    http.get('/reports/occupancy', { shopId, from, to }),
  groups: (shopId: string, from?: string, to?: string) =>
    http.get('/reports/groups', { shopId, from, to }),
  themes: (shopId: string, from?: string, to?: string) =>
    http.get('/reports/themes', { shopId, from, to }),
  channels: (shopId: string, from?: string, to?: string) =>
    http.get('/reports/channels', { shopId, from, to }),
  attribution: (
    shopId: string,
    groupBy: 'material' | 'channel' | 'card',
    from?: string,
    to?: string,
  ): Promise<AttributionResult> =>
    http.get<AttributionResult>('/reports/attribution', { shopId, groupBy, from, to }),
  /** B2.5 分享漏斗：分享 → 访问 → 下单 → 支付 */
  shareFunnel: (shopId: string, from?: string, to?: string): Promise<ShareFunnelResult> =>
    http.get<ShareFunnelResult>('/reports/share-funnel', { shopId, from, to }),
  attributionMatrix: (
    shopId: string,
    groupBy: 'material' | 'channel' | 'card',
    from?: string,
    to?: string,
  ): Promise<AttributionMatrix> =>
    http.get<AttributionMatrix>('/reports/attribution/matrix', { shopId, groupBy, from, to }),
  attributionOrders: (
    shopId: string,
    params: {
      groupBy: 'material' | 'channel' | 'card';
      rowKey: string;
      colKey: string;
      from?: string;
      to?: string;
      page?: number;
      pageSize?: number;
    },
  ): Promise<AttributionOrdersResult> =>
    http.get<AttributionOrdersResult>('/reports/attribution/orders', { shopId, ...params }),
  /** B1-3 聚合导出（format=csv），返回带鉴权的完整 URL */
  attributionCsvUrl: (
    shopId: string,
    params: { groupBy: string; from?: string; to?: string },
  ): string => {
    const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');
    const query = new URLSearchParams({ shopId, ...params });
    return `${base}/reports/attribution/csv?${query.toString()}`;
  },
};

/** B1-1 多店只读总览 */
export const overviewApi = {
  shops: (date?: string): Promise<MultiShopOverview> =>
    http.get<MultiShopOverview>('/store/overview/shops', { date }),
};

/** B1-2 拼场提醒回执（PS-10） */
export const remindersApi = {
  slotStates: (
    shopId: string,
    slotIds: string[],
  ): Promise<Record<string, SlotReminderState>> =>
    http.get<Record<string, SlotReminderState>>('/store/notifications/slots', {
      shopId,
      slotIds: slotIds.join(','),
    }),
  remind: (slotId: string): Promise<{ sent: number; diff: number; sceneCode: string }> =>
    http.post(`/store/slots/${slotId}/remind`),
  logs: (slotId: string): Promise<SlotReminderLog[]> =>
    http.get<SlotReminderLog[]>(`/store/slots/${slotId}/reminders`),
};

export interface AiSettings {
  shopId: string;
  shopEnabled: boolean;
  themes: Array<{ themeId: string; name: string; themeEnabled: boolean }>;
}

export const aiApi = {
  flags: (shopId?: string) =>
    http.get<{
      provider: string;
      mock: boolean;
      enabled: boolean;
      shopEnabled: boolean;
      themeEnabled: boolean;
      model: string;
      imageModel: string;
      capabilities: Record<string, boolean>;
      entries: { tryon: boolean; shareCard: boolean; materials: boolean; compliance: boolean };
    }>('/ai/feature-flags', shopId ? { shopId } : undefined),
  settings: (shopId: string) => http.get<AiSettings>('/ai/settings', { shopId }),
  updateSettings: (payload: {
    shopId: string;
    shopEnabled?: boolean;
    themes?: Array<{ themeId: string; enabled: boolean }>;
  }) => http.post<AiSettings>('/ai/settings', payload),
  createTryonTask: (themeId: string) =>
    http.post<{ taskId: string }>('/ai/tryon-tasks', { themeId }),
  materials: (payload: { themeId: string; players: number; durationMin: number }) =>
    http.post<{ requestId: string; result: MaterialDraftResult; assetNo?: string }>('/ai/materials', payload),
  latestMaterials: (themeId: string) =>
    http.get<MaterialDraftResult | null>('/ai/materials/latest', { themeId }),
  reviewMaterials: (
    assetNo: string,
    payload: {
      action: 'ADOPT' | 'DISCARD';
      itemIds?: number[];
      revised?: Array<{ id: number; content: string }>;
      note?: string;
    },
  ) => http.post<MaterialReviewResult>(`/ai/materials/${assetNo}/review`, payload),
  compliance: (payload: { themeId: string; text: string }) =>
    http.post<{ requestId: string; result: ComplianceResult }>('/ai/compliance-check', payload),
  complianceRecords: (query: { shopId?: string; themeId?: string; limit?: number }) =>
    http.get<ComplianceRecord[]>('/ai/compliance-records', query),
};

export interface DailyOfferCandidate extends DailyOffer {
  offerNote: string | null;
  notifiedAt: string | null;
  canJoin: boolean;
  joinReason: string;
}

export const offersApi = {
  candidates: (shopId: string, date: string) =>
    http.get<DailyOfferCandidate[]>(`/shops/${shopId}/daily-offers/candidates`, { date }),
  settings: (
    shopId: string,
  ): Promise<{ enabled: boolean; promoMinPriceRatio: number; notifyDailyLimit: number }> =>
    http.get(`/shops/${shopId}/daily-offers/settings`),
  publish: (shopId: string, payload: { slotId: string; offerDate?: string; promoPriceFen?: number; note?: string }) =>
    http.post<{ slotId: string; offerDate: string; originalPriceFen: number; promoPriceFen: number; status: string }>(
      `/shops/${shopId}/daily-offers`,
      payload,
    ),
  offline: (shopId: string, offerId: string) =>
    http.post<{ offerId: string; status: string }>(`/shops/${shopId}/daily-offers/${offerId}/offline`),
  notify: (shopId: string, offerId: string) =>
    http.post<{ offerId: string; notifiedAt: string; mock: boolean; notice: string }>(
      `/shops/${shopId}/daily-offers/${offerId}/notify`,
    ),
};

export const eventsApi = {
  track: (event: string, props: Record<string, unknown> = {}) =>
    http.post('/public/events', { event, ...props }).catch(() => undefined),
};
