import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { DeclineTaskDto } from './dto/task.dto';
import { TasksService } from './tasks.service';

@Controller(['tasks', 'store/tasks'])
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('date') date?: string,
    @Query('staffId') staffId?: string,
    @Query('status') status?: string,
    @Query('role') role?: string,
    @Query('shopId') shopId?: string,
  ) {
    return this.tasksService.list(user, { date, staffId, status, role, shopId });
  }

  @Post(':taskId/accept')
  accept(@CurrentUser() user: AuthUser, @Param('taskId') taskId: string) {
    return this.tasksService.accept(user, taskId);
  }

  @Post(':taskId/decline')
  decline(
    @CurrentUser() user: AuthUser,
    @Param('taskId') taskId: string,
    @Body() dto: DeclineTaskDto,
  ) {
    return this.tasksService.decline(user, taskId, dto);
  }

  @Post(':taskId/checkin')
  checkin(@CurrentUser() user: AuthUser, @Param('taskId') taskId: string) {
    return this.tasksService.checkin(user, taskId);
  }

  /** PS-08 冲突挂起：店长确认接单 */
  @Post(':taskId/hold/confirm')
  @Roles(Role.SHOP_MANAGER)
  confirmHold(@CurrentUser() user: AuthUser, @Param('taskId') taskId: string) {
    return this.tasksService.confirmHold(user, taskId);
  }

  /** PS-08 冲突挂起：店长改派他人 */
  @Post(':taskId/hold/reassign')
  @Roles(Role.SHOP_MANAGER)
  reassignHold(@CurrentUser() user: AuthUser, @Param('taskId') taskId: string) {
    return this.tasksService.reassignHold(user, taskId);
  }
}
