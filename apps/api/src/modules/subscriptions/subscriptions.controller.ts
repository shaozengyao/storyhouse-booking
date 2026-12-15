import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { GrantSubscriptionDto, TestSubscriptionDto } from './dto/subscription.dto';
import { SubscriptionsService } from './subscriptions.service';

/**
 * B2-5 订阅消息：3 条模板的授权、落库、去重与发送状态。
 * 真实下发需要资质，接口统一返回 EXTERNAL_BLOCKED，不伪造 SENT。
 */
@Controller()
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Public()
  @Get('public/subscription-templates')
  templates() {
    return this.subscriptions.templates();
  }

  @Get('mini/subscriptions')
  @Roles(Role.PLAYER)
  list(@CurrentUser() user: AuthUser) {
    return this.subscriptions.listGrants(user);
  }

  @Post('mini/subscriptions')
  @Roles(Role.PLAYER)
  @HttpCode(HttpStatus.OK)
  grant(@CurrentUser() user: AuthUser, @Body() dto: GrantSubscriptionDto) {
    return this.subscriptions.applyGrant(user, dto);
  }

  @Get('store/notifications/subscriptions')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.REGIONAL_OPS)
  summary() {
    return this.subscriptions.summary();
  }

  @Post('store/notifications/subscriptions/test')
  @Roles(Role.SHOP_MANAGER)
  @HttpCode(HttpStatus.OK)
  test(@CurrentUser() user: AuthUser, @Body() dto: TestSubscriptionDto) {
    return this.subscriptions.testSend(user, dto);
  }
}
