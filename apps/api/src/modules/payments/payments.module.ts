import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { SlotsModule } from '../slots/slots.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  imports: [OrdersModule, SlotsModule],
  controllers: [PaymentsController],
  providers: [PaymentsService],
})
export class PaymentsModule {}
