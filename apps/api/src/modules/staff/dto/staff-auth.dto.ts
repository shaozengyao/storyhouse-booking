import { IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

/** 扫码绑定：scene=bind:<shopId>，手机号用于匹配员工档案 */
export class StaffBindDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  scene?: string;

  /** 6 位邀请码（门店端生成，B2-1 未纳入，服务端会返回明确未开放） */
  @IsOptional()
  @Matches(/^\d{6}$/, { message: '邀请码应为 6 位数字' })
  code?: string;

  @Matches(/^1[3-9]\d{9}$/, { message: '手机号格式不正确' })
  phone!: string;

  @IsString()
  @Length(4, 8, { message: '验证码格式不正确' })
  smsCode!: string;
}
