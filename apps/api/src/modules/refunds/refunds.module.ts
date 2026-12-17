import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { SlotsModule } from '../slots/slots.module';
import { RefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';

@Module({
  imports: [SlotsModule, NotificationsModule],
  controllers: [RefundsController],
  providers: [RefundsService],
})
export class RefundsModule {}
