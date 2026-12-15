import { Controller, Get, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { ReportsService } from './reports.service';

/**
 * B1-1 PS-37 多店只读总览：仅多店账号/区域运营可见，只提供 GET。
 * 路由同时挂 `/api/store/overview` 与 `/api/overview`，与门店端其他接口风格一致。
 */
@Controller(['store/overview', 'overview'])
@Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.FINANCE, Role.REGIONAL_OPS)
export class ShopOverviewController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('shops')
  shops(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    return this.reportsService.multiShopOverview(user, date);
  }

  /** C-01：5 个待办 chip 的唯一计数接口，落页复用同一 WHERE */
  @Get('pending-counts')
  pendingCounts(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('date') date?: string,
  ) {
    return this.reportsService.pendingCounts(user, shopId, date);
  }
}
