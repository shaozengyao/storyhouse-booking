import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const ID_PATTERN = /^\d+$/;

/** PS-39 主题最小表单（金额单位：分；比例字段为 0-1） */
export class ThemeFormDto {
  @IsString()
  @MinLength(2, { message: '主题名至少 2 个字' })
  @MaxLength(40, { message: '主题名最多 40 个字' })
  name!: string;

  @IsIn(['SCRIPT', 'ESCAPE', 'NPC_HALL'], { message: '主题类型不合法' })
  type!: 'SCRIPT' | 'ESCAPE' | 'NPC_HALL';

  @IsInt({ message: '时长必须为整数分钟' })
  @Min(60, { message: '时长不能少于 60 分钟' })
  @Max(480, { message: '时长不能超过 480 分钟' })
  durationMin!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120)
  bufferMin?: number;

  @IsInt()
  @Min(1, { message: '最少人数不能小于 1' })
  @Max(30, { message: '最少人数不能超过 30' })
  minPlayers!: number;

  @IsInt()
  @Min(1, { message: '最多人数不能小于 1' })
  @Max(30, { message: '最多人数不能超过 30' })
  maxPlayers!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(18)
  ageMin?: number;

  @IsInt({ message: '包场价必须为整数分' })
  @Min(1, { message: '包场价必须大于 0' })
  pricePackage!: number;

  @IsInt({ message: '人均价必须为整数分' })
  @Min(1, { message: '人均价必须大于 0' })
  priceSeat!: number;

  @IsOptional()
  @IsIn(['RATE', 'FIXED'], { message: '定金类型仅支持比例或固定金额' })
  depositType?: 'RATE' | 'FIXED';

  @IsOptional()
  @IsNumber({}, { message: '定金值必须为数字' })
  @Min(0)
  depositValue?: number;

  @IsString()
  @MinLength(20, { message: '简介至少 20 个字' })
  @MaxLength(2000, { message: '简介最多 2000 个字' })
  description!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3, { message: '卖点最多 3 条' })
  @IsString({ each: true })
  @MaxLength(12, { each: true, message: '每条卖点最多 12 个字' })
  sellingPoints?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '适龄提示最多 200 个字' })
  ageNotice?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  horrorLevel?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  difficultyLevel?: number;

  @IsOptional()
  @IsIn(['NOT_FILED', 'FILED', 'PENDING'], { message: '备案状态不合法' })
  filingStatus?: 'NOT_FILED' | 'FILED' | 'PENDING';

  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '备案编号最多 64 个字' })
  filingNo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  coverUrl?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8, { message: '剧照最多 8 张' })
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  galleryUrls?: string[];

  @IsBoolean({ message: '请勾选剧本/素材授权声明' })
  aiDeclaration!: boolean;
}

/** PS-40 场地最小表单 */
export class RoomFormDto {
  @IsString()
  @MinLength(2, { message: '场地名至少 2 个字' })
  @MaxLength(40, { message: '场地名最多 40 个字' })
  name!: string;

  @IsInt()
  @Min(1, { message: '容量不能小于 1' })
  @Max(30, { message: '容量不能超过 30' })
  capacity!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120)
  bufferMin?: number;

  @IsArray()
  @ArrayNotEmpty({ message: '请至少选择一个可承载主题' })
  @Matches(ID_PATTERN, { each: true, message: '主题 ID 不合法' })
  themeIds!: string[];

  @IsOptional()
  @IsIn(['IDLE', 'MAINTENANCE'], { message: '场地状态仅支持空闲或维护中' })
  status?: 'IDLE' | 'MAINTENANCE';

  @IsOptional()
  @Matches(ID_PATTERN, { message: '检查模板 ID 不合法' })
  checklistTemplateId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '备注最多 200 个字' })
  note?: string | null;
}
