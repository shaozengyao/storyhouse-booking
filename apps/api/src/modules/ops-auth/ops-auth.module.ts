import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { OpsAuthController } from './ops-auth.controller';
import { OpsAuthService } from './ops-auth.service';
import { OpsMeController } from './ops-me.controller';

@Module({
  imports: [AuthModule],
  controllers: [OpsAuthController, OpsMeController],
  providers: [OpsAuthService],
  exports: [OpsAuthService],
})
export class OpsAuthModule {}
