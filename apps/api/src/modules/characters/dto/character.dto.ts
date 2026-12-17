import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** 服装（门店录入）：金额单位分；加价只做到店口径，不做线上加购 */
export class CostumeItemDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  id?: string;

  @IsString()
  @MaxLength(30)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string | null;

  @IsOptional()
  @IsBoolean()
  rentable?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  sizes?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  priceDelta?: number;

  @IsOptional()
  @IsInt()
  sortNo?: number;

  @IsOptional()
  @IsIn(['ONLINE', 'OFFLINE'])
  status?: 'ONLINE' | 'OFFLINE';
}

/** 玩家角色卡（门店录入）：不含剧透字段 */
export class CharacterItemDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  id?: string;

  @IsString()
  @MaxLength(20)
  name!: string;

  @IsOptional()
  @IsIn(['MALE', 'FEMALE', 'ANY'])
  genderHint?: 'MALE' | 'FEMALE' | 'ANY';

  @IsOptional()
  @IsString()
  @MaxLength(20)
  archetype?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  summary?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  bio?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  difficulty?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  fitTags?: string[];

  @IsOptional()
  @IsBoolean()
  isCrossGender?: boolean;

  @IsOptional()
  @IsIn(['NONE', 'LIGHT', 'HEAVY'])
  emotionalLine?: 'NONE' | 'LIGHT' | 'HEAVY';

  @IsOptional()
  @IsInt()
  @Min(0)
  intimacyLevel?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  portraitUrl?: string | null;

  @IsOptional()
  @IsIn(['ONLINE', 'OFFLINE'])
  status?: 'ONLINE' | 'OFFLINE';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => CostumeItemDto)
  costumes?: CostumeItemDto[];
}

/** 主题角色与服装全量保存：未提交的角色/服装按上下架处理，不物理删除 */
export class SaveCharactersDto {
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CharacterItemDto)
  characters!: CharacterItemDto[];
}
