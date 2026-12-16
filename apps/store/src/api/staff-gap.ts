import { http } from './http';

/** 补位邀请状态（与后端 npc_gap_invite.status 一致） */
export type GapInviteStatus = 'INVITED' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED';

export interface GapInviteBrief {
  inviteId: string;
  status: GapInviteStatus;
  invitedAt: string | null;
  respondedAt: string | null;
  declineReason: string | null;
}

export interface GapCandidate {
  staffId: string;
  name: string;
  phoneMasked: string | null;
  employmentType: string | null;
  roles: string[];
  score: number;
  level: 'PRIORITY' | 'NORMAL' | 'RISK';
  levelLabel: string;
  lastAttendAt: string | null;
  acceptCount: number;
  declineCount: number;
  noShowCount: number;
  onTimeCount: number;
  lateCount: number;
  invite: GapInviteBrief | null;
}

export interface GapRole {
  roleType: string;
  roleLabel: string;
  required: number;
  confirmed: number;
  pending: number;
  gap: number;
  candidates: GapCandidate[];
}

export interface GapBoard {
  slot: {
    slotId: string;
    shopId: string;
    themeName: string;
    roomName: string;
    status: string;
    startAt: string;
    endAt: string;
  };
  summary: { required: number; confirmed: number; pending: number; gap: number };
  roles: GapRole[];
  invites: Array<{
    inviteId: string;
    roleType: string;
    staffId: string;
    staffName: string;
    status: GapInviteStatus;
    invitedAt: string | null;
    respondedAt: string | null;
    declineReason: string | null;
  }>;
}

export interface GapInviteResult {
  slotId: string;
  roleType: string;
  invited: Array<{
    inviteId: string;
    staffId: string;
    staffName: string;
    deliveryStatus: 'MOCK_SENT' | 'EXTERNAL_BLOCKED' | 'PENDING';
    notificationId: string | null;
  }>;
  skipped: Array<{ staffId: string; staffName: string; reason: string }>;
  gap: number;
  /** 无真实通道时为 MOCK_SENT（落 notification_record，不假装已送达） */
  channel: string;
}

export const staffGapApi = {
  board: (slotId: string): Promise<GapBoard> =>
    http.get<GapBoard>(`/store/slots/${slotId}/staff-gap`),
  invite: (
    slotId: string,
    payload: { roleType: string; staffIds: string[] },
  ): Promise<GapInviteResult> =>
    http.post<GapInviteResult>(`/store/slots/${slotId}/staff-gap/invite`, payload),
};

export const GAP_INVITE_STATUS_LABEL: Record<GapInviteStatus, string> = {
  INVITED: '待回应',
  ACCEPTED: '已接受',
  DECLINED: '已拒绝',
  EXPIRED: '已过期',
  CANCELLED: '已取消',
};
