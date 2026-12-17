import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const RESOLUTION_CODES = ['SUPPLEMENT', 'SUSPEND', 'IGNORE'] as const;
export type ResolutionCode = (typeof RESOLUTION_CODES)[number];

/** 手工触发日终对账：按门店 × 日；不传门店时按当前账号授权门店执行（AC-B32-08）。 */
export class CreateReconcileRunDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '门店 ID 不合法' })
  shopId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50, { message: '单次最多对账 50 家门店' })
  @IsString({ each: true })
  @Matches(/^\d+$/, { each: true, message: '门店 ID 不合法' })
  shopIds?: string[];

  @IsOptional()
  @IsString()
  @Matches(DATE_PATTERN, { message: '对账日期格式应为 YYYY-MM-DD' })
  date?: string;
}

/** 差异结案：必须给结论（补录/挂账/忽略）+ 原因（AC-B32-07）。 */
export class ResolveReconcileDiffDto {
  @IsIn(RESOLUTION_CODES as unknown as string[], {
    message: '结案结论仅支持 SUPPLEMENT/SUSPEND/IGNORE',
  })
  resolution!: ResolutionCode;

  @IsString()
  @MinLength(2, { message: '结案原因至少 2 个字符' })
  @MaxLength(200, { message: '结案原因不能超过 200 个字符' })
  reason!: string;
}
