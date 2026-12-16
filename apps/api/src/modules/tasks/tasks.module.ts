import { Module } from '@nestjs/common';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

/** 门店端任务派单（/tasks、/store/tasks）；员工端任务见 modules/staff（/staff/tasks） */
@Module({
  controllers: [TasksController],
  providers: [TasksService],
})
export class TasksModule {}
