import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { StaffAuthService } from './staff-auth.service';
import { AllowPlayerInStaff, StaffFeatureGuard } from './staff-feature.guard';
import { StaffBindDto } from './dto/staff-auth.dto';

@Controller('staff')
@UseGuards(StaffFeatureGuard)
export class StaffAuthController {
  constructor(private readonly staffAuth: StaffAuthService) {}

  /** 员工绑定：必须携带玩家令牌（从中取 openid），返回员工令牌 */
  @Post('auth/bind')
  @Roles(Role.PLAYER)
  @AllowPlayerInStaff()
  @HttpCode(HttpStatus.OK)
  bind(@CurrentUser() user: AuthUser, @Body() dto: StaffBindDto) {
    return this.staffAuth.bind(user, dto);
  }

  /**
   * 静默恢复员工会话：新会话或本地令牌丢失时，凭已绑定微信换取员工令牌。
   * 与绑定接口同口径（玩家令牌 + @AllowPlayerInStaff），不需要短信验证码。
   */
  @Post('auth/session')
  @Roles(Role.PLAYER)
  @AllowPlayerInStaff()
  @HttpCode(HttpStatus.OK)
  session(@CurrentUser() user: AuthUser) {
    return this.staffAuth.restore(user);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.staffAuth.me(user);
  }
}

/** 玩家侧入口卡：只返回绑定态，不暴露员工数据；开关关闭时 bound=false */
@Controller('mini/staff')
export class StaffEntryController {
  constructor(private readonly staffAuth: StaffAuthService) {}

  @Get('entry')
  @Roles(Role.PLAYER)
  async entry(@CurrentUser() user: AuthUser) {
    const featureEnabled = StaffFeatureGuard.enabled();
    if (!featureEnabled) {
      return { bound: false, featureEnabled };
    }
    return { ...(await this.staffAuth.entry(user)), featureEnabled };
  }
}
