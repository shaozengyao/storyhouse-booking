import { Body, Controller, Get, Param, Post, Query, UseFilters } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { FormValidationFilter } from '../../common/filters/form-validation.filter';
import { Role } from '../../common/enums/role.enum';
import { RoomFormDto } from './dto/theme-form.dto';
import { ThemeEditorService } from './theme-editor.service';

@Controller('store/rooms')
@UseFilters(FormValidationFilter)
export class RoomsController {
  constructor(private readonly themeEditor: ThemeEditorService) {}

  /** 场地表单下拉数据：可承载主题与检查模板 */
  @Get('meta')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  meta(@CurrentUser() user: AuthUser, @Query('shopId') shopId: string) {
    return this.themeEditor.listRoomMeta(user, shopId);
  }

  /** 4-4 新建场地 */
  @Post()
  @Roles(Role.SHOP_MANAGER)
  create(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string | undefined,
    @Body() dto: RoomFormDto,
  ) {
    return this.themeEditor.createRoom(user, shopId, dto);
  }

  /** 4-5 编辑场地：状态仅 IDLE / MAINTENANCE */
  @Post(':roomId/update')
  @Roles(Role.SHOP_MANAGER)
  update(
    @CurrentUser() user: AuthUser,
    @Param('roomId') roomId: string,
    @Body() dto: RoomFormDto,
  ) {
    return this.themeEditor.updateRoom(user, roomId, dto);
  }
}
