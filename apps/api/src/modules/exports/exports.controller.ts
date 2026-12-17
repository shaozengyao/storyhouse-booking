import { Body, Controller, Get, Headers, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CreateExportDto } from './exports.dto';
import { ExportsService } from './exports.service';

/**
 * B3-2 PS-21 导出中心：
 * - 生成（超阈值转异步，状态可查）、列表、详情、下载、失败重试；
 * - 默认脱敏手机号中间 4 位；明文导出需二次确认并单独审计；
 * - 区域运营只读（列表/详情/下载），生成与重试仅店长/财务。
 */
@Controller('store/exports')
@Roles(Role.SHOP_MANAGER, Role.FINANCE, Role.REGIONAL_OPS)
export class ExportsController {
  constructor(private readonly exportsService: ExportsService) {}

  @Post()
  @Roles(Role.SHOP_MANAGER, Role.FINANCE)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateExportDto,
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.exportsService.create(user, dto, req.ip ?? null, idempotencyKey);
  }

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('exportType') exportType?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.exportsService.list(user, { shopId, exportType, status, from, to, page, pageSize });
  }

  @Get(':id/download')
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.exportsService.download(user, id, req.ip ?? null);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="export.csv"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    res.send(file.content);
  }

  @Post(':id/retry')
  @Roles(Role.SHOP_MANAGER, Role.FINANCE)
  retry(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.exportsService.retry(user, id, req.ip ?? null);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.exportsService.detail(user, id);
  }
}
