import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** 收款方式统一入参：TRANSFER 落库为 OFFLINE_TRANSFER（Q-04） */
export const PAY_METHODS = ['WECHAT', 'CASH', 'TRANSFER', 'OFFLINE_TRANSFER', 'GROUPON', 'OTHER'] as const;

export class CashierCreateOrderDto {
  @IsString({ message: '场次不能为空' })
  @Matches(/^\d+$/, { message: '场次 ID 不合法' })
  slotId!: string;

  @IsIn(['PACKAGE', 'GROUP'], { message: '订单模式只能是 PACKAGE 或 GROUP' })
  mode!: 'PACKAGE' | 'GROUP';

  @IsInt({ message: '人数需为整数' })
  @Min(1, { message: '人数至少 1 人' })
  @Max(30, { message: '人数不超过 30 人' })
  seats!: number;

  @IsString({ message: '联系人姓名不能为空' })
  @MaxLength(20, { message: '联系人姓名不超过 20 字' })
  contactName!: string;

  @IsString({ message: '联系人手机号不能为空' })
  @Matches(/^1[3-9]\d{9}$/, { message: '请填写 11 位手机号，用于到店核对' })
  contactPhone!: string;

  @IsIn(['IMMEDIATE', 'LATER'], { message: '收款时机只能是 IMMEDIATE 或 LATER' })
  collectMode!: 'IMMEDIATE' | 'LATER';

  @IsOptional()
  @IsIn(PAY_METHODS as unknown as string[], { message: '收款方式不合法' })
  payMethod?: string;

  @IsOptional()
  @IsInt({ message: '实收金额需为整数（分）' })
  @Min(0)
  paidAmount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '收款备注不超过 100 字' })
  note?: string;

  /** 改价：只改实收，不改定价；幅度 50%–120%，店长可见 */
  @IsOptional()
  @IsInt({ message: '改价金额需为整数（分）' })
  @Min(1)
  overrideAmount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '改价原因不超过 200 字' })
  overrideReason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  remark?: string;
}

export class RegisterPaymentDto {
  @IsIn(['DEPOSIT', 'FULL', 'EXTRA'], { message: '收款类型只能是 DEPOSIT/FULL/EXTRA' })
  payType!: 'DEPOSIT' | 'FULL' | 'EXTRA';

  @IsIn(PAY_METHODS as unknown as string[], { message: '收款方式不合法' })
  payMethod!: string;

  @IsInt({ message: '收款金额需为整数（分）' })
  @Min(1, { message: '收款金额需大于 0' })
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '收款备注不超过 100 字' })
  collectedNote?: string;
}
