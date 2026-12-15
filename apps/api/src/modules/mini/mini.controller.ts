import { Body, Controller, Post } from '@nestjs/common';
import { IsOptional, IsString, Matches } from 'class-validator';
import { Public } from '../../common/decorators/public.decorator';
import { MiniService } from './mini.service';

class WechatLoginDto {
  /** 微信 wx.login 返回的 code；V2.0 占位不校验 */
  @IsOptional()
  @IsString()
  code?: string;

  /** 手动兜底手机号；缺省使用演示玩家 */
  @IsOptional()
  @IsString()
  @Matches(/^1[3-9]\d{9}$/, { message: '手机号格式不正确' })
  phone?: string;
}

@Controller('mini')
export class MiniController {
  constructor(private readonly miniService: MiniService) {}

  @Public()
  @Post('auth/login')
  login(@Body() dto: WechatLoginDto) {
    return this.miniService.login(dto);
  }
}
