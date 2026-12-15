import { UnprocessableEntityException } from '@nestjs/common';
import type { AuditService } from '../../common/audit/audit.service';
import type { DatabaseService } from '../../database/database.service';
import { AiService } from './ai.service';

interface QuotaRow {
  id: number;
  quotaLimit: number;
  usedCount: number;
  extraCount: number;
  status: string;
}

/** 轻量假库：只覆盖 AiService 用到的 SQL，验证 D-25/D-26 的判定逻辑 */
class FakeDb {
  enabled = true;

  shopAiEnabled: boolean | null = true;

  themeAiEnabled: Record<number, number> = { 1: 1, 2: 1, 3: 0 };

  quota: QuotaRow | null = null;

  executed: Array<{ sql: string; params: unknown[] }> = [];

  async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
    if (sql.includes('FROM shop_app_config')) {
      if (this.shopAiEnabled === null) {
        return null;
      }
      return { config: { aiEnabled: this.shopAiEnabled } } as unknown as T;
    }
    if (sql.includes('ai_enabled AS aiEnabled')) {
      const themeId = Number(params[0]);
      const flag = this.themeAiEnabled[themeId] ?? 1;
      return { aiEnabled: flag } as unknown as T;
    }
    if (sql.includes('SELECT name, shop_id AS shopId FROM theme')) {
      return { name: '雾港谜案', shopId: 1 } as unknown as T;
    }
    if (sql.includes('SUM(cost_fen)')) {
      return { total: 0 } as unknown as T;
    }
    if (sql.includes('FROM ai_quota')) {
      return (this.quota ? { ...this.quota } : null) as unknown as T;
    }
    if (sql.includes('COALESCE(MAX(version_no)')) {
      return { v: 1 } as unknown as T;
    }
    return null;
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (sql.includes('ai_enabled AS aiEnabled')) {
      return Object.keys(this.themeAiEnabled).map((id) => ({
        id: Number(id),
        name: `主题${id}`,
        aiEnabled: this.themeAiEnabled[Number(id)],
      })) as unknown as T[];
    }
    this.executed.push({ sql, params });
    return [] as T[];
  }

  async execute(
    sql: string,
    params: unknown[] = [],
  ): Promise<{ insertId: number; affectedRows: number }> {
    this.executed.push({ sql, params });
    if (sql.includes('INSERT IGNORE INTO ai_quota') && !this.quota) {
      this.quota = {
        id: 9,
        quotaLimit: Number(params[3]),
        usedCount: 0,
        extraCount: 0,
        status: 'ACTIVE',
      };
    }
    if (sql.includes('shop_app_config')) {
      this.shopAiEnabled = params[1] === 'true';
    }
    if (sql.includes('UPDATE theme SET ai_enabled')) {
      this.themeAiEnabled[Number(params[1])] = Number(params[0]);
    }
    return { insertId: 1, affectedRows: 1 };
  }
}

function createService(db: FakeDb) {
  const audit = { write: jest.fn().mockResolvedValue(undefined) };
  const service = new AiService(db as unknown as DatabaseService, audit as unknown as AuditService);
  return { service, audit };
}

describe('AiService 门店/主题 AI 开关（D-25）', () => {
  beforeEach(() => {
    process.env.AI_PROVIDER = 'mock';
    process.env.AI_MOCK_DELAY_MS = '0';
    process.env.AI_MOCK_FAIL_RATE = '0';
    delete process.env.AI_API_KEY;
  });

  it('门店关闭时 feature-flags 全部入口关闭', async () => {
    const db = new FakeDb();
    db.shopAiEnabled = false;
    const { service } = createService(db);
    const flags = await service.featureFlags({ shopId: 1, themeId: 1 });
    expect(flags.shopEnabled).toBe(false);
    expect(flags.entries.tryon).toBe(false);
    expect(flags.entries.materials).toBe(false);
  });

  it('不带 shopId 时按缺省开启（仅用于兼容旧调用）', async () => {
    const db = new FakeDb();
    db.shopAiEnabled = false;
    const { service } = createService(db);
    const flags = await service.featureFlags({ themeId: 1 });
    expect(flags.shopEnabled).toBe(true);
    expect(flags.entries.tryon).toBe(true);
  });

  it('门店关闭时 AI-01 返回 422 且不生成素材', async () => {
    const db = new FakeDb();
    db.shopAiEnabled = false;
    const { service } = createService(db);
    await expect(service.tryon({ themeId: '1', authorized: true })).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(db.executed.some((item) => item.sql.includes('INSERT INTO ai_asset'))).toBe(false);
  });

  it('主题关闭时 AI-01 返回 422', async () => {
    const db = new FakeDb();
    const { service } = createService(db);
    await expect(service.tryon({ themeId: '3', authorized: true })).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });

  it('门店与主题都开启时正常生成并扣减配额', async () => {
    const db = new FakeDb();
    db.quota = { id: 5, quotaLimit: 200, usedCount: 0, extraCount: 0, status: 'ACTIVE' };
    const { service } = createService(db);
    const result = await service.tryon({ themeId: '1', authorized: true });
    expect((result.result as { images: unknown[] }).images.length).toBe(2);
    expect(db.executed.some((item) => item.sql.includes('used_count = used_count + 1'))).toBe(true);
  });

  it('配额缺失时自动开户（IMAGE 默认 60 次）', async () => {
    const db = new FakeDb();
    const { service } = createService(db);
    await service.tryon({ themeId: '1', authorized: true });
    const insert = db.executed.find((item) => item.sql.includes('INSERT IGNORE INTO ai_quota'));
    expect(insert).toBeDefined();
    expect(insert?.params).toEqual([1, expect.any(String), 'IMAGE', 60]);
  });

  it('设置页可读写门店与主题开关并写审计', async () => {
    const db = new FakeDb();
    const { service, audit } = createService(db);
    const user = {
      userId: 1,
      roles: ['SHOP_MANAGER'],
      shopIds: [1],
      name: '演示店长',
    } as never;
    const result = await service.updateSettings(user, {
      shopId: '1',
      shopEnabled: false,
      themes: [{ themeId: '3', enabled: true }],
    });
    expect(result.shopEnabled).toBe(false);
    expect(db.themeAiEnabled[3]).toBe(1);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AI_SETTINGS_UPDATE', shopId: 1 }),
    );
  });
});
