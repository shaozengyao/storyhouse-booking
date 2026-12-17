import { Body, Controller, Get, Headers, Post, Query, Req } from '@nestjs/common';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { ClientGateService } from '../../common/client-gate/client-gate.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { MiniService } from './mini.service';

class FavoriteToggleBody {
  @IsIn(['SHOP', 'THEME'], { message: 'targetType 仅支持 SHOP 或 THEME' })
  targetType!: 'SHOP' | 'THEME';

  @Matches(/^\d+$/, { message: 'targetId 不合法' })
  targetId!: string;
}

class AccountCloseBody {
  @IsString()
  @MaxLength(20)
  confirmText!: string;
}

class WechatLoginDto {
  /** 微信 wx.login 返回的 code；mock 环境下只接受受控 code */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  code?: string;
}

class ConsentDto {
  @IsIn(['PRIVACY', 'PHONE', 'LOCATION', 'AI_FACE', 'MINOR', 'MARKETING', 'TERMS'])
  consentType!: 'PRIVACY' | 'PHONE' | 'LOCATION' | 'AI_FACE' | 'MINOR' | 'MARKETING' | 'TERMS';

  @IsString()
  @MaxLength(20)
  version!: string;

  @IsBoolean()
  granted!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  scene?: string;

  @IsOptional()
  @Matches(/^\d+$/, { message: '订单 ID 不合法' })
  orderId?: string;
}

class SubscribeGrantDto {
  @IsString()
  @MaxLength(48)
  templateCode!: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  sceneCode?: string;

  @IsIn(['ONCE', 'LONG'])
  scope!: 'ONCE' | 'LONG';

  @IsOptional()
  @IsString()
  @MaxLength(32)
  sourcePage?: string;
}

/** AC-B31-10 玩家端运营位查询：只读，位置与门店由参数显式指定 */
class PromoBannerQuery {
  @Matches(/^\d+$/, { message: '门店 ID 不合法' })
  shopId!: string;

  @IsOptional()
  @IsString()
  position?: string;

  @IsOptional()
  @Matches(/^\d+$/, { message: '展示数量不合法' })
  limit?: string;
}

@Controller('mini')
export class MiniController {
  constructor(
    private readonly miniService: MiniService,
    private readonly clientGate: ClientGateService,
  ) {}

  /**
   * B3-3c 客户端版本探测：小程序启动后的第一个请求，先于任何业务请求。
   * 公开可达（强制更新页不依赖登录）；携带登录态时可识别白名单内部账号。
   */
  @Public()
  @Get('client-config')
  clientConfig(
    @Headers('x-client-platform') platform?: string,
    @Headers('x-client-version') clientVersion?: string,
    @Headers('authorization') authorization?: string,
  ) {
    return this.clientGate.buildClientConfig({
      platform: String(platform ?? '').toLowerCase() === 'staff' ? 'staff' : 'mini',
      clientVersion,
      user: this.clientGate.resolveOptionalUser(authorization),
    });
  }

  @Public()
  @Post('auth/login')
  login(@Body() dto: WechatLoginDto) {
    return this.miniService.login(dto);
  }

  /** 隐私/手机号等授权留痕（只追加，可撤回） */
  @Post('consents')
  @Roles(Role.PLAYER)
  consent(
    @CurrentUser() user: AuthUser,
    @Body() dto: ConsentDto,
    @Req() req: { ip?: string },
  ) {
    return this.miniService.recordConsent(user, dto, req.ip);
  }

  /** 订阅消息授权留痕（一次性授权，下发前原子消费） */
  @Post('subscribe-grants')
  @Roles(Role.PLAYER)
  subscribeGrant(@CurrentUser() user: AuthUser, @Body() dto: SubscribeGrantDto) {
    return this.miniService.recordSubscribeGrant(user, dto);
  }

  /** PL-26 关注列表（V1 仅门店） */
  @Get('favorites')
  @Roles(Role.PLAYER)
  favorites(@CurrentUser() user: AuthUser, @Query('type') type?: string) {
    return this.miniService.listFavorites(user, type);
  }

  /** AC-B31-10 玩家端运营位：仅玩家令牌可读，非玩家身份由全局 scope 守卫拒绝 */
  @Get('promo-banners')
  @Roles(Role.PLAYER)
  promoBanners(@Query() query: PromoBannerQuery) {
    return this.miniService.listPromoBanners(query);
  }

  /** PL-02/PL-26 关注 / 取消关注（幂等） */
  @Post('favorites/toggle')
  @Roles(Role.PLAYER)
  toggleFavorite(
    @CurrentUser() user: AuthUser,
    @Body() dto: FavoriteToggleBody,
    @Req() req: { ip?: string },
  ) {
    return this.miniService.toggleFavorite(user, dto, req.ip ?? null);
  }

  /** PL-22 注销影响预览（只读） */
  @Get('account/close-preview')
  @Roles(Role.PLAYER)
  closePreview(@CurrentUser() user: AuthUser) {
    return this.miniService.accountClosePreview(user);
  }

  /** PL-22 账号注销（立即生效，不可恢复） */
  @Post('account/close')
  @Roles(Role.PLAYER)
  closeAccount(
    @CurrentUser() user: AuthUser,
    @Body() dto: AccountCloseBody,
    @Req() req: { ip?: string },
  ) {
    return this.miniService.closeAccount(user, dto, req.ip ?? null);
  }
}
