import { IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

export class PrepayDto {
  @IsString({ message: '订单不能为空' })
  @Matches(/^\d+$/, { message: '订单 ID 不合法' })
  orderId!: string;
}

export class PaymentCallbackDto {
  @IsString({ message: '商户单号不能为空' })
  @MaxLength(32)
  outTradeNo!: string;

  /** 支付金额（分）：必须与支付流水一致，防止篡改金额 */
  @IsInt({ message: '支付金额不合法' })
  @Min(1, { message: '支付金额必须大于 0' })
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  providerTxnId?: string;

  /** 支付结果，默认成功 */
  @IsOptional()
  @IsBoolean()
  success?: boolean;
}

export class MockSettleDto {
  @IsString({ message: '订单不能为空' })
  @Matches(/^\d+$/, { message: '订单 ID 不合法' })
  orderId!: string;
}
