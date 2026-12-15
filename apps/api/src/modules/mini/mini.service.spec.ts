import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuthService } from '../../auth/auth.service';
import type { AppConfiguration } from '../../config/configuration';
import type { DatabaseService } from '../../database/database.service';
import { MiniService } from './mini.service';

function createService(overrides: Record<string, unknown> = {}) {
  const config: Record<string, unknown> = {
    'wechat.mockEnabled': true,
    'wechat.mockPhoneMap': 'demo2:13900000002',
    ...overrides,
  };
  const authService = {
    loginMockPlayer: jest.fn().mockResolvedValue({
      accessToken: 'token',
      tokenType: 'Bearer',
      expiresIn: 7200,
      user: {
        userId: '1',
        name: '玩家0001',
        phone: '13900000001',
        roles: ['PLAYER'],
        shopIds: [],
      },
    }),
    signToken: jest.fn().mockResolvedValue('token-with-wx'),
  };
  const db = {
    queryOne: jest.fn().mockResolvedValue(null),
    execute: jest.fn().mockResolvedValue({ insertId: 11, affectedRows: 1 }),
  };
  const configService = {
    get: jest.fn((key: string) => config[key]),
  };

  return {
    service: new MiniService(
      authService as unknown as AuthService,
      db as unknown as DatabaseService,
      configService as unknown as ConfigService<AppConfiguration, true>,
    ),
    authService,
  };
}

describe('MiniService 登录', () => {
  it('mock 关闭时返回 503，不签发会话', async () => {
    const { service, authService } = createService({ 'wechat.mockEnabled': false });
    await expect(service.login({})).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(authService.loginMockPlayer).not.toHaveBeenCalled();
  });

  it('空 code / 伪造 phone 一律 401，不能借 phone 冒充他人', async () => {
    const { service, authService } = createService();
    await expect(service.login({})).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.login({ phone: '13800000000' } as unknown as { code?: string }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(authService.loginMockPlayer).not.toHaveBeenCalled();
  });

  it('demo code 固定登录演示玩家，不能切换到员工手机号', async () => {
    const { service, authService } = createService();
    await service.login({ code: 'demo' });
    expect(authService.loginMockPlayer).toHaveBeenCalledWith('13900000001');
  });

  it('受控 code 映射到指定演示手机号', async () => {
    const { service, authService } = createService();
    await service.login({ code: 'demo2' });
    expect(authService.loginMockPlayer).toHaveBeenCalledWith('13900000002');
  });
});
