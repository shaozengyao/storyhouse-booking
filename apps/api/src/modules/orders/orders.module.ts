import { Module } from '@nestjs/common';
import { AddonReleaseModule } from '../addons/addon-release.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RoleCardModule } from '../role-card/role-card.module';
import { ShopsModule } from '../shops/shops.module';
import { SlotsModule } from '../slots/slots.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [ShopsModule, SlotsModule, NotificationsModule, AddonReleaseModule, RoleCardModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
