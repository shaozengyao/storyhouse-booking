import { API_BASE_URL, getToken } from './api';

const STAFF_TOKEN_KEY = 'sh_staff_token';

export function getStaffToken(): string {
  return uni.getStorageSync(STAFF_TOKEN_KEY) || '';
}

export function setStaffToken(token: string): void {
  uni.setStorageSync(STAFF_TOKEN_KEY, token);
}

export function clearStaffToken(): void {
  uni.removeStorageSync(STAFF_TOKEN_KEY);
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  token?: string;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const pairs = Object.entries(query ?? {})
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return `${API_BASE_URL}${path}${pairs.length ? `?${pairs.join('&')}` : ''}`;
}

/** 员工请求：只调 /staff/*，与玩家 request 完全分开（避免误调 /api/mini） */
export function staffRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const token = options.token ?? getStaffToken();
  return new Promise<T>((resolve, reject) => {
    uni.request({
      url: buildUrl(path, options.query),
      method: options.method ?? 'GET',
      data: options.body as string | Record<string, unknown> | undefined,
      header: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      timeout: 15000,
      success: (response) => {
        const envelope = response.data as { code: number; message: string; data: T };
        if (response.statusCode >= 400 || !envelope || envelope.code !== 0) {
          const failure = new Error(envelope?.message || `请求失败（${response.statusCode}）`);
          (failure as Error & { data?: unknown }).data = envelope?.data;
          reject(failure);
          return;
        }
        resolve(envelope.data);
      },
      fail: (error) => reject(new Error(error.errMsg || '网络连接异常，请稍后重试')),
    });
  });
}

/** 员工绑定：用玩家令牌调用，成功返回员工令牌 */
export function bindStaff(input: {
  scene?: string;
  code?: string;
  phone: string;
  smsCode: string;
}) {
  return staffRequest<{ accessToken: string; staff: StaffProfile }>('/staff/auth/bind', {
    method: 'POST',
    body: input,
    token: getToken(),
  });
}

/** 玩家侧入口卡：只取绑定态 */
export function fetchStaffEntry() {
  return staffRequest<{
    bound: boolean;
    featureEnabled: boolean;
    pendingCount?: number;
    canApprove?: boolean;
    staff?: { name: string; role: string; roleLabel: string; shopName: string; status: string };
  }>('/mini/staff/entry', { token: getToken() });
}

export interface StaffProfile {
  staffId: string;
  name: string;
  phoneMasked: string;
  role: string;
  roleLabel: string;
  shopId: string;
  shopName: string;
  status: string;
  canApprove: boolean;
}

export interface StaffTask {
  id: string;
  slotId: string;
  roleType: string;
  characterName: string | null;
  themeName: string;
  roomName: string;
  startAt: string;
  endAt: string;
  status: 'OPEN' | 'ACCEPTED' | 'CHECKED_IN' | 'DONE' | 'PENDING_REASSIGN' | 'ABSENT' | 'CANCELLED';
  rawStatus: string;
  /** 冲突挂起子态：PENDING 时任务仍是 OPEN，等待店长确认 */
  conflictHold?: 'NONE' | 'PENDING' | 'RELEASED';
  holdExpiresAt?: string | null;
  statusLabel?: string;
  feeAmount: number;
  declineReason: string | null;
  note: string | null;
  action: string;
  playerCount?: number;
}

export interface TaskListResult {
  date: string;
  items: StaffTask[];
  counts: {
    pending: number;
    accepted: number;
    checkedIn: number;
    done: number;
    reassign: number;
    shopOpen: number;
  };
  scope: 'SELF' | 'SHOP';
}

export function fetchTasks(date?: string, scope?: string) {
  return staffRequest<TaskListResult>('/staff/tasks', { query: { date, scope } });
}

export function fetchTaskDetail(id: string) {
  return staffRequest<StaffTask>(`/staff/tasks/${id}`);
}

export function acceptTask(id: string, confirmConflict = false) {
  return staffRequest<{ taskId: string; status: string; holdExpiresAt?: string; idempotent?: boolean }>(
    `/staff/tasks/${id}/accept`,
    {
      method: 'POST',
      body: { confirmConflict },
    },
  );
}

/** 撤销冲突挂起：任务回 OPEN，可重新发起 */
export function cancelTaskHold(id: string) {
  return staffRequest<{ taskId: string; status: string; conflictHold: string }>(
    `/staff/tasks/${id}/hold/cancel`,
    { method: 'POST', body: {} },
  );
}

export function rejectTask(id: string, reason: string, remark?: string) {
  return staffRequest<{ taskId: string; status: string; replacementTaskId: string }>(
    `/staff/tasks/${id}/reject`,
    { method: 'POST', body: { reason, remark } },
  );
}

export function completeTask(id: string) {
  return staffRequest<{ taskId: string; status: string; feeAmount: number }>(
    `/staff/tasks/${id}/complete`,
    { method: 'POST', body: {} },
  );
}

export interface AttendanceMonth {
  month: string;
  items: Array<{
    id: string;
    date: string;
    type: 'IN' | 'OUT';
    punchAt: string;
    source: string;
    status: string;
    taskId: string | null;
    lateMinutes: number;
    earlyLeave: boolean;
    distance: number | null;
  }>;
  missingDays: string[];
  missingOuts: Array<{
    date: string;
    checkInAt: string | null;
    dueAt: string | null;
    taskId: string | null;
    settled: boolean;
  }>;
  appeals: Array<{
    id: string;
    date: string;
    type: 'IN' | 'OUT';
    targetAt: string;
    reason: string;
    status: string;
    reviewNote: string | null;
    createdAt: string;
  }>;
}

export function punch(type: 'check-in' | 'check-out', body: Record<string, unknown>) {
  return staffRequest<{
    recordId: string;
    status: string;
    punchAt: string;
    idempotent: boolean;
    lateMinutes: number;
  }>(`/staff/attendance/${type}`, { method: 'POST', body });
}

export function fetchAttendance(month?: string) {
  return staffRequest<AttendanceMonth>('/staff/attendance', { query: { month } });
}

export function createAppeal(body: {
  date: string;
  type: 'IN' | 'OUT';
  actualTime: string;
  reason: string;
  photo?: string;
}) {
  return staffRequest<{ appealId: string; status: string }>('/staff/attendance/appeals', {
    method: 'POST',
    body,
  });
}

export interface LeaveItem {
  id: string;
  startAt: string;
  endAt: string;
  type: string;
  reason: string | null;
  status: string;
  approverName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  conflictTaskIds: string[];
  /** 唯一店长本人请假生成的平台确认工单号（OPS-xxxx） */
  platformTicketNo?: string | null;
  createdAt: string;
}

export function fetchLeaves(month?: string) {
  return staffRequest<{ month: string; items: LeaveItem[] }>('/staff/leaves', { query: { month } });
}

export function createLeave(body: {
  type: string;
  startAt: string;
  endAt: string;
  reason: string;
  photo?: string;
  conflictAck?: boolean;
}) {
  return staffRequest<{
    leaveId: string;
    status: string;
    conflicts: Array<{ taskId: string; themeName: string; startAt: string }>;
    platformTicketNo?: string | null;
  }>('/staff/leaves', { method: 'POST', body });
}

export function cancelLeave(id: string, reason?: string) {
  return staffRequest<{ leaveId: string; status: string }>(`/staff/leaves/${id}/cancel`, {
    method: 'POST',
    body: { reason },
  });
}

export interface PendingResult {
  leaves: Array<{
    id: string;
    staffId: string;
    staffName: string;
    phoneMasked: string | null;
    startAt: string;
    endAt: string;
    type: string;
    reason: string | null;
    conflictCount: number;
    platformTicketNo?: string | null;
    createdAt: string;
  }>;
  appeals: Array<{
    id: string;
    staffId: string;
    staffName: string;
    phoneMasked: string | null;
    date: string;
    type: 'IN' | 'OUT';
    targetAt: string;
    reason: string;
    createdAt: string;
  }>;
}

export function fetchPending(type?: 'leave' | 'appeal') {
  return staffRequest<PendingResult>('/staff/leaves/pending', { query: { type } });
}

export function approveLeave(id: string, note?: string) {
  return staffRequest<{ leaveId: string; status: string; affectedTaskIds: string[] }>(
    `/staff/leaves/${id}/approve`,
    { method: 'POST', body: { note } },
  );
}

export function rejectLeave(id: string, reason: string) {
  return staffRequest<{ leaveId: string; status: string }>(`/staff/leaves/${id}/reject`, {
    method: 'POST',
    body: { reason },
  });
}

export function approveAppeal(id: string, note?: string) {
  return staffRequest<{ appealId: string; status: string }>(`/staff/attendance/appeals/${id}/approve`, {
    method: 'POST',
    body: { note },
  });
}

export function rejectAppeal(id: string, reason: string) {
  return staffRequest<{ appealId: string; status: string }>(`/staff/attendance/appeals/${id}/reject`, {
    method: 'POST',
    body: { reason },
  });
}

export interface IncomeResult {
  month: string;
  totalAmount: number;
  totalCount: number;
  settledAmount: number;
  notice: string;
  items: Array<{
    taskId: string;
    themeName: string;
    roomName: string;
    roleType: string;
    startAt: string;
    amount: number;
    status: string;
    statusLabel: string;
  }>;
}

export function fetchIncome(month?: string) {
  return staffRequest<IncomeResult>('/staff/income', { query: { month } });
}

export function fetchStaffMe() {
  return staffRequest<StaffProfile>('/staff/me');
}

/** 员工页统一守卫：未绑定回绑定页 */
export function ensureStaffSession(): boolean {
  if (!getStaffToken()) {
    uni.redirectTo({ url: '/staff/pages/bind/index' });
    return false;
  }
  return true;
}

export function yuan(fen: number): string {
  return (fen / 100).toFixed(2);
}

export function formatTime(iso: string): string {
  return iso ? `${iso.slice(5, 10)} ${iso.slice(11, 16)}` : '';
}

/** 状态/类型中文化：接口只返回枚举，展示层统一走这里，禁止直出英文 */
export const LEAVE_TYPE_LABEL: Record<string, string> = {
  SICK: '病假',
  PERSONAL: '事假',
  COMPENSATORY: '调休',
  OTHER: '其他',
};

export const LEAVE_STATUS_LABEL: Record<string, string> = {
  PENDING: '待审批',
  APPROVED: '已通过',
  REJECTED: '已驳回',
  CANCELLED: '已撤销',
};

export const APPEAL_STATUS_LABEL: Record<string, string> = {
  PENDING: '待审批',
  VALID: '已补卡',
  MISSING_OUT: '缺卡',
  REJECTED: '已驳回',
  REVOKED: '已撤销',
};

export const ATTENDANCE_TYPE_LABEL: Record<string, string> = {
  IN: '上班',
  OUT: '下班',
};

export const TASK_STATUS_LABEL: Record<string, string> = {
  OPEN: '待接单',
  ACCEPTED: '已接单',
  CHECKED_IN: '已到岗',
  DONE: '已完成',
  PENDING_REASSIGN: '待改派',
  ABSENT: '缺岗',
  CANCELLED: '已取消',
};

export const INCOME_STATUS_LABEL: Record<string, string> = {
  PENDING: '待结算',
  SETTLED: '已结算',
  PAID: '已发放',
  VOID: '已作废',
};

export function labelOf(map: Record<string, string>, key: string | null | undefined): string {
  if (!key) {
    return '—';
  }
  return map[key] ?? '—';
}
