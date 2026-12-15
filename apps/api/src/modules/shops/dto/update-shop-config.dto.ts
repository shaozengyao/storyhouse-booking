import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** 门店规则配置更新（PRD S-08 规则 Tab） */
export class UpdateShopConfigDto {
  @IsOptional()
  @IsInt({ message: '定金比例需为整数万分比' })
  @Min(0)
  @Max(10000)
  depositRateBp?: number;

  @IsOptional()
  @IsInt({ message: '定金下限需为整数（分）' })
  @Min(0)
  minDepositPerPerson?: number;

  @IsOptional()
  @IsInt({ message: '拼场截止需为整数分钟' })
  @Min(0)
  @Max(1440)
  groupDeadlineMinutes?: number;

  @IsOptional()
  @IsInt({ message: '支付超时需为整数分钟' })
  @Min(1)
  @Max(120)
  payTimeoutMinutes?: number;

  @IsOptional()
  @IsInt({ message: '改签截止需为整数分钟' })
  @Min(0)
  @Max(1440)
  rescheduleLimitMinutes?: number;

  @IsOptional()
  @IsInt({ message: '核销提前量需为整数分钟' })
  @Min(0)
  @Max(240)
  checkinEarlyMinutes?: number;

  @IsOptional()
  @IsInt({ message: '核销延后量需为整数分钟' })
  @Min(0)
  @Max(240)
  checkinLateMinutes?: number;

  @IsOptional()
  @IsInt({ message: '超时单价需为整数（分）' })
  @Min(0)
  overtimeUnitPrice?: number;

  @IsOptional()
  @IsInt({ message: '复位缓冲需为整数分钟' })
  @Min(0)
  @Max(120)
  defaultBufferMin?: number;
}
