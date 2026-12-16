import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ADDON_RESOURCE_TYPES, ADDON_SKU_TYPES, REFUND_RULE_CODES } from '../addon-plan';

const SKU_TYPES = ADDON_SKU_TYPES as unknown as string[];
const RESOURCE_TYPES = ADDON_RESOURCE_TYPES as unknown as string[];
const REFUND_CODES = REFUND_RULE_CODES as unknown as string[];

/** 门店端 SKU 配置项：金额统一用分 */
export class AddonSkuConfigDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  id?: string;

  @IsString({ message: '名称不能为空' })
  @MinLength(1, { message: '名称不能为空' })
  @MaxLength(30, { message: '名称不超过 30 字' })
  name!: string;

  @IsIn(SKU_TYPES, { message: '服务类型不合法' })
  skuType!: string;

  /** 绑定主题；不传或 null 表示全店通用 */
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '主题参数不合法' })
  themeId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40, { message: '一句话说明不超过 40 字' })
  subtitle?: string;

  @IsInt({ message: '价格需为整数（分）' })
  @Min(0, { message: '价格不能为负数' })
  @Max(1000000, { message: '价格超出上限' })
  price!: number;

  @IsOptional()
  @IsInt({ message: '押金需为整数（分）' })
  @Min(0)
  @Max(1000000)
  depositAmount?: number;

  @IsOptional()
  @IsInt({ message: '时长需为整数（分钟）' })
  @Min(0)
  @Max(600, { message: '时长不超过 600 分钟' })
  durationMin?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(180)
  bufferMin?: number;

  @IsOptional()
  @IsInt({ message: '每场容量需为整数' })
  @Min(0)
  @Max(99, { message: '每场容量不超过 99' })
  capacityPerSlot?: number;

  @IsOptional()
  @IsIn(RESOURCE_TYPES, { message: '资源类型不合法' })
  resourceType?: string | null;

  @IsOptional()
  @IsIn(REFUND_CODES, { message: '退款规则码不合法' })
  refundRuleCode?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(240)
  leadMinutes?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  sizes?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  photosIncluded?: number;

  @IsOptional()
  @IsIn(['ONLINE', 'OFFLINE'])
  status?: 'ONLINE' | 'OFFLINE';

  @IsOptional()
  @IsInt()
  sortNo?: number;
}

/** 门店端资源位配置项 */
export class AddonResourceConfigDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  id?: string;

  @IsIn(RESOURCE_TYPES, { message: '资源类型不合法' })
  resourceType!: string;

  @IsString({ message: '资源名称不能为空' })
  @MinLength(1, { message: '资源名称不能为空' })
  @MaxLength(30, { message: '资源名称不超过 30 字' })
  name!: string;

  @IsInt({ message: '数量需为整数' })
  @Min(1, { message: '数量至少 1' })
  @Max(20, { message: '单个资源位数量不超过 20' })
  capacity!: number;

  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';

  @IsOptional()
  @IsInt()
  sortNo?: number;
}

/** 全量保存：未提交的 SKU / 资源位按上下架处理，不物理删除 */
export class SaveAddonConfigDto {
  /** 门店 ID；不传按当前账号首个门店 */
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '门店参数不合法' })
  shopId?: string;

  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => AddonSkuConfigDto)
  skus!: AddonSkuConfigDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AddonResourceConfigDto)
  resources?: AddonResourceConfigDto[];

  /** 线上预订开关（B2.7-3）：默认关；只控制「可预订」入口，不接线上预付 */
  @IsOptional()
  @IsBoolean({ message: '线上预订开关必须为布尔值' })
  addonOnlineEnabled?: boolean;
}

/** 到店加购：收银台代客开单 */
export class AddAddonDto {
  @IsString({ message: '请选择加购项' })
  @Matches(/^\d+$/, { message: '加购项参数不合法' })
  skuId!: string;

  @IsInt({ message: '数量需为整数' })
  @Min(1, { message: '数量至少 1' })
  @Max(20, { message: '单项数量不超过 20' })
  qty!: number;

  @IsOptional()
  @IsIn(['IMMEDIATE', 'LATER'], { message: '收款时机只能是 IMMEDIATE 或 LATER' })
  collectMode?: 'IMMEDIATE' | 'LATER';

  @IsOptional()
  @IsString()
  @MaxLength(20)
  payMethod?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '备注不超过 100 字' })
  note?: string;
}

/** 加购收款登记 */
export class AddonPaymentDto {
  @IsInt({ message: '收款金额需为整数（分）' })
  @Min(1, { message: '收款金额需大于 0' })
  amount!: number;

  @IsString()
  @MaxLength(20)
  payMethod!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '收款备注不超过 100 字' })
  collectedNote?: string;
}

/** 加购履约状态：不可跳步（RESERVED/PENDING → 收款 PAID → IN_SERVICE → DONE） */
export class AddonStatusDto {
  @IsIn(['IN_SERVICE', 'DONE', 'CANCELLED'], { message: '状态只能是 IN_SERVICE/DONE/CANCELLED' })
  status!: 'IN_SERVICE' | 'DONE' | 'CANCELLED';

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '原因不超过 200 字' })
  reason?: string;
}

/** 玩家线上预订单项（B2.7-3）：不预付，到店付款 */
export class ReserveAddonItemDto {
  @IsString({ message: '请选择加购项' })
  @Matches(/^\d+$/, { message: '加购项参数不合法' })
  skuId!: string;

  @IsInt({ message: '数量需为整数' })
  @Min(1, { message: '数量至少 1' })
  @Max(20, { message: '单项数量不超过 20' })
  qty!: number;

  /** 尺码：服装租赁等有尺码的 SKU 必填，其它可空 */
  @IsOptional()
  @IsString()
  @MaxLength(20, { message: '尺码不超过 20 字' })
  size?: string;

  /** 玩家备注：仅用于到店沟通（如过敏、发长、拍摄偏好） */
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '备注不超过 100 字' })
  note?: string;
}

/** 玩家线上预订（一次可提交多个 SKU，整单同事务） */
export class ReserveAddonsDto {
  @IsArray()
  @ArrayMaxSize(10, { message: '一次最多预订 10 项服务' })
  @ValidateNested({ each: true })
  @Type(() => ReserveAddonItemDto)
  items!: ReserveAddonItemDto[];
}

/** 门店改价：沿用 50%–120% + 原因 ≥5 字 + 店长权限 */
export class RepriceAddonDto {
  @IsInt({ message: '单价需为整数（分）' })
  @Min(0, { message: '单价不能为负数' })
  @Max(1000000, { message: '单价超出上限' })
  unitPrice!: number;

  @IsString({ message: '请填写改价原因' })
  @MinLength(5, { message: '请填写至少 5 个字的改价原因' })
  @MaxLength(200, { message: '改价原因不超过 200 字' })
  reason!: string;
}
