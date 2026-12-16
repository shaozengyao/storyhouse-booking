import { Module } from '@nestjs/common';
import { OpsController } from './ops.controller';
import { ShopsController } from './shops.controller';
import { ShopsService } from './shops.service';
import { ThemesController } from './themes.controller';

@Module({
  controllers: [ShopsController, OpsController, ThemesController],
  providers: [ShopsService],
  exports: [ShopsService],
})
export class ShopsModule {}
