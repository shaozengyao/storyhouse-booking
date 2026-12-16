import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CharactersService } from './characters.service';
import { SaveCharactersDto } from './dto/character.dto';

/** 门店端角色与服装维护（扩展在现有主题编辑里） */
@Controller('store/themes')
export class CharactersStoreController {
  constructor(private readonly characters: CharactersService) {}

  @Get(':themeId/characters')
  @Roles(Role.SHOP_MANAGER)
  list(@CurrentUser() user: AuthUser, @Param('themeId') themeId: string) {
    return this.characters.listForStore(user, themeId);
  }

  /** 全量保存：排序、上下架、尺码、可租、加价一并写入；未提交项下架 */
  @Post(':themeId/characters')
  @Roles(Role.SHOP_MANAGER)
  save(
    @CurrentUser() user: AuthUser,
    @Param('themeId') themeId: string,
    @Body() dto: SaveCharactersDto,
  ) {
    return this.characters.saveForStore(user, themeId, dto);
  }
}
