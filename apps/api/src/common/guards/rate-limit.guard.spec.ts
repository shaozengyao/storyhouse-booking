import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { RateLimitGuard } from './rate-limit.guard';

function createContext(user: AuthUser): ExecutionContext {
  const request = {
    method: 'POST',
    route: { path: '/ai/tryon-tasks' },
    url: '/api/ai/tryon-tasks',
    ip: '127.0.0.1',
    user,
  };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

describe('RateLimitGuard', () => {
  const user: AuthUser = {
    userId: '1',
    name: '测试玩家',
    phone: '13900000001',
    roles: [] as AuthUser['roles'],
    shopIds: [],
  };

  it('未声明限流时直接放行', () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(undefined) };
    const guard = new RateLimitGuard(reflector as unknown as Reflector);
    expect(guard.canActivate(createContext(user))).toBe(true);
  });

  it('超过窗口次数后返回 429', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue({ limit: 2, windowMs: 60_000 }),
    };
    const guard = new RateLimitGuard(reflector as unknown as Reflector);
    const context = createContext(user);

    expect(guard.canActivate(context)).toBe(true);
    expect(guard.canActivate(context)).toBe(true);

    try {
      guard.canActivate(context);
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
    }
  });
});
