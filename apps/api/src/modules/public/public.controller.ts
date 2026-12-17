import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PublicService, type TrackEventDto } from './public.service';

class ShareVisitBody {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{4,24}$/, { message: 'shareNo 不合法' })
  shareNo!: string;

  @IsOptional()
  @IsString()
  entryScene?: string;

  @IsOptional()
  @IsString()
  visitorKey?: string;
}

class QrResolveBody {
  @IsString()
  scene!: string;
}

class ShareCopyBody {
  @IsString()
  @MaxLength(40, { message: '邀请文案不超过 40 字' })
  copy!: string;
}

@Controller(['public', 'mini/public'])
export class PublicController {
  constructor(private readonly publicService: PublicService) {}

  @Public()
  @Get('shares/:shareNo')
  shareLanding(@Param('shareNo') shareNo: string) {
    return this.publicService.getShareLanding(shareNo);
  }

  @Public()
  @Post('shares/:shareNo/copy')
  @HttpCode(HttpStatus.OK)
  updateShareCopy(@Param('shareNo') shareNo: string, @Body() dto: ShareCopyBody) {
    return this.publicService.updateShareCopy(shareNo, dto.copy);
  }

  @Public()
  @Get('shops/:shopId')
  shop(@Param('shopId') shopId: string) {
    return this.publicService.getShop(shopId);
  }

  @Public()
  @Get('shops/:shopId/themes')
  themes(@Param('shopId') shopId: string) {
    return this.publicService.listThemes(shopId);
  }

  @Public()
  @Get('themes/:themeId')
  theme(@Param('themeId') themeId: string) {
    return this.publicService.getTheme(themeId);
  }

  /** B2.7-1 可加购项：传 slotId 时带本场余量与建议到场时间（玩家只读） */
  @Public()
  @Get('themes/:themeId/addons')
  themeAddons(@Param('themeId') themeId: string, @Query('slotId') slotId?: string) {
    return this.publicService.getThemeAddons(themeId, slotId);
  }

  @Public()
  @Get('slots')
  slots(
    @Query('shopId') shopId: string,
    @Query('themeId') themeId?: string,
    @Query('date') date?: string,
  ) {
    return this.publicService.listSlots(shopId, themeId, date);
  }

  @Public()
  @Get('slots/:slotId')
  slot(@Param('slotId') slotId: string) {
    return this.publicService.getSlot(slotId);
  }

  /** 订单查询：需登录，且只能查看自己的订单 */
  @Get('orders/:orderId')
  order(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.publicService.getOrder(user, orderId);
  }

  /** 埋点上报（PRD 9.2），V1 落结构化日志 */
  @Public()
  @Post('events')
  track(@Body() dto: TrackEventDto, @CurrentUser() user?: AuthUser) {
    return this.publicService.track(user, dto);
  }

  /** 分享打开归因：记录 share_visit，供分享率与带来下单统计 */
  @Public()
  @Post('share-visits')
  @HttpCode(HttpStatus.CREATED)
  shareVisit(@Body() dto: ShareVisitBody, @CurrentUser() user?: AuthUser) {
    return this.publicService.recordShareVisit(dto, user);
  }

  /** 物料二维码解析（来源细分） */
  @Public()
  @Post('qr-codes/resolve')
  @HttpCode(HttpStatus.OK)
  qrResolve(@Body() dto: QrResolveBody, @CurrentUser() user?: AuthUser) {
    return this.publicService.resolveQr(dto, user);
  }
}
