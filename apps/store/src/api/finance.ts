import { http } from './http';

export interface ReconciliationDay {
  bizDate: string;
  shouldReceive: number;
  orderNet: number;
  flowNet: number;
  diff: number;
}

export interface ReconciliationResult {
  shopId: string;
  from: string;
  to: string;
  summary: { shouldReceive: number; orderNet: number; flowNet: number; diff: number };
  byDay: ReconciliationDay[];
  diffDays: number;
  note: string;
  updatedAt: string;
}

export interface ReconciliationOrderRow {
  orderId: string;
  orderNo: string;
  status: string;
  orderNet: number;
  flowNet: number;
  diff: number;
  paidAmount: number;
  refundedAmount: number;
  totalAmount: number;
  paidAt: string | null;
  reasonHint: string;
}

export interface TransactionRow {
  tradeNo: string;
  type: 'PAY' | 'REFUND' | string;
  amount: number;
  method: string;
  status: string;
  at: string | null;
  orderNo: string;
  collectedBy: string | null;
  collectedByName: string | null;
  collectedNote: string | null;
}

export const financeApi = {
  reconciliation: (params: {
    shopId: string;
    from?: string;
    to?: string;
  }): Promise<ReconciliationResult> => http.get('/store/finance/reconciliation', params),

  reconciliationOrders: (params: {
    shopId: string;
    date: string;
    page?: number;
    pageSize?: number;
  }): Promise<{
    shopId: string;
    date: string;
    total: number;
    page: number;
    pageSize: number;
    list: ReconciliationOrderRow[];
    dateDiff: number;
  }> => http.get('/store/finance/reconciliation/orders', params),

  repair: (
    orderId: string,
  ): Promise<{
    orderId: string;
    paidAmount: number;
    refundedAmount: number;
    status: string;
    diff: number;
  }> => http.post(`/store/finance/reconciliation/orders/${orderId}/repair`),

  transactions: (params: {
    shopId: string;
    from?: string;
    to?: string;
    type?: string;
    payMethod?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{
    shopId: string;
    from: string;
    to: string;
    total: number;
    page: number;
    pageSize: number;
    list: TransactionRow[];
  }> => http.get('/store/finance/transactions', params),
};
