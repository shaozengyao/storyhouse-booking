import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CastingService } from './casting.service';
import { ChangeCastRequestDto } from './dto/casting.dto';

/** 玩家端角色状态：5 态展示 + 申请更换（角色不悬空） */
@Controller('mini/orders')
export class CastingMiniController {
  constructor(private readonly casting: CastingService) {}

  @Get(':orderId/character')
  @Roles(Role.PLAYER)
  state(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.casting.getOrderCharacter(user, orderId);
  }

  /** 玩家道具箱（P1）：核销后开箱 + 本场角色卡，只读派生 */
  @Get(':orderId/box')
  @Roles(Role.PLAYER)
  box(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.casting.getPlayerBox(user, orderId);
  }

  /** 每单仅 1 次，消耗意愿修改次数；门店释放不消耗 */
  @Post(':orderId/character/change-request')
  @Roles(Role.PLAYER)
  requestChange(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() dto: ChangeCastRequestDto,
  ) {
    return this.casting.requestChange(user, orderId, dto.reason);
  }
}
