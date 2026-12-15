import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PublicService, type TrackEventDto } from './public.service';

@Controller('public')
export class PublicController {
  constructor(private readonly publicService: PublicService) {}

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
}
