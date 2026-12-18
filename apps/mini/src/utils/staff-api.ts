import { API_BASE_URL, getToken } from './api';
import { ensureClientGate, handleClientGateError } from './client-version';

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
export async function staffRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const token = options.token ?? getStaffToken();
  // B3-3c：员工分包同策略；不提供只读降级，低于最低版本直接进强制更新页
  const gate = await ensureClientGate({ platform: 'staff', baseUrl: API_BASE_URL, token });
  if (gate.blocked) {
    throw new Error(gate.message || '当前版本过低，请先更新小程序');
  }

  return new Promise<T>((resolve, reject) => {
    uni.request({
      url: buildUrl(path, options.query),
      method: options.method ?? 'GET',
      data: options.body as string | Record<string, unknown> | undefined,
      header: {
        'Content-Type': 'application/json',
        'x-client-platform': 'staff',
        'x-client-version': gate.clientVersion,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      timeout: 15000,
      success: (response) => {
        const envelope = response.data as { code: number; message: string; data: T };
        if (response.statusCode >= 400 || !envelope || envelope.code !== 0) {
          if (envelope?.code === 40301) {
            handleClientGateError(envelope.code, envelope.data, 'staff');
          }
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
  costumeNote?: string | null;
  themeName: string;
  roomName: string;
  startAt: string;
  endAt: string;
  /** 到场时间（call time）；未配置时接口按开场前 30 分钟推导 */
  callTime?: string;
  makeupMin?: number;
  makeupEndAt?: string;
  releaseAt?: string;
  defaultCallTime?: boolean;
  status: 'OPEN' | 'ACCEPTED' | 'CHECKED_IN' | 'DONE' | 'PENDING_REASSIGN' | 'ABSENT' | 'CANCELLED';
  rawStatus: string;
  /** 冲突挂起子态：PENDING 时任务仍是 OPEN，等待店长确认 */
  conflictHold?: 'NONE' | 'PENDING' | 'RELEASED';
  holdExpiresAt?: string | null;
  statusLabel?: string;
  feeAmount: number;
  feeBase?: number;
  feeMakeup?: number;
  feeWait?: number;
  feeTransport?: number;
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
  /** 请假与任务联动：该时段仍挂在本人名下的场次（接口按任务实时返回） */
  affectedTasks?: Array<{
    taskId: string;
    themeName: string;
    roleType: string;
    characterName: string | null;
    startAt: string;
    endAt: string;
    status: string;
    statusLabel: string;
  }>;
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

/** ---------------------------------------------------------------- 我的场次 */

export interface ScheduleFee {
  base: number;
  makeup: number;
  transport: number;
  wait: number;
  waitReference: number;
  waitCounted: boolean;
  total: number;
  consistent: boolean;
}

export interface ScheduleItem {
  taskId: string;
  date: string;
  shopId: string;
  shopName: string;
  themeName: string;
  roomName: string;
  roleType: string;
  roleLabel: string;
  characterName: string | null;
  costumeNote: string | null;
  note: string | null;
  status: StaffTask['status'];
  statusLabel: string;
  callTime: string;
  makeupMin: number;
  makeupEndAt: string;
  showAt: string;
  releaseAt: string;
  defaultCallTime: boolean;
  standbyMinutes: number;
  standbyOngoing: boolean;
  standbySince: string | null;
  fee: ScheduleFee;
}

export interface ScheduleDay {
  date: string;
  weekday: string;
  isToday: boolean;
  items: ScheduleItem[];
  leaves: Array<{ id: string; startAt: string; endAt: string; type: string; status: string }>;
}

export interface ScheduleResult {
  from: string;
  to: string;
  days: ScheduleDay[];
  summary: { taskCount: number; standbyMinutes: number; pendingCount: number };
}

export function fetchSchedule(from: string, to: string) {
  return staffRequest<ScheduleResult>('/staff/schedule', { query: { from, to } });
}

export type TaskTimeEvent =
  | 'ARRIVED'
  | 'MAKEUP_START'
  | 'READY'
  | 'STANDBY_START'
  | 'STANDBY_END'
  | 'SHOW_START'
  | 'SHOW_END'
  | 'RELEASED';

export interface TimelineResult {
  task: ScheduleItem;
  logs: Array<{
    id: string;
    event: TaskTimeEvent;
    eventLabel: string;
    occurredAt: string;
    actorType: string;
    note: string | null;
  }>;
  standby: { minutes: number; ongoing: boolean; since: string | null; referenceFee: number };
  nextActions: Array<{ event: TaskTimeEvent; label: string }>;
}

export function fetchTimeline(taskId: string) {
  return staffRequest<TimelineResult>(`/staff/tasks/${taskId}/timeline`);
}

export function appendTimeLog(taskId: string, event: TaskTimeEvent, note?: string) {
  return staffRequest<{
    taskId: string;
    recordId: string;
    event: TaskTimeEvent;
    eventLabel: string;
    occurredAt: string;
    taskStatus: string;
    idempotent: boolean;
  }>(`/staff/tasks/${taskId}/time-logs`, { method: 'POST', body: { event, note } });
}

/** ---------------------------------------------------------------- 换班 */

export interface ShiftItem {
  id: string;
  taskId: string;
  themeName: string;
  roomName: string;
  roleType: string;
  startAt: string;
  endAt: string;
  callTime: string | null;
  fromStaffId: string;
  fromName: string;
  toStaffId: string | null;
  toName: string | null;
  reason: string;
  reasonLabel: string;
  note: string | null;
  status: 'PENDING' | 'TARGET_ACCEPTED' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
  statusLabel: string;
  direction: 'INCOMING' | 'OUTGOING';
  reviewNote: string | null;
  expiresAt: string | null;
  newTaskId: string | null;
  createdAt: string | null;
}

export interface ShiftCandidates {
  tasks: Array<{
    taskId: string;
    themeName: string;
    roomName: string;
    roleType: string;
    characterName: string | null;
    startAt: string;
    endAt: string;
    callTime: string;
    swapDeadline: string;
  }>;
  staff: Array<{ staffId: string; name: string; roleType: string }>;
  task?: { taskId: string; roleType: string; callTime: string; startAt: string; swapDeadline: string };
}

export function fetchShiftCandidates(taskId?: string) {
  return staffRequest<ShiftCandidates>('/staff/shifts/candidates', { query: { taskId } });
}

export function fetchShifts() {
  return staffRequest<{ items: ShiftItem[] }>('/staff/shifts');
}

export function createShiftRequest(
  taskId: string,
  body: { reason: string; note?: string; toStaffId?: number },
) {
  return staffRequest<{
    requestId: string;
    status: string;
    statusLabel: string;
    reasonLabel: string;
    toStaffId: string | null;
    expiresAt: string | null;
  }>(`/staff/shifts/tasks/${taskId}`, { method: 'POST', body });
}

export function respondShift(id: string, action: 'ACCEPT' | 'DECLINE') {
  return staffRequest<{ requestId: string; status: string; statusLabel: string }>(
    `/staff/shifts/${id}/respond`,
    { method: 'POST', body: { action } },
  );
}

export function cancelShift(id: string) {
  return staffRequest<{ requestId: string; status: string }>(`/staff/shifts/${id}/cancel`, {
    method: 'POST',
    body: {},
  });
}

export function fetchShiftInbox() {
  return staffRequest<{ items: ShiftItem[] }>('/staff/shifts/inbox');
}

export function decideShift(
  id: string,
  action: 'approve' | 'reject',
  body: { note?: string; toStaffId?: number },
) {
  return staffRequest<{ requestId: string; status: string; newTaskId?: string }>(
    `/staff/shifts/${id}/${action}`,
    { method: 'POST', body },
  );
}

/** ---------------------------------------------------------------- 按场结算单 */

export interface SettlementLine {
  key: 'BASE' | 'MAKEUP' | 'WAIT' | 'TRANSPORT';
  label: string;
  amount: number;
  counted: boolean;
  note?: string;
}

export interface SettlementItem {
  taskId: string;
  shopId: string;
  shopName: string;
  slotId: string;
  themeName: string;
  roomName: string;
  roleType: string;
  characterName: string | null;
  costumeNote: string | null;
  startAt: string;
  endAt: string;
  status: 'DONE' | 'SETTLING' | 'SETTLED';
  statusLabel: string;
  feeBase: number;
  feeMakeup: number;
  feeTransport: number;
  waitMinutes: number;
  waitReference: number;
  waitCounted: boolean;
  lines: SettlementLine[];
  detailSum: number;
  total: number;
  consistent: boolean;
}

export interface SettlementResult {
  month: string;
  items: SettlementItem[];
  totalAmount: number;
  totalCount: number;
  settledAmount: number;
  waitReferenceTotal: number;
  consistent: boolean;
  notice: string;
}

export function fetchSettlement(month?: string) {
  return staffRequest<SettlementResult>('/staff/settlement', { query: { month } });
}

export function fetchSettlementDetail(taskId: string) {
  return staffRequest<SettlementItem & { formula: string; checkedAt: string }>(
    `/staff/settlement/${taskId}`,
  );
}

/** ---------------------------------------------------------------- 补位邀请（B2.5 ⑤） */

export interface GapInviteItem {
  inviteId: string;
  slotId: string;
  roleType: string;
  roleLabel: string;
  status: 'SENT' | 'ACCEPTED';
  shopName: string;
  themeName: string;
  roomName: string;
  startAt: string;
  endAt: string;
  callTime: string;
  expiresAt: string;
  expired: boolean;
  cooldownUntil: string | null;
  taskId: string | null;
  declineReason: string | null;
  invitedAt: string | null;
}

export function fetchGapInvites() {
  return staffRequest<{ items: GapInviteItem[] }>('/staff/gap-invites');
}

export function respondGapInvite(inviteId: string, action: 'ACCEPT' | 'DECLINE', declineReason?: string) {
  return staffRequest<{
    inviteId: string;
    status: string;
    taskId: string | null;
    slotId: string;
    requiredRole?: string;
    gap?: number;
    cooldownUntil?: string | null;
    credit?: { applied: boolean; delta: number; scoreAfter: number | null; error: string | null };
  }>(`/staff/gap-invites/${inviteId}/respond`, { method: 'POST', body: { action, declineReason } });
}

/** 员工页统一守卫：未绑定回绑定页 */
export function ensureStaffSession(): boolean {
  if (!getStaffToken()) {
    uni.redirectTo({ url: '/staff/pages/bind/index' });
    return false;
  }
  return true;
}

/**
 * 静默恢复员工会话（P1）：新会话或本地令牌丢失时，用玩家身份换回员工令牌。
 * 本地已有员工令牌直接通过；未绑定/已停用返回 false，由调用方回落绑定页。
 */
export async function restoreStaffSession(): Promise<boolean> {
  if (getStaffToken()) {
    return true;
  }
  const playerToken = getToken();
  if (!playerToken) {
    return false;
  }
  try {
    const result = await staffRequest<{ accessToken: string; staff: StaffProfile }>(
      '/staff/auth/session',
      { method: 'POST', body: {}, token: playerToken },
    );
    if (!result?.accessToken) {
      return false;
    }
    setStaffToken(result.accessToken);
    return true;
  } catch {
    return false;
  }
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

export const TIME_EVENT_LABEL: Record<string, string> = {
  ARRIVED: '到场',
  MAKEUP_START: '开始妆造',
  READY: '妆造就绪',
  STANDBY_START: '开始等戏',
  STANDBY_END: '结束等戏',
  SHOW_START: '开演',
  SHOW_END: '下场',
  RELEASED: '收工',
};

export const SHIFT_STATUS_LABEL: Record<string, string> = {
  PENDING: '待替班人确认',
  TARGET_ACCEPTED: '待店长审批',
  APPROVED: '已通过',
  REJECTED: '已驳回',
  EXPIRED: '已过期',
  CANCELLED: '已撤销',
};

export const SHIFT_REASON_LABEL: Record<string, string> = {
  TEMPORARY: '临时有事',
  SICK: '身体不适',
  TRANSPORT: '交通原因',
  OTHER: '其他',
};

export const SETTLEMENT_STATUS_LABEL: Record<string, string> = {
  // DONE=本场已完成、结算单未开始；与「我的收入」同口径，不写成待门店确认
  DONE: '待结算',
  SETTLING: '结算中',
  SETTLED: '已结算',
};

export function labelOf(map: Record<string, string>, key: string | null | undefined): string {
  if (!key) {
    return '—';
  }
  return map[key] ?? '—';
}
