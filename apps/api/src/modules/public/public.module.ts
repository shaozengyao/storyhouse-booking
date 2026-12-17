import { Module } from '@nestjs/common';
import { AddonsModule } from '../addons/addons.module';
import { CharactersModule } from '../characters/characters.module';
import { OrdersModule } from '../orders/orders.module';
import { PublicController } from './public.controller';
import { PublicService } from './public.service';

@Module({
  imports: [OrdersModule, CharactersModule, AddonsModule],
  controllers: [PublicController],
  providers: [PublicService],
})
export class PublicModule {}
