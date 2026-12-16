import { Global, Module } from '@nestjs/common';
import { IdempotencyService } from './idempotency.service';

/** 幂等写接口的公共能力（收银台开单/收款、B2.7-1 到店加购复用同一实现） */
@Global()
@Module({
  providers: [IdempotencyService],
  exports: [IdempotencyService],
})
export class IdempotencyModule {}
