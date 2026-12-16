import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CastingService } from './casting.service';
import { AssignCastDto, AutoAssignDto, HandleChangeRequestDto, RejectCastDto, ReleaseCastDto, UndoAutoAssignDto } from './dto/casting.dto';

/** 门店选角工作台：挂在「场次详情」，不新增一级菜单 */
@Controller('store')
export class CastingStoreController {
  constructor(private readonly casting: CastingService) {}

  /** 区域运营（REGIONAL_OPS）按 §2.9 只读可访问 */
  @Get('slots/:slotId/casting')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.DM, Role.REGIONAL_OPS)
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

  /** 拒绝并说明：原因 ≥5 字，玩家端显示「未匹配 + 原因」 */
  @Post('slots/:slotId/casting/reject')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: RejectCastDto,
  ) {
    return this.casting.reject(user, slotId, dto);
  }

  /** P3-1 手动触发 N-20 角色提醒：仅窗口内本店场次，按订单幂等 */
  @Post('slots/:slotId/casting/notify')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.DM)
  notifyCharacters(@CurrentUser() user: AuthUser, @Param('slotId') slotId: string) {
    return this.casting.notifyCharacterAssigned(user, slotId);
  }

  /** 处理玩家更换申请：同意（释放旧角色，玩家可重新登记或门店改派） */
  @Post('slots/:slotId/casting/change-request/approve')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.DM)
  approveChange(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: HandleChangeRequestDto,
  ) {
    return this.casting.approveChangeRequest(user, slotId, dto);
  }

  /** 处理玩家更换申请：拒绝（保留当前角色，原因 ≥5 字且玩家可见） */
  @Post('slots/:slotId/casting/change-request/reject')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.DM)
  rejectChange(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: HandleChangeRequestDto,
  ) {
    return this.casting.rejectChangeRequest(user, slotId, dto);
  }

  /** 一键按第一意愿分配：冲突项逐条返回；已拒绝的单默认跳过（需 overrideReject 二次确认） */
  @Post('slots/:slotId/casting/auto-assign')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.DM)
  autoAssign(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: AutoAssignDto,
  ) {
    return this.casting.autoAssign(user, slotId, dto);
  }

  /** 撤销一键分配：只撤本场 source=AUTO 的当前生效记录，人工分配不受影响 */
  @Post('slots/:slotId/casting/auto-assign/undo')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.DM)
  undoAutoAssign(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: UndoAutoAssignDto,
  ) {
    return this.casting.undoAutoAssign(user, slotId, dto);
  }
}
