import { Module } from '@nestjs/common';
import { StaffTasksController } from './staff-tasks.controller';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

/** 员工助手命名空间默认关闭，V1 只暴露 /tasks 与 /store/tasks（D-28） */
const STAFF_NAMESPACE_ENABLED =
  (process.env.V1_STAFF_NAMESPACE_ENABLED ?? 'false').toLowerCase() === 'true';

@Module({
  controllers: STAFF_NAMESPACE_ENABLED ? [TasksController, StaffTasksController] : [TasksController],
  providers: [TasksService],
})
export class TasksModule {}
