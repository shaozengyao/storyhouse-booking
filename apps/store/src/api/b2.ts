import { getStoredToken, http } from './http';

/** B2-1 Excel 导入（PS-32） */
export type ImportType = 'THEME' | 'ROOM' | 'STAFF';

export interface ImportColumnSpec {
  key: string;
  label: string;
  required: boolean;
  hint?: string;
}

export interface ImportTemplate {
  importType: ImportType;
  title: string;
  columns: ImportColumnSpec[];
  sample: Record<string, string>;
  csv: string;
  fileName: string;
}

export interface ImportIssue {
  rowNo: number;
  field: string | null;
  message: string;
}

export interface ImportRowPreview {
  rowNo: number;
  status: 'OK' | 'WARN' | 'ERROR';
  message: string | null;
  values: Record<string, string>;
  targetType?: string | null;
  targetId?: string | null;
}

export interface ImportValidation {
  batchNo: string;
  importType: ImportType;
  status: string;
  fileName: string;
  totalRows: number;
  successRows: number;
  warningRows: number;
  errorRows: number;
  canConfirm: boolean;
  issues: ImportIssue[];
  rows: ImportRowPreview[];
}

export interface ImportResult {
  batchNo: string;
  status: string;
  importType: ImportType;
  totalRows: number;
  successRows: number;
  warningRows: number;
  errorRows: number;
  duplicated: boolean;
  created?: Record<string, number>;
}

export const importsApi = {
  template: (type: ImportType): Promise<ImportTemplate> =>
    http.get<ImportTemplate>('/store/imports/templates', { type }),
  validate: (payload: {
    shopId: string;
    importType: ImportType;
    fileName: string;
    content: string;
  }): Promise<ImportValidation> => http.post<ImportValidation>('/store/imports/validate', payload),
  detail: (batchNo: string): Promise<ImportValidation> =>
    http.get<ImportValidation>(`/store/imports/${batchNo}`),
  confirm: (batchNo: string): Promise<ImportResult> =>
    http.post<ImportResult>(`/store/imports/${batchNo}/confirm`),
  /** 错误行导出：错误/提醒行 CSV（带鉴权，返回 Blob） */
  errorsCsv: async (batchNo: string): Promise<Blob> => {
    const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');
    const response = await fetch(`${base}/store/imports/${batchNo}/errors.csv`, {
      headers: { Authorization: `Bearer ${getStoredToken()}` },
    });
    if (!response.ok) {
      throw new Error('导出失败，请稍后重试');
    }
    return response.blob();
  },
};

/** B2-3 经营周报（PS-31） */
export interface WeeklyTodo {
  key: 'grouping' | 'diff1' | 'missingDm' | 'pendingStart' | 'refundPending';
  label: string;
  count: number;
  landing: string;
}

export interface WeeklyReport {
  shopId: string;
  weekStart: string;
  weekEnd: string;
  slotCount: number;
  completedSlotCount: number;
  emptySlotCount: number;
  emptyRate: number;
  seatRate: number;
  attendance: number;
  capacity: number;
  groupOrderCount: number;
  groupSuccessCount: number;
  groupSuccessRate: number;
  grossPaidFen: number;
  refundedFen: number;
  netRevenueFen: number;
  orderCount: number;
  completedOrderCount: number;
  avgTicketFen: number;
  prevWeek: {
    weekStart: string;
    weekEnd: string;
    netRevenueFen: number;
    seatRate: number;
    groupSuccessRate: number;
    slotCount: number;
  };
  topThemes: Array<{ themeId: string; name: string; orders: number; grossPaidFen: number }>;
  todo: WeeklyTodo[];
  suggestion: string;
  hasData: boolean;
  emptyMessage: string | null;
  pushStatus: string;
  generatedAt: string;
  version: number;
  externalDependencies: { wechatSubscribe: string; wecom: string; note: string };
}

export interface WeeklyPushResult {
  shopId: string;
  weekStart: string;
  pushStatus: string;
  inAppSent: number;
  channels: { inApp: string; wechatSubscribe: string; wecom: string };
  retryable: boolean;
  externalDependency: string;
}

export const weeklyApi = {
  get: (shopId: string, weekStart?: string): Promise<WeeklyReport> =>
    http.get<WeeklyReport>('/store/reports/weekly', { shopId, weekStart }),
  push: (shopId: string, weekStart?: string): Promise<WeeklyPushResult> =>
    http.post<WeeklyPushResult>('/store/reports/weekly/push', { shopId, weekStart }),
};

/** B2-5 订阅消息（4 条模板） */
export interface SubscriptionTemplate {
  code: string;
  name: string;
  sceneCodes: string[];
  notificationTemplate: string;
  scope: string;
  wxTemplateId: string | null;
  status: string;
  acceptCount?: number;
  rejectCount?: number;
  consumedCount?: number;
}

export interface SubscriptionSummary {
  templates: SubscriptionTemplate[];
  delivery: string;
  externalDependency: string;
  updatedAt: string;
}

export interface SubscriptionTestResult {
  templateCode: string;
  status: string;
  notificationId: string | null;
  deduplicated: boolean;
  reason: string;
}

export const subscriptionsApi = {
  templates: (): Promise<{ templates: SubscriptionTemplate[]; delivery: string; externalDependency: string }> =>
    http.get('/public/subscription-templates'),
  summary: (): Promise<SubscriptionSummary> =>
    http.get<SubscriptionSummary>('/store/notifications/subscriptions'),
  testSend: (templateCode: string): Promise<SubscriptionTestResult> =>
    http.post<SubscriptionTestResult>('/store/notifications/subscriptions/test', { templateCode }),
};
