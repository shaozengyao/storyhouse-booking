import { http } from './http';
import type { Room, Shop, Staff, Theme } from '@/types/domain';

export interface ShopRule {
  depositRate: number;
  depositRateBp: number;
  minDepositPerPerson: number;
  groupDeadlineMinutes: number;
  payTimeoutMinutes: number;
  rescheduleLimitMinutes: number;
  checkinEarlyMinutes: number;
  checkinLateMinutes: number;
  overtimeUnitMinutes: number;
  overtimeMaxMinutes: number;
  overtimeUnitPrice: number;
  defaultBufferMin: number;
  /** B2-4 今日可约服务端开关 */
  dailyOfferEnabled: boolean;
  /** 特价下限比例（0–1） */
  promoMinPriceRatio: number;
  promoMinPriceRatioBp: number;
  notifyMarketingDailyLimit: number;
  /** B2-3 经营周报推送开关 */
  weeklyReportEnabled: boolean;
}

export interface ShopConfig {
  shop: Shop;
  rule: ShopRule;
}

export interface ThemeFormPayload {
  name: string;
  type: 'SCRIPT' | 'ESCAPE' | 'NPC_HALL';
  durationMin: number;
  bufferMin?: number;
  minPlayers: number;
  maxPlayers: number;
  ageMin?: number;
  pricePackage: number;
  priceSeat: number;
  depositType?: 'RATE' | 'FIXED';
  depositValue?: number;
  description: string;
  sellingPoints?: string[];
  ageNotice?: string | null;
  horrorLevel?: number;
  difficultyLevel?: number;
  filingStatus?: 'NOT_FILED' | 'FILED' | 'PENDING';
  filingNo?: string | null;
  coverUrl?: string | null;
  galleryUrls?: string[];
  aiDeclaration: boolean;
}

export interface ThemeReviewBrief {
  status: string;
  reviewNote: string | null;
  rejectReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
}

export interface ThemePrecheckSummary {
  overall: string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN';
  hits: Array<{ type: string; level: string; snippet: string; suggestion: string }>;
  checkedAt: string | null;
  requestId: string | null;
}

export interface ThemeSnapshot {
  name: string;
  type: string;
  durationMin: number;
  bufferMin: number;
  minPlayers: number;
  maxPlayers: number;
  ageMin: number;
  pricePackage: number;
  priceSeat: number;
  depositType: string;
  depositValue: number;
  description: string;
  ageNotice: string | null;
  sellingPoints: string[];
  horrorLevel: number;
  difficultyLevel: number;
  filingStatus: string;
  filingNo: string | null;
}

export interface ThemeEditDetail extends Theme {
  themeId: string;
  coverUrl: string | null;
  galleryUrls: string[];
  aiDeclaration: boolean;
  lastReview: ThemeReviewBrief | null;
  precheck: ThemePrecheckSummary | null;
}

export interface ThemePrecheckResult extends ThemePrecheckSummary {
  requestLogId: number | null;
  cached: boolean;
}

export interface RoomFormPayload {
  name: string;
  capacity: number;
  bufferMin?: number;
  themeIds: string[];
  status?: 'IDLE' | 'MAINTENANCE';
  checklistTemplateId?: string | null;
  note?: string | null;
}

export interface RoomMeta {
  shopId: string;
  themes: Array<{ id: string; name: string; minPlayers: number }>;
  templates: Array<{ id: string; name: string; type: string }>;
}

export const shopsApi = {
  list: (): Promise<Shop[]> => http.get<Shop[]>('/shops'),
  themes: (shopId: string, status?: string): Promise<Theme[]> =>
    http.get<Theme[]>(`/shops/${shopId}/themes`, status ? { status } : undefined),
  rooms: (shopId: string): Promise<Room[]> => http.get<Room[]>(`/shops/${shopId}/rooms`),
  staff: (shopId: string, roleType?: string): Promise<Staff[]> =>
    http.get<Staff[]>(`/shops/${shopId}/staff`, roleType ? { roleType } : undefined),
  config: (shopId: string): Promise<ShopConfig> =>
    http.get<ShopConfig>(`/shops/${shopId}/config`),
  updateConfig: (shopId: string, payload: Record<string, unknown>): Promise<ShopConfig> =>
    http.post<ShopConfig>(`/shops/${shopId}/config`, payload),

  // ---------- B2.5 块④ 供给上新 ----------
  editTheme: (themeId: string): Promise<ThemeEditDetail> =>
    http.get<ThemeEditDetail>(`/store/themes/${themeId}/edit`),
  createTheme: (
    shopId: string,
    payload: ThemeFormPayload,
  ): Promise<{ themeId: string; reviewStatus: string; warnings: string[] }> =>
    http.post(`/store/themes?shopId=${encodeURIComponent(shopId)}`, payload),
  updateTheme: (
    themeId: string,
    payload: ThemeFormPayload,
  ): Promise<{
    themeId: string;
    reviewStatus: string;
    contentReviewStatus: string;
    reviewSubmitted: boolean;
    warnings: string[];
  }> => http.post(`/store/themes/${themeId}/update`, payload),
  precheckTheme: (themeId: string, force = false): Promise<ThemePrecheckResult> =>
    http.post<ThemePrecheckResult>(
      `/store/themes/${themeId}/precheck${force ? '?force=1' : ''}`,
    ),
  submitThemeReview: (
    themeId: string,
  ): Promise<{ themeId: string; reviewStatus: string; submitNo: number; riskLevel: string }> =>
    http.post(`/store/themes/${themeId}/submit-review`),
  roomMeta: (shopId: string): Promise<RoomMeta> =>
    http.get<RoomMeta>('/store/rooms/meta', { shopId }),
  createRoom: (
    shopId: string,
    payload: RoomFormPayload,
  ): Promise<{ roomId: string; warnings: string[] }> =>
    http.post(`/store/rooms?shopId=${encodeURIComponent(shopId)}`, payload),
  updateRoom: (roomId: string, payload: RoomFormPayload): Promise<{ roomId: string; warnings: string[] }> =>
    http.post(`/store/rooms/${roomId}/update`, payload),
};
