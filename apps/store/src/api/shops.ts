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
};
