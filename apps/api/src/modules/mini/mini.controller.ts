import { Body, Controller, Post } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Public } from '../../common/decorators/public.decorator';
import { MiniService } from './mini.service';

class WechatLoginDto {
  /** 微信 wx.login 返回的 code；mock 环境下只接受受控 code */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  code?: string;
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
