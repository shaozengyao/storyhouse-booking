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

export type ReconcileRunStatus =
  'PENDING' | 'RUNNING' | 'MATCHED' | 'DIFF' | 'RESOLVED' | 'PARTIAL' | 'FAILED';

export interface ReconcileOnlineChannel {
  provider: string;
  connected: boolean;
  mockPaymentsExcluded: boolean;
  label: string;
  notice: string;
}

export interface ReconcileRun {
  id: string;
  date: string;
  shopId: string;
  shopName: string | null;
  provider: string;
  status: ReconcileRunStatus;
  timezone: string;
  triggerType: 'MANUAL' | 'CRON';
  operatorId: string | null;
  operatorName: string | null;
  ticketCount: number;
  ticketFen: number;
  addonCount: number;
  addonFen: number;
  refundCount: number;
  refundFen: number;
  ledgerCount: number;
  ledgerFen: number;
  businessCount: number;
  businessFen: number;
  countDelta: number;
  netDelta: number;
  diffFen: number;
  diffCount: number;
  openDiffCount: number;
  resolvedDiffCount: number;
  failReason: string | null;
  note: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string | null;
  depositNotice: string;
}

export interface ReconcileDiff {
  id: string;
  reconcileId: string;
  bizType: 'PAYMENT' | 'ADDON' | 'REFUND' | null;
  bizTypeLabel: string;
  bizKey: string;
  diffType: string;
  diffTypeLabel: string;
  bizFen: number | null;
  ledgerFen: number | null;
  deltaFen: number | null;
  amountFen: number;
  orderId: string | null;
  outTradeNo: string | null;
  status: 'OPEN' | 'RESOLVED' | 'IGNORED';
  resolutionCode: 'SUPPLEMENT' | 'SUSPEND' | 'IGNORE' | null;
  resolutionLabel: string | null;
  resolvedBy: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  note: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ReconcileHeartbeat {
  source: string;
  lastRunDate: string | null;
  lastFinishedAt: string | null;
  lagDays: number | null;
  healthy: boolean;
  failedShops: Array<{ shopId: string; shopName: string; reason: string | null }>;
  note: string;
}

export interface ReconcileFailedShop {
  shopId: string;
  shopName: string;
  reason: string;
}

export interface ReconcileRunSummary {
  date: string;
  timezone: string;
  triggerType: 'MANUAL' | 'CRON';
  status: 'MATCHED' | 'RESOLVED' | 'DIFF' | 'PARTIAL' | 'FAILED';
  results: ReconcileRun[];
  failedShops: ReconcileFailedShop[];
  onlineChannel: ReconcileOnlineChannel;
  depositNotice: string;
  note: string;
  generatedAt: string | null;
}

export interface ReconcileDiffResult {
  diff: ReconcileDiff;
  alreadyResolved: boolean;
  run: ReconcileRun | null;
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

  createReconcileRun: (payload: {
    shopId?: string;
    shopIds?: string[];
    date?: string;
  }): Promise<ReconcileRunSummary> =>
    http.post<ReconcileRunSummary>('/store/finance/reconcile-runs', payload),

  reconcileRuns: (params: {
    shopId?: string;
    date?: string;
    from?: string;
    to?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{
    total: number;
    page: number;
    pageSize: number;
    list: ReconcileRun[];
    heartbeat: ReconcileHeartbeat;
    onlineChannel: ReconcileOnlineChannel;
    depositNotice: string;
    note: string;
    timezone: string;
    updatedAt: string | null;
  }> => http.get('/store/finance/reconcile-runs', params),

  reconcileDiffs: (params: {
    reconcileId?: string;
    shopId?: string;
    date?: string;
    status?: string;
    bizType?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{
    reconcile: ReconcileRun;
    total: number;
    page: number;
    pageSize: number;
    list: ReconcileDiff[];
    onlineChannel: ReconcileOnlineChannel;
    depositNotice: string;
    timezone: string;
  }> => http.get('/store/finance/reconcile-runs/diffs', params),

  resolveReconcileDiff: (
    id: string,
    payload: { resolution: 'SUPPLEMENT' | 'SUSPEND' | 'IGNORE'; reason: string },
  ): Promise<ReconcileDiffResult> =>
    http.post<ReconcileDiffResult>(`/store/finance/reconcile-runs/diffs/${id}/resolve`, payload),
};
