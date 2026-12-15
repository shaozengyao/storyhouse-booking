import { Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { NotificationsService } from './notifications.service';

@Controller('store/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('templates')
  templates() {
    return this.notifications.listTemplates();
  }

  /** PS-10 提醒状态（三态由服务端聚合） */
  @Get('slots')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.REGIONAL_OPS)
  slotReminderStates(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('slotIds') slotIds?: string,
  ) {
    const ids = (slotIds ?? '')
      .split(',')
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isInteger(value) && value > 0);
    return this.notifications.slotReminderStates(user, shopId, ids);
  }
}

/** B1-2 拼场提醒：手动提醒 30 分钟幂等，写站内 + 审计 */
@Controller('store/slots')
export class SlotRemindersController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post(':slotId/remind')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  remind(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Req() req: { ip?: string },
  ) {
    return this.notifications.remindSlot(user, Number(slotId), req.ip ?? null);
  }

  @Get(':slotId/reminders')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.REGIONAL_OPS)
  logs(@CurrentUser() user: AuthUser, @Param('slotId') slotId: string) {
    return this.notifications.slotReminderLogs(user, Number(slotId));
  }
}

/** B1-2 PL-17 玩家消息中心：只读本人 INBOX 消息，单一未读数 */
@Controller('mini/messages')
@Roles(Role.PLAYER)
export class MiniMessagesController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('group') group?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.notifications.miniMessages(user, {
      group,
      cursor: cursor ? Number(cursor) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() user: AuthUser) {
    return this.notifications.miniUnreadCount(user);
  }

  @Post('read-all')
  readAll(@CurrentUser() user: AuthUser) {
    return this.notifications.miniMarkAllRead(user);
  }

  @Post(':messageId/read')
  read(@CurrentUser() user: AuthUser, @Param('messageId') messageId: string) {
    return this.notifications.miniMarkRead(user, Number(messageId));
  }
}
