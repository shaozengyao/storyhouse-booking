import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ErrorCode } from '../common/enums/error-code.enum';
import { Role } from '../common/enums/role.enum';
import type { AppConfiguration } from '../config/configuration';
import type { LoginDto } from './dto/login.dto';
import type { AuthUser, JwtPayload } from './interfaces/auth-user.interface';

export interface LoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: AuthUser;
}

/**
 * 认证占位实现：
 * - 校验固定验证码（AUTH_MOCK_CODE），签发 JWT；
 * - 返回演示店长账号，用于打通前后端登录链路；
 * - 正式登录（短信 / 微信）与账号体系在 V1 业务阶段接入，届时替换本 Service。
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<AppConfiguration, true>,
  ) {}

  async login(dto: LoginDto): Promise<LoginResult> {
    const mockCode = this.configService.get('auth.mockCode', { infer: true });

    if (dto.code !== mockCode) {
      throw new UnauthorizedException({
        code: ErrorCode.UNAUTHORIZED,
        message: '验证码不正确，请重新获取',
      });
    }

    const user: AuthUser = {
      userId: 'user_demo_manager',
      name: '演示店长',
      phone: dto.phone,
      roles: [Role.SHOP_MANAGER],
      shopIds: ['shop_001'],
    };

    const payload: JwtPayload = {
      sub: user.userId,
      name: user.name,
      phone: user.phone,
      roles: user.roles,
      shopIds: user.shopIds,
    };

    const expiresIn = this.configService.get('jwt.expiresIn', { infer: true });
    const accessToken = await this.jwtService.signAsync(payload, { expiresIn });

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn,
      user,
    };
  }

  getProfile(user: AuthUser): AuthUser {
    return user;
  }
}
