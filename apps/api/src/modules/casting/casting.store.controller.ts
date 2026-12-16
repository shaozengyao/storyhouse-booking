import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CastingService } from './casting.service';
import { AssignCastDto, ReleaseCastDto } from './dto/casting.dto';

/** 门店选角工作台：挂在「场次详情」，不新增一级菜单 */
@Controller('store')
export class CastingStoreController {
  constructor(private readonly casting: CastingService) {}

  @Get('slots/:slotId/casting')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.DM)
  board(@CurrentUser() user: AuthUser, @Param('slotId') slotId: string) {
    return this.casting.getBoard(user, slotId);
  }

  /** 分配 / 改派：同场同角色唯一、一单一个角色由唯一键兜底 */
  @Post('slots/:slotId/casting/assign')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.DM)
  assign(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: AssignCastDto,
  ) {
    return this.casting.assign(user, slotId, dto);
  }

  /** 释放：不增加玩家意愿的 edit_no，玩家可重新登记 */
  @Post('slots/:slotId/casting/release')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.DM)
  release(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: ReleaseCastDto,
  ) {
    return this.casting.release(user, slotId, dto);
  }
}
