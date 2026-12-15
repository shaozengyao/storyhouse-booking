import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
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

  @IsBoolean({ message: '请明确是否授权使用照片' })
  authorized!: boolean;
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

class ComplianceDto {
  @IsString()
  @Matches(/^\d+$/, { message: '主题 ID 不合法' })
  themeId!: string;

  @IsString()
  text!: string;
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
  flags(@Query('shopId') shopId?: string) {
    return { shopId: shopId ?? null, ...this.aiService.featureFlags() };
  }

  @Public()
  @Post('tryon-tasks')
  @HttpCode(HttpStatus.CREATED)
  tryon(@Body() dto: TryonDto) {
    return this.aiService.tryon(dto);
  }

  @Public()
  @Post('share-cards')
  @HttpCode(HttpStatus.CREATED)
  shareCard(@Body() dto: ShareCardDto) {
    return this.aiService.shareCard(dto);
  }

  @Post('materials')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  @HttpCode(HttpStatus.CREATED)
  materials(@Body() dto: MaterialsDto) {
    return this.aiService.materials(dto);
  }

  @Post('compliance-check')
  @Roles(Role.SHOP_MANAGER, Role.FRONT_DESK)
  @HttpCode(HttpStatus.CREATED)
  compliance(@Body() dto: ComplianceDto) {
    return this.aiService.compliance(dto);
  }
}
