import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ShopsModule } from '../shops/shops.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { OpsReportsController } from './ops-reports.controller';
import { ShopOverviewController } from './shop-overview.controller';
import { WeeklyReportController } from './weekly-report.controller';
import { WeeklyReportService } from './weekly-report.service';

@Module({
  imports: [NotificationsModule, ShopsModule],
  controllers: [
    ReportsController,
    ShopOverviewController,
    WeeklyReportController,
    OpsReportsController,
  ],
  providers: [ReportsService, WeeklyReportService],
})
export class ReportsModule {}
