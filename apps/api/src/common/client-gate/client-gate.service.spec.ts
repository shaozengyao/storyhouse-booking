import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import type { AppConfiguration } from '../../config/configuration';
import type { DatabaseService } from '../../database/database.service';
import type { AuditService } from '../audit/audit.service';
import { Role } from '../enums/role.enum';
import { ClientGateService } from './client-gate.service';

const configMap: Record<string, unknown> = {
  'clientGate.minSupportedVersion': '1.3.0',
  'clientGate.readOnlyMode': true,
  'clientGate.whitelist': ['13900000001'],
  'clientGate.upgradeUrl': 'https://example.com/upgrade',
  apiPrefix: 'api',
};

function buildService(options: { staffRow?: { id: number } | null } = {}) {
  const config = {
    get: (key: string) => configMap[key],
  } as unknown as ConfigService<AppConfiguration, true>;
  const db = {
    queryOne: jest.fn().mockResolvedValue(options.staffRow ?? null),
  } as unknown as DatabaseService;
  const audit = { writeStrict: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const jwt = { verify: jest.fn() } as unknown as JwtService;
  return { service: new ClientGateService(config, db, audit, jwt), db, audit, jwt };
}

const player: AuthUser = {
  userId: '1',
  name: '玩家',
  phone: '13900000001',
  roles: [Role.PLAYER],
  shopIds: [],
  scope: 'player',
};

describe('ClientGateService（B3-3c）', () => {
  it('白名单只认内部账号：玩家需命中在职员工档案', async () => {
    const hit = buildService({ staffRow: { id: 8 } });
    await expect(hit.service.isWhitelisted(player)).resolves.toBe(true);

    const miss = buildService({ staffRow: null });
    await expect(miss.service.isWhitelisted(player)).resolves.toBe(false);

    const notListed = buildService({ staffRow: { id: 8 } });
    await expect(
      notListed.service.isWhitelisted({ ...player, phone: '13800000000' }),
    ).resolves.toBe(false);
  });

  it('员工/平台令牌命中白名单时无需查员工档案', async () => {
    const { service, db } = buildService();
    await expect(
      service.isWhitelisted({ ...player, scope: 'staff' }),
    ).resolves.toBe(true);
    expect(db.queryOne).not.toHaveBeenCalled();
  });

  it('白名单放行写审计并带上版本口径', async () => {
    const { service, audit } = buildService({ staffRow: { id: 8 } });
    await service.auditWhitelistUse(player, {
      platform: 'mini',
      clientVersion: '1.2.9',
      method: 'POST',
      path: '/api/orders',
      ip: '127.0.0.1',
    });
    expect(audit.writeStrict).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CLIENT_VERSION_WHITELIST',
        objectType: 'client_version_gate',
        appSource: 'MINI',
        ip: '127.0.0.1',
        after: expect.objectContaining({
          clientVersion: '1.2.9',
          minSupportedVersion: '1.3.0',
          path: '/api/orders',
        }),
      }),
    );
  });

  it('版本探测：低版本玩家端返回只读策略，白名单返回放行', async () => {
    const blocked = buildService({ staffRow: null });
    const config = await blocked.service.buildClientConfig({
      platform: 'mini',
      clientVersion: '1.2.9',
      user: player,
    });
    expect(config).toMatchObject({
      blocked: false,
      readOnly: true,
      minSupportedVersion: '1.3.0',
      whitelisted: false,
    });
    expect(config.readOnlyReason).toContain('灰度只读');

    const allowed = buildService({ staffRow: { id: 8 } });
    const allowedConfig = await allowed.service.buildClientConfig({
      platform: 'mini',
      clientVersion: '1.2.9',
      user: player,
    });
    expect(allowedConfig).toMatchObject({
      blocked: false,
      readOnly: false,
      whitelisted: true,
    });
    expect(allowed.audit.writeStrict).toHaveBeenCalled();
  });

  it('员工分包低版本返回整体拦截（不提供只读）', async () => {
    const { service } = buildService();
    const config = await service.buildClientConfig({
      platform: 'staff',
      clientVersion: '1.2.9',
      user: { ...player, phone: '13800000009', scope: 'staff' },
    });
    expect(config).toMatchObject({ blocked: true, readOnly: false });
  });

  it('版本探测允许携带登录态识别白名单，非法令牌返回 null', () => {
    const { service, jwt } = buildService();
    (jwt.verify as jest.Mock).mockReturnValue({
      sub: '1',
      name: '内部',
      phone: '13900000001',
      roles: ['PLAYER'],
      shopIds: [],
      scope: 'player',
    });
    expect(service.resolveOptionalUser('Bearer token')).toMatchObject({
      userId: '1',
      phone: '13900000001',
    });

    (jwt.verify as jest.Mock).mockImplementation(() => {
      throw new Error('invalid');
    });
    expect(service.resolveOptionalUser('Bearer bad')).toBeNull();
    expect(service.resolveOptionalUser('')).toBeNull();
  });
});
