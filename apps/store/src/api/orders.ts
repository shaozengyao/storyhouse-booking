import { http } from './http';
import type { Order } from '@/types/domain';

export interface OrderListResult {
  list: Order[];
  total: number;
  page: number;
  pageSize: number;
}

export interface OrderDetailResult {
  order: Order;
  participants: Array<{
    id: number;
    name: string;
    phoneMasked: string | null;
    isLead: number;
    checkedInAt: string | null;
  }>;
  payments: Array<Record<string, unknown>>;
  refunds: Array<Record<string, unknown>>;
  slot: Record<string, unknown> | null;
}

export interface CreateOrderPayload {
  slotId: string;
  mode: 'PACKAGE' | 'GROUP';
  seats: number;
  contactName: string;
  contactPhone: string;
  channel?: string;
  participants?: Array<{ name: string; phone?: string }>;
  rulesAccepted?: boolean;
  idempotencyKey?: string;
  remark?: string;
}

export interface OrderSummary {
  orderId: string;
  orderNo: string;
  slotId: string;
  status: string;
  totalAmount: number;
  depositAmount: number;
  payExpireAt: string | null;
  groupDeadline: string | null;
}

export interface CheckinLookupResult {
  code: string;
  order: {
    orderId: string;
    orderNo: string;
    status: string;
    seats: number;
    contactName: string;
    contactPhoneMasked: string;
    totalAmount: number;
    paidAmount: number;
    depositAmount: number;
    themeId: string;
    themeName: string;
    roomName: string;
    slotStartAt: string;
    slotEndAt: string;
  };
  window: { startAt: string; endAt: string };
  inside: boolean;
  canForce: boolean;
}

export const ordersApi = {
  list: (params: Record<string, unknown>): Promise<OrderListResult> =>
    http.get<OrderListResult>('/orders', params),
  lookupCheckin: (shopId: string, code: string): Promise<CheckinLookupResult> =>
    http.get<CheckinLookupResult>('/orders/checkin/lookup', { shopId, code }, true),
  detail: (orderId: string): Promise<OrderDetailResult> =>
    http.get<OrderDetailResult>(`/orders/${orderId}`),
  create: (payload: CreateOrderPayload, idempotencyKey?: string): Promise<OrderSummary> =>
    http.post<OrderSummary>(
      '/orders',
      payload,
      idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
    ),
  cancel: (orderId: string, reason?: string): Promise<OrderDetailResult> =>
    http.post<OrderDetailResult>(`/orders/${orderId}/cancel`, { reason }),
  reschedule: (
    orderId: string,
    targetSlotId: string,
    reason?: string,
  ): Promise<OrderSummary> =>
    http.post<OrderSummary>(`/orders/${orderId}/reschedule`, { targetSlotId, reason }),
  checkin: (orderId: string, force = false, silent = false): Promise<OrderDetailResult> =>
    silent
      ? http.postSilent<OrderDetailResult>(`/orders/${orderId}/checkin`, { force })
      : http.post<OrderDetailResult>(`/orders/${orderId}/checkin`, { force }),
  revertCheckin: (orderId: string, reason: string): Promise<OrderDetailResult> =>
    http.post<OrderDetailResult>(`/orders/${orderId}/checkin/revert`, { reason }),
  revealPhone: (
    orderId: string,
    reason: string,
  ): Promise<{ orderId: string; contactPhone: string; expiresInSeconds: number; audited: boolean }> =>
    http.post(`/orders/${orderId}/reveal-phone`, { reason }),
  refund: (orderId: string, amount?: number, reason?: string): Promise<OrderDetailResult> =>
    http.post<OrderDetailResult>(`/orders/${orderId}/refund`, { amount, reason }),
};

export const paymentsApi = {
  prepay: (orderId: string): Promise<{ outTradeNo: string; amount: number; mock: boolean }> =>
    http.post<{ outTradeNo: string; amount: number; mock: boolean }>('/payments/prepay', {
      orderId,
    }),
  /** 演示环境专用：服务端模拟支付；生产禁用，客户端不再直接调用支付回调 */
  mockSettle: (
    orderId: string,
  ): Promise<{ ok: boolean; orderId: string; orderStatus?: string; duplicate?: boolean }> =>
    http.post<{ ok: boolean; orderId: string; orderStatus?: string; duplicate?: boolean }>(
      '/payments/mock/settle',
      { orderId },
    ),
};
