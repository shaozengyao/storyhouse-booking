import { downloadCsv, http } from './http';

export type ExportType = 'ORDER' | 'REFUND' | 'ADDON' | 'STAFF_TASK';

export const EXPORT_TYPE_LABELS: Record<ExportType, string> = {
  ORDER: '订单',
  REFUND: '退款（含分项）',
  ADDON: '加购',
  STAFF_TASK: '员工任务',
};

/** 与后端 CSV 列定义逐列一致（导出中心页展示字段清单） */
export const EXPORT_COLUMNS: Record<ExportType, string[]> = {
  ORDER: [
    '订单号',
    '门店',
    '主题',
    '场地',
    '开场时间',
    '场次状态',
    '订单状态',
    '人数',
    '渠道',
    '联系人',
    '手机号码',
    '订单总额(元)',
    '定金(元)',
    '已付(元)',
    '已退(元)',
    '加时费(元)',
    '支付时间',
    '下单时间',
  ],
  REFUND: [
    '退款单号',
    '订单号',
    '门店',
    '退款状态',
    '退款单金额(元)',
    '申请时间',
    '完成时间',
    '分项类型',
    '分项名称',
    '分项状态',
    '分项金额(元)',
    '退款规则码',
    '规则说明',
    '驳回/失败原因',
    '押金标记',
    '联系人',
    '手机号码',
  ],
  ADDON: [
    '加购单号',
    '订单号',
    '门店',
    '主题',
    '开场时间',
    'SKU类型',
    'SKU名称',
    '数量',
    '单价(元)',
    '应收(元)',
    '已收(元)',
    '已退(元)',
    '押金(元·仅展示)',
    '状态',
    '服务开始',
    '服务结束',
    '创建时间',
  ],
  STAFF_TASK: [
    '任务号',
    '门店',
    '主题',
    '场地',
    '开场时间',
    '人员姓名',
    '手机号码',
    '角色类型',
    '饰演角色',
    '难度',
    '计费方式',
    '费用(元)',
    '任务状态',
    '派单时间',
    '接单时间',
    '到场时间',
    '离场时间',
    '替补原任务',
  ],
};

export interface ExportFilter {
  exportType: ExportType;
  shopId: string;
  shopName?: string;
  from: string;
  to: string;
  timezone: string;
  range: string;
  status: string | null;
  keyword: string | null;
  masked: boolean;
}

export interface ExportTask {
  id: string;
  taskNo: string;
  shopId: string | null;
  exportType: ExportType;
  exportTypeLabel: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'EXPIRED';
  masked: boolean;
  rowCount: number;
  fileName: string | null;
  fileUrl: string | null;
  fileSize: number;
  requestedBy: string | null;
  /** 操作人姓名（与导出 CSV 头部「操作人」一致） */
  requestedByName: string | null;
  errorMessage: string | null;
  filter: ExportFilter | null;
  columns: string[];
  startedAt: string | null;
  finishedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  expired: boolean;
  reused?: boolean;
}

export interface ExportAuditItem {
  id: string;
  action: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  reason: string | null;
  ip: string | null;
  result: string;
  createdAt: string | null;
}

export interface ExportTaskDetail extends ExportTask {
  auditTrail: ExportAuditItem[];
}

export interface CreateExportPayload {
  exportType: ExportType;
  shopId: string;
  from?: string;
  to?: string;
  status?: string;
  keyword?: string;
  plain?: boolean;
  confirmPlain?: boolean;
  idempotencyKey?: string;
}

export const exportsApi = {
  create: (payload: CreateExportPayload): Promise<ExportTask> =>
    http.post<ExportTask>('/store/exports', payload),

  list: (params: {
    shopId: string;
    exportType?: string;
    status?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{
    total: number;
    page: number;
    pageSize: number;
    list: ExportTask[];
    types: Array<{ value: string; label: string }>;
  }> => http.get('/store/exports', params),

  detail: (id: string): Promise<ExportTaskDetail> =>
    http.get<ExportTaskDetail>(`/store/exports/${id}`),

  retry: (id: string): Promise<ExportTask> => http.post<ExportTask>(`/store/exports/${id}/retry`),

  download: (id: string, fallbackName?: string): Promise<void> =>
    downloadCsv(`/store/exports/${id}/download`, undefined, fallbackName ?? 'export.csv'),
};
