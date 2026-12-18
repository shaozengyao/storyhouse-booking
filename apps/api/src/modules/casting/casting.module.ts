import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { RoleCardModule } from '../role-card/role-card.module';
import { CastingMiniController } from './casting.mini.controller';
import { CastingStoreController } from './casting.store.controller';
import { CastingService } from './casting.service';

/** B2.6 二期 2a：场次角色分配（门店选角工作台 + 玩家 5 态 + 申请更换） */
@Module({
  imports: [OrdersModule, NotificationsModule, RoleCardModule],
  controllers: [CastingStoreController, CastingMiniController],
  providers: [CastingService],
  exports: [CastingService],
})
export class CastingModule {}
