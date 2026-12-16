import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit/audit.service';

/** 跨模块共用的基础能力（DatabaseService 由全局 DatabaseModule 提供） */
@Global()
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class CommonModule {}
