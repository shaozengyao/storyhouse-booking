import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AppConfiguration } from '../config/configuration';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let jwtService: { signAsync: jest.Mock };

  beforeEach(() => {
    jwtService = { signAsync: jest.fn().mockResolvedValue('signed-token') };
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'auth.mockCode') {
          return '123456';
        }
        if (key === 'jwt.expiresIn') {
          return 7200;
        }
        return undefined;
      }),
    };

    service = new AuthService(
      jwtService as unknown as JwtService,
      configService as unknown as ConfigService<AppConfiguration, true>,
    );
  });

  it('验证码正确时签发 Token 并返回演示店长', async () => {
    const result = await service.login({ phone: '13800000000', code: '123456' });

    expect(result.accessToken).toBe('signed-token');
    expect(result.expiresIn).toBe(7200);
    expect(result.user.roles).toEqual(['SHOP_MANAGER']);
    expect(jwtService.signAsync).toHaveBeenCalledTimes(1);
  });

  it('验证码错误时抛出 401', async () => {
    await expect(service.login({ phone: '13800000000', code: '999999' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
