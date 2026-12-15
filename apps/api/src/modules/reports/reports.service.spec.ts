import { ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import { DatabaseService } from '../../database/database.service';
import { ReportsService } from './reports.service';

function userWith(roles: Role[], shopIds: string[]): AuthUser {
  return { userId: '1', name: '测试', phone: '13800000000', roles, shopIds };
}

function serviceWith(db: Record<string, unknown>, audit?: Record<string, unknown>): ReportsService {
  const auditStub = { write: jest.fn(), writeStrict: jest.fn(), ...(audit ?? {}) };
  return new ReportsService(
    db as unknown as DatabaseService,
    auditStub as unknown as AuditService,
  );
}

describe('ReportsService', () => {
  it('单店账号调用多店总览返回 403', async () => {
    const db = { query: jest.fn(), queryOne: jest.fn() };
    const service = serviceWith(db);

    await expect(
      service.multiShopOverview(userWith([Role.SHOP_MANAGER], ['1']), '2026-12-15'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('多店总览按店聚合，空店返回 EMPTY 且上座率与 PS-02 同为 0', async () => {
    const db = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('SELECT id, name, city FROM shop')) {
          return [
            { id: 1, name: '一店', city: '上海' },
            { id: 2, name: '二店', city: '杭州' },
          ];
        }
        if (sql.includes('FROM slot') && sql.includes('todaySlots')) {
          return [
            { shopId: 1, todaySlots: 3, emptySlots: 1, capacity: 16 },
          ];
        }
        if (sql.includes('attendance')) {
          return [{ shopId: 1, attendance: 8 }];
        }
        if (sql.includes('todayOrders')) {
          return [{ shopId: 1, todayOrders: 2, grossRevenue: 30000 }];
        }
        if (sql.includes('refundAmount')) {
          return [{ shopId: 1, refundAmount: 5000 }];
        }
        if (sql.includes('gapSlots')) {
          return [{ shopId: 1, gapSlots: 1 }];
        }
        // pendingCountsByShop：5 个 chip 各一条查询
        if (sql.includes('AS groupingCount')) {
          return [{ shopId: 1, groupingCount: 1, diff1Count: 0 }];
        }
        if (sql.includes('AS missingDm')) {
          return [{ shopId: 1, missingDm: 2 }];
        }
        if (sql.includes('AS pendingStart')) {
          return [{ shopId: 1, pendingStart: 1 }];
        }
        if (sql.includes('AS refundPending')) {
          return [{ shopId: 1, refundPending: 1 }];
        }
        return [];
      }),
      queryOne: jest.fn(),
    };
    const service = serviceWith(db);

    const result = await service.multiShopOverview(
      userWith([Role.SHOP_MANAGER], ['1', '2']),
      '2026-12-15',
    );

    expect(result.shopCount).toBe(2);
    const first = result.shops[0];
    expect(first.todaySlots).toBe(3);
    expect(first.occupancyRate).toBe(50);
    expect(first.netRevenue).toBe(25000);
    expect(first.pending).toEqual({
      grouping: 1,
      diff1: 0,
      missingDm: 2,
      pendingStart: 1,
      refundPending: 1,
    });
    expect(first.pending).not.toHaveProperty('pendingReset');
    expect(first.pendingTotal).toBe(5);
    expect(first.anomalyFlags).toEqual(['REFUND_FAILED', 'DISPATCH_GAP', 'EMPTY_SLOT']);

    const empty = result.shops[1];
    expect(empty.state).toBe('EMPTY');
    // 与 PS-02 统一：无已开场容量按 0%，空店由 state 表达，不再返回 null
    expect(empty.occupancyRate).toBe(0);
    expect(empty.todaySlots).toBe(0);
    // 9107 场景：缺岗但无待派 DM 任务时 chip = 0
    expect(empty.pending.missingDm).toBe(0);
    expect(empty.pendingTotal).toBe(0);
    expect(result.summary.shopCount).toBe(2);
    expect(result.summary.todaySlots).toBe(3);
    expect(result.summary.pendingTotal).toBe(5);
    expect(result.summary.anomalyShops).toBe(1);
  });

  it('pendingCounts 返回 5 个 chip + 单位/条件，且白名单无 pendingReset', async () => {
    const db = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('AS groupingCount')) return [{ shopId: 1, groupingCount: 2, diff1Count: 1 }];
        if (sql.includes('AS missingDm')) return [{ shopId: 1, missingDm: 1 }];
        if (sql.includes('AS pendingStart')) return [{ shopId: 1, pendingStart: 1 }];
        if (sql.includes('AS refundPending')) return [{ shopId: 1, refundPending: 0 }];
        return [];
      }),
      queryOne: jest.fn(),
    };
    const service = serviceWith(db);

    const result = await service.pendingCounts(userWith([Role.SHOP_MANAGER], ['1']), '1');

    expect(Object.keys(result.pending).sort()).toEqual([
      'diff1',
      'grouping',
      'missingDm',
      'pendingStart',
      'refundPending',
    ]);
    expect(result.pending).not.toHaveProperty('pendingReset');
    expect(result.units.missingDm).toBe('任务');
    expect(result.conditions.missingDm).toContain('role=DM');
  });

  it('归因接口对前台隐藏金额，并标记样本不足', async () => {
    const rows = [
      {
        groupKey: 'DOOR',
        orders: 3,
        paidOrders: 2,
        confirmedOrders: 1,
        amount: 30000,
        netAmount: 20000,
      },
      {
        groupKey: 'UNATTRIBUTED',
        orders: 1,
        paidOrders: 1,
        confirmedOrders: 0,
        amount: 10000,
        netAmount: 10000,
      },
    ];
    const db = {
      query: jest.fn().mockResolvedValue(rows),
      queryOne: jest.fn(),
    };
    const service = serviceWith(db);

    const result = await service.attribution(
      userWith([Role.FRONT_DESK], ['1']),
      '1',
      '2026-12-09',
      '2026-12-15',
      'material',
    );

    expect(result.amountVisible).toBe(false);
    expect(result.insufficientSample).toBe(true);
    expect(result.sampleSize).toBe(4);
    expect(result.rows[0]).toMatchObject({
      key: 'DOOR',
      label: '门口立牌',
      insufficientSample: true,
    });
    expect(result.rows[0].amount).toBeUndefined();
    expect(result.rows[0].netAmount).toBeUndefined();
    expect(result.rows[1].label).toBe('未归因');
  });

  it('归因接口对店长返回金额，并拒绝非法分组', async () => {
    const db = {
      query: jest.fn().mockResolvedValue([
        {
          groupKey: 'SELF',
          orders: 31,
          paidOrders: 30,
          confirmedOrders: 29,
          amount: 310000,
          netAmount: 300000,
        },
      ]),
      queryOne: jest.fn(),
    };
    const service = serviceWith(db);

    const result = await service.attribution(
      userWith([Role.SHOP_MANAGER], ['1']),
      '1',
      '2026-12-09',
      '2026-12-15',
      'channel',
    );
    expect(result.amountVisible).toBe(true);
    expect(result.rows[0]).toMatchObject({
      key: 'SELF',
      label: '自营线上',
      amount: 310000,
      netAmount: 300000,
      insufficientSample: false,
    });

    await expect(
      service.attribution(userWith([Role.SHOP_MANAGER], ['1']), '1', undefined, undefined, 'date'),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('矩阵按渠道×物料透视，合计常显且与看板实收差额可见', async () => {
    const db = {
      query: jest.fn().mockResolvedValue([
        {
          rowKey: 'NATURAL',
          colKey: 'DOOR',
          orders: 2,
          paidOrders: 2,
          confirmedOrders: 1,
          amount: 20000,
          netAmount: 20000,
        },
        {
          rowKey: 'SHARE',
          colKey: 'TABLET',
          orders: 1,
          paidOrders: 1,
          confirmedOrders: 1,
          amount: 10000,
          netAmount: 9000,
        },
      ]),
      queryOne: jest.fn().mockResolvedValue({ total: 28000 }),
    };
    const service = serviceWith(db);

    const result = await service.attributionMatrix(
      userWith([Role.SHOP_MANAGER], ['1']),
      '1',
      '2026-12-09',
      '2026-12-15',
      'material',
    );

    expect(result.columns.map((column) => column.key)).toEqual(['DOOR', 'TABLET']);
    expect(result.rows.map((row) => row.key)).toEqual(['NATURAL', 'SHARE']);
    expect(result.rows[0].label).toBe('自然流量');
    // 样本不足：不返回转化率
    expect(result.rows[0].cells[0]).toMatchObject({
      orders: 2,
      paidOrders: 2,
      confirmedOrders: 1,
      confirmRate: null,
      insufficientSample: true,
    });
    // 无数据的列仍保留，供前端渲染「—」
    expect(result.rows[1].cells[0]).toMatchObject({ key: 'DOOR', orders: 0 });
    expect(result.totals).toMatchObject({
      orders: 3,
      paidOrders: 3,
      confirmedOrders: 2,
      netAmount: 29000,
      confirmRate: null,
    });
    expect(result.boardRevenue).toBe(28000);
    expect(result.revenueDiff).toBe(1000);
    expect(result.consistent).toBe(false);
  });

  it('矩阵对前台裁剪金额字段且不查询看板实收', async () => {
    const db = {
      query: jest.fn().mockResolvedValue([
        {
          rowKey: 'NATURAL',
          colKey: 'DOOR',
          orders: 31,
          paidOrders: 31,
          confirmedOrders: 30,
          amount: 310000,
          netAmount: 300000,
        },
      ]),
      queryOne: jest.fn(),
    };
    const service = serviceWith(db);

    const result = await service.attributionMatrix(
      userWith([Role.FRONT_DESK], ['1']),
      '1',
      '2026-12-09',
      '2026-12-15',
      'material',
    );

    expect(result.amountVisible).toBe(false);
    expect(result.rows[0].netAmount).toBeUndefined();
    expect(result.totals.netAmount).toBeUndefined();
    expect(result.boardRevenue).toBeUndefined();
    expect(result.rows[0].cells[0].confirmRate).toBe(96.8);
    expect(db.queryOne).not.toHaveBeenCalled();
  });

  it('导出为当前视图聚合 CSV：BOM、文件名与审计', async () => {
    const db = {
      query: jest.fn().mockResolvedValue([
        {
          rowKey: 'NATURAL',
          colKey: 'DOOR',
          orders: 2,
          paidOrders: 2,
          confirmedOrders: 1,
          amount: 20000,
          netAmount: 20000,
        },
      ]),
      queryOne: jest.fn(async (sql: string) => {
        if (sql.includes('FROM shop')) {
          return { name: '雾港剧场' };
        }
        return { total: 20000 };
      }),
    };
    const audit = { writeStrict: jest.fn() };
    const service = serviceWith(db, audit);

    const file = await service.attributionCsv(
      userWith([Role.SHOP_MANAGER], ['1']),
      '1',
      '2026-12-08',
      '2026-12-15',
      'material',
      undefined,
      undefined,
      '10.20.0.8',
    );

    expect(file.filename).toBe('归因_雾港剧场_20261208-20261215.csv');
    expect(file.content.charCodeAt(0)).toBe(0xfeff);
    expect(file.content).toContain('合计');
    expect(file.content).toContain('200.00');
    expect(audit.writeStrict).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'REPORT_ATTRIBUTION_EXPORT', ip: '10.20.0.8' }),
    );
  });

  it('前台导出与归因抽屉返回 403', async () => {
    const db = { query: jest.fn(), queryOne: jest.fn() };
    const service = serviceWith(db);
    const front = userWith([Role.FRONT_DESK], ['1']);

    await expect(
      service.attributionCsv(front, '1', '2026-12-08', '2026-12-15', 'material'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.attributionOrders(front, '1', '2026-12-08', '2026-12-15', 'material', 'NATURAL', 'DOOR'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
