import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** 4-10 审核结论：通过 / 驳回 */
export class ReviewDecisionDto {
  @IsIn(['APPROVE', 'REJECT'], { message: '审核结论仅支持通过或驳回' })
  decision!: 'APPROVE' | 'REJECT';

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: '审核备注最多 500 个字' })
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '驳回原因最多 200 个字' })
  rejectReason?: string;
}

/** 4-11 下线：原因必填 5-200 字 */
export class TakeDownDto {
  @IsString()
  @MinLength(5, { message: '下线原因至少 5 个字' })
  @MaxLength(200, { message: '下线原因最多 200 个字' })
  reason!: string;
}
