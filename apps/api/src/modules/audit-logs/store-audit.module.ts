import { Module } from '@nestjs/common';
import { StoreAuditController } from './store-audit.controller';
import { StoreAuditService } from './store-audit.service';

/** B3-2 PS-28 门店端审计查询（只读 + 导出） */
@Module({
  controllers: [StoreAuditController],
  providers: [StoreAuditService],
  exports: [StoreAuditService],
})
export class StoreAuditModule {}
