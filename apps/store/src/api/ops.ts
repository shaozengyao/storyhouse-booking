import { http } from './http';
import type { ChecklistDetail, TaskItem } from '@/types/domain';

export interface TaskListResult {
  list: TaskItem[];
  summary: { pending: number; confirmed: number; declined: number };
}

export const tasksApi = {
  list: (params: Record<string, unknown>): Promise<TaskListResult> =>
    http.get<TaskListResult>('/tasks', params),
  accept: (taskId: string): Promise<{ taskId: string; status: string }> =>
    http.post(`/tasks/${taskId}/accept`),
  decline: (taskId: string, reason: string): Promise<{ taskId: string; status: string }> =>
    http.post(`/tasks/${taskId}/decline`, { reason }),
  checkin: (taskId: string): Promise<{ taskId: string; status: string }> =>
    http.post(`/tasks/${taskId}/checkin`),
};

export const checklistsApi = {
  get: (slotId: string, type = 'OPEN'): Promise<ChecklistDetail> =>
    http.get<ChecklistDetail>(`/checklists/${slotId}`, { type }),
  save: (
    slotId: string,
    type: string,
    items: Array<{ itemKey: string; checked: boolean; note?: string; photoUrl?: string }>,
  ): Promise<ChecklistDetail> => http.post<ChecklistDetail>(`/checklists/${slotId}/save`, { type, items }),
  complete: (slotId: string, type: string): Promise<ChecklistDetail> =>
    http.post<ChecklistDetail>(`/checklists/${slotId}/complete`, { type }),
};

export const reportsApi = {
  overview: (shopId: string, date?: string) =>
    http.get('/reports/overview', { shopId, date }),
  occupancy: (shopId: string, from?: string, to?: string) =>
    http.get('/reports/occupancy', { shopId, from, to }),
  groups: (shopId: string, from?: string, to?: string) =>
    http.get('/reports/groups', { shopId, from, to }),
  themes: (shopId: string, from?: string, to?: string) =>
    http.get('/reports/themes', { shopId, from, to }),
  channels: (shopId: string, from?: string, to?: string) =>
    http.get('/reports/channels', { shopId, from, to }),
};

export const aiApi = {
  flags: (shopId?: string) =>
    http.get<{
      provider: string;
      mock: boolean;
      model: string;
      imageModel: string;
      capabilities: Record<string, boolean>;
      entries: { tryon: boolean; shareCard: boolean; materials: boolean; compliance: boolean };
    }>('/ai/feature-flags', shopId ? { shopId } : undefined),
  createTryonTask: (themeId: string) =>
    http.post<{ taskId: string }>('/ai/tryon-tasks', { themeId }),
};

export const eventsApi = {
  track: (event: string, props: Record<string, unknown> = {}) =>
    http.post('/public/events', { event, ...props }).catch(() => undefined),
};
