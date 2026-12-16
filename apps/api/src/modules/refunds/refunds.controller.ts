import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import {
  ApproveRefundDto,
  CreateItemizedRefundDto,
  ManualRefundDto,
  RejectRefundDto,
  RetryRefundDto,
} from './dto/refund.dto';
import { RefundsService } from './refunds.service';

@Controller(['store/refunds', 'refunds'])
@Roles(Role.SHOP_MANAGER, Role.FINANCE)
export class RefundsController {
  constructor(private readonly refundsService: RefundsService) {}

  /** 1-8 退款队列（REQUESTED/PROCESSING/FAILED/STALE） */
  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('queue') queue?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.refundsService.list(user, { shopId, queue, status, from, to, page, pageSize });
  }

  /** 1-9 退款详情 */
  @Get(':refundId')
  detail(@CurrentUser() user: AuthUser, @Param('refundId') refundId: string) {
    return this.refundsService.detail(user, refundId);
  }

  /** B2.7-2 门店新建分项退款：整单（票款 + 可退加购）或只退指定加购项 */
  @Post()
  @Roles(Role.SHOP_MANAGER)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateItemizedRefundDto,
  ) {
    return this.refundsService.createItemized(user, dto);
  }

  /** B2.7-2 分项审批 / 驳回（逐项处理） */
  @Post(':refundId/items/:itemId/approve')
  @Roles(Role.SHOP_MANAGER)
  approveItem(
    @CurrentUser() user: AuthUser,
    @Param('refundId') refundId: string,
    @Param('itemId') itemId: string,
    @Body() dto: ApproveRefundDto,
  ) {
    return this.refundsService.approveItem(user, refundId, itemId, dto);
  }

  @Post(':refundId/items/:itemId/reject')
  @Roles(Role.SHOP_MANAGER)
  rejectItem(
    @CurrentUser() user: AuthUser,
    @Param('refundId') refundId: string,
    @Param('itemId') itemId: string,
    @Body() dto: RejectRefundDto,
  ) {
    return this.refundsService.rejectItem(user, refundId, itemId, dto);
  }

  @Post(':refundId/approve')
  @Roles(Role.SHOP_MANAGER)
  approve(
    @CurrentUser() user: AuthUser,
    @Param('refundId') refundId: string,
    @Body() dto: ApproveRefundDto,
  ) {
    return this.refundsService.approve(user, refundId, dto);
  }

  @Post(':refundId/reject')
  @Roles(Role.SHOP_MANAGER)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('refundId') refundId: string,
    @Body() dto: RejectRefundDto,
  ) {
    return this.refundsService.reject(user, refundId, dto);
  }

  @Post(':refundId/retry')
  @Roles(Role.SHOP_MANAGER)
  retry(
    @CurrentUser() user: AuthUser,
    @Param('refundId') refundId: string,
    @Body() dto: RetryRefundDto,
  ) {
    return this.refundsService.retry(user, refundId, dto);
  }

  /** 线下退款登记（规格 1-13：/offline-settle；金额须等于应退） */
  @Post(':refundId/offline-settle')
  @Roles(Role.SHOP_MANAGER, Role.FINANCE)
  offlineSettle(
    @CurrentUser() user: AuthUser,
    @Param('refundId') refundId: string,
    @Body() dto: ManualRefundDto,
  ) {
    return this.refundsService.manual(user, refundId, dto);
  }

  /** 生成工单（幂等：同一退款单只有一张） */
  @Post(':refundId/ticket')
  @Roles(Role.SHOP_MANAGER, Role.REGIONAL_OPS)
  ticket(@CurrentUser() user: AuthUser, @Param('refundId') refundId: string) {
    return this.refundsService.createTicket(user, refundId);
  }
}
