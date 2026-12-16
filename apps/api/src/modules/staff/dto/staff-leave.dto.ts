import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** 请假类型：库内 ENUM 仅有 SICK/PERSONAL/OTHER，调休等归 OTHER + 事由说明 */
export const LEAVE_TYPES = ['SICK', 'PERSONAL', 'OTHER'] as const;

export class CreateLeaveDto {
  @IsIn(LEAVE_TYPES as unknown as string[], { message: '请假类型仅支持 SICK/PERSONAL/OTHER' })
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
