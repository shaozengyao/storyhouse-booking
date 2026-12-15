import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { ShopOverviewController } from './shop-overview.controller';

@Module({
  controllers: [ReportsController, ShopOverviewController],
  providers: [ReportsService],
})
export class ReportsModule {}
