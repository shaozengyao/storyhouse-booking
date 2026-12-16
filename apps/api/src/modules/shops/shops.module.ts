import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { OpsController } from './ops.controller';
import { OpsReviewController } from './ops-review.controller';
import { OpsReviewService } from './ops-review.service';
import { RoomsController } from './rooms.controller';
import { ShopsController } from './shops.controller';
import { ShopsService } from './shops.service';
import { ThemeEditorService } from './theme-editor.service';
import { ThemesController } from './themes.controller';

@Module({
  imports: [AiModule],
  controllers: [
    ShopsController,
    OpsController,
    OpsReviewController,
    ThemesController,
    RoomsController,
  ],
  providers: [ShopsService, ThemeEditorService, OpsReviewService],
  exports: [ShopsService, ThemeEditorService],
})
export class ShopsModule {}
