import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CashierService } from './cashier.service';
import { CashierCreateOrderDto, RegisterPaymentDto } from './dto/cashier.dto';

@Controller('store/cashier')
@Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
export class CashierController {
  constructor(private readonly cashierService: CashierService) {}

  /** 1-1 收银台可选场次 */
  @Get('slots')
  slots(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('keyword') keyword?: string,
    @Query('includeFull') includeFull?: string,
  ) {
    return this.cashierService.listSlots(user, { shopId, from, to, keyword, includeFull });
  }

  /** 1-2 代客开单（支持即时收款 / 先锁位后收款） */
  @Post('orders')
  createOrder(
    @CurrentUser() user: AuthUser,
    @Body() dto: CashierCreateOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.cashierService.createOrder(user, dto, idempotencyKey);
  }
}

/** 1-3/1-4 收款登记与明细：复用 /store/orders/:orderId/payments */
@Controller('store/orders')
@Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.FINANCE)
export class CashierPaymentsController {
  constructor(private readonly cashierService: CashierService) {}

  @Get(':orderId/payments')
  list(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.cashierService.listPayments(user, orderId);
  }

  @Post(':orderId/payments')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  register(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: RegisterPaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.cashierService.registerPayment(user, orderId, dto, idempotencyKey);
  }
}
