import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import {
  CancelOrderDto,
  CheckinOrderDto,
  CheckinRevertDto,
  CreateOrderDto,
  RefundOrderDto,
  RefundRequestDto,
  RescheduleOrderDto,
  RevealPhoneDto,
} from './dto/order.dto';
import { OrdersService } from './orders.service';

/**
 * 订单接口：同时挂载 V2 四套命名空间（PRD v2 §4.2），
 * `/api/store/orders`、`/api/mini/orders` 与历史 `/api/orders` 行为一致，权限仍由角色守卫控制。
 */
@Controller(['orders', 'store/orders', 'mini/orders'])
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
    @Query('refund') refund?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.ordersService.list(user, {
      status,
      date,
      channel,
      themeId,
      shopId,
      refund,
      page,
      pageSize,
    });
  }

  @Get('checkin/lookup')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  lookupCheckin(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('code') code: string,
  ) {
    return this.ordersService.lookupCheckinCode(user, Number(shopId), code);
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

  /** C-05 可改签场次 */
  @Get(':orderId/reschedule-candidates')
  rescheduleCandidates(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.ordersService.rescheduleCandidates(user, orderId, { from, to });
  }

  /** C-05 改签差价预览 */
  @Get(':orderId/reschedule-quote')
  rescheduleQuote(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Query('targetSlotId') targetSlotId: string,
  ) {
    return this.ordersService.rescheduleQuote(user, orderId, targetSlotId);
  }

  @Post(':orderId/reveal-phone')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.FINANCE)
  revealPhone(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: RevealPhoneDto,
  ) {
    return this.ordersService.revealPhone(user, orderId, dto.reason);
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

  /** 撤销核销：PRD AC-S08 仅店长可操作，前台仅能核销/查看 */
  @Post(':orderId/checkin/revert')
  @HttpCode(200)
  @Roles(Role.SHOP_MANAGER)
  revertCheckin(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: CheckinRevertDto,
  ) {
    return this.ordersService.revertCheckin(user, orderId, dto);
  }

  /** C-04 玩家申请退款（本人；生成 REQUESTED，不改订单主状态） */
  @Post(':orderId/refund-request')
  requestRefund(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: RefundRequestDto,
  ) {
    return this.ordersService.requestRefund(user, orderId, dto);
  }

  /** C-04 退款进度（玩家；只返回中文状态） */
  @Get(':orderId/refund')
  refundProgress(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.ordersService.refundProgress(user, orderId);
  }

  /** C-04 撤回退款申请 */
  @Post(':orderId/refund-request/cancel')
  withdrawRefund(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.ordersService.withdrawRefund(user, orderId);
  }

  /** 审批角色由 REFUND_APPROVER_ROLE 配置，服务层统一校验 */
  @Post(':orderId/refund')
  refund(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: RefundOrderDto,
  ) {
    return this.ordersService.refund(user, orderId, dto);
  }
}
