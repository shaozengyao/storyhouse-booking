import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { StaffFeatureGuard } from './staff-feature.guard';
import { StaffLeaveService } from './staff-leave.service';
import { CreateLeaveDto } from './dto/staff-leave.dto';
import { ReviewNoteDto, ReviewReasonDto } from './dto/staff-review.dto';
import { IsOptional, IsString, MaxLength } from 'class-validator';

class CancelLeaveDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

@Controller('staff/leaves')
@UseGuards(StaffFeatureGuard)
export class StaffLeaveController {
  constructor(private readonly leaves: StaffLeaveService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('month') month?: string) {
    return this.leaves.list(user, month);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateLeaveDto) {
    return this.leaves.create(user, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CancelLeaveDto) {
    return this.leaves.cancel(user, Number(id), dto.reason);
  }

  /** 店长审批待办：请假 + 补卡（B2-1 §9.4） */
  @Get('pending')
  @Roles(Role.SHOP_MANAGER)
  pending(@CurrentUser() user: AuthUser, @Query('type') type?: string) {
    return this.leaves.pending(user, type);
  }

  @Post(':id/approve')
  @Roles(Role.SHOP_MANAGER)
  @HttpCode(HttpStatus.OK)
  approve(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReviewNoteDto) {
    return this.leaves.approve(user, Number(id), dto.note);
  }

  @Post(':id/reject')
  @Roles(Role.SHOP_MANAGER)
  @HttpCode(HttpStatus.OK)
  reject(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReviewReasonDto) {
    return this.leaves.reject(user, Number(id), dto.reason);
  }
}
