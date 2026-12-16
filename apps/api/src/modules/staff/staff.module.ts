import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StaffAttendanceController } from './staff-attendance.controller';
import { StaffAttendanceService } from './staff-attendance.service';
import { StaffAuthController, StaffEntryController } from './staff-auth.controller';
import { StaffAuthService } from './staff-auth.service';
import { StaffContextService } from './staff-context.service';
import { StaffCreditService } from './staff-credit.service';
import { StaffGapInviteController, StoreStaffGapController, StoreTaskAttendanceController } from './staff-gap.controller';
import { StaffGapService } from './staff-gap.service';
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
 * B2.5 ⑤ 追加：缺口看板（/store/slots/:slotId/staff-gap）与补位邀请（/staff/gap-invites）。
 */
@Module({
  imports: [AuthModule, NotificationsModule],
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
    StoreStaffGapController,
    StoreTaskAttendanceController,
    StaffGapInviteController,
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
    StaffCreditService,
    StaffGapService,
  ],
  exports: [
    StaffTasksService,
    StaffAttendanceService,
    StaffLeaveService,
    StaffScheduleService,
    StaffShiftService,
    StaffCreditService,
    StaffGapService,
  ],
})
export class StaffModule {}
