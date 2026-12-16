import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { PublishOfferDto } from './dto/offer.dto';
import { OffersService } from './offers.service';

@Controller()
export class OffersController {
  constructor(private readonly offersService: OffersService) {}

  /** 玩家端今日可约聚合（PL-23） */
  @Public()
  @Get('public/daily-offers')
  publicList(@Query('shopId') shopId: string, @Query('date') date?: string) {
    return this.offersService.publicList(shopId || '1', date);
  }

  /** 玩家端入口开关：关闭后首页/主题页/场次页三处入口同时隐藏（B2-4） */
  @Public()
  @Get('public/daily-offers/feature')
  feature(@Query('shopId') shopId: string) {
    return this.offersService.publicFeature(shopId || '1');
  }

  /** 门店端放量池设置：开关、特价下限、推送频率上限 */
  @Get('shops/:shopId/daily-offers/settings')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  settings(@CurrentUser() user: AuthUser, @Param('shopId') shopId: string) {
    return this.offersService.settings(shopId, user);
  }

  @Public()
  @Post('public/daily-offers/:offerId/click')
  @HttpCode(HttpStatus.OK)
  click(@Param('offerId') offerId: string) {
    return this.offersService.click(offerId);
  }

  /** 门店端今日可约池（PS-30） */
  @Get('shops/:shopId/daily-offers/candidates')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  candidates(
    @CurrentUser() user: AuthUser,
    @Param('shopId') shopId: string,
    @Query('date') date?: string,
  ) {
    return this.offersService.candidates(shopId, date, user);
  }

  @Post('shops/:shopId/daily-offers')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  @HttpCode(HttpStatus.CREATED)
  publish(
    @CurrentUser() user: AuthUser,
    @Param('shopId') shopId: string,
    @Body() dto: PublishOfferDto,
  ) {
    return this.offersService.publish(shopId, dto, user);
  }

  @Post('shops/:shopId/daily-offers/:offerId/offline')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  offline(
    @CurrentUser() user: AuthUser,
    @Param('shopId') shopId: string,
    @Param('offerId') offerId: string,
  ) {
    return this.offersService.offline(shopId, offerId, user);
  }

  @Post('shops/:shopId/daily-offers/:offerId/notify')
  @Roles(Role.SHOP_MANAGER)
  notify(
    @CurrentUser() user: AuthUser,
    @Param('shopId') shopId: string,
    @Param('offerId') offerId: string,
  ) {
    return this.offersService.notify(shopId, offerId, user);
  }
}
