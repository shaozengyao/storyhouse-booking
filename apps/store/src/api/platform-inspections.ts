import { newIdempotencyKey, platformHttp } from './platform-http';
import type {
  InspectionDetail,
  InspectionListItem,
  InspectionTemplateItem,
  Paginated,
} from '@/types/platform';

export const platformInspectionApi = {
  template: (): Promise<{ items: InspectionTemplateItem[]; total: number }> =>
    platformHttp.get<{ items: InspectionTemplateItem[]; total: number }>('/ops/inspections/template'),

  list: (params: {
    shopId?: string;
    result?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<InspectionListItem>> =>
    platformHttp.get<Paginated<InspectionListItem>>(
      '/ops/inspections',
      params as Record<string, unknown>,
    ),

  detail: (inspectionId: string): Promise<InspectionDetail> =>
    platformHttp.get<InspectionDetail>(`/ops/inspections/${inspectionId}`),

  create: (
    payload: {
      shopId: string;
      items: Array<{ itemCode: string; passed: boolean; note?: string }>;
      note?: string;
      readyMarked?: boolean;
    },
    idempotencyKey = newIdempotencyKey(),
  ): Promise<{
    inspectionId: string;
    inspectionNo: string;
    shopName: string;
    totalItems: number;
    passedItems: number;
    result: string;
    failedItems: string[];
  }> =>
    platformHttp.post('/ops/inspections', payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
};
