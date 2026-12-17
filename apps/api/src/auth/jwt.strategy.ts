import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ErrorCode } from '../common/enums/error-code.enum';
import type { AppConfiguration } from '../config/configuration';
import type { AuthUser, JwtPayload } from './interfaces/auth-user.interface';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(configService: ConfigService<AppConfiguration, true>) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get('jwt.secret', { infer: true }),
    });
  }

  validate(payload: JwtPayload): AuthUser {
    if (!payload?.sub) {
      throw new UnauthorizedException({
        code: ErrorCode.UNAUTHORIZED,
        message: '登录状态已失效，请重新登录',
      });
    }

    return {
      userId: payload.sub,
      name: payload.name,
      phone: payload.phone,
      roles: payload.roles ?? [],
      shopIds: payload.shopIds ?? [],
      ...(payload.wxUserId ? { wxUserId: payload.wxUserId } : {}),
      ...(payload.scope ? { scope: payload.scope } : {}),
      ...(payload.staffId ? { staffId: payload.staffId } : {}),
      ...(payload.staffShopId ? { staffShopId: payload.staffShopId } : {}),
      ...(payload.opsUserId ? { opsUserId: payload.opsUserId } : {}),
      ...(payload.platformRole ? { platformRole: payload.platformRole } : {}),
      ...(payload.roleCode ? { roleCode: payload.roleCode } : {}),
      ...(payload.permissions ? { permissions: payload.permissions } : {}),
    };
  }
}
