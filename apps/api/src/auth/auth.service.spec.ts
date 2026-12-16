import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AppConfiguration } from '../config/configuration';
import { DatabaseService } from '../database/database.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let jwtService: { signAsync: jest.Mock };
  let db: {
    queryOne: jest.Mock;
    query: jest.Mock;
    execute: jest.Mock;
  };

  beforeEach(() => {
    jwtService = { signAsync: jest.fn().mockResolvedValue('signed-token') };
    db = {
      queryOne: jest.fn(),
      query: jest.fn(),
      execute: jest.fn().mockResolvedValue({ affectedRows: 1, insertId: 0 }),
    };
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
      db as unknown as DatabaseService,
    );
  });

  it('验证码正确时按门店角色签发 Token', async () => {
    db.queryOne.mockResolvedValue({
      id: 1,
      phone: '13800000000',
      nickname: '演示店长',
      accountType: 'STAFF',
    });
    db.query.mockResolvedValue([{ shopId: 1, roleCode: 'SHOP_MANAGER' }]);

    const result = await service.login({ phone: '13800000000', code: '123456' });

    expect(result.accessToken).toBe('signed-token');
    expect(result.expiresIn).toBe(7200);
    expect(result.user.roles).toEqual(['SHOP_MANAGER']);
    expect(result.user.shopIds).toEqual(['1']);
    expect(jwtService.signAsync).toHaveBeenCalledTimes(1);
  });

  it('验证码错误时抛出 401', async () => {
    await expect(service.login({ phone: '13800000000', code: '999999' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('员工手机号未开通时提示使用演示账号', async () => {
    db.queryOne.mockResolvedValue(null);

    await expect(service.login({ phone: '13900000000', code: '123456' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('玩家首次登录自动建档并返回 PLAYER', async () => {
    db.queryOne.mockResolvedValue(null);
    db.execute.mockResolvedValue({ affectedRows: 1, insertId: 5 });

    const result = await service.login({
      phone: '13900000009',
      code: '123456',
      accountType: 'PLAYER',
    });

    expect(result.user.roles).toEqual(['PLAYER']);
    expect(result.user.shopIds).toEqual([]);
    expect(db.execute).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO user_account'),
      expect.any(Array),
    );
  });
});
