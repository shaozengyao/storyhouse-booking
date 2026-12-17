import { IsString, Length, Matches } from 'class-validator';

/** 平台运营登录：ops_user.phone + 密码（bcrypt） */
export class PlatformLoginDto {
  @IsString({ message: '手机号不能为空' })
  @Matches(/^1[3-9]\d{9}$/, { message: '手机号格式不正确' })
  phone!: string;

  @IsString({ message: '密码不能为空' })
  @Length(6, 64, { message: '密码长度为 6-64 位' })
  password!: string;
}
