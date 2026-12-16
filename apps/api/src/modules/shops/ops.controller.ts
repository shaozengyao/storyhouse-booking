import { Controller, Get } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { DatabaseService } from '../../database/database.service';

/**
 * 运营端命名空间最小实现（PRD v2 §4.2 / D-09）：
 * 运营端完整能力（开户、巡检、主题审核、工单）范围待产品确认，
 * 这里先提供只读租户清单，保证 `/api/ops/**` 命名空间可用且权限收敛到区域运营。
 */
@Controller('ops')
@Roles(Role.REGIONAL_OPS)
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
