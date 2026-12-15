import { Controller, Get } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

@Controller('store/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('templates')
  templates() {
    return this.notifications.listTemplates();
  }
}
