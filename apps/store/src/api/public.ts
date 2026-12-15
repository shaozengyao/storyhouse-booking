import { http } from './http';
import type { PublicSlot, Shop, Theme } from '@/types/domain';

export const publicApi = {
  shop: (shopId: string): Promise<Shop> => http.get<Shop>(`/public/shops/${shopId}`),
  themes: (shopId: string): Promise<Theme[]> =>
    http.get<Theme[]>(`/public/shops/${shopId}/themes`),
  theme: (themeId: string): Promise<Theme & { slots: PublicSlot[] }> =>
    http.get<Theme & { slots: PublicSlot[] }>(`/public/themes/${themeId}`),
  slots: (shopId: string, themeId?: string, date?: string): Promise<PublicSlot[]> =>
    http.get<PublicSlot[]>('/public/slots', { shopId, themeId, date }),
};
