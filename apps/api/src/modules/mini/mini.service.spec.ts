import { ServiceUnavailableException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuthService } from '../../auth/auth.service';
import type { AuditService } from '../../common/audit/audit.service';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { Role } from '../../common/enums/role.enum';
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
  const runner = { query: jest.fn().mockResolvedValue({ affectedRows: 1 }) };
  const db = {
    enabled: true,
    queryOne: jest.fn().mockResolvedValue(null),
    query: jest.fn().mockResolvedValue([]),
    execute: jest.fn().mockResolvedValue({ insertId: 11, affectedRows: 1 }),
    transaction: jest.fn(async (work: (r: unknown) => Promise<unknown>) => work(runner)),
  };
  const configService = {
    get: jest.fn((key: string) => config[key]),
  };
  const audit = { write: jest.fn().mockResolvedValue(undefined) };

  return {
    service: new MiniService(
      authService as unknown as AuthService,
      db as unknown as DatabaseService,
      configService as unknown as ConfigService<AppConfiguration, true>,
      audit as unknown as AuditService,
    ),
    authService,
    db,
    runner,
    audit,
  };
}

const player = {
  userId: '1',
  name: '玩家0001',
  phone: '13900000001',
  roles: [Role.PLAYER],
  shopIds: [],
  wxUserId: '9',
} as AuthUser;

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

describe('MiniService 关注门店（C-11）', () => {
  it('V1 只支持关注门店，THEME 直接 422', async () => {
    const { service, db } = createService();
    await expect(
      service.toggleFavorite(player, { targetType: 'THEME', targetId: '1' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('门店停用不可关注', async () => {
    const { service, db } = createService();
    db.queryOne.mockResolvedValueOnce({ id: 1, status: 'INACTIVE' });
    await expect(
      service.toggleFavorite(player, { targetType: 'SHOP', targetId: '1' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('首次关注写入并在审计中留痕', async () => {
    const { service, db, audit } = createService();
    db.queryOne.mockResolvedValueOnce({ id: 1, status: 'ACTIVE' }).mockResolvedValueOnce(null);
    const result = await service.toggleFavorite(player, { targetType: 'SHOP', targetId: '1' });
    expect(result.favorited).toBe(true);
    expect(db.execute).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO customer_favorite'),
      expect.any(Array),
    );
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'CUSTOMER_FAVORITE_ADD', objectId: 1 }),
    );
  });

  it('重复关注为取消关注（幂等切换、软删除）', async () => {
    const { service, db, audit } = createService();
    db.queryOne
      .mockResolvedValueOnce({ id: 1, status: 'ACTIVE' })
      .mockResolvedValueOnce({ id: 7, removedAt: null });
    const result = await service.toggleFavorite(player, { targetType: 'SHOP', targetId: '1' });
    expect(result.favorited).toBe(false);
    expect(db.execute).toHaveBeenCalledWith(
      'UPDATE customer_favorite SET removed_at = ? WHERE id = ?',
      [expect.any(String), 7],
    );
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'CUSTOMER_FAVORITE_REMOVE' }),
    );
  });
});

describe('MiniService 账号注销（C-09）', () => {
  it('确认文本不匹配返回 422，且不改写任何数据', async () => {
    const { service, db } = createService();
    await expect(service.closeAccount(player, { confirmText: '注销' })).rejects.toMatchObject({
      response: { code: 42200 },
    });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('注销改写 openid、清空手机号并清关注', async () => {
    const { service, db, runner } = createService();
    db.queryOne
      .mockResolvedValueOnce({ status: 'ACTIVE', cancelledAt: null })
      .mockResolvedValueOnce({ orderCount: 3 });
    const result = await service.closeAccount(player, { confirmText: '注销账号' });
    expect(result.ordersRetained).toBe(3);
    expect(runner.query).toHaveBeenCalledWith(
      `UPDATE wx_user
            SET status = 'CANCELLED', phone = NULL, openid = ?,
                cancel_requested_at = COALESCE(cancel_requested_at, ?), cancelled_at = ?
          WHERE id = ?`,
      ['cancelled_9', expect.any(String), expect.any(String), 9],
    );
    expect(runner.query).toHaveBeenCalledWith(
      'UPDATE customer_favorite SET removed_at = ? WHERE wx_user_id = ? AND removed_at IS NULL',
      [expect.any(String), 9],
    );
  });

  it('已注销的账号重复提交返回同一结果（幂等）', async () => {
    const { service, db } = createService();
    db.queryOne.mockResolvedValueOnce({
      status: 'CANCELLED',
      cancelledAt: '2026-12-16 10:00:00',
    });
    const result = await service.closeAccount(player, { confirmText: '注销账号' });
    expect(result.alreadyClosed).toBe(true);
    expect(db.transaction).not.toHaveBeenCalled();
  });
});
