import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class ApproveRefundDto {
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '审批备注不超过 200 字' })
  note?: string;
}

export class RejectRefundDto {
  @IsString({ message: '请填写驳回原因，玩家会看到这段说明' })
  @MinLength(5, { message: '请填写驳回原因（至少 5 个字）' })
  @MaxLength(200, { message: '驳回原因不超过 200 字' })
  reason!: string;
}

export class RetryRefundDto {
  /** 已重试 3 次后必须二次确认，否则返回 40900 */
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;
}

export class ManualRefundDto {  @IsInt({ message: '登记金额需为整数（分）' })
  @Min(1)
  amount!: number;

  @IsOptional()
  @IsIn(['CASH', 'TRANSFER', 'OFFLINE_TRANSFER', 'OTHER'], { message: '退款方式不合法' })
  payMethod?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '登记备注不超过 100 字' })
  note?: string;

  /** 兼容旧字段名（收银端曾用 collectedNote） */
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '登记备注不超过 100 字' })
  collectedNote?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '凭证号不超过 64 字' })
  voucherNo?: string;
}

/** B2.7-2 门店新建分项退款：整单（票款 + 可退加购）或只退指定加购项 */
export class CreateItemizedRefundDto {
  @IsString({ message: '请指定订单' })
  orderId!: string;

  @IsIn(['FULL', 'ADDON'], { message: '退款范围不合法' })
  scope!: 'FULL' | 'ADDON';

  @IsOptional()
  @IsArray({ message: '加购项参数不合法' })
  @IsString({ each: true, message: '加购项参数不合法' })
  addonIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '退款原因不超过 200 字' })
  reason?: string;
}
