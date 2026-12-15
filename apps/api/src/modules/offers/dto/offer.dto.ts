import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class PublishOfferDto {
  @IsString()
  @Matches(/^\d+$/, { message: '场次 ID 不合法' })
  slotId!: string;

  /** 展示日：今天/明天/后天，缺省按场次开场日期 */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '展示日期格式应为 YYYY-MM-DD' })
  offerDate?: string;

  /** 特价（分）；不填表示按原价放量 */
  @IsOptional()
  @IsInt()
  @Min(100)
  promoPriceFen?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}
