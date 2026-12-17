import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AppConfiguration } from '../../config/configuration';
import { decideClientGate } from './client-gate.policy';
import { ClientGateGuard } from './client-gate.guard';
import type { ClientGateService } from './client-gate.service';

type MockRequest = {
  method: string;
  path: string;
  originalUrl?: string;
  headers: Record<string, string | undefined>;
  user?: unknown;
  ip?: string;
};

function contextOf(request: MockRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function buildGuard(options: { whitelisted?: boolean; auditFails?: boolean } = {}) {
  const service = {
    enabled: true,
    minSupportedVersion: '1.3.0',
    upgradeUrl: '',
    isWhitelisted: jest.fn().mockResolvedValue(Boolean(options.whitelisted)),
    evaluate: jest.fn((input: { platform: 'mini' | 'staff'; clientVersion: string; whitelisted: boolean; method: string }) =>
      decideClientGate({
        ...input,
        minSupportedVersion: '1.3.0',
        readOnlyMode: true,
      }),
    ),
    auditWhitelistUse: options.auditFails
      ? jest.fn().mockRejectedValue(new Error('audit down'))
      : jest.fn().mockResolvedValue(undefined),
  };
  const config = { get: () => 'api' } as unknown as ConfigService<AppConfiguration, true>;
  return { guard: new ClientGateGuard(config, service as unknown as ClientGateService), service };
}

describe('ClientGateGuard（B3-3c）', () => {
  it('门禁关闭时直接放行', async () => {
    const { guard, service } = buildGuard();
    (service as unknown as { enabled: boolean }).enabled = false;
    await expect(
      guard.canActivate(contextOf({ method: 'POST', path: '/api/orders', headers: {} })),
    ).resolves.toBe(true);
  });

  it('版本探测与登录豁免', async () => {
    const { guard } = buildGuard();
    await expect(
      guard.canActivate(
        contextOf({ method: 'GET', path: '/api/mini/client-config', headers: {} }),
      ),
    ).resolves.toBe(true);
  });

  it('非小程序/员工请求不参与门禁', async () => {
    const { guard } = buildGuard();
    await expect(
      guard.canActivate(contextOf({ method: 'GET', path: '/api/store/orders', headers: {} })),
    ).resolves.toBe(true);
  });

  it('灰度只读：GET 放行、POST 返回 40302 并给原因', async () => {
    const { guard } = buildGuard();
    await expect(
      guard.canActivate(
        contextOf({
          method: 'GET',
          path: '/api/mini/favorites',
          headers: { 'x-client-platform': 'mini', 'x-client-version': '1.2.9' },
        }),
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        contextOf({
          method: 'POST',
          path: '/api/orders',
          headers: { 'x-client-platform': 'mini', 'x-client-version': '1.2.9' },
        }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 40302,
        message: expect.stringContaining('灰度只读模式'),
      }),
    });
  });

  it('员工分包低版本不提供只读降级', async () => {
    const { guard } = buildGuard();
    const error = await guard
      .canActivate(
        contextOf({
          method: 'GET',
          path: '/api/staff/tasks',
          headers: { 'x-client-platform': 'staff', 'x-client-version': '1.2.9' },
        }),
      )
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toMatchObject({ code: 40301 });
  });

  it('白名单每次放行写审计', async () => {
    const { guard, service } = buildGuard({ whitelisted: true });
    await expect(
      guard.canActivate(
        contextOf({
          method: 'POST',
          path: '/api/mini/orders',
          headers: { 'x-client-platform': 'mini', 'x-client-version': '1.2.9' },
          user: {
            userId: '1',
            name: '内部',
            phone: '13900000001',
            roles: ['PLAYER'],
            shopIds: [],
            scope: 'player',
          },
        }),
      ),
    ).resolves.toBe(true);
    expect(service.auditWhitelistUse).toHaveBeenCalledWith(
      expect.objectContaining({ phone: '13900000001' }),
      expect.objectContaining({ platform: 'mini', path: '/api/mini/orders', method: 'POST' }),
    );
  });

  it('白名单审计失败则不放行（fail-closed）', async () => {
    const { guard } = buildGuard({ whitelisted: true, auditFails: true });
    await expect(
      guard.canActivate(
        contextOf({
          method: 'GET',
          path: '/api/mini/favorites',
          headers: { 'x-client-platform': 'mini', 'x-client-version': '1.2.9' },
          user: {
            userId: '1',
            name: '内部',
            phone: '13900000001',
            roles: ['PLAYER'],
            shopIds: [],
            scope: 'player',
          },
        }),
      ),
    ).rejects.toThrow('audit down');
  });

  it('版本达标直接放行且不查白名单', async () => {
    const { guard, service } = buildGuard();
    await expect(
      guard.canActivate(
        contextOf({
          method: 'POST',
          path: '/api/orders',
          headers: { 'x-client-platform': 'mini', 'x-client-version': '1.3.0' },
          user: {
            userId: '1',
            name: '玩家',
            phone: '13800000000',
            roles: ['PLAYER'],
            shopIds: [],
          },
        }),
      ),
    ).resolves.toBe(true);
    expect(service.isWhitelisted).not.toHaveBeenCalled();
  });
});
