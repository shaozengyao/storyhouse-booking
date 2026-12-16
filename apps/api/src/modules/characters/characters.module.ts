import { Module } from '@nestjs/common';
import { CastingModule } from '../casting/casting.module';
import { OrdersModule } from '../orders/orders.module';
import { CharactersMiniController } from './characters.mini.controller';
import { CharactersPublicController } from './characters.public.controller';
import { CharactersStoreController } from './characters.store.controller';
import { CharactersService } from './characters.service';

/** B2.6：角色、服装、选角意愿（一期）+ 分配结果 / 玩家 5 态（二期 2a） */
@Module({
  imports: [OrdersModule, CastingModule],
  controllers: [CharactersPublicController, CharactersMiniController, CharactersStoreController],
  providers: [CharactersService],
  exports: [CharactersService],
})
export class CharactersModule {}
