import { Controller, Get, Param } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AddonsService } from './addons.service';

/** 玩家端订单加购项：只读，本期不提供线上购买入口 */
@Controller('mini/orders')
export class AddonsMiniController {
  constructor(private readonly addons: AddonsService) {}

  @Get(':orderId/addons')
  list(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.addons.getPlayerOrderAddons(user, orderId);
  }
}
