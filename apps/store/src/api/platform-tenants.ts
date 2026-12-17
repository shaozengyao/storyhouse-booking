import { newIdempotencyKey, platformHttp } from './platform-http';
import type {
  CreateShopPayload,
  Paginated,
  PlatformShop,
  PlatformShopDetail,
  PlatformTenant,
} from '@/types/platform';

export interface ShopQuery {
  tenantId?: string;
  opsStatus?: string;
  status?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

function writeOptions(): { headers: Record<string, string> } {
  return { headers: { 'Idempotency-Key': newIdempotencyKey() } };
}

export const platformTenantApi = {
  tenants: (params?: {
    status?: string;
    keyword?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<PlatformTenant>> =>
    platformHttp.get<Paginated<PlatformTenant>>(
      '/ops/tenants',
      params as Record<string, unknown> | undefined,
      { noRedirect: true, silent: true },
    ),

  shops: (params: ShopQuery): Promise<Paginated<PlatformShop>> =>
    platformHttp.get<Paginated<PlatformShop>>('/ops/shops', params as Record<string, unknown>),

  shop: (shopId: string): Promise<PlatformShopDetail> =>
    platformHttp.get<PlatformShopDetail>(`/ops/shops/${shopId}`),

  createShop: (
    payload: CreateShopPayload,
    idempotencyKey = newIdempotencyKey(),
  ): Promise<{
    shopId: string;
    tenantId: string;
    name: string;
    opsStatus: string;
    managerUserId: string;
    managerPhoneMasked: string;
  }> =>
    platformHttp.post('/ops/shops', payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    }),

  submit: (shopId: string): Promise<{ shopId: string; opsStatus: string; duplicated: boolean }> =>
    platformHttp.post(`/ops/shops/${shopId}/submit`, undefined, writeOptions()),

  approve: (
    shopId: string,
    payload: { decision: 'APPROVE' | 'REJECT'; reason?: string },
    idempotencyKey = newIdempotencyKey(),
  ): Promise<{ shopId: string; decision: string; opsStatus: string; reviewedAt: string }> =>
    platformHttp.post(`/ops/shops/${shopId}/approve`, payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
};
