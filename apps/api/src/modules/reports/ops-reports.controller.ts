import { Controller, Get, Query } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PLATFORM_ROLES } from '../../common/enums/platform-role';
import { ReportsService } from './reports.service';

/**
 * 平台经营数据（OPS 数据看板）：
 * 订单 / 核销 / 退款三类统计按店汇总，口径与门店端「数据看板」一致
 * （今日场次订单数、到店核销人数、退款成功笔数与金额、实收 = 支付 − 退款）。
 */
@Controller('ops/reports')
@Roles(...PLATFORM_ROLES)
@RequirePermission('ops.data.view')
export class OpsReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('summary')
  summary(@Query('date') date?: string) {
    return this.reportsService.platformSummary(date);
  }
}
