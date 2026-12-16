import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from 'bcryptjs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * B3-1b 平台运营端业务 e2e：
 * 门店目录/开户/双人复核、巡检、工单闭环、运营位、通知模板、平台账号、审计查询与权限隔离。
 * 前置：MySQL 已执行 db-v2/bootstrap.sh（含 seed）。
 */
describe('B3-1b 平台运营端业务 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;

  const suffix = String(Date.now()).slice(-6);
  const password = 'ops-pass-123';
  const adminPhone = `1360000${suffix.slice(-4)}`;
  const reviewerPhone = `1360001${suffix.slice(-4)}`;
  const csPhone = `1360002${suffix.slice(-4)}`;
  const city = `测试城${suffix.slice(-3)}`;
  const shopName = `巡检门店${suffix.slice(-3)}`;
  const managerPhone = `1350000${suffix.slice(-4)}`;

  const createdOpsUserIds: number[] = [];
  const createdShopIds: number[] = [];
  const createdTicketIds: number[] = [];
  const createdBannerIds: number[] = [];
  const createdInspectionIds: number[] = [];
  let createdManagerUserId = 0;

  let adminToken = '';
  let reviewerToken = '';
  let csToken = '';
  let adminId = 0;
  let reviewerId = 0;
  let shopId = 0;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    const passwordHash = await hash(password, 4);
    adminId = await createOpsUser(adminPhone, '平台超管 B', 'PLATFORM_ADMIN', passwordHash);
    reviewerId = await createOpsUser(reviewerPhone, '平台复核 B', 'PLATFORM_ADMIN', passwordHash);
    await createOpsUser(csPhone, '平台客服 B', 'PLATFORM_CS', passwordHash);

    adminToken = await login(adminPhone);
    reviewerToken = await login(reviewerPhone);
    csToken = await login(csPhone);
  }, 60000);

  afterAll(async () => {
    const ids = (list: number[]) => (list.length ? list.join(',') : '0');
    await adminExecute(`DELETE FROM shop_inspection_item WHERE inspection_id IN (${ids(createdInspectionIds)})`);
    await adminExecute(`DELETE FROM shop_inspection WHERE id IN (${ids(createdInspectionIds)})`);
    await adminExecute(`DELETE FROM ops_ticket_action WHERE ticket_id IN (${ids(createdTicketIds)})`);
    await adminExecute(`DELETE FROM ops_ticket WHERE id IN (${ids(createdTicketIds)})`);
    await adminExecute(`DELETE FROM promo_banner WHERE id IN (${ids(createdBannerIds)})`);
    await adminExecute(`DELETE FROM audit_log WHERE object_type LIKE 'ops.%' AND object_id <> 0 AND (
      object_type <> 'ops.account' OR object_id IN (${ids(createdOpsUserIds)}))`);
    await adminExecute(`DELETE FROM shop_member WHERE shop_id IN (${ids(createdShopIds)})`);
    await adminExecute(`DELETE FROM shop_rule_config WHERE shop_id IN (${ids(createdShopIds)})`);
    await adminExecute(`DELETE FROM shop WHERE id IN (${ids(createdShopIds)})`);
    if (createdManagerUserId) {
      await adminExecute('DELETE FROM user_account WHERE id = ?', [createdManagerUserId]);
    }
    await adminExecute(`DELETE FROM idempotency_record WHERE request_scope LIKE '%/ops/%'`);
    if (createdOpsUserIds.length) {
      await adminExecute(`DELETE FROM ops_user WHERE id IN (${ids(createdOpsUserIds)})`);
    }
    await app.close();
  });

  async function createOpsUser(
    phone: string,
    name: string,
    roleCode: string,
    passwordHash: string,
  ): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO ops_user (phone, name, password_hash, role_code, status, password_changed_at)
       VALUES (?, ?, ?, ?, 'ACTIVE', NOW())`,
      [phone, name, passwordHash, roleCode],
    )) as { insertId?: number };
    const id = Number(result.insertId);
    createdOpsUserIds.push(id);
    return id;
  }

  async function login(phone: string): Promise<string> {
    const response = await http().post('/api/ops/auth/login').send({ phone, password }).expect(200);
    return response.body.data.accessToken as string;
  }

  it('租户目录：GET /ops/tenants 返回分页与筛选字段', async () => {
    const response = await http()
      .get('/api/ops/tenants')
      .query({ page: 1, pageSize: 5, keyword: '默认' })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(response.body.data.page).toBe(1);
    expect(response.body.data.pageSize).toBe(5);
    expect(Array.isArray(response.body.data.list)).toBe(true);
    expect(response.body.data.list[0]).toMatchObject({ name: '默认商户' });
  });

  it('门店目录：GET /ops/shops 带 tenantId/opsStatus，支持关键字筛选', async () => {
    const response = await http()
      .get('/api/ops/shops')
      .query({ page: 1, pageSize: 100 })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(Array.isArray(response.body.data.list)).toBe(true);
    for (const row of response.body.data.list) {
      expect(row.tenantId).toBeDefined();
      expect(row.opsStatus).toBeDefined();
      expect(row.shopId).toBeDefined();
      // 手机号默认脱敏（AC-B31-05）
      expect(String(row.managerPhoneMasked ?? '')).not.toMatch(/^1\d{10}$/);
    }
  });

  it('开户：Idempotency-Key 重放同结果，同名门店 40900', async () => {
    const payload = {
      tenantId: '1',
      name: shopName,
      city,
      address: '测试路 1 号',
      phone: '02112345678',
      businessOpenTime: '10:00',
      businessCloseTime: '22:00',
      managerPhone,
      managerName: '测试店长',
    };

    const first = await http()
      .post('/api/ops/shops')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-onboard-${suffix}`)
      .send(payload)
      .expect(201);

    shopId = Number(first.body.data.shopId);
    createdShopIds.push(shopId);
    createdManagerUserId = Number(first.body.data.managerUserId);
    expect(first.body.data.opsStatus).toBe('PENDING');

    const replay = await http()
      .post('/api/ops/shops')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-onboard-${suffix}`)
      .send(payload)
      .expect(201);
    expect(replay.body.data.shopId).toBe(first.body.data.shopId);

    await http()
      .post('/api/ops/shops')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-onboard-dup-${suffix}`)
      .send(payload)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe(40900));

    // 店长账号与成员关系已初始化
    const manager = await db.queryOne<{ id: number; accountType: string }>(
      'SELECT id, account_type AS accountType FROM user_account WHERE phone = ? LIMIT 1',
      [managerPhone],
    );
    expect(manager?.accountType).toBe('STAFF');
    const member = await db.queryOne<{ id: number }>(
      "SELECT id FROM shop_member WHERE shop_id = ? AND role_code = 'SHOP_MANAGER' LIMIT 1",
      [shopId],
    );
    expect(member).not.toBeNull();
  });

  it('复核：提交人与复核人不能同一账号（42200），换人复核通过即 READY', async () => {
    await http()
      .post(`/api/ops/shops/${shopId}/submit`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201)
      .expect((res) => expect(res.body.data.opsStatus).toBe('ONBOARDING'));

    // 提交人=当前账号 → 42200
    await http()
      .post(`/api/ops/shops/${shopId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-approve-self-${suffix}`)
      .send({ decision: 'APPROVE' })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe(42200));

    const approved = await http()
      .post(`/api/ops/shops/${shopId}/approve`)
      .set('Authorization', `Bearer ${reviewerToken}`)
      .set('Idempotency-Key', `b31b-approve-${suffix}`)
      .send({ decision: 'APPROVE' })
      .expect(201);
    expect(approved.body.data.opsStatus).toBe('READY');

    // 已复核再复核 → 40900
    await http()
      .post(`/api/ops/shops/${shopId}/approve`)
      .set('Authorization', `Bearer ${reviewerToken}`)
      .set('Idempotency-Key', `b31b-approve-again-${suffix}`)
      .send({ decision: 'APPROVE' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe(40900));

    const shop = await db.queryOne<{ opsStatus: string; onboardedAt: string | null }>(
      'SELECT ops_status AS opsStatus, onboarded_at AS onboardedAt FROM shop WHERE id = ?',
      [shopId],
    );
    expect(shop?.opsStatus).toBe('READY');
    expect(shop?.onboardedAt).not.toBeNull();

    const audits = await db.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE object_type = 'ops.shop' AND object_id = ?`,
      [shopId],
    );
    const actions = audits.map((row) => row.action);
    expect(actions).toContain('OPS_SHOP_ONBOARD_CREATE');
    expect(actions).toContain('OPS_SHOP_ONBOARD_SUBMIT');
    expect(actions).toContain('OPS_SHOP_ONBOARD_APPROVE');
  });

  it('巡检：模板 12 项；缺项 42200；提交后当日重复 40900', async () => {
    const template = await http()
      .get('/api/ops/inspections/template')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(template.body.data.total).toBe(12);
    const items = template.body.data.items as Array<{ itemCode: string }>;

    await http()
      .post('/api/ops/inspections')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-insp-missing-${suffix}`)
      .send({ shopId: String(shopId), items: [{ itemCode: items[0].itemCode, passed: true }] })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe(42200));

    const submitted = await http()
      .post('/api/ops/inspections')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-insp-${suffix}`)
      .send({
        shopId: String(shopId),
        items: items.map((item, index) => ({ itemCode: item.itemCode, passed: index !== 3 })),
        note: '第 4 项未通过',
        readyMarked: false,
      })
      .expect(201);
    createdInspectionIds.push(Number(submitted.body.data.inspectionId));
    expect(submitted.body.data.totalItems).toBe(12);
    expect(submitted.body.data.passedItems).toBe(11);
    expect(submitted.body.data.result).toBe('FAIL');

    await http()
      .post('/api/ops/inspections')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-insp-dup-${suffix}`)
      .send({ shopId: String(shopId), items: items.map((item) => ({ itemCode: item.itemCode, passed: true })) })
      .expect(409);

    const list = await http()
      .get('/api/ops/inspections')
      .query({ shopId: String(shopId) })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body.data.total).toBe(1);
    expect(list.body.data.list[0].failedItems).toBe(1);
  });

  it('工单：幂等建单 → 指派 → 关闭；关闭后再操作 40900', async () => {
    const created = await http()
      .post('/api/ops/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-ticket-${suffix}`)
      .send({
        type: 'INSPECTION',
        shopId: String(shopId),
        subject: '巡检问题项转工单',
        description: '第 4 项未通过，需要门店整改',
        priority: 'P1',
      })
      .expect(201);
    const ticketId = Number(created.body.data.ticketId);
    createdTicketIds.push(ticketId);
    expect(created.body.data.status).toBe('OPEN');
    expect(created.body.data.slaDueAt).toBeTruthy();

    const replay = await http()
      .post('/api/ops/tickets')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-ticket-${suffix}`)
      .send({
        type: 'INSPECTION',
        shopId: String(shopId),
        subject: '巡检问题项转工单',
        description: '第 4 项未通过，需要门店整改',
        priority: 'P1',
      })
      .expect(201);
    expect(replay.body.data.ticketId).toBe(created.body.data.ticketId);

    await http()
      .post(`/api/ops/tickets/${ticketId}/assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ assigneeOpsUserId: String(adminId) })
      .expect(201)
      .expect((res) => expect(res.body.data.status).toBe('PROCESSING'));

    // 结论太短 → 42200
    await http()
      .post(`/api/ops/tickets/${ticketId}/close`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-ticket-close-bad-${suffix}`)
      .send({ closeNote: '已处理' })
      .expect(422);

    await http()
      .post(`/api/ops/tickets/${ticketId}/close`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-ticket-close-${suffix}`)
      .send({ closeNote: '门店已整改并复检通过，工单关闭' })
      .expect(201)
      .expect((res) => expect(res.body.data.status).toBe('CLOSED'));

    await http()
      .post(`/api/ops/tickets/${ticketId}/assign`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ assigneeOpsUserId: String(reviewerId) })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe(40900));

    const detail = await http()
      .get(`/api/ops/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(detail.body.data.status).toBe('CLOSED');
    expect(detail.body.data.closeNote).toContain('整改');
    const actions = detail.body.data.actions.map((item: { action: string }) => item.action);
    expect(actions).toEqual(expect.arrayContaining(['NOTE', 'ASSIGN', 'CLOSE']));
  });

  it('运营位：时间非法 42200；发布后可再次发布 40900；过期自动下线', async () => {
    await http()
      .post('/api/ops/banners')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-banner-bad-${suffix}`)
      .send({
        scopeType: 'PLATFORM',
        position: 'MINI_HOME',
        title: '非法时间',
        imageUrl: 'https://cdn.example.com/a.png',
        linkType: 'NONE',
        startAt: '2027-02-01 00:00',
        endAt: '2027-01-01 00:00',
      })
      .expect(422);

    const created = await http()
      .post('/api/ops/banners')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `b31b-banner-${suffix}`)
      .send({
        scopeType: 'TENANT',
        tenantId: '1',
        position: 'MINI_HOME',
        title: '春节活动',
        imageUrl: 'https://cdn.example.com/banner.png',
        linkType: 'ACTIVITY',
        linkValue: 'spring-2027',
        startAt: '2027-01-01 00:00',
        endAt: '2027-02-28 23:59',
        sortNo: 1,
      })
      .expect(201);
    const bannerId = Number(created.body.data.id);
    createdBannerIds.push(bannerId);
    expect(created.body.data.status).toBe('DRAFT');

    await http()
      .post(`/api/ops/banners/${bannerId}/publish`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201)
      .expect((res) => expect(res.body.data.status).toBe('PUBLISHED'));

    await http()
      .post(`/api/ops/banners/${bannerId}/publish`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);

    // 过期运营位由列表读取前自动下线（不依赖人工）
    const expired = (await adminExecute(
      `INSERT INTO promo_banner
         (scope_type, position, title, image_url, link_type, start_at, end_at, status)
       VALUES ('PLATFORM','MINI_HOME','已过期活动','https://cdn.example.com/old.png','NONE',
               '2026-01-01 00:00:00','2026-01-02 00:00:00','PUBLISHED')`,
    )) as { insertId?: number };
    const expiredId = Number(expired.insertId);
    createdBannerIds.push(expiredId);

    const list = await http()
      .get('/api/ops/banners')
      .query({ status: 'ALL', pageSize: 100 })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const expiredRow = (list.body.data.list as Array<{ id: string; status: string }>).find(
      (row) => row.id === String(expiredId),
    );
    expect(expiredRow?.status).toBe('OFFLINE');
  });

  it('通知模板：新版本待审 → 发布 ACTIVE；版本不一致 40900', async () => {
    const list = await http()
      .get('/api/ops/templates')
      .query({ pageSize: 100 })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body.data.total).toBeGreaterThan(0);
    const template = (
      list.body.data.list as Array<{
        code: string;
        version: number;
        status: string;
        title: string;
        content: string;
        smsContent: string | null;
        variables: string[] | null;
      }>
    )[0];

    const version = await http()
      .post(`/api/ops/templates/${template.code}/versions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: '测试标题', content: '测试正文 {{shopName}}', variables: ['shopName'] })
      .expect(201);
    expect(version.body.data.status).toBe('PENDING_REVIEW');
    expect(version.body.data.version).toBe(template.version + 1);

    await http()
      .post(`/api/ops/templates/${template.code}/publish`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ version: template.version })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe(40900));

    await http()
      .post(`/api/ops/templates/${template.code}/publish`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ version: template.version + 1 })
      .expect(201)
      .expect((res) => expect(res.body.data.status).toBe('ACTIVE'));

    // 还原模板，避免污染其它套件
    await adminExecute(
      `UPDATE notification_template
          SET title = ?, content = ?, sms_content = ?, variables = ?, status = ?, version = ?
        WHERE code = ?`,
      [
        template.title,
        template.content,
        template.smsContent ?? null,
        template.variables?.length ? JSON.stringify(template.variables) : null,
        template.status,
        template.version,
        template.code,
      ],
    );
  });

  it('平台账号：手机号重复 40900；不能停用自己 42200；停用他人成功', async () => {
    const phone = `1340000${suffix.slice(-4)}`;
    const created = await http()
      .post('/api/ops/accounts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: '新客服', phone, roleCode: 'PLATFORM_CS' })
      .expect(201);
    createdOpsUserIds.push(Number(created.body.data.opsUserId));
    expect(created.body.data.initialPassword).toBeTruthy();
    expect(created.body.data.phoneMasked).toContain('****');

    await http()
      .post('/api/ops/accounts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: '新客服', phone, roleCode: 'PLATFORM_CS' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe(40900));

    await http()
      .post(`/api/ops/accounts/${adminId}/disable`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: '停用自己测试' })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe(42200));

    await http()
      .post(`/api/ops/accounts/${created.body.data.opsUserId}/disable`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: '离职停用' })
      .expect(201)
      .expect((res) => expect(res.body.data.status).toBe('DISABLED'));
  });

  it('审计查询：可按对象类型查到开户与工单记录', async () => {
    const response = await http()
      .get('/api/ops/audit-logs')
      .query({ objectType: 'ops.shop', objectId: String(shopId) })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(response.body.data.total).toBeGreaterThanOrEqual(3);
    const actions = (response.body.data.list as Array<{ action: string }>).map((row) => row.action);
    expect(actions).toContain('OPS_SHOP_ONBOARD_APPROVE');
  });

  it('权限隔离：客服无开户/审计权限 403；平台令牌不能进门店接口', async () => {
    await http()
      .post('/api/ops/shops')
      .set('Authorization', `Bearer ${csToken}`)
      .set('Idempotency-Key', `b31b-cs-${suffix}`)
      .send({
        tenantId: '1',
        name: '越权门店',
        city,
        address: '测试路 2 号',
        phone: '02112345679',
        managerPhone: `1351111${suffix.slice(-4)}`,
        managerName: '越权店长',
      })
      .expect(403)
      .expect((res) => expect(res.body.code).toBe(40300));

    await http()
      .get('/api/ops/audit-logs')
      .set('Authorization', `Bearer ${csToken}`)
      .expect(403);

    await http()
      .get('/api/ops/shops')
      .set('Authorization', `Bearer ${csToken}`)
      .expect(200);

    // 工单页选负责人只需只读账号列表：客服无 ops.user.manage 也可读，但不可建/停用
    await http()
      .get('/api/ops/accounts')
      .set('Authorization', `Bearer ${csToken}`)
      .expect(200);

    await http()
      .post(`/api/ops/accounts/${adminId}/disable`)
      .set('Authorization', `Bearer ${csToken}`)
      .send({ reason: '越权停用' })
      .expect(403);

    await http()
      .get('/api/store/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
  });
});
