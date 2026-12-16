import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { AddonsService } from './addons.service';
import { SaveAddonConfigDto } from './dto/addon.dto';

/**
 * 门店端「加购与服务」配置（设置 › 加购与服务）。
 * 挂在设置页，不新增一级菜单；前台只读，店长可写。
 */
@Controller('store/addons')
export class AddonsStoreController {
  constructor(private readonly addons: AddonsService) {}

  @Get()
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.FINANCE, Role.REGIONAL_OPS)
  config(@CurrentUser() user: AuthUser, @Query('shopId') shopId?: string) {
    return this.addons.getStoreConfig(user, shopId);
  }

  /** 全量保存 SKU 与资源位：未提交项下架（不物理删除） */
  @Post()
  @Roles(Role.SHOP_MANAGER)
  save(@CurrentUser() user: AuthUser, @Body() dto: SaveAddonConfigDto) {
    return this.addons.saveStoreConfig(user, dto);
  }
}
