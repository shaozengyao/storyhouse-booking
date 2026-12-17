import { Controller, Get } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OpsAuthService } from './ops-auth.service';

/**
 * 平台当前身份别名：GET /api/ops/me。
 * 与 GET /api/ops/auth/me 返回一致；两个路径都只允许平台令牌（PlatformScopeGuard）。
 */
@Controller('ops')
export class OpsMeController {
  constructor(private readonly auth: OpsAuthService) {}

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }
}
