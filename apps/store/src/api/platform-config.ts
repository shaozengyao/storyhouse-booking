import { newIdempotencyKey, platformHttp } from './platform-http';
import type {
  BannerItem,
  CreateBannerPayload,
  Paginated,
  PlatformAccountItem,
  TemplateItem,
} from '@/types/platform';

export const platformTemplateApi = {
  list: (params: {
    sceneCode?: string;
    channel?: string;
    audience?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<TemplateItem>> =>
    platformHttp.get<Paginated<TemplateItem>>('/ops/templates', params as Record<string, unknown>),

  createVersion: (
    code: string,
    payload: { title: string; content: string; smsContent?: string; variables?: string[] },
  ): Promise<{ code: string; version: number; status: string; title: string }> =>
    platformHttp.post(`/ops/templates/${code}/versions`, payload),

  publish: (
    code: string,
    version: number,
  ): Promise<{ code: string; version: number; status: string; reviewedAt: string }> =>
    platformHttp.post(`/ops/templates/${code}/publish`, { version }),
};

export const platformBannerApi = {
  list: (params: {
    scopeType?: string;
    position?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<BannerItem>> =>
    platformHttp.get<Paginated<BannerItem>>('/ops/banners', params as Record<string, unknown>),

  create: (
    payload: CreateBannerPayload,
    idempotencyKey = newIdempotencyKey(),
  ): Promise<{ id: string; status: string; title: string; startAt: string; endAt: string }> =>
    platformHttp.post('/ops/banners', payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    }),

  publish: (id: string): Promise<{ id: string; status: string; publishedAt: string }> =>
    platformHttp.post(`/ops/banners/${id}/publish`),
};

export const platformAccountApi = {
  list: (params: {
    role?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<PlatformAccountItem>> =>
    platformHttp.get<Paginated<PlatformAccountItem>>('/ops/accounts', params as Record<string, unknown>),

  create: (payload: { name: string; phone: string; roleCode: string }): Promise<{
    opsUserId: string;
    name: string;
    phoneMasked: string;
    roleCode: string;
    status: string;
    initialPassword: string;
  }> => platformHttp.post('/ops/accounts', payload),

  disable: (
    opsUserId: string,
    reason: string,
  ): Promise<{ opsUserId: string; status: string; reason: string }> =>
    platformHttp.post(`/ops/accounts/${opsUserId}/disable`, { reason }),
};

export const platformAuditApi = {
  list: (params: {
    objectType?: string;
    objectId?: string;
    actorId?: string;
    action?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<Record<string, unknown>>> =>
    platformHttp.get<Paginated<Record<string, unknown>>>(
      '/ops/audit-logs',
      params as Record<string, unknown>,
    ),
};
