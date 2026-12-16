import { Controller, Get } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PLATFORM_ROLES } from '../../common/enums/platform-role';
import { Role } from '../../common/enums/role.enum';
import { DatabaseService } from '../../database/database.service';

/**
 * 运营端命名空间最小实现（PRD v2 §4.2 / D-09）：
 * 平台账号（scope=platform）与过渡期 REGIONAL_OPS 均可读；
 * 平台侧需 ops.tenant.read，门店令牌由 @Roles 判定。
 */
@Controller('ops')
@Roles(Role.REGIONAL_OPS, ...PLATFORM_ROLES)
@RequirePermission('ops.tenant.read')
export class OpsController {
  constructor(private readonly db: DatabaseService) {}

  @Get('tenants')
  async tenants() {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT t.id, t.tenant_no AS tenantNo, t.code, t.name, t.status,
              (SELECT COUNT(*) FROM shop s WHERE s.tenant_id = t.id) AS shopCount
         FROM tenant t
        ORDER BY t.id`,
    );
    return {
      list: rows.map((row) => ({
        id: String(row.id),
        tenantNo: row.tenantNo,
        code: row.code,
        name: row.name,
        status: row.status,
        shopCount: Number(row.shopCount ?? 0),
      })),
      total: rows.length,
    };
  }
}
