import { platformHttp } from './platform-http';
import type {
  PlatformLoginPayload,
  PlatformLoginResult,
  PlatformOpsSummary,
  PlatformTenant,
  PlatformUser,
} from '@/types/platform';

export const platformAuthApi = {
  login: (payload: PlatformLoginPayload): Promise<PlatformLoginResult> =>
    platformHttp.post<PlatformLoginResult>('/ops/auth/login', payload),
  me: (): Promise<PlatformUser> => platformHttp.get<PlatformUser>('/ops/auth/me'),
  /** 无状态令牌：服务端 204，前端清 token 即可 */
  logout: (): Promise<void> => platformHttp.post<void>('/ops/auth/logout'),
};

export const platformOpsApi = {
  tenants: (): Promise<{ list: PlatformTenant[]; total: number }> =>
    platformHttp.get<{ list: PlatformTenant[]; total: number }>(
      '/ops/tenants',
      undefined,
      { noRedirect: true, silent: true },
    ),
  /** 平台经营数据：订单 / 核销 / 退款 / 实收，按店汇总 */
  summary: (date?: string): Promise<PlatformOpsSummary> =>
    platformHttp.get<PlatformOpsSummary>(
      '/ops/reports/summary',
      date ? { date } : undefined,
      { noRedirect: true, silent: true },
    ),
};
