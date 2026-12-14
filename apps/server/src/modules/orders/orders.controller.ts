import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import {
  CancelOrderDto,
  CheckinOrderDto,
  CreateOrderDto,
  RefundOrderDto,
  RescheduleOrderDto,
} from './dto/order.dto';
import { OrdersService } from './orders.service';

@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('date') date?: string,
    @Query('channel') channel?: string,
    @Query('themeId') themeId?: string,
    @Query('shopId') shopId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.ordersService.list(user, { status, date, channel, themeId, shopId, page, pageSize });
  }

  @Get(':orderId')
  detail(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.ordersService.detail(user, orderId);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.ordersService.create(user, dto, idempotencyKey);
  }

  @Post(':orderId/cancel')
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: CancelOrderDto,
  ) {
    return this.ordersService.cancel(user, orderId, dto);
  }

  @Post(':orderId/reschedule')
  reschedule(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: RescheduleOrderDto,
  ) {
    return this.ordersService.reschedule(user, orderId, dto);
  }

  @Post(':orderId/checkin')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  checkin(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: CheckinOrderDto,
  ) {
    return this.ordersService.checkin(user, orderId, dto);
  }

  @Post(':orderId/refund')
  @Roles(Role.SHOP_MANAGER, Role.FINANCE)
  refund(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: RefundOrderDto,
  ) {
    return this.ordersService.refund(user, orderId, dto);
  }
}
