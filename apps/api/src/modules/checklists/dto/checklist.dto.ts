import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class ChecklistItemDto {
  @IsString({ message: '检查项 key 不能为空' })
  @MaxLength(40)
  itemKey!: string;

  @IsBoolean({ message: '检查状态需为布尔值' })
  checked!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  photoUrl?: string;
}

export class SaveChecklistDto {
  @IsIn(['OPEN', 'RESET', 'SAFETY'])
  type!: 'OPEN' | 'RESET' | 'SAFETY';

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChecklistItemDto)
  items!: ChecklistItemDto[];
}

export class CompleteChecklistDto {
  @IsIn(['OPEN', 'RESET', 'SAFETY'])
  type!: 'OPEN' | 'RESET' | 'SAFETY';
}
