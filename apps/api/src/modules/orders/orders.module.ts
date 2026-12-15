import { Module } from '@nestjs/common';
import { ShopsModule } from '../shops/shops.module';
import { SlotsModule } from '../slots/slots.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [ShopsModule, SlotsModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
