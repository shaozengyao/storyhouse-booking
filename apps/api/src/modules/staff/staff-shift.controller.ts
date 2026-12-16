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
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { StaffFeatureGuard } from './staff-feature.guard';
import { StaffShiftService } from './staff-shift.service';
import { CreateShiftRequestDto, DecideShiftDto, RespondShiftDto } from './dto/staff-shift.dto';

/** 员工间换班：发起 / 回应 / 撤销 + 店长审批收件箱 */
@Controller('staff/shifts')
@UseGuards(StaffFeatureGuard)
export class StaffShiftController {
  constructor(private readonly shifts: StaffShiftService) {}

  /** 可换班场次 + 同店可指定替班人 */
  @Get('candidates')
  candidates(@CurrentUser() user: AuthUser, @Query('taskId') taskId?: string) {
    return this.shifts.candidates(user, taskId ? Number(taskId) : undefined);
  }

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.shifts.listMine(user);
  }

  /** 店长审批待办（必须放在 :id 之前，避免被参数路由截获） */
  @Get('inbox')
  @Roles(Role.SHOP_MANAGER)
  inbox(@CurrentUser() user: AuthUser) {
    return this.shifts.inbox(user);
  }

  @Post('tasks/:id')
  @HttpCode(HttpStatus.OK)
  create(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateShiftRequestDto,
  ) {
    return this.shifts.create(user, Number(id), dto);
  }

  @Post(':id/respond')
  @HttpCode(HttpStatus.OK)
  respond(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RespondShiftDto,
  ) {
    return this.shifts.respond(user, Number(id), dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.shifts.cancel(user, Number(id));
  }

  @Post(':id/approve')
  @Roles(Role.SHOP_MANAGER)
  @HttpCode(HttpStatus.OK)
  approve(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DecideShiftDto) {
    return this.shifts.approve(user, Number(id), dto);
  }

  @Post(':id/reject')
  @Roles(Role.SHOP_MANAGER)
  @HttpCode(HttpStatus.OK)
  reject(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DecideShiftDto) {
    return this.shifts.reject(user, Number(id), dto);
  }
}
