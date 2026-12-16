import { Module } from '@nestjs/common';
import { AddonMigrationService } from './addon-migration.service';
import { AddonReleaseService } from './addon-release.service';

/**
 * 加购容量释放的独立模块：
 * OrdersModule（取消/退款/改期事务）与 AddonsModule（面板兜底）共用，
 * 只依赖全局的 DatabaseService/AuditService，避免与 OrdersModule 形成循环依赖。
 */
@Module({
  providers: [AddonReleaseService, AddonMigrationService],
  exports: [AddonReleaseService, AddonMigrationService],
})
export class AddonReleaseModule {}
