import { Type } from 'class-transformer';
import {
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

export class OrderParticipantDto {
  @IsString({ message: '参与人昵称不能为空' })
  @MaxLength(40, { message: '参与人昵称不超过 40 字' })
  name!: string;

  @IsOptional()
  @IsString()
  @Matches(/^1[3-9]\d{9}$/, { message: '参与人手机号格式不正确' })
  phone?: string;
}

export class CreateOrderDto {
  @IsString({ message: '场次不能为空' })
  @Matches(/^\d+$/, { message: '场次 ID 不合法' })
  slotId!: string;

  @IsIn(['PACKAGE', 'GROUP'], { message: '订单模式只能是 PACKAGE 或 GROUP' })
  mode!: 'PACKAGE' | 'GROUP';

  @IsInt({ message: '人数需为整数' })
  @Min(1, { message: '人数至少 1 人' })
  @Max(30, { message: '人数不超过 30 人' })
  seats!: number;

  @IsString({ message: '联系人姓名不能为空' })
  @MaxLength(20, { message: '联系人姓名不超过 20 字' })
  contactName!: string;

  @IsString({ message: '联系人手机号不能为空' })
  @Matches(/^1[3-9]\d{9}$/, { message: '联系人手机号格式不正确' })
  contactPhone!: string;

  @IsOptional()
  @IsIn(['SELF', 'MEITUAN', 'DOUYIN', 'OFFLINE', 'MINI'])
  channel?: string;

  /** 分享归因：分享卡 shareNo（PL-13），非分享下单留空 */
  @IsOptional()
  @IsString()
  @MaxLength(24)
  shareNo?: string;

  /** 物料码归因：扫码进入的 qr_code.id（PRD 2.6） */
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: '二维码 ID 不合法' })
  qrCodeId?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderParticipantDto)
  participants?: OrderParticipantDto[];

  @IsOptional()
  @IsBoolean({ message: '适龄与规则确认必须为布尔值' })
  rulesAccepted?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  idempotencyKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  remark?: string;
}

export class CancelOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '取消原因不超过 200 字' })
  reason?: string;
}

export class RescheduleOrderDto {
  @IsString({ message: '目标场次不能为空' })
  @Matches(/^\d+$/, { message: '目标场次 ID 不合法' })
  targetSlotId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class RevealPhoneDto {
  /** 查看用途，写入审计，前台二次确认时填写 */
  @IsString({ message: '查看手机号需填写用途' })
  @MaxLength(200, { message: '用途不超过 200 字' })
  reason!: string;
}

export class CheckinOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  qrToken?: string;

  /** 超出核销窗口时前台手动确认（写审计） */
  @IsOptional()
  @IsBoolean()
  force?: boolean;

  /** 补录/核销原因：随核销一起落审计，便于事后追溯 */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class CheckinRevertDto {
  @IsString({ message: '请填写撤销原因（2–200 字）' })
  @MinLength(2, { message: '请填写撤销原因（2–200 字）' })
  @MaxLength(200, { message: '请填写撤销原因（2–200 字）' })
  reason!: string;
}

export class RefundOrderDto {
  @IsOptional()
  @IsInt({ message: '退款金额需为整数（分）' })
  @Min(1)
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '退款原因不超过 200 字' })
  reason?: string;
}

/** C-04 玩家申请退款/取消 */
export class RefundRequestDto {
  @IsIn(['NO_TIME', 'CHANGE_PLAN', 'OTHER'], { message: '请选择退款原因' })
  reasonCode!: 'NO_TIME' | 'CHANGE_PLAN' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '补充说明不超过 200 字' })
  reason?: string;
}
