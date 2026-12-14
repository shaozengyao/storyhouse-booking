import { IsString, Length, Matches } from 'class-validator';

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
}
