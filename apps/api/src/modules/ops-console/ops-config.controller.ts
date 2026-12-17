import { Body, Controller, Get, Headers, Param, Post, Query, UseFilters } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PLATFORM_ROLES } from '../../common/enums/platform-role';
import { FormValidationFilter } from '../../common/filters/form-validation.filter';
import {
  CreateAccountDto,
  CreateBannerDto,
  DisableAccountDto,
  PublishTemplateDto,
  TemplateVersionDto,
} from './dto/ops-config.dto';
import { OpsConfigService } from './ops-config.service';

/** 配置域（OPS-05/06/07 + 审计查询，brief §3 第 20~29 条） */
@Controller('ops')
@Roles(...PLATFORM_ROLES)
@UseFilters(FormValidationFilter)
export class OpsConfigController {
  constructor(private readonly config: OpsConfigService) {}

  // ---------- OPS-05 通知模板 ----------

  @Get('templates')
  @RequirePermission('ops.template.manage')
  listTemplates(
    @Query('sceneCode') sceneCode?: string,
    @Query('channel') channel?: string,
    @Query('audience') audience?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.config.listTemplates({ sceneCode, channel, audience, status, page, pageSize });
  }

  @Post('templates/:code/versions')
  @RequirePermission('ops.template.manage')
  createVersion(
    @CurrentUser() user: AuthUser,
    @Param('code') code: string,
    @Body() dto: TemplateVersionDto,
  ) {
    return this.config.createTemplateVersion(user, code, dto);
  }

  @Post('templates/:code/publish')
  @RequirePermission('ops.template.manage')
  publishTemplate(
    @CurrentUser() user: AuthUser,
    @Param('code') code: string,
    @Body() dto: PublishTemplateDto,
  ) {
    return this.config.publishTemplate(user, code, dto.version);
  }

  // ---------- OPS-06 运营位 ----------

  @Get('banners')
  @RequirePermission('ops.banner.manage')
  listBanners(
    @Query('scopeType') scopeType?: string,
    @Query('position') position?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.config.listBanners({ scopeType, position, status, page, pageSize });
  }

  @Post('banners')
  @RequirePermission('ops.banner.manage')
  createBanner(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateBannerDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.config.createBanner(user, dto, idempotencyKey);
  }

  @Post('banners/:id/publish')
  @RequirePermission('ops.banner.manage')
  publishBanner(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.config.publishBanner(user, id);
  }

  // ---------- OPS-07 平台账号 ----------

  @Get('accounts')
  @RequirePermission('ops.user.manage', 'ops.ticket.handle')
  listAccounts(
    @Query('role') role?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.config.listAccounts({ role, status, page, pageSize });
  }

  @Post('accounts')
  @RequirePermission('ops.user.manage')
  createAccount(@CurrentUser() user: AuthUser, @Body() dto: CreateAccountDto) {
    return this.config.createAccount(user, dto);
  }

  @Post('accounts/:id/disable')
  @RequirePermission('ops.user.manage')
  disableAccount(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DisableAccountDto,
  ) {
    return this.config.disableAccount(user, id, dto);
  }

  // ---------- 审计查询（B3-2 前置） ----------

  @Get('audit-logs')
  @RequirePermission('ops.audit.view')
  listAuditLogs(
    @Query('objectType') objectType?: string,
    @Query('objectId') objectId?: string,
    @Query('actorId') actorId?: string,
    @Query('action') action?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.config.listAuditLogs({
      objectType,
      objectId,
      actorId,
      action,
      from,
      to,
      page,
      pageSize,
    });
  }
}
