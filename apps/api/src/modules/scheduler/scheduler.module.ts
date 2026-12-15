import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { SchedulerService } from './scheduler.service';

@Module({
  imports: [OrdersModule],
  providers: [SchedulerService],
})
export class SchedulerModule {}
