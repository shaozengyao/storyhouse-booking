import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { StaffFeatureGuard } from './staff-feature.guard';
import { StaffGapService } from './staff-gap.service';
import { GapInviteDto, GapRespondDto } from './dto/staff-gap.dto';

/**
 * 门店端 NPC 缺口看板与一键通知（B2.5 ⑤）：
 * 仅店长/前台可看缺口与发通知；跨店由 assertShopAccess 返回 403（AC-NPC-02）。
 */
@Controller('store/slots')
@UseGuards(StaffFeatureGuard)
@Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
export class StoreStaffGapController {
  constructor(private readonly gap: StaffGapService) {}

  /** 缺口看板：{required, confirmed, pending, gap, roles[].candidates[]} */
  @Get(':slotId/staff-gap')
  board(@CurrentUser() user: AuthUser, @Param('slotId') slotId: string) {
    return this.gap.board(user, Number(slotId));
  }

  /** 一键通知：批量邀请（最多 3 人），同场同人只发 1 条 N-21 */
  @Post(':slotId/staff-gap/invite')
  @HttpCode(HttpStatus.OK)
  invite(@CurrentUser() user: AuthUser, @Param('slotId') slotId: string, @Body() dto: GapInviteDto) {
    return this.gap.invite(user, Number(slotId), dto);
  }
}

/**
 * 员工端补位邀请：只返回本人数据；接受/拒绝不接受入参指定他人。
 */
@Controller('staff/gap-invites')
@UseGuards(StaffFeatureGuard)
export class StaffGapInviteController {
  constructor(private readonly gap: StaffGapService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.gap.invites(user);
  }

  @Post(':id/respond')
  @HttpCode(HttpStatus.OK)
  respond(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: GapRespondDto) {
    return this.gap.respond(user, Number(id), dto);
  }
}
