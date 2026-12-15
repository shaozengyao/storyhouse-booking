import { IsBoolean, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class PrepayDto {
  @IsString({ message: '订单不能为空' })
  @Matches(/^\d+$/, { message: '订单 ID 不合法' })
  orderId!: string;
}

export class PaymentCallbackDto {
  @IsString({ message: '商户单号不能为空' })
  @MaxLength(32)
  outTradeNo!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  providerTxnId?: string;

  /** 模拟支付结果，默认成功 */
  @IsOptional()
  @IsBoolean()
  success?: boolean;
}
