import { Module } from '@nestjs/common';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';

/** 公开媒体（演示图片）单份托管，不依赖数据库与登录态。 */
@Module({
  controllers: [MediaController],
  providers: [MediaService],
})
export class MediaModule {}
