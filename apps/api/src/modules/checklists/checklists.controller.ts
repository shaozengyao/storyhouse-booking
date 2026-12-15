import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { CompleteChecklistDto, SaveChecklistDto } from './dto/checklist.dto';
import { ChecklistsService } from './checklists.service';

@Controller('checklists')
export class ChecklistsController {
  constructor(private readonly checklistsService: ChecklistsService) {}

  @Get(':slotId')
  get(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Query('type') type?: string,
  ) {
    return this.checklistsService.get(user, slotId, type);
  }

  @Post(':slotId/save')
  save(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: SaveChecklistDto,
  ) {
    return this.checklistsService.save(user, slotId, dto);
  }

  @Post(':slotId/complete')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.VENUE)
  complete(
    @CurrentUser() user: AuthUser,
    @Param('slotId') slotId: string,
    @Body() dto: CompleteChecklistDto,
  ) {
    return this.checklistsService.complete(user, slotId, dto);
  }
}
