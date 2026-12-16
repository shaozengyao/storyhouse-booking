import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { AddonsService } from './addons.service';
import { AddAddonDto, AddonPaymentDto, AddonStatusDto } from './dto/addon.dto';

/**
 * 到店加购（A 路径）：走已有收银台，签单/收款/服务/完成四步，
 * 只加端点不改 S2 既有契约（POST /store/orders/:id/payments 保持原样）。
 */
@Controller('store/cashier/orders')
@Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
export class AddonsCashierController {
  constructor(private readonly addons: AddonsService) {}

  @Get(':orderId/addons')
  detail(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.addons.getCashierOrderAddons(user, orderId);
  }

  /** 加购开单：容量校验 + 可选立即收款（整单幂等，需 Idempotency-Key） */
  @Post(':orderId/addons')
  create(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: AddAddonDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.addons.addAddons(user, orderId, dto, idempotencyKey);
  }

  /** 加购收款登记：写收款流水并按加购项分摊（幂等，需 Idempotency-Key） */
  @Post(':orderId/addons/:addonId/payments')
  collect(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Param('addonId') addonId: string,
    @Body() dto: AddonPaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.addons.registerAddonPayment(user, orderId, addonId, dto, idempotencyKey);
  }

  /** 履约状态：服务中 / 已完成 / 取消（不可跳步） */
  @Post(':orderId/addons/:addonId/status')
  status(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Param('addonId') addonId: string,
    @Body() dto: AddonStatusDto,
  ) {
    return this.addons.updateAddonStatus(user, orderId, addonId, dto);
  }
}
