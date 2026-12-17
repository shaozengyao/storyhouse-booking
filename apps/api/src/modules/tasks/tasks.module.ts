import { Module } from '@nestjs/common';
import { StaffModule } from '../staff/staff.module';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

/**
 * 门店端任务派单（/tasks、/store/tasks）；员工端任务见 modules/staff（/staff/tasks）。
 * 依赖 StaffModule：签到需要写员工出勤信用（B2.5 ⑤），不反向依赖，避免模块循环。
 */
@Module({
  imports: [StaffModule],
  controllers: [TasksController],
  providers: [TasksService],
})
export class TasksModule {}
