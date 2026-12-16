import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsString,
  Matches,
} from 'class-validator';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CharactersService } from './characters.service';

class CharacterIntentBody {
  /** 意愿角色，按顺位排列，1-3 个 */
  @IsArray()
  @ArrayNotEmpty({ message: '请至少选择一个角色' })
  @ArrayMaxSize(3, { message: '最多登记 3 个意愿角色' })
  @IsString({ each: true })
  @Matches(/^\d+$/, { each: true, message: '角色参数不合法' })
  characterIds!: string[];
}

/** 玩家选角意愿：只登记，不锁座，门店未确认时只显示「已登记」 */
@Controller('mini')
export class CharactersMiniController {
  constructor(private readonly characters: CharactersService) {}

  @Get('me/character-intents')
  myIntents(@CurrentUser() user: AuthUser) {
    return this.characters.listMyIntentOrders(user);
  }

  @Get('orders/:orderId/character-intents')
  orderIntents(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.characters.getOrderIntentState(user, orderId);
  }

  @Post('orders/:orderId/character-intents')
  saveIntents(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() body: CharacterIntentBody,
  ) {
    return this.characters.saveOrderIntents(user, orderId, body.characterIds);
  }
}
