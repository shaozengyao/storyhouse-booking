import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

/** 缺口角色：与 slot_role_requirement.role_type、门店派单枚举保持同一口径 */
export const GAP_ROLE_TYPES = ['DM', 'NPC', 'CONTROL', 'MAKEUP'] as const;

/** 门店登记出勤：只改 attendance_status，不改 task.status（R4-1） */
export const ATTENDANCE_STATUSES = ['PRESENT', 'LATE', 'ABSENT'] as const;

export class GapInviteDto {
  @IsIn(GAP_ROLE_TYPES as unknown as string[], {
    message: '角色仅支持 DM/NPC/CONTROL/MAKEUP',
  })
  roleType!: (typeof GAP_ROLE_TYPES)[number];

  /** 候选人（staff.id），一次最多 3 人（规格 §4.2 L645） */
  @IsArray({ message: '请选择候选人' })
  @ArrayNotEmpty({ message: '请至少选择 1 位候选人' })
  @ArrayMaxSize(3, { message: '一次最多邀请 3 人' })
  @IsInt({ each: true, message: '候选人 ID 不合法' })
  @Min(1, { each: true, message: '候选人 ID 不合法' })
  staffIds!: number[];
}

/**
 * 员工响应（唯一入口 `/staff/gap-invites/:inviteId/respond`，R4-2）：
 * 只接受 action + declineReason，**不接受 taskId**。
 */
export class GapRespondDto {
  @IsIn(['ACCEPT', 'DECLINE'], { message: '回应仅支持 ACCEPT/DECLINE' })
  action!: 'ACCEPT' | 'DECLINE';

  /** 拒绝原因：员工端必填（≤200 字），用于门店改派与追溯 */
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '原因不超过 200 字' })
  declineReason?: string;
}

/** 门店登记出勤（`POST /store/tasks/:taskId/attendance`） */
export class AttendanceDto {
  @IsIn(ATTENDANCE_STATUSES as unknown as string[], {
    message: '出勤状态仅支持 PRESENT/LATE/ABSENT',
  })
  attendanceStatus!: (typeof ATTENDANCE_STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '备注不超过 200 字' })
  reason?: string;
}
