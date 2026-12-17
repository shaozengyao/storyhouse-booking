import { newIdempotencyKey, platformHttp } from './platform-http';
import type { Paginated, TicketDetail, TicketListItem } from '@/types/platform';

export interface TicketQuery {
  type?: string;
  status?: string;
  shopId?: string;
  slaBreached?: string;
  page?: number;
  pageSize?: number;
}

export interface CreateTicketPayload {
  type: 'REFUND_FAIL' | 'SUPPORT' | 'INSPECTION' | 'CONSISTENCY' | 'THEME_REVIEW';
  shopId?: string;
  orderId?: string;
  refundId?: string;
  themeId?: string;
  subject: string;
  description?: string;
  priority?: 'P0' | 'P1' | 'P2';
}

export const platformTicketApi = {
  list: (params: TicketQuery): Promise<Paginated<TicketListItem>> =>
    platformHttp.get<Paginated<TicketListItem>>('/ops/tickets', params as Record<string, unknown>),

  detail: (ticketId: string): Promise<TicketDetail> =>
    platformHttp.get<TicketDetail>(`/ops/tickets/${ticketId}`),

  create: (
    payload: CreateTicketPayload,
    idempotencyKey = newIdempotencyKey(),
  ): Promise<{ ticketId: string; ticketNo: string; status: string; priority: string; slaDueAt: string }> =>
    platformHttp.post('/ops/tickets', payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    }),

  assign: (
    ticketId: string,
    payload: { assigneeOpsUserId: string; note?: string },
  ): Promise<{ ticketId: string; status: string; assigneeOpsUserId: string; assigneeName: string }> =>
    platformHttp.post(`/ops/tickets/${ticketId}/assign`, payload),

  close: (
    ticketId: string,
    payload: { closeNote: string },
    idempotencyKey = newIdempotencyKey(),
  ): Promise<{ ticketId: string; status: string; closedAt: string; closeNote: string }> =>
    platformHttp.post(`/ops/tickets/${ticketId}/close`, payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
};
