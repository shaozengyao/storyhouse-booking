import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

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

  /** B2-4 今日可约服务端开关 */
  @IsOptional()
  @IsBoolean({ message: '今日可约开关需为布尔值' })
  dailyOfferEnabled?: boolean;

  /** 特价下限比例（相对原价），0–1 */
  @IsOptional()
  @IsInt({ message: '特价下限比例需为整数万分比' })
  @Min(0)
  @Max(10000)
  promoMinPriceRatioBp?: number;

  @IsOptional()
  @IsInt({ message: '营销通知上限需为整数' })
  @Min(1)
  @Max(10)
  notifyMarketingDailyLimit?: number;

  @IsOptional()
  @IsBoolean({ message: '经营周报开关需为布尔值' })
  weeklyReportEnabled?: boolean;

  /** B2.6：基础换装是否含票价，默认 false（Q-10） */
  @IsOptional()
  @IsBoolean({ message: '含服装开关需为布尔值' })
  costumeIncluded?: boolean;
}
