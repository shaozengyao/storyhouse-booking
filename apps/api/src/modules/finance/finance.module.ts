import { Module } from '@nestjs/common';
import { SlotsModule } from '../slots/slots.module';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';

@Module({
  imports: [SlotsModule],
  controllers: [FinanceController],
  providers: [FinanceService],
})
export class FinanceModule {}
