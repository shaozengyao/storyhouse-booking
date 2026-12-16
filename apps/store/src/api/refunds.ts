import { http } from './http';

export interface RefundItemView {
  id: string;
  itemType: string;
  itemTypeLabel: string;
  itemName: string;
  skuType: string;
  ruleCode: string;
  ruleText: string;
  baseAmount: number;
  amount: number;
  status: string;
  statusText: string;
  rejectReason: string | null;
  failReason: string | null;
  approvedAt: string | null;
  finishedAt: string | null;
}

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
  itemMode: string;
  itemNames: string;
  recordRefundedAmount: number;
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
  items: RefundItemView[];
  payments: Array<Record<string, unknown>>;
  refundHistory: Array<Record<string, unknown>>;
}

export const refundsApi = {
  list: (params: Record<string, unknown>): Promise<RefundListResult> =>
    http.get('/store/refunds', params),

  detail: (refundId: string): Promise<RefundDetailResult> =>
    http.get(`/store/refunds/${refundId}`),

  /** B2.7-2 门店新建分项退款：FULL=整单（票款+可退加购）/ ADDON=只退指定加购项 */
  createItemized: (payload: {
    orderId: string;
    scope: 'FULL' | 'ADDON';
    addonIds?: string[];
    reason?: string;
  }): Promise<RefundDetailResult> => http.post('/store/refunds', payload),

  approveItem: (refundId: string, itemId: string, note?: string): Promise<RefundDetailResult> =>
    http.post(`/store/refunds/${refundId}/items/${itemId}/approve`, { note }),

  rejectItem: (refundId: string, itemId: string, reason: string): Promise<RefundDetailResult> =>
    http.post(`/store/refunds/${refundId}/items/${itemId}/reject`, { reason }),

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
