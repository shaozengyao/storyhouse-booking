import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export const REJECT_REASONS = [
  'TEMPORARY',
  'UNFAMILIAR',
  'SICK',
  'TIME_CONFLICT',
  'OTHER',
] as const;

export class AcceptTaskDto {
  /** 时间冲突时用户勾选"仍要接单"：记录确认留痕，不产生第二条任务 */
  @IsOptional()
  @IsBoolean()
  confirmConflict?: boolean;
}

export class RejectTaskDto {
  @IsIn(REJECT_REASONS as unknown as string[], {
    message: '拒单原因仅支持 TEMPORARY/UNFAMILIAR/SICK/TIME_CONFLICT/OTHER',
  })
  reason!: (typeof REJECT_REASONS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '备注不超过 200 字' })
  remark?: string;
}
