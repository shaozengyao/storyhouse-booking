import { Body, Controller, Get, Headers, Param, Post, Query, UseFilters } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PLATFORM_ROLES } from '../../common/enums/platform-role';
import { FormValidationFilter } from '../../common/filters/form-validation.filter';
import { CreateInspectionDto } from './dto/ops-inspection.dto';
import { OpsInspectionService } from './ops-inspection.service';

/** 门店巡检（OPS-02，brief §3 第 8~10 条）：平台 5 角色 + ops.shop.inspect */
@Controller('ops/inspections')
@Roles(...PLATFORM_ROLES)
@UseFilters(FormValidationFilter)
export class OpsInspectionController {
  constructor(private readonly inspections: OpsInspectionService) {}

  /** 模板必须先声明，避免被 :inspectionId 吞掉 */
  @Get('template')
  @RequirePermission('ops.shop.inspect')
  template() {
    return this.inspections.getTemplate();
  }

  @Get()
  @RequirePermission('ops.shop.inspect')
  list(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('result') result?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.inspections.list(user, { shopId, result, from, to, page, pageSize });
  }

  @Get(':inspectionId')
  @RequirePermission('ops.shop.inspect')
  detail(@CurrentUser() user: AuthUser, @Param('inspectionId') inspectionId: string) {
    return this.inspections.getDetail(user, inspectionId);
  }

  @Post()
  @RequirePermission('ops.shop.inspect')
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateInspectionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.inspections.create(user, dto, idempotencyKey);
  }
}
