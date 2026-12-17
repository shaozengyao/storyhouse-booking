import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { addDays, dateOnly, todayLocal } from '../src/common/utils/datetime';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * B3-2c 补丁批次 e2e：
 * - 审计查询「操作人」输入手机号不再被当成 actor_id，先 ID 命中、未命中回退手机号/姓名，total 与列表一致；
 * - POST /store/exports 省略 from/to 不再 422，默认「昨天」单日；
 * - 导出记录列表「操作人」返回姓名，与 CSV 头部一致；
 * - 回滚脚本不写死库名（不再依赖 `USE storyhouse`）。
 */
describe('B3-2c 补丁批次 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;

  const suffix = String(Date.now()).slice(-6);
  const yesterday = dateOnly(addDays(todayLocal(), -1));

  let managerToken = '';
  let managerId = 0;
  let managerName = '';
  let managerPhone = '';
  let shopId = 0;
  const exportIds: number[] = [];
  const taskNos: string[] = [];

  const http = () => request(app.getHttpServer());

  async function login(phone: string): Promise<string> {
    const response = await http().post('/api/auth/login').send({ phone, code: '123456' }).expect(200);
    return response.body.data.accessToken as string;
  }

  async function waitTask(id: string, timeoutMs = 10000): Promise<Record<string, unknown>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const response = await http()
        .get(`/api/store/exports/${id}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      const task = response.body.data as Record<string, unknown>;
      if (['SUCCESS', 'FAILED', 'PARTIAL', 'EXPIRED'].includes(String(task.status))) {
        return task;
      }
      if (Date.now() > deadline) {
        throw new Error(`导出任务 ${id} 未在 ${timeoutMs}ms 内完成`);
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }

  async function auditTotal(query: Record<string, unknown>): Promise<number> {
    const response = await http()
      .get('/api/store/audit-logs')
      .query({ shopId, ...query })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    return Number(response.body.data.total);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    managerToken = await login('13800000000');
    const manager = await db.queryOne<{ id: number; shopId: number; nickname: string; phone: string }>(
      `SELECT u.id, sm.shop_id AS shopId, u.nickname, u.phone
         FROM user_account u JOIN shop_member sm ON sm.user_id = u.id
        WHERE u.phone = '13800000000' AND sm.role_code = 'SHOP_MANAGER'
        ORDER BY sm.shop_id LIMIT 1`,
    );
    managerId = Number(manager?.id ?? 0);
    shopId = Number(manager?.shopId ?? 0);
    managerName = String(manager?.nickname ?? '');
    managerPhone = String(manager?.phone ?? '');
    expect(managerId).toBeGreaterThan(0);
    expect(shopId).toBeGreaterThan(0);
  }, 60000);

  afterAll(async () => {
    if (exportIds.length) {
      const ids = exportIds.join(',');
      await adminExecute(`DELETE FROM audit_log WHERE object_type = 'export' AND object_id IN (${ids})`).catch(
        () => undefined,
      );
      await adminExecute(`DELETE FROM export_task WHERE id IN (${ids})`).catch(() => undefined);
    }
    const dir = path.resolve(process.cwd(), process.env.EXPORT_DIR ?? '/tmp/storyhouse-b32a-exports');
    for (const taskNo of taskNos) {
      await fs.rm(path.join(dir, `${taskNo}.csv`), { force: true }).catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('导出省略 from/to 不再 422：默认昨天单日并可下载', async () => {
    const created = await http()
      .post('/api/store/exports')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        exportType: 'ORDER',
        shopId: String(shopId),
        idempotencyKey: `b32c-default-${suffix}`,
      })
      .expect(201);
    const task = created.body.data as Record<string, unknown>;
    exportIds.push(Number(task.id));
    taskNos.push(String(task.taskNo));

    const filter = task.filter as Record<string, unknown>;
    expect(filter.from).toBe(yesterday);
    expect(filter.to).toBe(yesterday);
    expect(String(filter.range)).toContain(yesterday);

    const finished = await waitTask(String(task.id));
    expect(finished.status).toBe('SUCCESS');

    const file = await http()
      .get(`/api/store/exports/${task.id}/download`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(file.text).toContain(`时间范围,${yesterday} 至 ${yesterday}`);
  });

  it('导出记录列表「操作人」返回姓名，与 CSV 头部一致', async () => {
    const list = await http()
      .get('/api/store/exports')
      .query({ shopId, exportType: 'ORDER', pageSize: 100 })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const row = (list.body.data.list as Array<Record<string, unknown>>).find(
      (item) => String(item.id) === String(exportIds[0]),
    );
    expect(row).toBeTruthy();
    expect(row!.requestedBy).toBe(String(managerId));
    expect(row!.requestedByName).toBe(managerName);

    const file = await http()
      .get(`/api/store/exports/${exportIds[0]}/download`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const operatorLine = file.text
      .split('\r\n')
      .find((line) => line.startsWith('操作人,'));
    expect(operatorLine).toBe(`操作人,${managerName}`);
    expect(operatorLine).toBe(`操作人,${String(row!.requestedByName)}`);
  });

  it('审计「操作人」支持手机号/姓名：与 ID 查询 total 一致，分页稳定', async () => {
    const base = { objectType: 'export', from: yesterday, to: todayLocal() };
    const byId = await auditTotal({ ...base, actor: String(managerId), pageSize: 100 });
    expect(byId).toBeGreaterThan(0);

    const byPhone = await http()
      .get('/api/store/audit-logs')
      .query({ shopId, ...base, actor: managerPhone, pageSize: 1 })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(Number(byPhone.body.data.total)).toBe(byId);
    expect((byPhone.body.data.list as Array<Record<string, unknown>>).length).toBe(1);
    expect(byPhone.body.data.list[0].actorId).toBe(String(managerId));

    const byName = await auditTotal({ ...base, actor: managerName });
    expect(byName).toBe(byId);

    // 不存在的纯数字：回退手机号/姓名模糊匹配，返回 0 而非 500
    const missing = await auditTotal({ ...base, actor: '19900000000' });
    expect(missing).toBe(0);
  });

  it('回滚脚本不写死库名：无 USE storyhouse，对象定位走 DATABASE()', async () => {
    const file = path.resolve(__dirname, '../../../db-v2/rollback-b3-finance.sql');
    const sql = await fs.readFile(file, 'utf8');
    expect(sql).not.toMatch(/^\s*USE\s+/m);
    expect(sql).toContain('DATABASE()');
  });
});
