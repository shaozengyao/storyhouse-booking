import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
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
}
