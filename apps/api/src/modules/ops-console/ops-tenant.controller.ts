import { Body, Controller, Get, Headers, Param, Post, Query, UseFilters } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PLATFORM_ROLES } from '../../common/enums/platform-role';
import { Role } from '../../common/enums/role.enum';
import { FormValidationFilter } from '../../common/filters/form-validation.filter';
import { CreateShopDto, OnboardDecisionDto } from './dto/ops-onboard.dto';
import { OpsTenantService } from './ops-tenant.service';

/**
 * 门店目录与开户（OPS-01 / OPS-01b，brief §3 第 4~7 条）。
 * - GET 保留过渡期 REGIONAL_OPS 只读（原 /ops/shops 契约字段不变，仅新增字段）；
 * - 写操作只允许平台 5 角色，且需 ops.tenant.manage。
 */
@Controller('ops')
@UseFilters(FormValidationFilter)
export class OpsTenantController {
  constructor(private readonly tenants: OpsTenantService) {}

  @Get('shops')
  @Roles(Role.REGIONAL_OPS, ...PLATFORM_ROLES)
  @RequirePermission('ops.shop.read')
  listShops(
    @CurrentUser() user: AuthUser,
    @Query('tenantId') tenantId?: string,
    @Query('opsStatus') opsStatus?: string,
    @Query('status') status?: string,
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.tenants.listShops(user, { tenantId, opsStatus, status, keyword, page, pageSize });
  }

  @Get('shops/:shopId')
  @Roles(Role.REGIONAL_OPS, ...PLATFORM_ROLES)
  @RequirePermission('ops.shop.read')
  getShop(@CurrentUser() user: AuthUser, @Param('shopId') shopId: string) {
    return this.tenants.getShop(user, shopId);
  }

  @Post('shops')
  @Roles(...PLATFORM_ROLES)
  @RequirePermission('ops.tenant.manage')
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateShopDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.tenants.createShop(user, dto, idempotencyKey);
  }

  @Post('shops/:shopId/submit')
  @Roles(...PLATFORM_ROLES)
  @RequirePermission('ops.tenant.manage')
  submit(@CurrentUser() user: AuthUser, @Param('shopId') shopId: string) {
    return this.tenants.submitShop(user, shopId);
  }

  @Post('shops/:shopId/approve')
  @Roles(...PLATFORM_ROLES)
  @RequirePermission('ops.tenant.manage')
  approve(
    @CurrentUser() user: AuthUser,
    @Param('shopId') shopId: string,
    @Body() dto: OnboardDecisionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.tenants.approveShop(user, shopId, dto, idempotencyKey);
  }
}
