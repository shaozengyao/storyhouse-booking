import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { ClientGateService } from './client-gate.service';

/** B3-3c 客户端版本门禁：版本探测、灰度只读与白名单共用同一服务。 */
@Module({
  imports: [AuthModule],
  providers: [ClientGateService],
  exports: [ClientGateService],
})
export class ClientGateModule {}
