import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { StaffModule } from '../staff/staff.module';
import { SchedulerService } from './scheduler.service';

@Module({
  imports: [OrdersModule, NotificationsModule, StaffModule],
  providers: [SchedulerService],
})
export class SchedulerModule {}
