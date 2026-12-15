import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const ROLE_TYPES = ['DM', 'NPC', 'CONTROL', 'MAKEUP'] as const;
export const DIFFICULTIES = ['A', 'B', 'C'] as const;

export class RequiredRoleDto {
  @IsIn(ROLE_TYPES, { message: '角色类型只能是 DM/NPC/CONTROL/MAKEUP' })
  roleType!: 'DM' | 'NPC' | 'CONTROL' | 'MAKEUP';

  @IsInt({ message: '角色数量需为整数' })
  @Min(1, { message: '角色数量至少为 1' })
  @Max(10, { message: '角色数量不超过 10' })
  count!: number;

  @IsOptional()
  @IsIn(DIFFICULTIES, { message: '难度只能是 A/B/C' })
  difficulty?: 'A' | 'B' | 'C';
}

export class CreateSlotDto {
  @IsString({ message: '门店不能为空' })
  @Matches(/^\d+$/, { message: '门店 ID 不合法' })
  shopId!: string;

  @IsString({ message: '主题不能为空' })
  @Matches(/^\d+$/, { message: '主题 ID 不合法' })
  themeId!: string;

  @IsString({ message: '场地不能为空' })
  @Matches(/^\d+$/, { message: '场地 ID 不合法' })
  roomId!: string;

  @IsString({ message: '开场时间不能为空' })
  startAt!: string;

  @IsOptional()
  @IsIn(['PACKAGE', 'GROUP', 'MIXED'], { message: '售卖模式只能是 PACKAGE/GROUP/MIXED' })
  saleMode?: 'PACKAGE' | 'GROUP' | 'MIXED';

  @IsOptional()
  @IsInt({ message: '包场价需为整数（分）' })
  @Min(0)
  packagePrice?: number;

  @IsOptional()
  @IsInt({ message: '人均价需为整数（分）' })
  @Min(0)
  seatPrice?: number;

  @IsOptional()
  @IsIn(['RATE', 'FIXED'], { message: '定金类型只能是 RATE/FIXED' })
  depositType?: 'RATE' | 'FIXED';

  @IsOptional()
  @IsNumber({}, { message: '定金值需为数字' })
  @Min(0)
  depositValue?: number;

  @IsOptional()
  @IsInt({ message: '复位缓冲需为整数分钟' })
  @Min(0)
  @Max(120)
  bufferMin?: number;

  @IsOptional()
  @IsString()
  groupDeadline?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  minPlayers?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  maxPlayers?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RequiredRoleDto)
  requiredRoles?: RequiredRoleDto[];

  @IsOptional()
  @IsIn(['SELF', 'MEITUAN', 'DOUYIN', 'OFFLINE'])
  source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '备注不超过 200 字' })
  note?: string;
}

export class AssignTaskDto {
  @IsIn(ROLE_TYPES, { message: '角色类型只能是 DM/NPC/CONTROL/MAKEUP' })
  roleType!: 'DM' | 'NPC' | 'CONTROL' | 'MAKEUP';

  @IsString({ message: '请选择人员' })
  @Matches(/^\d+$/, { message: '人员 ID 不合法' })
  staffId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  characterName?: string;

  @IsOptional()
  @IsIn(DIFFICULTIES)
  difficulty?: 'A' | 'B' | 'C';

  @IsOptional()
  @IsIn(['PER_SHOW', 'HOURLY'])
  feeType?: 'PER_SHOW' | 'HOURLY';

  @IsOptional()
  @IsInt({ message: '费用需为整数（分）' })
  @Min(0)
  feeAmount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}
