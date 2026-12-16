import { Module } from '@nestjs/common';
import { AddonReleaseModule } from '../addons/addon-release.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { StaffModule } from '../staff/staff.module';
import { SchedulerService } from './scheduler.service';

@Module({
  imports: [OrdersModule, NotificationsModule, StaffModule, AddonReleaseModule],
  providers: [SchedulerService],
})
export class SchedulerModule {}
