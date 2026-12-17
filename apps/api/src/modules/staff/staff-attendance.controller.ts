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
import { StaffAttendanceService } from './staff-attendance.service';
import { MakeupAppealDto, PunchDto } from './dto/staff-attendance.dto';
import { ReviewNoteDto, ReviewReasonDto } from './dto/staff-review.dto';

@Controller('staff/attendance')
@UseGuards(StaffFeatureGuard)
export class StaffAttendanceController {
  constructor(private readonly attendance: StaffAttendanceService) {}

  @Post('check-in')
  @HttpCode(HttpStatus.OK)
  checkIn(@CurrentUser() user: AuthUser, @Body() dto: PunchDto) {
    return this.attendance.punch(user, dto, 'IN');
  }

  @Post('check-out')
  @HttpCode(HttpStatus.OK)
  checkOut(@CurrentUser() user: AuthUser, @Body() dto: PunchDto) {
    return this.attendance.punch(user, dto, 'OUT');
  }

  @Get()
  month(@CurrentUser() user: AuthUser, @Query('month') month?: string) {
    return this.attendance.month(user, month);
  }

  @Post('appeals')
  @HttpCode(HttpStatus.OK)
  appeal(@CurrentUser() user: AuthUser, @Body() dto: MakeupAppealDto) {
    return this.attendance.createAppeal(user, dto);
  }

  @Post('appeals/:id/approve')
  @Roles(Role.SHOP_MANAGER)
  @HttpCode(HttpStatus.OK)
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReviewNoteDto,
  ) {
    return this.attendance.approveAppeal(user, Number(id), dto.note);
  }

  @Post('appeals/:id/reject')
  @Roles(Role.SHOP_MANAGER)
  @HttpCode(HttpStatus.OK)
  reject(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReviewReasonDto) {
    return this.attendance.rejectAppeal(user, Number(id), dto.reason);
  }
}
