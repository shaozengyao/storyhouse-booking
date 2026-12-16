import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { MiniController } from './mini.controller';
import { MiniService } from './mini.service';

@Module({
  imports: [AuthModule],
  controllers: [MiniController],
  providers: [MiniService],
})
export class MiniModule {}
