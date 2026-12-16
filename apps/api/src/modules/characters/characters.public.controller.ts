import { Controller, Get, Param } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { CharactersService } from './characters.service';

/** 玩家端只读：角色图鉴与角色半屏（不锁座、不含剧透） */
@Controller('public')
export class CharactersPublicController {
  constructor(private readonly characters: CharactersService) {}

  @Public()
  @Get('themes/:themeId/characters')
  listByTheme(@Param('themeId') themeId: string) {
    return this.characters.listThemeCharacters(themeId);
  }

  @Public()
  @Get('characters/:characterId')
  detail(@Param('characterId') characterId: string) {
    return this.characters.getPublicCharacter(characterId);
  }
}
