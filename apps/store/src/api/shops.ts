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
  /** B2.6 基础换装是否含票价，默认 false */
  costumeIncluded: boolean;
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

// ---------- B2.6 角色与服装（与玩家端角色卡同源，门店全量保存） ----------
export interface CostumeInput {
  id?: string;
  name: string;
  imageUrl?: string | null;
  rentable?: boolean;
  sizes?: string;
  /** 加价（分），仅到店口径 */
  priceDelta?: number;
  sortNo?: number;
  status?: 'ONLINE' | 'OFFLINE';
}

export interface CharacterInput {
  id?: string;
  name: string;
  genderHint?: 'MALE' | 'FEMALE' | 'ANY';
  archetype?: string;
  summary?: string;
  bio?: string;
  difficulty?: number;
  fitTags?: string[];
  isCrossGender?: boolean;
  emotionalLine?: 'NONE' | 'LIGHT' | 'HEAVY';
  intimacyLevel?: number;
  portraitUrl?: string | null;
  status?: 'ONLINE' | 'OFFLINE';
  costumes: CostumeInput[];
}

export interface StoreCharacterConfig {
  themeId: string;
  themeName: string;
  costumeIncluded: boolean;
  characters: Array<CharacterInput & { id: string; costumeCount: number; tryonable: boolean }>;
}

// ---------- 商家素材包（封面 / 剧照 / 角色立绘 / 服装参考） ----------
export type ThemeAssetPackCategoryKey = 'COVER' | 'GALLERY' | 'PORTRAIT' | 'COSTUME';

export interface ThemeAssetPackItem {
  id: string;
  name: string;
  fileName: string;
  url: string;
}

export interface ThemeAssetPackCategory {
  key: ThemeAssetPackCategoryKey;
  label: string;
  items: ThemeAssetPackItem[];
}

export interface ThemeAssetPack {
  themeId: string;
  themeName: string;
  shopId: string;
  totalCount: number;
  categories: ThemeAssetPackCategory[];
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
  themeAssetPack: (themeId: string): Promise<ThemeAssetPack> =>
    http.get<ThemeAssetPack>(`/store/themes/${themeId}/asset-pack`),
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

  // ---------- B2.6 角色与服装 ----------
  themeCharacters: (themeId: string): Promise<StoreCharacterConfig> =>
    http.get<StoreCharacterConfig>(`/store/themes/${themeId}/characters`),
  saveThemeCharacters: (
    themeId: string,
    characters: CharacterInput[],
  ): Promise<StoreCharacterConfig> =>
    http.post<StoreCharacterConfig>(`/store/themes/${themeId}/characters`, { characters }),
};
