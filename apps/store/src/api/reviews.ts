import { http } from './http';
import { platformHttp } from './platform-http';
import type { ThemeSnapshot } from './shops';

/**
 * 审核工作台迁壳（brief §6）：/ops 与 /platform 复用同一组接口与页面。
 * 平台壳用独立令牌（platform token），因此按当前路径选择客户端，避免两套 token 串号。
 */
function inPlatformShell(): boolean {
  return typeof window !== 'undefined' && window.location.pathname.startsWith('/platform');
}

const opsClient = {
  get: <T>(url: string, params?: Record<string, unknown>): Promise<T> =>
    inPlatformShell()
      ? platformHttp.get<T>(url, params)
      : http.get<T>(url, params),
  post: <T>(url: string, data?: unknown): Promise<T> =>
    inPlatformShell() ? platformHttp.post<T>(url, data) : http.post<T>(url, data),
};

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
  /** 最近一次复核人（平台账号名或门店账号名） */
  reviewerName: string | null;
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
    opsClient.get<ReviewListResult>('/ops/themes/reviews', params as Record<string, unknown>),
  detail: (reviewId: string): Promise<ReviewDetail> =>
    opsClient.get<ReviewDetail>(`/ops/themes/reviews/${reviewId}`),
  decide: (
    reviewId: string,
    payload: { decision: 'APPROVE' | 'REJECT'; note?: string; rejectReason?: string },
  ): Promise<{ reviewId: string; reviewStatus: string; decision: string; reviewedAt: string }> =>
    opsClient.post(`/ops/themes/reviews/${reviewId}/decide`, payload),
  takeDown: (
    themeId: string,
    reason: string,
  ): Promise<{
    themeId: string;
    reviewStatus: string;
    themeStatus: string;
    affectedSlotCount: number;
  }> => opsClient.post(`/ops/themes/${themeId}/take-down`, { reason }),
  shops: (): Promise<{ list: OpsShop[]; total: number }> =>
    opsClient.get<{ list: OpsShop[]; total: number }>('/ops/shops'),
};
