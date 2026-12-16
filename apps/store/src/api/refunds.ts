import { http } from './http';

export interface RefundRow {
  refundId: string;
  refundNo: string;
  orderId: string;
  orderNo: string;
  orderStatus: string;
  themeName: string;
  slotStartAt: string | null;
  amount: number;
  paidAmount: number;
  refundedAmount: number;
  reason: string | null;
  status: string;
  requestSource: string;
  requestedAt: string | null;
  approvedAt: string | null;
  rejectReason: string | null;
  waitingMinutes: number;
  retryCount: number;
  failReason: string | null;
  nextRetryAt: string | null;
  contactName: string;
  contactPhone: string;
}

export interface RefundListResult {
  meta: {
    refundWorkerEnabled: boolean;
    modeText: string;
    retryLimit: number;
    staleMinutes: number;
  };
  total: number;
  page: number;
  pageSize: number;
  list: RefundRow[];
}

export interface RefundDetailResult {
  refund: Partial<RefundRow> & Record<string, unknown>;
  payments: Array<Record<string, unknown>>;
  refundHistory: Array<Record<string, unknown>>;
}

export const refundsApi = {
  list: (params: Record<string, unknown>): Promise<RefundListResult> =>
    http.get('/store/refunds', params),

  detail: (refundId: string): Promise<RefundDetailResult> =>
    http.get(`/store/refunds/${refundId}`),

  approve: (refundId: string, note?: string): Promise<RefundDetailResult> =>
    http.post(`/store/refunds/${refundId}/approve`, { note }),

  reject: (refundId: string, reason: string): Promise<RefundDetailResult> =>
    http.post(`/store/refunds/${refundId}/reject`, { reason }),

  retry: (refundId: string, confirm = false): Promise<RefundDetailResult> =>
    http.post(`/store/refunds/${refundId}/retry`, { confirm }),

  manual: (
    refundId: string,
    payload: { amount: number; payMethod?: string; note?: string; voucherNo?: string },
  ): Promise<RefundDetailResult> =>
    http.post(`/store/refunds/${refundId}/offline-settle`, payload),

  ticket: (refundId: string): Promise<{ ticketId: string; ticketNo: string; duplicated: boolean }> =>
    http.post(`/store/refunds/${refundId}/ticket`),
};
