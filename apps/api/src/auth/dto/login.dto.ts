import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';

export type LoginAccountType = 'STAFF' | 'PLAYER';

/**
 * 登录占位 DTO：V1 正式实现对接短信验证码 / 微信公众号授权后可替换。
 */
export class LoginDto {
  @IsString({ message: '手机号不能为空' })
  @Matches(/^1[3-9]\d{9}$/, { message: '手机号格式不正确' })
  phone!: string;

  @IsString({ message: '验证码不能为空' })
  @Length(4, 6, { message: '验证码为 4-6 位数字' })
  @Matches(/^\d+$/, { message: '验证码只能包含数字' })
  code!: string;

  /** STAFF=门店员工，PLAYER=玩家；默认员工，兼容既有调用 */
  @IsOptional()
  @IsIn(['STAFF', 'PLAYER'], { message: '账号类型只能是 STAFF 或 PLAYER' })
  accountType?: LoginAccountType;
}
