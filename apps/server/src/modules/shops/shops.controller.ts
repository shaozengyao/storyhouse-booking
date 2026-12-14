import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { UpdateShopConfigDto } from './dto/update-shop-config.dto';
import { ShopsService } from './shops.service';

@Controller()
export class ShopsController {
  constructor(private readonly shopsService: ShopsService) {}

  /** 可见门店 */
  @Get('shops')
  list(@CurrentUser() user: AuthUser) {
    return this.shopsService.listVisibleShops(user);
  }

  @Get('shops/:shopId')
  detail(@CurrentUser() user: AuthUser, @Param('shopId') shopId: string) {
    return this.shopsService.getShop(user, shopId);
  }

  @Get('shops/:shopId/themes')
  themes(
    @CurrentUser() user: AuthUser,
    @Param('shopId') shopId: string,
    @Query('status') status?: string,
  ) {
    return this.shopsService.listThemes(user, shopId, status);
  }

  @Get('shops/:shopId/rooms')
  rooms(@CurrentUser() user: AuthUser, @Param('shopId') shopId: string) {
    return this.shopsService.listRooms(user, shopId);
  }

  @Get('shops/:shopId/staff')
  staff(
    @CurrentUser() user: AuthUser,
    @Param('shopId') shopId: string,
    @Query('roleType') roleType?: string,
  ) {
    return this.shopsService.listStaff(user, shopId, roleType);
  }

  @Get('shops/:shopId/config')
  config(@CurrentUser() user: AuthUser, @Param('shopId') shopId: string) {
    return this.shopsService.getConfig(user, shopId);
  }

  /** 规则配置更新：仅店长 */
  @Post('shops/:shopId/config')
  @Roles(Role.SHOP_MANAGER)
  updateConfig(
    @CurrentUser() user: AuthUser,
    @Param('shopId') shopId: string,
    @Body() dto: UpdateShopConfigDto,
  ) {
    return this.shopsService.updateConfig(user, shopId, dto);
  }
}
