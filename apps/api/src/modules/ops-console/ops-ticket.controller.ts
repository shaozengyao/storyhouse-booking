import { Body, Controller, Get, Headers, Param, Post, Query, UseFilters } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PLATFORM_ROLES } from '../../common/enums/platform-role';
import { FormValidationFilter } from '../../common/filters/form-validation.filter';
import { AssignTicketDto, CloseTicketDto, CreateTicketDto } from './dto/ops-ticket.dto';
import { OpsTicketService } from './ops-ticket.service';

/** 工单中心（OPS-03 / OPS-03b，brief §3 第 11~15 条） */
@Controller('ops/tickets')
@Roles(...PLATFORM_ROLES)
@RequirePermission('ops.ticket.handle')
@UseFilters(FormValidationFilter)
export class OpsTicketController {
  constructor(private readonly tickets: OpsTicketService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('shopId') shopId?: string,
    @Query('slaBreached') slaBreached?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.tickets.list(user, { type, status, shopId, slaBreached, page, pageSize });
  }

  @Get(':ticketId')
  detail(@CurrentUser() user: AuthUser, @Param('ticketId') ticketId: string) {
    return this.tickets.getDetail(user, ticketId);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateTicketDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.tickets.create(user, dto, idempotencyKey);
  }

  @Post(':ticketId/assign')
  assign(
    @CurrentUser() user: AuthUser,
    @Param('ticketId') ticketId: string,
    @Body() dto: AssignTicketDto,
  ) {
    return this.tickets.assign(user, ticketId, dto);
  }

  @Post(':ticketId/close')
  close(
    @CurrentUser() user: AuthUser,
    @Param('ticketId') ticketId: string,
    @Body() dto: CloseTicketDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.tickets.close(user, ticketId, dto, idempotencyKey);
  }
}
