import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AddonsService } from './addons.service';
import { ReserveAddonsDto } from './dto/addon.dto';

/**
 * 玩家端订单加购：
 * - B2.7-1 只读展示；
 * - B2.7-3 线上预订（到店付款），不预付、不接真实支付；
 * - 开关关闭时预订接口返回 422，取消不受开关影响（门店关开关不能让玩家无法退订）。
 */
@Controller('mini/orders')
export class AddonsMiniController {
  constructor(private readonly addons: AddonsService) {}

  @Get(':orderId/addons')
  list(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.addons.getPlayerOrderAddons(user, orderId);
  }

  /** 线上预订加购：整单幂等（需 Idempotency-Key），只占容量不收款 */
  @Post(':orderId/addons')
  reserve(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: ReserveAddonsDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.addons.reserveOnlineAddons(user, orderId, dto, idempotencyKey);
  }

  /** 玩家取消未确认的预订：释放容量，未收款不生成退款单 */
  @Post(':orderId/addons/:addonId/cancel')
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Param('addonId') addonId: string,
  ) {
    return this.addons.cancelOnlineAddon(user, orderId, addonId);
  }
}
