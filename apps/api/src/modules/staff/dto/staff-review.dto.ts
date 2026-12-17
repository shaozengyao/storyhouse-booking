import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** 审批通过：备注可选 */
export class ReviewNoteDto {
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '备注不超过 200 字' })
  note?: string;
}

/** 驳回：理由必填 ≥5 字（产品 AC-21） */
export class ReviewReasonDto {
  @IsString()
  @MinLength(5, { message: '驳回理由至少 5 个字' })
  @MaxLength(200, { message: '驳回理由不超过 200 字' })
  reason!: string;
}
