import { Controller, Param, Post } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { ShopsService } from './shops.service';

@Controller('store/themes')
export class ThemesController {
  constructor(private readonly shopsService: ShopsService) {}

  /** 门店提交主题审核：DRAFT/REJECTED → PENDING，写 theme_review 与审计 */
  @Post(':themeId/submit-review')
  @Roles(Role.SHOP_MANAGER)
  submitReview(@CurrentUser() user: AuthUser, @Param('themeId') themeId: string) {
    return this.shopsService.submitThemeReview(user, themeId);
  }
}
