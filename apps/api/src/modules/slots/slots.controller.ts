import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CancelSlotDto, DissolveGroupDto, ForceConfirmDto, StartSlotDto } from './dto/slot-actions.dto';
import { AssignTaskDto, CreateSlotDto } from './dto/slot.dto';
import { SlotsService } from './slots.service';

const SHOP_OPERATORS = [Role.SHOP_MANAGER, Role.FRONT_DESK, Role.VENUE] as const;

@Controller(['', 'store'])
export class SlotsController {
  constructor(private readonly slotsService: SlotsService) {}

  @Get('shops/:shopId/slots')
  list(
    @CurrentUser() user: AuthUser,
    @Param('shopId') shopId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('themeId') themeId?: string,
    @Query('status') status?: string,
    @Query('roomId') roomId?: string,
  ) {
    return this.slotsService.list(user, shopId, { from, to, themeId, status, roomId });
  }

  @Get('slots/:slotId')
  detail(@CurrentUser() user: AuthUser, @Param('slotId') slotId: string) {
    return this.slotsService.detail(user, slotId);
  }

  @Get('slots/:slotId/conflicts')
  conflicts(@CurrentUser() user: AuthUser, @Param('slotId') slotId: string) {
    return this.slotsService.conflicts(user, slotId);
  }

  @Post('slots')
  @Roles(Role.SHOP_MANAGER)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateSlotDto) {
    return this.slotsService.create(user, dto);
  }

  @Post('slots/:slotId/publish')
  @Roles(Role.SHOP_MANAGER)
  publish(@CurrentUser() user: AuthUser, @Param('slotId') slotId: string) {
    return this.slotsService.publish(user, slotId);
  }

  @Post('slots/:slotId/cancel')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: CancelSlotDto,
  ) {
    return this.slotsService.cancel(user, slotId, dto);
  }

  @Post('slots/:slotId/start')
  @Roles(...SHOP_OPERATORS)
  start(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: StartSlotDto,
  ) {
    return this.slotsService.start(user, slotId, dto);
  }

  @Post('slots/:slotId/complete')
  @Roles(...SHOP_OPERATORS)
  complete(@CurrentUser() user: AuthUser, @Param('slotId') slotId: string) {
    return this.slotsService.complete(user, slotId);
  }

  @Post('slots/:slotId/assign')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  assign(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: AssignTaskDto,
  ) {
    return this.slotsService.assign(user, slotId, dto);
  }

  /** 差 1 人手动放行（需原因，写审计） */
  @Post('slots/:slotId/force-confirm')
  @Roles(Role.SHOP_MANAGER)
  forceConfirm(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: ForceConfirmDto,
  ) {
    return this.slotsService.forceConfirm(user, slotId, dto);
  }

  /** 拼场解散并退款 */
  @Post('slots/:slotId/dissolve')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  dissolve(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: DissolveGroupDto,
  ) {
    return this.slotsService.dissolve(user, slotId, dto);
  }
}
