import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** 请假类型：事假/病假/调休/其他（COMPENSATORY 由 migration-b2-1-fix.sql 扩枚举） */
export const LEAVE_TYPES = ['SICK', 'PERSONAL', 'COMPENSATORY', 'OTHER'] as const;

export class CreateLeaveDto {
  @IsIn(LEAVE_TYPES as unknown as string[], {
    message: '请假类型仅支持 SICK/PERSONAL/COMPENSATORY/OTHER',
  })
  type!: (typeof LEAVE_TYPES)[number];

  @Matches(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/, {
    message: '请假开始时间格式应为 YYYY-MM-DD HH:mm',
  })
  startAt!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/, {
    message: '请假结束时间格式应为 YYYY-MM-DD HH:mm',
  })
  endAt!: string;

  @IsString()
  @MinLength(5, { message: '请假原因至少 5 个字' })
  @MaxLength(200, { message: '请假原因不超过 200 字' })
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  photo?: string;

  /** 与已确认任务冲突时，必须显式确认由店长改派 */
  @IsOptional()
  @IsBoolean()
  conflictAck?: boolean;
}
