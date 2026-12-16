import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { FinanceService } from './finance.service';

@Controller(['store/finance', 'finance'])
@Roles(Role.SHOP_MANAGER, Role.FINANCE, Role.REGIONAL_OPS)
export class FinanceController {
  constructor(private readonly financeService: FinanceService) {}

  /** 1-5 日终对账（四列：应收/订单实收/流水实收/差异） */
  @Get('reconciliation')
  reconciliation(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.financeService.reconciliation(user, { shopId, from, to });
  }

  /** 1-6 差异订单清单 */
  @Get('reconciliation/orders')
  reconciliationOrders(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('date') date?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.financeService.reconciliationOrders(user, { shopId, date, page, pageSize });
  }

  /** AC-11 差异修复：仅店长，写审计（财务/运营只读） */
  @Post('reconciliation/orders/:orderId/repair')
  @Roles(Role.SHOP_MANAGER)
  repair(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.financeService.repairOrder(user, orderId);
  }

  /** 1-7 支付/退款流水 */
  @Get('transactions')
  transactions(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('type') type?: string,
    @Query('payMethod') payMethod?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.financeService.transactions(user, {
      shopId,
      from,
      to,
      type,
      payMethod,
      page,
      pageSize,
    });
  }
}
