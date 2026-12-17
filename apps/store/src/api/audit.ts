import { downloadCsv, http } from './http';

export interface AuditLogRow {
  id: string;
  shopId: string | null;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  objectType: string;
  objectId: string;
  reason: string | null;
  result: string;
  appSource: string | null;
  ip: string | null;
  traceId: string | null;
  createdAt: string | null;
}

export interface AuditLogDetail extends AuditLogRow {
  before: unknown;
  after: unknown;
}

export interface AuditLogQuery {
  shopId?: string;
  actor?: string;
  objectType?: string;
  objectId?: string;
  action?: string;
  result?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export const auditLogApi = {
  list: (
    params: AuditLogQuery,
  ): Promise<{
    total: number;
    page: number;
    pageSize: number;
    list: AuditLogRow[];
    results: string[];
  }> => http.get('/store/audit-logs', params as Record<string, unknown>),

  detail: (id: string): Promise<AuditLogDetail> =>
    http.get<AuditLogDetail>(`/store/audit-logs/${id}`),

  exportCsv: (params: AuditLogQuery): Promise<void> =>
    downloadCsv('/store/audit-logs/export', params as Record<string, unknown>, 'audit-logs.csv'),
};
