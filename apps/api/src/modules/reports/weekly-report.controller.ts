import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { WeeklyReportService } from './weekly-report.service';

/** B2-3 经营周报（PS-31）：店长/财务可看，店长可推送到站内 */
@Controller(['store/reports/weekly', 'reports/weekly'])
@Roles(Role.SHOP_MANAGER, Role.FINANCE)
export class WeeklyReportController {
  constructor(private readonly weeklyReportService: WeeklyReportService) {}

  @Get()
  get(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('weekStart') weekStart?: string,
  ) {
    return this.weeklyReportService.get(user, shopId, weekStart);
  }

  @Post('push')
  @Roles(Role.SHOP_MANAGER)
  @HttpCode(HttpStatus.OK)
  push(
    @CurrentUser() user: AuthUser,
    @Body() body: { shopId?: string; weekStart?: string },
    @Query('shopId') queryShopId?: string,
  ) {
    return this.weeklyReportService.push(
      user,
      String(body?.shopId ?? queryShopId ?? ''),
      body?.weekStart,
    );
  }
}
