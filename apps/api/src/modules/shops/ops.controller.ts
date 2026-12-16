import { Controller, Get, Query } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PLATFORM_ROLES } from '../../common/enums/platform-role';
import { Role } from '../../common/enums/role.enum';
import { toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';

/**
 * 运营端命名空间最小实现（PRD v2 §4.2 / D-09）：
 * 平台账号（scope=platform）与过渡期 REGIONAL_OPS 均可读；
 * 平台侧需 ops.tenant.read，门店令牌由 @Roles 判定。
 * B3-1b 增补分页与状态/关键字筛选，返回结构在 list/total 基础上补 page/pageSize（向后兼容）。
 */
@Controller('ops')
@Roles(Role.REGIONAL_OPS, ...PLATFORM_ROLES)
@RequirePermission('ops.tenant.read')
export class OpsController {
  constructor(private readonly db: DatabaseService) {}

  @Get('tenants')
  async tenants(
    @Query('status') status?: string,
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const currentPage = Math.max(1, Number(page ?? 1) || 1);
    const size = Math.min(100, Math.max(1, Number(pageSize ?? 20) || 20));
    const filters: string[] = [];
    const params: unknown[] = [];

    if (status?.trim()) {
      filters.push('t.status = ?');
      params.push(status.trim().toUpperCase());
    }
    if (keyword?.trim()) {
      const like = `%${keyword.trim()}%`;
      filters.push('(t.name LIKE ? OR t.code LIKE ? OR t.tenant_no LIKE ?)');
      params.push(like, like, like);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT t.id, t.tenant_no AS tenantNo, t.code, t.name, t.status, t.created_at AS createdAt,
              (SELECT COUNT(*) FROM shop s WHERE s.tenant_id = t.id) AS shopCount
         FROM tenant t
        ${where}
        ORDER BY t.id
        LIMIT ${size} OFFSET ${(currentPage - 1) * size}`,
      params,
    );
    const countRows = await this.db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM tenant t ${where}`,
      params,
    );

    return {
      list: rows.map((row) => ({
        id: String(row.id),
        tenantNo: row.tenantNo,
        code: row.code,
        name: row.name,
        status: row.status,
        shopCount: Number(row.shopCount ?? 0),
        createdAt: toIso(row.createdAt as string | Date | null),
      })),
      total: Number(countRows[0]?.total ?? 0),
      page: currentPage,
      pageSize: size,
    };
  }
}
