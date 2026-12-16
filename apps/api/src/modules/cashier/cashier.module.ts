import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { ShopsModule } from '../shops/shops.module';
import { SlotsModule } from '../slots/slots.module';
import { CashierController, CashierPaymentsController } from './cashier.controller';
import { CashierService } from './cashier.service';

@Module({
  imports: [OrdersModule, ShopsModule, SlotsModule, NotificationsModule],
  controllers: [CashierController, CashierPaymentsController],
  providers: [CashierService],
})
export class CashierModule {}
