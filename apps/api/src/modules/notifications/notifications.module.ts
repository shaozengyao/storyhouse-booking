import { Module } from '@nestjs/common';
import {
  MiniMessagesController,
  NotificationsController,
  SlotRemindersController,
} from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  controllers: [NotificationsController, SlotRemindersController, MiniMessagesController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
