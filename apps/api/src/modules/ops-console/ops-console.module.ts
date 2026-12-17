import { Module } from '@nestjs/common';
import { OpsConfigController } from './ops-config.controller';
import { OpsConfigService } from './ops-config.service';
import { OpsInspectionController } from './ops-inspection.controller';
import { OpsInspectionService } from './ops-inspection.service';
import { OpsTenantController } from './ops-tenant.controller';
import { OpsTenantService } from './ops-tenant.service';
import { OpsTicketController } from './ops-ticket.controller';
import { OpsTicketService } from './ops-ticket.service';

/**
 * 平台运营端业务模块（B3-1b）：
 * 门店目录/开户、巡检、工单、消息模板、运营位、平台账号、审计查询。
 * 复用 ops_user / ops_role / ops_role_permission / shop_inspection / ops_ticket /
 * promo_banner / notification_template，不新建表（brief §4）。
 */
@Module({
  controllers: [
    OpsTenantController,
    OpsInspectionController,
    OpsTicketController,
    OpsConfigController,
  ],
  providers: [OpsTenantService, OpsInspectionService, OpsTicketService, OpsConfigService],
})
export class OpsConsoleModule {}
