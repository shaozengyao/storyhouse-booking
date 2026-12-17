import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class InspectionItemDto {
  @IsString()
  @MaxLength(32, { message: '巡检项编码最多 32 个字符' })
  itemCode!: string;

  @IsBoolean({ message: '巡检项结果必须是布尔值' })
  passed!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '单项备注最多 200 个字' })
  note?: string;
}

/** OPS-02 发起巡检：12 项逐项结果 + 整体备注 + 是否标记可营业 */
export class CreateInspectionDto {
  @IsString()
  @Matches(/^\d+$/, { message: '门店 ID 不合法' })
  shopId!: string;

  @IsArray()
  @ArrayMinSize(1, { message: '巡检项不能为空' })
  @ValidateNested({ each: true })
  @Type(() => InspectionItemDto)
  items!: InspectionItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(300, { message: '巡检备注最多 300 个字' })
  note?: string;

  @IsOptional()
  @IsBoolean({ message: 'readyMarked 必须是布尔值' })
  readyMarked?: boolean;
}
