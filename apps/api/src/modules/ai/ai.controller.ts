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
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { RateLimitGuard } from '../../common/guards/rate-limit.guard';
import { AiService } from './ai.service';

class TryonDto {
  @IsString()
  @Matches(/^\d+$/, { message: '主题 ID 不合法' })
  themeId!: string;

  @IsOptional()
  @IsString()
  role?: string;

  @IsOptional()
  @IsString()
  style?: string;
}

class ShareCardDto {
  @IsString()
  @Matches(/^\d+$/, { message: '场次 ID 不合法' })
  slotId!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  seatsNeeded?: number;

  @IsOptional()
  @IsString()
  nickname?: string;
}

class MaterialsDto {
  @IsString()
  @Matches(/^\d+$/, { message: '主题 ID 不合法' })
  themeId!: string;

  @IsInt()
  @Min(1)
  @Max(30)
  players!: number;

  @IsInt()
  @Min(30)
  @Max(300)
  durationMin!: number;
}

class MaterialReviewDto {
  @IsIn(['ADOPT', 'DISCARD'], { message: 'action 仅支持 ADOPT 或 DISCARD' })
  action!: 'ADOPT' | 'DISCARD';

  @IsOptional()
  @IsArray()
  itemIds?: number[];

  @IsOptional()
  @IsArray()
  revised?: Array<{ id: number; content: string }>;

  @IsOptional()
  @IsString()
  note?: string;
}

class ComplianceDto {
  @IsString()
  @Matches(/^\d+$/, { message: '主题 ID 不合法' })
  themeId!: string;

  @IsOptional()
  @IsString()
  text?: string;
}

class AiThemeSettingDto {
  @IsString()
  @Matches(/^\d+$/, { message: '主题 ID 不合法' })
  themeId!: string;

  @IsBoolean({ message: '请明确主题 AI 开关' })
  enabled!: boolean;
}

class UpdateAiSettingsDto {
  @IsString()
  @Matches(/^\d+$/, { message: '门店 ID 不合法' })
  shopId!: string;

  @IsOptional()
  @IsBoolean({ message: '请明确门店 AI 开关' })
  shopEnabled?: boolean;

  @IsOptional()
  @IsArray()
  themes?: AiThemeSettingDto[];
}

/**
 * AI 正式能力的统一入口（PRD v2 第 12 章）。
 * - V2.0 只交付 AI-01/03/07/08；
 * - 开发期 AI_PROVIDER=mock，切换真实模型只改环境变量；
 * - 失败一律降级，不阻断下单与履约。
 */
@Controller('ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Public()
  @Get('feature-flags')
  flags(@Query('shopId') shopId?: string, @Query('themeId') themeId?: string) {
    return this.aiService.featureFlags({
      shopId: shopId ? Number(shopId) : null,
      themeId: themeId ? Number(themeId) : null,
    });
  }

  @Get('settings')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  settings(@CurrentUser() user: AuthUser, @Query('shopId') shopId: string) {
    return this.aiService.getSettings(user, shopId);
  }

  @Post('settings')
  @Roles(Role.SHOP_MANAGER)
  updateSettings(@CurrentUser() user: AuthUser, @Body() dto: UpdateAiSettingsDto) {
    return this.aiService.updateSettings(user, dto);
  }

  /** 生成类端点必须登录并按用户限流，防止匿名刷 AI 配额 */
  @Post('tryon-tasks')
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 10, windowMs: 60_000 })
  @HttpCode(HttpStatus.CREATED)
  tryon(@Body() dto: TryonDto) {
    return this.aiService.tryon(dto);
  }

  @Post('share-cards')
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 20, windowMs: 60_000 })
  @HttpCode(HttpStatus.CREATED)
  shareCard(@Body() dto: ShareCardDto, @CurrentUser() user: AuthUser) {
    // 昵称以登录态为准，不接受客户端伪造（AC-B25-3-08）；邀请人同样只认登录态
    return this.aiService.shareCard({
      ...dto,
      nickname: user?.name ?? dto.nickname,
      wxUserId: user?.wxUserId ?? null,
    });
  }

  @Post('materials')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 6, windowMs: 60_000 })
  @HttpCode(HttpStatus.CREATED)
  materials(@CurrentUser() user: AuthUser, @Body() dto: MaterialsDto) {
    return this.aiService.materials(dto, user);
  }

  @Get('materials/latest')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.DM)
  latestMaterials(@CurrentUser() user: AuthUser, @Query('themeId') themeId: string) {
    return this.aiService.latestMaterials(themeId, user);
  }

  @Post('materials/:assetNo/review')
  @Roles(Role.SHOP_MANAGER)
  reviewMaterials(
    @CurrentUser() user: AuthUser,
    @Param('assetNo') assetNo: string,
    @Body() dto: MaterialReviewDto,
  ) {
    return this.aiService.reviewMaterials(assetNo, dto, user);
  }

  @Post('compliance-check')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  @UseGuards(RateLimitGuard)
  @RateLimit({ limit: 6, windowMs: 60_000 })
  @HttpCode(HttpStatus.CREATED)
  compliance(@CurrentUser() user: AuthUser, @Body() dto: ComplianceDto) {
    return this.aiService.compliance({ themeId: dto.themeId, text: dto.text ?? '' }, user);
  }

  @Get('compliance-records')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK, Role.REGIONAL_OPS)
  complianceRecords(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('themeId') themeId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.aiService.complianceRecords(
      { shopId, themeId, limit: limit ? Number(limit) : undefined },
      user,
    );
  }
}
