import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal } from '../../common/utils/datetime';
import { Role } from '../../common/enums/role.enum';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from './notifications.service';

function player(): AuthUser {
  return {
    userId: '10',
    name: '玩家',
    phone: '13900000001',
    roles: [Role.PLAYER],
    shopIds: [],
    wxUserId: '7',
  };
}

function manager(): AuthUser {
  return {
    userId: '1',
    name: '店长',
    phone: '13800000000',
    roles: [Role.SHOP_MANAGER],
    shopIds: ['1'],
  };
}

function serviceWith(db: Record<string, unknown>, audit?: Record<string, unknown>): NotificationsService {
  const auditStub = { write: jest.fn(), writeStrict: jest.fn(), ...(audit ?? {}) };
  return new NotificationsService(
    db as unknown as DatabaseService,
    auditStub as unknown as AuditService,
  );
}

describe('NotificationsService B1-2', () => {
  it('未读数只统计本人 INBOX 未读，接收者按 wx_user.id', async () => {
    const db = {
      enabled: true,
      query: jest.fn(),
      queryOne: jest.fn().mockResolvedValue({ total: 3 }),
      execute: jest.fn(),
    };
    const service = serviceWith(db);

    const result = await service.miniUnreadCount(player());

    expect(result.count).toBe(3);
    const [sql, params] = db.queryOne.mock.calls[0];
    expect(sql).toContain("channel = 'INBOX'");
    expect(sql).toContain("receiver_type = 'WX_USER'");
    expect(sql).toContain('read_at IS NULL');
    expect(params).toEqual([7]);
  });

  it('无微信身份时不返回他人消息', async () => {
    const db = { enabled: true, query: jest.fn(), queryOne: jest.fn(), execute: jest.fn() };
    const service = serviceWith(db);

    const result = await service.miniUnreadCount({ ...player(), wxUserId: undefined });
    expect(result.count).toBe(0);
    expect(db.queryOne).not.toHaveBeenCalled();

    const list = await service.miniMessages({ ...player(), wxUserId: undefined }, {});
    expect(list.list).toHaveLength(0);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('N-02 文案用模板变量生成，不写死人数', async () => {
    const db = {
      enabled: true,
      query: jest.fn().mockResolvedValue([
        {
          id: 21,
          sceneCode: 'N-02',
          orderId: 5,
          slotId: 9,
          status: 'MOCK_SENT',
          readAt: null,
          createdAt: '2026-12-15 18:00:00',
          payload: JSON.stringify({
            mock: true,
            template: 'GROUP_ALMOST_READY',
            data: {
              diff: 2,
              themeName: '雾港谜案',
              startAt: '2026-12-15T19:00:00+08:00',
              groupDeadline: '2026-12-15T17:30:00+08:00',
            },
          }),
        },
      ]),
      queryOne: jest.fn(),
      execute: jest.fn(),
    };
    const service = serviceWith(db);

    const result = await service.miniMessages(player(), { group: 'GROUP' });
    expect(result.list[0]).toMatchObject({
      group: 'GROUP',
      title: '还差 2 人成局',
      body: '雾港谜案 12-15 19:00，12-15 17:30 截止',
      actionType: 'SLOT',
      read: false,
    });
  });

  it('标记已读越权或不存在返回 404', async () => {
    const db = {
      enabled: true,
      query: jest.fn(),
      queryOne: jest.fn(),
      execute: jest.fn().mockResolvedValue({ affectedRows: 0 }),
    };
    const service = serviceWith(db);

    await expect(service.miniMarkRead(player(), 99)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('DM 不能发送拼场提醒', async () => {
    const db = {
      enabled: true,
      query: jest.fn(),
      queryOne: jest.fn().mockResolvedValue({
        id: 9,
        shopId: 1,
        status: 'PUBLISHED',
        startAt: '2026-12-15 19:00:00',
        groupDeadline: '2026-12-15 17:30:00',
        minPlayers: 6,
        soldSeats: 4,
        themeName: '雾港谜案',
        roomName: 'A厅',
      }),
      execute: jest.fn(),
    };
    const service = serviceWith(db);
    const dm: AuthUser = {
      userId: '3',
      name: 'DM',
      phone: '13800000003',
      roles: [Role.DM],
      shopIds: ['1'],
    };

    await expect(service.remindSlot(dm, 9)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('30 分钟内重复提醒返回 409 与剩余时间', async () => {
    const db = {
      enabled: true,
      query: jest.fn(),
      queryOne: jest.fn(async (sql: string) => {
        if (sql.includes('FROM slot s JOIN theme t')) {
          return {
            id: 9,
            shopId: 1,
            status: 'PUBLISHED',
            startAt: '2099-12-15 19:00:00',
            groupDeadline: '2099-12-15 18:30:00',
            minPlayers: 6,
            soldSeats: 4,
            themeName: '雾港谜案',
            roomName: 'A厅',
          };
        }
        return { createdAt: nowLocal() };
      }),
      execute: jest.fn(),
    };
    const service = serviceWith(db);

    await expect(service.remindSlot(manager(), 9)).rejects.toBeInstanceOf(ConflictException);
  });

  it('提醒状态三态聚合：最新一批有已读即 READ，来源区分手动/自动', async () => {
    const db = {
      enabled: true,
      query: jest.fn().mockResolvedValue([
        {
          slotId: 9,
          id: 12,
          bizKey: 'slot:9:manual:1:5',
          sceneCode: 'N-03',
          readAt: '2026-12-15 18:20:00',
          createdAt: '2026-12-15 18:12:00',
        },
        {
          slotId: 9,
          id: 11,
          bizKey: 'slot:9:manual:1:6',
          sceneCode: 'N-03',
          readAt: null,
          createdAt: '2026-12-15 18:12:00',
        },
        {
          slotId: 8,
          id: 10,
          bizKey: 'slot:8:auto:N-02:4',
          sceneCode: 'N-02',
          readAt: null,
          createdAt: '2026-12-15 16:30:00',
        },
      ]),
      queryOne: jest.fn(),
      execute: jest.fn(),
    };
    const service = serviceWith(db);

    const states = await service.slotReminderStates(manager(), '1', [9, 8, 7]);

    expect(states['9'].state).toBe('READ');
    expect(states['9'].source).toBe('MANUAL');
    expect(states['8'].state).toBe('REMINDED');
    expect(states['8'].source).toBe('AUTO');
    expect(states['7'].state).toBe('UNREMINDED');
  });
});
