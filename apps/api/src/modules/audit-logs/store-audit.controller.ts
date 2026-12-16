import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { StoreAuditService } from './store-audit.service';

/**
 * B3-2 PS-28 审计查询（只读，无编辑入口）：
 * 时间/门店/人/对象类型/动作/结果筛选 + 分页 + 导出；
 * 门店范围沿用现有体系，越权 403 由全局异常过滤器留痕。
 */
@Controller('store/audit-logs')
@Roles(Role.SHOP_MANAGER, Role.FINANCE, Role.REGIONAL_OPS)
export class StoreAuditController {
  constructor(private readonly auditService: StoreAuditService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('actor') actor?: string,
    @Query('objectType') objectType?: string,
    @Query('objectId') objectId?: string,
    @Query('action') action?: string,
    @Query('result') result?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.auditService.list(user, {
      shopId,
      actor,
      objectType,
      objectId,
      action,
      result,
      from,
      to,
      page,
      pageSize,
    });
  }

  @Get('export')
  async export(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res() res: Response,
    @Query('shopId') shopId?: string,
    @Query('actor') actor?: string,
    @Query('objectType') objectType?: string,
    @Query('objectId') objectId?: string,
    @Query('action') action?: string,
    @Query('result') result?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<void> {
    const file = await this.auditService.exportCsv(
      user,
      { shopId, actor, objectType, objectId, action, result, from, to },
      req.ip ?? null,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="audit-logs.csv"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    res.send(file.content);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.auditService.detail(user, id);
  }
}
