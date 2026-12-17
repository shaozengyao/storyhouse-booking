import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { StaffAttendanceService } from './staff-attendance.service';
import { StaffFeatureGuard } from './staff-feature.guard';

/**
 * 门店端员工打卡码（AC-13）：仅店长可见，展示当日可扫的
 * `att:<shopId>:<YYYYMMDD>:<签名>`，按日轮换；与员工端扫码头一致。
 */
@Controller('store/staff')
@UseGuards(StaffFeatureGuard)
export class StoreStaffController {
  constructor(private readonly attendance: StaffAttendanceService) {}

  @Get('attendance-code')
  @Roles(Role.SHOP_MANAGER)
  attendanceCode(@CurrentUser() user: AuthUser, @Query('shopId') shopId?: string) {
    const id = Number(shopId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new BadRequestException({ code: 40000, message: 'shopId 不合法' });
    }
    return this.attendance.attendanceCode(user, id);
  }
}
