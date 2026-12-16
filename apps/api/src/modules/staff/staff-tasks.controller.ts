import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StaffFeatureGuard } from './staff-feature.guard';
import { StaffTasksService } from './staff-tasks.service';
import { AcceptTaskDto, RejectTaskDto } from './dto/staff-task.dto';

@Controller('staff/tasks')
@UseGuards(StaffFeatureGuard)
export class StaffTasksController {
  constructor(private readonly tasks: StaffTasksService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('date') date?: string,
    @Query('scope') scope?: string,
  ) {
    return this.tasks.list(user, { date, scope });
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.detail(user, Number(id));
  }

  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  accept(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AcceptTaskDto,
  ) {
    return this.tasks.accept(user, Number(id), Boolean(dto.confirmConflict));
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  reject(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: RejectTaskDto) {
    return this.tasks.reject(user, Number(id), dto);
  }

  /** 撤销冲突挂起（同一员工同时只允许 1 条挂起） */
  @Post(':id/hold/cancel')
  @HttpCode(HttpStatus.OK)
  cancelHold(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.cancelHold(user, Number(id));
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  complete(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.complete(user, Number(id));
  }
}
