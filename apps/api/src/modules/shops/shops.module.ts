import { Module } from '@nestjs/common';
import { OpsController } from './ops.controller';
import { ShopsController } from './shops.controller';
import { ShopsService } from './shops.service';

@Module({
  controllers: [ShopsController, OpsController],
  providers: [ShopsService],
  exports: [ShopsService],
})
export class ShopsModule {}
