import { Module } from '@nestjs/common';
import { SlotsModule } from '../slots/slots.module';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';
import { ReconcileRunsService } from './reconcile-runs.service';

@Module({
  imports: [SlotsModule],
  controllers: [FinanceController],
  providers: [FinanceService, ReconcileRunsService],
  exports: [ReconcileRunsService],
})
export class FinanceModule {}
