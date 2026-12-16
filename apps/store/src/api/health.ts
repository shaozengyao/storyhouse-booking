import { http } from './http';
import type { HealthResult } from '@/types/api';

export const healthApi = {
  check: (): Promise<HealthResult> => http.get<HealthResult>('/health'),
};
