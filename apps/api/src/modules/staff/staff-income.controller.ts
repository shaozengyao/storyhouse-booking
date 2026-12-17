import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StaffFeatureGuard } from './staff-feature.guard';
import { StaffIncomeService } from './staff-income.service';

@Controller('staff/income')
@UseGuards(StaffFeatureGuard)
export class StaffIncomeController {
  constructor(private readonly income: StaffIncomeService) {}

  @Get()
  month(@CurrentUser() user: AuthUser, @Query('month') month?: string) {
    return this.income.month(user, month);
  }
}
