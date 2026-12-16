import { Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class PunchDto {
  @IsIn(['QR', 'GPS'], { message: '打卡方式仅支持 QR/GPS' })
  source!: 'QR' | 'GPS';

  /** 门店码 scene：att:<shopId>:<YYYYMMDD>:<code> */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  scene?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: '纬度不合法' })
  @Min(-90)
  lat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: '经度不合法' })
  @Min(-180)
  lng?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  accuracy?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  deviceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  idempotencyKey?: string;
}

export class MakeupAppealDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '日期格式应为 YYYY-MM-DD' })
  date!: string;

  @IsIn(['IN', 'OUT'], { message: '补卡类型仅支持 IN/OUT' })
  type!: 'IN' | 'OUT';

  @Matches(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/, { message: '实际时间格式应为 YYYY-MM-DD HH:mm' })
  actualTime!: string;

  @IsString()
  @MinLength(5, { message: '补卡原因至少 5 个字' })
  @MaxLength(200, { message: '补卡原因不超过 200 字' })
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  photo?: string;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}
