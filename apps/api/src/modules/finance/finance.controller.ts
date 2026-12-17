import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { FinanceService } from './finance.service';
import { CreateReconcileRunDto, ResolveReconcileDiffDto } from './reconcile-runs.dto';
import { ReconcileRunsService } from './reconcile-runs.service';

@Controller(['store/finance', 'finance'])
@Roles(Role.SHOP_MANAGER, Role.FINANCE, Role.REGIONAL_OPS)
export class FinanceController {
  constructor(
    private readonly financeService: FinanceService,
    private readonly reconcileRuns: ReconcileRunsService,
  ) {}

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

  /** B3-2b 手工执行日终对账（门店 × 日；失败门店可单独重跑） */
  @Post('reconcile-runs')
  @Roles(Role.SHOP_MANAGER, Role.FINANCE)
  createReconcileRun(@CurrentUser() user: AuthUser, @Body() dto: CreateReconcileRunDto) {
    return this.reconcileRuns.createRun(user, dto);
  }

  /** B3-2b 日终批次列表 + 心跳 + 线上通道说明 */
  @Get('reconcile-runs')
  listReconcileRuns(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('date') date?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.reconcileRuns.list(user, { shopId, date, from, to, status, page, pageSize });
  }

  /** B3-2b 差异队列：带"差多少、哪几笔"（AC-B32-07） */
  @Get('reconcile-runs/diffs')
  listReconcileDiffs(
    @CurrentUser() user: AuthUser,
    @Query('reconcileId') reconcileId?: string,
    @Query('shopId') shopId?: string,
    @Query('date') date?: string,
    @Query('status') status?: string,
    @Query('bizType') bizType?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.reconcileRuns.listDiffs(user, {
      reconcileId,
      shopId,
      date,
      status,
      bizType,
      page,
      pageSize,
    });
  }

  /** B3-2b 差异结案：补录/挂账/忽略 + 原因，写审计 */
  @Post('reconcile-runs/diffs/:id/resolve')
  @Roles(Role.SHOP_MANAGER, Role.FINANCE)
  resolveReconcileDiff(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ResolveReconcileDiffDto,
  ) {
    return this.reconcileRuns.resolveDiff(user, id, dto);
  }
}
