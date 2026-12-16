import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { clientIp } from '../../common/utils/request-ip';
import { PlatformLoginDto } from './dto/platform-login.dto';
import { OpsAuthService } from './ops-auth.service';

/**
 * 平台运营登录入口（与门店 /api/auth/login 完全分离）：
 * - POST /api/ops/auth/login 公开；
 * - GET /api/ops/auth/me、POST /api/ops/auth/logout 仅平台令牌可用。
 */
@Controller('ops/auth')
export class OpsAuthController {
  constructor(private readonly auth: OpsAuthService) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: PlatformLoginDto, @Req() request: Request) {
    return this.auth.login(dto, clientIp(request));
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }

  /** 无状态 8h 令牌：服务端不维护黑名单，前端清 token 即可 */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(): void {
    return;
  }
}
