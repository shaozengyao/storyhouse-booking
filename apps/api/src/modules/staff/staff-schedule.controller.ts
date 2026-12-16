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
import { StaffScheduleService } from './staff-schedule.service';
import { StaffSettlementService } from './staff-settlement.service';
import { CreateTimeLogDto } from './dto/staff-time-log.dto';

/**
 * NPC 工作台 P0：我的场次（call time/妆造/开演/等戏/收工）+ 时间轴 + 按场结算单。
 * 全部 GET/POST，统一信封；范围一律来自令牌，不接受入参指定他人。
 */
@Controller('staff')
@UseGuards(StaffFeatureGuard)
export class StaffScheduleController {
  constructor(
    private readonly schedule: StaffScheduleService,
    private readonly settlement: StaffSettlementService,
  ) {}

  @Get('schedule')
  list(@CurrentUser() user: AuthUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.schedule.schedule(user, from, to);
  }

  @Get('tasks/:id/timeline')
  timeline(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.schedule.timeline(user, Number(id));
  }

  @Post('tasks/:id/time-logs')
  @HttpCode(HttpStatus.OK)
  append(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateTimeLogDto,
  ) {
    return this.schedule.appendEvent(user, Number(id), dto.event, dto.note);
  }

  @Get('settlement')
  statement(@CurrentUser() user: AuthUser, @Query('month') month?: string) {
    return this.settlement.month(user, month);
  }

  @Get('settlement/:taskId')
  statementDetail(@CurrentUser() user: AuthUser, @Param('taskId') taskId: string) {
    return this.settlement.detail(user, Number(taskId));
  }
}
