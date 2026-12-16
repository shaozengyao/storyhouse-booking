import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { CharactersMiniController } from './characters.mini.controller';
import { CharactersPublicController } from './characters.public.controller';
import { CharactersStoreController } from './characters.store.controller';
import { CharactersService } from './characters.service';

/** B2.6 第一阶段：角色、服装、选角意愿（公开只读 + 玩家意愿 + 门店维护） */
@Module({
  imports: [OrdersModule],
  controllers: [CharactersPublicController, CharactersMiniController, CharactersStoreController],
  providers: [CharactersService],
  exports: [CharactersService],
})
export class CharactersModule {}
