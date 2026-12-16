import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { StaffAttendanceController } from './staff-attendance.controller';
import { StaffAttendanceService } from './staff-attendance.service';
import { StaffAuthController, StaffEntryController } from './staff-auth.controller';
import { StaffAuthService } from './staff-auth.service';
import { StaffContextService } from './staff-context.service';
import { StaffIncomeController } from './staff-income.controller';
import { StaffIncomeService } from './staff-income.service';
import { StaffLeaveController } from './staff-leave.controller';
import { StaffLeaveService } from './staff-leave.service';
import { StaffScheduleController } from './staff-schedule.controller';
import { StaffScheduleService } from './staff-schedule.service';
import { StaffSettlementService } from './staff-settlement.service';
import { StaffShiftController } from './staff-shift.controller';
import { StaffShiftService } from './staff-shift.service';
import { StaffTasksController } from './staff-tasks.controller';
import { StaffTasksService } from './staff-tasks.service';
import { StoreStaffController } from './store-staff.controller';

/**
 * B2-1 员工自助：/api/staff/* 命名空间（默认关闭，由 StaffFeatureGuard 返回 404）。
 * 身份隔离：玩家令牌不可访问；员工数据一律从令牌取 staffId，不接受入参指定。
 */
@Module({
  imports: [AuthModule],
  controllers: [
    StaffAuthController,
    StaffEntryController,
    StaffTasksController,
    StaffAttendanceController,
    StaffLeaveController,
    StaffIncomeController,
    StaffScheduleController,
    StaffShiftController,
    StoreStaffController,
  ],
  providers: [
    StaffContextService,
    StaffAuthService,
    StaffTasksService,
    StaffAttendanceService,
    StaffLeaveService,
    StaffIncomeService,
    StaffScheduleService,
    StaffSettlementService,
    StaffShiftService,
  ],
  exports: [StaffTasksService, StaffAttendanceService, StaffLeaveService, StaffScheduleService, StaffShiftService],
})
export class StaffModule {}
