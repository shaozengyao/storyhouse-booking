import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MOBILE_PATTERN = /^1\d{10}$/;

/** OPS-01 开户：在指定租户下开门店并初始化店长账号 */
export class CreateShopDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '租户 ID 不合法' })
  tenantId?: string;

  @IsString()
  @MinLength(2, { message: '门店名至少 2 个字' })
  @MaxLength(40, { message: '门店名最多 40 个字' })
  name!: string;

  @IsString()
  @MinLength(2, { message: '城市至少 2 个字' })
  @MaxLength(32, { message: '城市最多 32 个字' })
  city!: string;

  @IsString()
  @MinLength(5, { message: '地址至少 5 个字' })
  @MaxLength(200, { message: '地址最多 200 个字' })
  address!: string;

  @IsString()
  @MaxLength(20, { message: '电话最多 20 个字符' })
  phone!: string;

  @IsOptional()
  @IsString()
  @Matches(TIME_PATTERN, { message: '营业开始时间格式应为 HH:mm' })
  businessOpenTime?: string;

  @IsOptional()
  @IsString()
  @Matches(TIME_PATTERN, { message: '营业结束时间格式应为 HH:mm' })
  businessCloseTime?: string;

  @IsString()
  @Matches(MOBILE_PATTERN, { message: '店长手机号应为 11 位手机号' })
  managerPhone!: string;

  @IsString()
  @MinLength(2, { message: '店长姓名至少 2 个字' })
  @MaxLength(40, { message: '店长姓名最多 40 个字' })
  managerName!: string;
}

/** OPS-01b 复核：通过 → READY；驳回 → 退回 PENDING 并填原因 */
export class OnboardDecisionDto {
  @IsIn(['APPROVE', 'REJECT'], { message: '复核结论仅支持通过或驳回' })
  decision!: 'APPROVE' | 'REJECT';

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '复核意见最多 200 个字' })
  reason?: string;
}
