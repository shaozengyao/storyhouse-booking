import { Controller, Get, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { ReportsService } from './reports.service';

@Controller(['reports', 'store/reports'])
@Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.FINANCE, Role.REGIONAL_OPS)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('overview')
  overview(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('date') date?: string,
  ) {
    return this.reportsService.overview(user, shopId, date);
  }

  @Get('occupancy')
  occupancy(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.occupancy(user, shopId, from, to);
  }

  @Get('groups')
  groups(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.groups(user, shopId, from, to);
  }

  @Get('themes')
  themes(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.themes(user, shopId, from, to);
  }

  @Get('channels')
  channels(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.channels(user, shopId, from, to);
  }
}
