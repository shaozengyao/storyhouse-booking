import { Controller } from '@nestjs/common';
import { TasksController } from './tasks.controller';

/**
 * 员工助手命名空间（V1.1）：V1 约定不对外暴露 `/api/staff/tasks`（D-28）。
 * 默认不注册；需要联调时显式设置 V1_STAFF_NAMESPACE_ENABLED=true。
 */
@Controller('staff/tasks')
export class StaffTasksController extends TasksController {}
