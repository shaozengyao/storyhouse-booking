import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { ClientGateModule } from '../../common/client-gate/client-gate.module';
import { MiniController } from './mini.controller';
import { MiniService } from './mini.service';

@Module({
  imports: [AuthModule, ClientGateModule],
  controllers: [MiniController],
  providers: [MiniService],
})
export class MiniModule {}
