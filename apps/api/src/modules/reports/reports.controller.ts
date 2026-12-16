import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { ReportsService } from './reports.service';

@Controller(['reports', 'store/reports'])
@Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.FINANCE, Role.REGIONAL_OPS)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('overview')
  overview(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('date') date?: string,
  ) {
    return this.reportsService.overview(user, shopId, date);
  }

  @Get('occupancy')
  occupancy(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.occupancy(user, shopId, from, to);
  }

  @Get('groups')
  groups(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.groups(user, shopId, from, to);
  }

  @Get('themes')
  themes(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.themes(user, shopId, from, to);
  }

  @Get('channels')
  channels(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.channels(user, shopId, from, to);
  }

  /** B2.5 分享漏斗：分享 → 访问 → 下单 → 支付 */
  @Get('share-funnel')
  @Roles(Role.SHOP_MANAGER, Role.REGIONAL_OPS)
  shareFunnel(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.shareFunnel(user, shopId, from, to);
  }

  /** B1-3 来源归因：groupBy = material | channel | card */
  @Get('attribution')
  attribution(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('groupBy') groupBy?: string,
  ) {
    return this.reportsService.attribution(user, shopId, from, to, groupBy);
  }

  /** B1-3 渠道×物料矩阵：行=来源渠道，列=groupBy 维度 */
  @Get('attribution/matrix')
  attributionMatrix(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('groupBy') groupBy?: string,
    @Query('channel') channel?: string,
    @Query('material') material?: string,
  ) {
    return this.reportsService.attributionMatrix(user, shopId, from, to, groupBy, channel, material);
  }

  /** B1-3 归因抽屉：单元格下钻订单，分页 20 */
  @Get('attribution/orders')
  attributionOrders(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('groupBy') groupBy?: string,
    @Query('rowKey') rowKey?: string,
    @Query('colKey') colKey?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.reportsService.attributionOrders(
      user,
      shopId,
      from,
      to,
      groupBy,
      rowKey,
      colKey,
      page ? Number(page) : 1,
      pageSize ? Number(pageSize) : 20,
    );
  }

  /** B1-3 当前视图聚合导出（format=csv），非明细；前台 403 */
  @Get('attribution/csv')
  async attributionCsv(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Req() req: Request,
    @Query('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('groupBy') groupBy?: string,
    @Query('channel') channel?: string,
    @Query('material') material?: string,
  ): Promise<void> {
    const file = await this.reportsService.attributionCsv(
      user,
      shopId,
      from,
      to,
      groupBy,
      channel,
      material,
      req.ip ?? null,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="attribution.csv"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    );
    res.send(file.content);
  }
}
