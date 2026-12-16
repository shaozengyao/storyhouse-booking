import { http } from './http';
import type { ThemeSnapshot } from './shops';

export type ReviewRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN';
export type ReviewStatus = 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'TAKEN_DOWN';

export interface OpsShop {
  shopId: string;
  name: string;
  city: string;
  status: string;
  themeCount: number;
  pendingReviewCount: number;
  managerPhone: string | null;
}

export interface ReviewListItem {
  reviewId: string;
  themeId: string;
  shopId: string;
  shopName: string;
  themeName: string;
  submitNo: number;
  riskLevel: ReviewRiskLevel;
  submittedAt: string;
  submittedBy: string | null;
  waitingHours: number;
  status: ReviewStatus;
}

export interface ReviewListResult {
  list: ReviewListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ReviewHit {
  type: string;
  level: string;
  snippet: string;
  suggestion: string;
}

export interface ReviewDetail {
  reviewId: string;
  status: ReviewStatus;
  submitNo: number;
  riskLevel: ReviewRiskLevel;
  submittedAt: string;
  submittedBy: string | null;
  reviewedAt: string | null;
  reviewerName: string | null;
  reviewNote: string | null;
  rejectReason: string | null;
  shop: { id: string; name: string };
  theme: {
    id: string;
    name: string;
    status: string;
    reviewStatus: string;
    contentReviewStatus: string;
  };
  snapshot: Partial<ThemeSnapshot> | null;
  current: ThemeSnapshot;
  diffFields: string[];
  ai: {
    riskLevel: ReviewRiskLevel;
    overall: string | null;
    checkedAt: string | null;
    requestId: string | null;
    hits: ReviewHit[];
  } | null;
  canDecide: boolean;
}

export interface ReviewListParams {
  status?: string;
  shopId?: string;
  riskLevel?: string;
  from?: string;
  to?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export const opsReviewApi = {
  list: (params: ReviewListParams): Promise<ReviewListResult> =>
    http.get<ReviewListResult>('/ops/themes/reviews', params as Record<string, unknown>),
  detail: (reviewId: string): Promise<ReviewDetail> =>
    http.get<ReviewDetail>(`/ops/themes/reviews/${reviewId}`),
  decide: (
    reviewId: string,
    payload: { decision: 'APPROVE' | 'REJECT'; note?: string; rejectReason?: string },
  ): Promise<{ reviewId: string; reviewStatus: string; decision: string; reviewedAt: string }> =>
    http.post(`/ops/themes/reviews/${reviewId}/decide`, payload),
  takeDown: (
    themeId: string,
    reason: string,
  ): Promise<{
    themeId: string;
    reviewStatus: string;
    themeStatus: string;
    affectedSlotCount: number;
  }> => http.post(`/ops/themes/${themeId}/take-down`, { reason }),
  shops: (): Promise<{ list: OpsShop[]; total: number }> =>
    http.get<{ list: OpsShop[]; total: number }>('/ops/shops'),
};
