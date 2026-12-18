import { Body, Controller, Get, Param, Post, Query, UseFilters } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { FormValidationFilter } from '../../common/filters/form-validation.filter';
import { Role } from '../../common/enums/role.enum';
import { ThemeFormDto } from './dto/theme-form.dto';
import { ShopsService } from './shops.service';
import { ThemeEditorService } from './theme-editor.service';

@Controller('store/themes')
@UseFilters(FormValidationFilter)
export class ThemesController {
  constructor(
    private readonly shopsService: ShopsService,
    private readonly themeEditor: ThemeEditorService,
  ) {}

  /** 4-1 编辑回显（含未公开字段、素材与最近审核意见） */
  @Get(':themeId/edit')
  @Roles(Role.SHOP_MANAGER)
  edit(@CurrentUser() user: AuthUser, @Param('themeId') themeId: string) {
    return this.themeEditor.getThemeForEdit(user, themeId);
  }

  /** 4-2 新建主题：DRAFT + ACTIVE，玩家端不可见 */
  @Post()
  @Roles(Role.SHOP_MANAGER)
  create(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId: string | undefined,
    @Body() dto: ThemeFormDto,
  ) {
    return this.themeEditor.createTheme(user, shopId, dto);
  }

  /** 4-3 编辑主题：已上架主题保存后生成复审记录，售卖不中断 */
  @Post(':themeId/update')
  @Roles(Role.SHOP_MANAGER)
  update(
    @CurrentUser() user: AuthUser,
    @Param('themeId') themeId: string,
    @Body() dto: ThemeFormDto,
  ) {
    return this.themeEditor.updateTheme(user, themeId, dto);
  }

  /** 4-8 商家素材包：封面/剧照/角色立绘/服装参考，仅本店有效素材 */
  @Get(':themeId/asset-pack')
  @Roles(Role.SHOP_MANAGER)
  assetPack(@CurrentUser() user: AuthUser, @Param('themeId') themeId: string) {
    return this.themeEditor.getAssetPack(user, themeId);
  }

  /** 4-6 AI-08 预检：24h 内复用结果 */
  @Post(':themeId/precheck')
  @Roles(Role.SHOP_MANAGER)
  precheck(
    @CurrentUser() user: AuthUser,
    @Param('themeId') themeId: string,
    @Query('force') force?: string,
  ) {
    return this.themeEditor.precheckTheme(user, themeId, force === '1' || force === 'true');
  }

  /** 4-7 提交审核：DRAFT/REJECTED → PENDING，写最近 24h 预检 */
  @Post(':themeId/submit-review')
  @Roles(Role.SHOP_MANAGER)
  submitReview(@CurrentUser() user: AuthUser, @Param('themeId') themeId: string) {
    return this.shopsService.submitThemeReview(user, themeId);
  }
}
