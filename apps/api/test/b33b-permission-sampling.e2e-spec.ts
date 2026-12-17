import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from 'bcryptjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * B3-3b 权限矩阵实跑抽样（AC-B33-04 / 05 / 06）。
 *
 * 做三件事：
 * 1. 读 packages/contracts/generated/permission-matrix.json，按模块抽 ≥3 个端点，
 *    用真实令牌逐条实跑，实际状态码必须与矩阵一致；
 * 2. 5 类身份交叉调用：全部 401/403，并在 audit_log 留痕（trace_id 可追）；
 * 3. 玩家/员工令牌不串号：身份域、主体 ID、可访问命名空间逐项断言。
 *
 * 产物：apps/api/test-results/b33b-permission-sampling.{json,md}
 */
jest.setTimeout(180_000);

interface MatrixRow {
  method: string;
  path: string;
  tag: string;
  cells: Record<string, number>;
  validation422: { status: number; principals: string[] } | null;
}

interface Matrix {
  version: number;
  summary: Record<string, unknown>;
  principals: Array<{ key: string; label: string; scope: string; roles: string[] }>;
  rows: MatrixRow[];
}

interface Probe {
  id: string;
  module: string;
  method: 'GET' | 'POST';
  path: string;
  principal: string;
  expect: number;
  validation?: boolean;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}

interface ProbeResult {
  id: string;
  module: string;
  endpoint: string;
  principal: string;
  expected: number;
  actual: number;
  passed: boolean;
  message?: string;
}

interface CrossResult {
  caller: string;
  endpoint: string;
  expected: number;
  actual: number;
  traceId: string | null;
  auditAction: string | null;
  passed: boolean;
}

const PROBE_PATH = join(__dirname, 'support', 'b33b-probes.json');
const MATRIX_PATH = join(
  __dirname,
  '..',
  '..',
  '..',
  'packages',
  'contracts',
  'generated',
  'permission-matrix.json',
);
const REPORT_DIR = join(__dirname, '..', 'test-results');

describe('B3-3b 权限矩阵与实跑抽样 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  const http = () => request(app.getHttpServer());

  const tokens: Record<string, string> = {};
  const matrix = JSON.parse(readFileSync(MATRIX_PATH, 'utf8')) as Matrix;
  const probes = JSON.parse(readFileSync(PROBE_PATH, 'utf8')) as Probe[];

  const suffix = String(Date.now()).slice(-6);
  const opsPassword = 'matrix-pass-123';
  const opsPhones = {
    platformAdmin: `1361000${suffix.slice(-4)}`,
    platformOps: `1361001${suffix.slice(-4)}`,
    platformFinance: `1361002${suffix.slice(-4)}`,
  };
  const createdOpsIds: number[] = [];
  const createdSlots: number[] = [];
  const createdOrders: number[] = [];
  let playerUserId = 0;
  let playerPhone = '13900000001';
  const context: Record<string, string> = {
    shopId: '1',
    themeId: '1',
    roomId: '1',
    staffId: '1',
    taskId: '1',
    refundId: '1',
    id: '1',
    messageId: '1',
    batchNo: 'MATRIX',
  };

  const probeResults: ProbeResult[] = [];
  const crossResults: CrossResult[] = [];
  const isolationChecks: Array<{ check: string; passed: boolean; detail: string }> = [];
  const previousStaffFlag = process.env.V1_STAFF_NAMESPACE_ENABLED;

  function formatLocal(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
      date.getHours(),
    )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function resolvePath(path: string): string {
    return path.replace(/:([A-Za-z0-9_]+)/g, (_, name: string) => context[name] ?? '1');
  }

  function resolveBody(body?: Record<string, unknown>): Record<string, unknown> | undefined {
    if (!body) return undefined;
    const replaced = JSON.stringify(body).replace(/"\$([A-Z_]+)"/g, (_, name: string) => {
      const values: Record<string, string> = {
        OPS_ADMIN_PHONE: opsPhones.platformAdmin,
        OPS_PASSWORD: opsPassword,
        ORDER_ID: context.orderId ?? '1',
        PENDING_ORDER_ID: context.pendingOrderId ?? context.orderId ?? '1',
      };
      return JSON.stringify(values[name] ?? '');
    });
    return JSON.parse(replaced) as Record<string, unknown>;
  }

  function resolveQuery(query?: Record<string, string>): Record<string, string> {
    const dateOnly = (offsetDays: number) => {
      const date = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
      const pad = (value: number) => String(value).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    };
    const values: Record<string, string> = {
      $TODAY: dateOnly(0),
      $YESTERDAY: dateOnly(-1),
      $TOMORROW: dateOnly(1),
    };
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(query ?? {})) {
      out[key] = values[value] ?? value;
    }
    return out;
  }

  function decodeJwt(token: string): Record<string, unknown> {
    const payload = token.split('.')[1];
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
  }

  async function loginStaff(phone: string): Promise<string> {
    const response = await http()
      .post('/api/auth/login')
      .send({ phone, code: '123456', accountType: 'STAFF' })
      .expect(200);
    return response.body.data.accessToken as string;
  }

  async function createOpsUser(phone: string, roleCode: string): Promise<void> {
    const passwordHash = await hash(opsPassword, 4);
    const result = (await adminExecute(
      `INSERT INTO ops_user (phone, name, password_hash, role_code, status, password_changed_at)
       VALUES (?, ?, ?, ?, 'ACTIVE', NOW())`,
      [phone, `矩阵抽样-${roleCode}`, passwordHash, roleCode],
    )) as { insertId?: number };
    createdOpsIds.push(Number(result.insertId));
  }

  async function loginOps(phone: string): Promise<string> {
    const response = await http()
      .post('/api/ops/auth/login')
      .send({ phone, password: opsPassword })
      .expect(200);
    return response.body.data.accessToken as string;
  }

  /** 造一个玩家本人的待支付订单，供 prepay 抽样使用 */
  async function createPendingOrder(): Promise<number> {
    const start = new Date(Date.now() + 72 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 120 * 60 * 1000);
    const slot = (await adminExecute(
      `INSERT INTO slot (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min,
                         sale_mode, min_players, max_players, package_price, seat_price,
                         deposit_type, deposit_value, status, mini_visible, group_deadline, sold_seats)
       VALUES (1, 1, 1, ?, ?, 120, 30, 'GROUP', 2, 8, 120000, 12000, 'RATE', 0.3000,
               'PUBLISHED', 1, ?, 0)`,
      [formatLocal(start), formatLocal(end), formatLocal(new Date(Date.now() + 24 * 60 * 60 * 1000))],
    )) as { insertId?: number };
    const slotId = Number(slot.insertId);
    createdSlots.push(slotId);

    const order = (await adminExecute(
      `INSERT INTO booking_order (order_no, shop_id, slot_id, user_id, mode, seats, contact_name,
         contact_phone, total_amount, deposit_amount, paid_amount, status, channel)
       VALUES (?, 1, ?, ?, 'GROUP', 2, '矩阵抽样玩家', ?, 24000, 7200, 0, 'PENDING_PAY', 'MINI')`,
      [`MX${String(Date.now()).slice(-10)}`, slotId, playerUserId, playerPhone],
    )) as { insertId?: number };
    const orderId = Number(order.insertId);
    createdOrders.push(orderId);
    return orderId;
  }

  beforeAll(async () => {
    process.env.V1_STAFF_NAMESPACE_ENABLED = 'true';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    const player = await db.queryOne<{ id: number; phone: string }>(
      `SELECT id, phone FROM user_account WHERE phone = '13900000001' LIMIT 1`,
    );
    if (!player) throw new Error('缺少演示玩家 13900000001，请先执行 npm run seed');
    playerUserId = Number(player.id);
    playerPhone = player.phone;

    // 玩家令牌：小程序 mock 登录（带 wxUserId，员工绑定需要）
    const mini = await http()
      .post('/api/mini/auth/login')
      .send({ code: 'demo' })
      .expect(201);
    tokens.player = mini.body.data.accessToken;

    // 员工令牌：玩家令牌 + 门店绑定（staff=3 小雨/NPC，shop=1）
    const openid = `mock_openid_${playerUserId}`;
    await adminExecute(`DELETE FROM staff_wechat_bind WHERE openid = ? AND app_id = 'mini_staff'`, [
      openid,
    ]);
    const bind = await http()
      .post('/api/staff/auth/bind')
      .set('Authorization', `Bearer ${tokens.player}`)
      .send({ phone: '13800000004', smsCode: '123456', scene: 'bind:1' })
      .expect(200);
    tokens.staff = bind.body.data.accessToken;

    tokens.shopManager = await loginStaff('13800000000');
    tokens.frontDesk = await loginStaff('13800000002');
    tokens.dm = await loginStaff('13800000003');
    tokens.regionalOps = await loginStaff('13800000005');

    await createOpsUser(opsPhones.platformAdmin, 'PLATFORM_ADMIN');
    await createOpsUser(opsPhones.platformOps, 'PLATFORM_OPS');
    await createOpsUser(opsPhones.platformFinance, 'PLATFORM_FINANCE');
    tokens.platformAdmin = await loginOps(opsPhones.platformAdmin);
    tokens.platformOps = await loginOps(opsPhones.platformOps);
    tokens.platformFinance = await loginOps(opsPhones.platformFinance);

    // 抽样上下文：真实存在的场次 / 订单 / 待支付订单
    const slots = await http()
      .get('/api/store/shops/1/slots')
      .set('Authorization', `Bearer ${tokens.shopManager}`)
      .expect(200);
    const slotList = (slots.body.data?.list ?? slots.body.data ?? []) as Array<{ slotId?: string; id?: number }>;
    const slotId = Number(slotList[0]?.slotId ?? slotList[0]?.id ?? 0);
    if (slotId) context.slotId = String(slotId);

    const orders = await http()
      .get('/api/store/orders?pageSize=1')
      .set('Authorization', `Bearer ${tokens.shopManager}`)
      .expect(200);
    const orderList = (orders.body.data?.list ?? []) as Array<{ orderId?: string; id?: number }>;
    const orderId = Number(orderList[0]?.orderId ?? orderList[0]?.id ?? 0);
    if (orderId) context.orderId = String(orderId);

    context.pendingOrderId = String(await createPendingOrder());
  });

  afterAll(async () => {
    // 清理抽样造数（只删本次标记行）
    for (const orderId of createdOrders) {
      await adminExecute('DELETE FROM idempotency_record WHERE resource_type = ? AND resource_id = ?', [
        'booking_order',
        orderId,
      ]).catch(() => undefined);
      await adminExecute('DELETE FROM booking_order WHERE id = ?', [orderId]).catch(() => undefined);
    }
    for (const slotId of createdSlots) {
      await adminExecute('DELETE FROM slot WHERE id = ?', [slotId]).catch(() => undefined);
    }
    for (const opsId of createdOpsIds) {
      await adminExecute('DELETE FROM ops_user WHERE id = ?', [opsId]).catch(() => undefined);
    }
    // 员工绑定是跨用例共享的全局状态：抽样结束必须摘掉，避免影响其他 e2e（同 openid 只能绑定一个档案）
    await adminExecute(
      `DELETE FROM staff_wechat_bind WHERE openid = ? AND app_id = 'mini_staff'`,
      [`mock_openid_${playerUserId}`],
    ).catch(() => undefined);
    if (previousStaffFlag === undefined) delete process.env.V1_STAFF_NAMESPACE_ENABLED;
    else process.env.V1_STAFF_NAMESPACE_ENABLED = previousStaffFlag;
    await app?.close();
  });

  it('矩阵文件覆盖 10 类身份且每端点有期望值', () => {
    expect(matrix.principals.map((item) => item.key)).toEqual([
      'anonymous',
      'player',
      'staff',
      'shopManager',
      'frontDesk',
      'dm',
      'regionalOps',
      'platformAdmin',
      'platformOps',
      'platformFinance',
    ]);
    expect(matrix.rows.length).toBeGreaterThan(300);
    const notCovered = matrix.rows.filter((row) =>
      matrix.principals.some((principal) => typeof row.cells[principal.key] !== 'number'),
    );
    expect(notCovered).toEqual([]);
  });

  it('每模块 ≥3 个端点实跑，结果与矩阵一致', async () => {
    for (const probe of probes) {
      const endpoint = `${probe.method} ${probe.path}`;
      const row = matrix.rows.find((item) => `${item.method} ${item.path}` === endpoint);
      const expected = probe.validation ? 422 : row?.cells[probe.principal];
      const token = probe.principal === 'anonymous' ? undefined : tokens[probe.principal];
      expect(row).toBeDefined();

      let call = probe.method === 'GET'
        ? http().get(resolvePath(probe.path)).query(resolveQuery(probe.query))
        : http().post(resolvePath(probe.path)).send(resolveBody(probe.body) ?? {});
      if (token) call = call.set('Authorization', `Bearer ${token}`);
      const response = await call;
      const passed = response.status === expected;
      probeResults.push({
        id: probe.id,
        module: probe.module,
        endpoint,
        principal: probe.principal,
        expected: expected as number,
        actual: response.status,
        passed,
        message: response.body?.message,
      });
      if (!passed) {
        throw new Error(
          `${probe.id}：${endpoint} × ${probe.principal} 期望 ${expected}，实际 ${response.status}（${response.body?.message ?? ''}）`,
        );
      }
    }

    const byModule = new Map<string, Set<string>>();
    for (const probe of probes) {
      if (!byModule.has(probe.module)) byModule.set(probe.module, new Set());
      byModule.get(probe.module)!.add(`${probe.method} ${probe.path}`);
    }
    const moduleGaps: string[] = [];
    for (const module of new Set(matrix.rows.map((row) => row.tag))) {
      const endpointCount = matrix.rows.filter((row) => row.tag === module).length;
      const required = Math.min(3, endpointCount);
      const actual = byModule.get(module)?.size ?? 0;
      if (actual < required) moduleGaps.push(`${module}：${actual}/${required}`);
    }
    expect(moduleGaps).toEqual([]);
  });

  it('5 类身份交叉调用全部 401/403 且写入审计', async () => {
    const cases: Array<{ caller: string; method: 'GET' | 'POST'; path: string; expect: number }> = [
      { caller: 'player', method: 'GET', path: '/api/store/audit-logs', expect: 403 },
      { caller: 'player', method: 'GET', path: '/api/ops/shops', expect: 403 },
      { caller: 'staff', method: 'GET', path: '/api/store/orders', expect: 403 },
      { caller: 'staff', method: 'GET', path: '/api/mini/favorites', expect: 403 },
      { caller: 'shopManager', method: 'GET', path: '/api/ops/tickets', expect: 403 },
      { caller: 'regionalOps', method: 'POST', path: '/api/ops/shops/1/submit', expect: 403 },
      { caller: 'platformAdmin', method: 'GET', path: '/api/store/orders', expect: 403 },
      { caller: 'platformAdmin', method: 'GET', path: '/api/staff/me', expect: 403 },
      { caller: 'anonymous', method: 'GET', path: '/api/store/orders', expect: 401 },
      { caller: 'anonymous', method: 'GET', path: '/api/staff/me', expect: 401 },
    ];

    expect(new Set(cases.map((item) => item.caller)).size).toBeGreaterThanOrEqual(5);

    for (const item of cases) {
      let call =
        item.method === 'GET' ? http().get(item.path) : http().post(item.path).send({});
      if (item.caller !== 'anonymous') {
        call = call.set('Authorization', `Bearer ${tokens[item.caller]}`);
      }
      const response = await call;
      const traceId = (response.body?.traceId as string | null) ?? null;
      const audit = await waitAudit(traceId, item.path);
      crossResults.push({
        caller: item.caller,
        endpoint: `${item.method} ${item.path}`,
        expected: item.expect,
        actual: response.status,
        traceId,
        auditAction: audit?.action ?? null,
        passed: response.status === item.expect && Boolean(audit),
      });
      expect(response.status).toBe(item.expect);
      expect(audit).toBeTruthy();
    }
  });

  it('P2：一次越权只留一条审计，平台专项动作码保留', async () => {
    const cases: Array<{
      caller: string;
      method: 'GET' | 'POST';
      path: string;
      action: string;
      body?: Record<string, unknown>;
    }> = [
      { caller: 'platformAdmin', method: 'GET', path: '/api/store/orders', action: 'OPS_SCOPE_DENIED' },
      {
        caller: 'platformFinance',
        method: 'POST',
        path: '/api/ops/accounts',
        action: 'OPS_PERMISSION_DENIED',
        body: { phone: '13700000099', name: '权限抽样-不应创建', roleCode: 'PLATFORM_OPS' },
      },
      { caller: 'shopManager', method: 'GET', path: '/api/ops/tickets', action: 'OPS_SCOPE_DENIED' },
      { caller: 'player', method: 'GET', path: '/api/store/audit-logs', action: 'AUDIT_LOG_ACCESS_DENIED' },
    ];

    for (const item of cases) {
      let call =
        item.method === 'GET' ? http().get(item.path) : http().post(item.path).send(item.body ?? {});
      call = call.set('Authorization', `Bearer ${tokens[item.caller]}`);
      const response = await call;
      expect(response.status).toBe(403);

      const traceId = (response.body?.traceId as string | null) ?? null;
      const rows = await waitAuditRows(traceId);
      expect(rows.map((row) => row.action)).toEqual([item.action]);
    }

    // 停用后旧令牌请求：401 也只留一条 OPS_TOKEN_REVOKED
    await adminExecute(`UPDATE ops_user SET status = 'DISABLED' WHERE phone = ?`, [
      opsPhones.platformFinance,
    ]);
    const revoked = await http()
      .get('/api/ops/me')
      .set('Authorization', `Bearer ${tokens.platformFinance}`);
    expect(revoked.status).toBe(401);
    const revokedRows = await waitAuditRows((revoked.body?.traceId as string | null) ?? null);
    expect(revokedRows.map((row) => row.action)).toEqual(['OPS_TOKEN_REVOKED']);

    // 登录失败：业务层写过 OPS_LOGIN_FAILED，过滤器不再补 AUTH_REQUIRED
    const loginFail = await http()
      .post('/api/ops/auth/login')
      .send({ phone: opsPhones.platformFinance, password: 'wrong-pass' });
    expect(loginFail.status).toBe(401);
    const loginRows = await waitAuditRows((loginFail.body?.traceId as string | null) ?? null);
    expect(loginRows).toHaveLength(1);
    expect(loginRows[0].action).toMatch(/^OPS_LOGIN_/);
  });

  it('玩家与员工令牌不串号', async () => {
    const playerPayload = decodeJwt(tokens.player);
    const staffPayload = decodeJwt(tokens.staff);

    isolationChecks.push({
      check: '玩家令牌 scope=player',
      passed: playerPayload.scope === 'player' && Array.isArray(playerPayload.roles),
      detail: `scope=${String(playerPayload.scope)} roles=${JSON.stringify(playerPayload.roles)}`,
    });
    isolationChecks.push({
      check: '员工令牌 scope=staff 且带 staffId',
      passed: staffPayload.scope === 'staff' && Boolean(staffPayload.staffId),
      detail: `scope=${String(staffPayload.scope)} staffId=${String(staffPayload.staffId)}`,
    });
    isolationChecks.push({
      check: '两枚令牌主体不同（不串号）',
      passed: String(playerPayload.sub) !== String(staffPayload.sub),
      detail: `player.sub=${String(playerPayload.sub)} staff.sub=${String(staffPayload.sub)}`,
    });

    const playerMe = await http()
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tokens.player}`)
      .expect(200);
    expect(String(playerMe.body.data.userId)).toBe(String(playerUserId));

    const staffMe = await http()
      .get('/api/staff/me')
      .set('Authorization', `Bearer ${tokens.staff}`)
      .expect(200);
    const staffContextId = String(staffMe.body.data.staffId ?? '');
    isolationChecks.push({
      check: '员工身份取员工档案，玩家身份取玩家账号',
      passed: Boolean(staffContextId) && String(playerMe.body.data.userId) !== staffContextId,
      detail: `player.userId=${String(playerMe.body.data.userId)} staff.staffId=${staffContextId}`,
    });

    // 员工令牌不能读玩家数据面
    const staffMini = await http()
      .get('/api/mini/orders')
      .set('Authorization', `Bearer ${tokens.staff}`);
    expect(staffMini.status).toBe(403);
    isolationChecks.push({
      check: '员工令牌访问玩家订单被拒（403）',
      passed: staffMini.status === 403,
      detail: `GET /api/mini/orders -> ${staffMini.status}`,
    });

    // 玩家令牌只能看到自己的订单
    const playerOrders = await http()
      .get('/api/mini/orders?pageSize=30')
      .set('Authorization', `Bearer ${tokens.player}`)
      .expect(200);
    const list = (playerOrders.body.data?.list ?? []) as Array<Record<string, unknown>>;
    const foreign = list.filter((row) => {
      const rawUserId = row.userId ?? row.user_id;
      if (rawUserId !== undefined && rawUserId !== null) return String(rawUserId) !== String(playerUserId);
      const phone = row.contactPhone ?? row.contact_phone;
      if (phone) return String(phone) !== playerPhone;
      return false;
    });
    isolationChecks.push({
      check: '玩家令牌订单列表仅本人数据',
      passed: foreign.length === 0,
      detail: `共 ${list.length} 条，他人 ${foreign.length} 条`,
    });
    expect(foreign).toEqual([]);

    expect(isolationChecks.every((item) => item.passed)).toBe(true);
  });

  afterAll(() => {
    if (!probeResults.length) return;
    mkdirSync(REPORT_DIR, { recursive: true });
    const passed = probeResults.filter((item) => item.passed).length;
    const modules = [...new Set(matrix.rows.map((row) => row.tag))].map((module) => {
      const moduleProbes = probeResults.filter((item) => item.module === module);
      return {
        module,
        endpoints: new Set(moduleProbes.map((item) => item.endpoint)).size,
        probes: moduleProbes.length,
        passed: moduleProbes.filter((item) => item.passed).length,
      };
    });

    const report = {
      generatedAt: new Date().toISOString(),
      commit: process.env.GIT_COMMIT ?? null,
      matrix: matrix.summary,
      probes: {
        total: probeResults.length,
        passed,
        failed: probeResults.length - passed,
        byModule: modules,
        results: probeResults,
      },
      crossIdentity: crossResults,
      tokenIsolation: isolationChecks,
    };
    writeFileSync(join(REPORT_DIR, 'b33b-permission-sampling.json'), `${JSON.stringify(report, null, 2)}\n`);

    const lines = [
      '# B3-3b 权限矩阵实跑抽样报告',
      '',
      `- 生成时间：${report.generatedAt}`,
      `- 矩阵：端点 ${String((matrix.summary as { endpoints?: number }).endpoints ?? matrix.rows.length)} / 身份 ${matrix.principals.length} / 模块 ${modules.length}`,
      `- 抽样：${probeResults.length} 条，通过 ${passed} 条，失败 ${probeResults.length - passed} 条`,
      '',
      '## 一、按模块抽样',
      '',
      '| 模块 | 抽样端点 | 抽样次数 | 通过 |',
      '| --- | --- | --- | --- |',
      ...modules.map((item) => `| ${item.module} | ${item.endpoints} | ${item.probes} | ${item.passed} |`),
      '',
      '## 二、身份交叉调用（401/403 + 审计留痕）',
      '',
      '| 调用方 | 端点 | 期望 | 实际 | traceId | 审计动作 |',
      '| --- | --- | --- | --- | --- | --- |',
      ...crossResults.map(
        (item) =>
          `| ${item.caller} | \`${item.endpoint}\` | ${item.expected} | ${item.actual} | ${item.traceId ?? '-'} | ${item.auditAction ?? '缺失'} |`,
      ),
      '',
      '## 三、令牌不串号',
      '',
      '| 检查 | 结论 | 详情 |',
      '| --- | --- | --- |',
      ...isolationChecks.map(
        (item) => `| ${item.check} | ${item.passed ? '通过' : '失败'} | ${item.detail} |`,
      ),
      '',
    ];
    writeFileSync(join(REPORT_DIR, 'b33b-permission-sampling.md'), `${lines.join('\n')}\n`);
  });

  /** 按 trace_id 取全部审计行：用于断言「一次越权只留一条」 */
  async function waitAuditRows(traceId: string | null): Promise<Array<{ action: string }>> {
    if (!traceId) return [];
    for (let attempt = 0; attempt < 40; attempt++) {
      const rows = await db.query<{ action: string }>(
        `SELECT action FROM audit_log WHERE trace_id = ? ORDER BY id`,
        [traceId],
      );
      if (rows.length) return rows;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return [];
  }

  /** 审计是异步写：轮询到 trace_id 命中或超时 */
  async function waitAudit(
    traceId: string | null,
    path: string,
  ): Promise<{ action: string; after: unknown } | null> {
    if (!traceId) return null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const row = await db.queryOne<{ action: string; after: unknown }>(
        `SELECT action, after_data AS after FROM audit_log WHERE trace_id = ? ORDER BY id DESC LIMIT 1`,
        [traceId],
      );
      if (row) {
        const text = JSON.stringify(row.after ?? {});
        if (text.includes(path)) return row;
        return row;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return null;
  }
});
