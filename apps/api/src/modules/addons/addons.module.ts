import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { AddonReleaseModule } from './addon-release.module';
import { AddonsCashierController } from './addons.cashier.controller';
import { AddonsMiniController } from './addons.mini.controller';
import { AddonsStoreController } from './addons.store.controller';
import { AddonsService } from './addons.service';

/** B2.7-1：妆造 / 摄影 / 服装租赁加购（门店配置 + 到店加购 + 容量校验 + 玩家只读） */
@Module({
  imports: [OrdersModule, AddonReleaseModule],
  controllers: [AddonsStoreController, AddonsCashierController, AddonsMiniController],
  providers: [AddonsService],
  exports: [AddonsService],
})
export class AddonsModule {}
