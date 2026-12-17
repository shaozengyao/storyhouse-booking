import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

/** 换班原因（与小程序展示一一对应，禁止自由文本枚举） */
export const SHIFT_REASONS = ['TEMPORARY', 'SICK', 'TRANSPORT', 'OTHER'] as const;

export class CreateShiftRequestDto {
  @IsIn(SHIFT_REASONS as unknown as string[], {
    message: '换班原因仅支持 TEMPORARY/SICK/TRANSPORT/OTHER',
  })
  reason!: (typeof SHIFT_REASONS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '备注不超过 200 字' })
  note?: string;

  /** 指定替班人；不传表示让店长安排 */
  @IsOptional()
  @IsInt({ message: '替班人 ID 不合法' })
  @Min(1, { message: '替班人 ID 不合法' })
  toStaffId?: number;
}

export class RespondShiftDto {
  @IsIn(['ACCEPT', 'DECLINE'], { message: '回应仅支持 ACCEPT/DECLINE' })
  action!: 'ACCEPT' | 'DECLINE';
}

export class DecideShiftDto {
  /** 驳回理由（至少 5 个字，由 service 校验）；通过时为审批备注 */
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '备注不超过 200 字' })
  note?: string;

  /** 通过时可指定/改派替班人（申请未指定替班人时必须传） */
  @IsOptional()
  @IsInt({ message: '替班人 ID 不合法' })
  @Min(1, { message: '替班人 ID 不合法' })
  toStaffId?: number;
}
