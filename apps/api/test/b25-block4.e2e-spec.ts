import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from 'bcryptjs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

describe('B2.5 块④ 供给上新线上化 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let managerToken = '';
  let frontToken = '';
  let opsToken = '';
  let platformToken = '';
  let platformUserId = 0;
  let playerToken = '';

  const suffix = String(Date.now()).slice(-6);
  const createdThemeIds: number[] = [];
  const createdRoomIds: number[] = [];
  const createdShopIds: number[] = [];
  const createdReviewIds: number[] = [];

  function themePayload(overrides: Record<string, unknown> = {}) {
    return {
      name: `B25主题${suffix}`,
      type: 'SCRIPT',
      durationMin: 120,
      bufferMin: 30,
      minPlayers: 4,
      maxPlayers: 8,
      ageMin: 16,
      pricePackage: 128800,
      priceSeat: 16800,
      depositType: 'RATE',
      depositValue: 0.3,
      description: '民国港口，一桩离奇失踪案。玩家在鬼魂传闻中还原真相，并找出幕后之人。',
      sellingPoints: ['悬疑', '机制', '沉浸'],
      ageNotice: '建议 16 岁以上玩家体验，未成年人需监护人陪同。',
      horrorLevel: 4,
      difficultyLevel: 3,
      filingStatus: 'FILED',
      filingNo: `SH-B25-${suffix}`,
      coverUrl: 'https://example.com/b25-cover.jpg',
      galleryUrls: ['https://example.com/b25-gallery-1.jpg'],
      aiDeclaration: true,
      ...overrides,
    };
  }

  async function login(phone: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ phone, code: '123456' })
      .expect(200);
    return response.body.data.accessToken as string;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    managerToken = await login('13800000000');
    frontToken = await login('13800000002');
    opsToken = await login('13800000005');

    // B3-1a：REGIONAL_OPS 过渡期只读，审核写操作改用平台令牌（scope=platform）
    const platformPhone = '13700000000';
    const platformPassword = 'ops-pass-123';
    await adminExecute(
      `INSERT INTO ops_user (phone, name, password_hash, role_code, status, password_changed_at)
       VALUES (?, '平台审核测试', ?, 'PLATFORM_ADMIN', 'ACTIVE', NOW())
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash),
                               role_code = 'PLATFORM_ADMIN', status = 'ACTIVE'`,
      [platformPhone, await hash(platformPassword, 4)],
    );
    await adminExecute(
      `INSERT IGNORE INTO ops_role_permission (role_code, permission_code, access_level)
       VALUES ('PLATFORM_ADMIN','ops.theme.review','WRITE'),
              ('PLATFORM_ADMIN','ops.theme.force_offline','WRITE'),
              ('PLATFORM_ADMIN','ops.shop.read','READ')`,
    );
    const platform = await request(app.getHttpServer())
      .post('/api/ops/auth/login')
      .send({ phone: platformPhone, password: platformPassword })
      .expect(200);
    platformToken = platform.body.data.accessToken as string;
    platformUserId = Number(platform.body.data.user.opsUserId);

    const player = await request(app.getHttpServer())
      .post('/api/mini/auth/login')
      .send({ code: 'demo' })
      .expect(201);
    playerToken = player.body.data.accessToken as string;
  }, 60000);

  afterAll(async () => {
    for (const reviewId of createdReviewIds) {
      await adminExecute('DELETE FROM theme_review WHERE id = ?', [reviewId]).catch(() => undefined);
    }
    for (const themeId of createdThemeIds) {
      await adminExecute('DELETE FROM ai_asset WHERE theme_id = ?', [themeId]).catch(() => undefined);
      await adminExecute('DELETE FROM ai_request_log WHERE theme_id = ?', [themeId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM theme_review WHERE theme_id = ?', [themeId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM theme_asset WHERE theme_id = ?', [themeId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM room_theme WHERE theme_id = ?', [themeId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM theme WHERE id = ?', [themeId]).catch(() => undefined);
    }
    for (const roomId of createdRoomIds) {
      await adminExecute('DELETE FROM room_theme WHERE room_id = ?', [roomId]).catch(
        () => undefined,
      );
      await adminExecute('DELETE FROM room WHERE id = ?', [roomId]).catch(() => undefined);
    }
    for (const shopId of createdShopIds) {
      await adminExecute('DELETE FROM theme_review WHERE theme_id IN (SELECT id FROM theme WHERE shop_id = ?)', [
        shopId,
      ]).catch(() => undefined);
      await adminExecute('DELETE FROM theme WHERE shop_id = ?', [shopId]).catch(() => undefined);
      await adminExecute('DELETE FROM shop WHERE id = ?', [shopId]).catch(() => undefined);
    }
    if (app) {
      await app.close();
    }
  });

  it('门店主题表单：必填校验、同店同名 409、创建为 DRAFT', async () => {
    await request(app.getHttpServer())
      .post('/api/store/themes')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ...themePayload(), description: '太短' })
      .expect(422);

    const created = await request(app.getHttpServer())
      .post('/api/store/themes')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${managerToken}`)
      .send(themePayload())
      .expect(201);
    expect(created.body.code).toBe(0);
    expect(created.body.data.reviewStatus).toBe('DRAFT');
    const themeId = Number(created.body.data.themeId);
    createdThemeIds.push(themeId);

    await request(app.getHttpServer())
      .post('/api/store/themes')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${managerToken}`)
      .send(themePayload())
      .expect(409);

    const edit = await request(app.getHttpServer())
      .get(`/api/store/themes/${themeId}/edit`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(edit.body.data.reviewStatus).toBe('DRAFT');
    expect(edit.body.data.sellingPoints).toEqual(['悬疑', '机制', '沉浸']);
    expect(edit.body.data.coverUrl).toBe('https://example.com/b25-cover.jpg');
    expect(edit.body.data.galleryUrls).toHaveLength(1);

    const visible = await request(app.getHttpServer())
      .get(`/api/public/themes/${themeId}`)
      .expect(404);
    expect(visible.body.code).toBe(40400);
  });

  it('AI-08 预检：命中项、风险等级与 24h 缓存', async () => {
    const themeId = createdThemeIds[0];
    const first = await request(app.getHttpServer())
      .post(`/api/store/themes/${themeId}/precheck`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    expect(first.body.data.riskLevel).toBe('MEDIUM');
    expect(first.body.data.cached).toBe(false);
    expect(first.body.data.hits.length).toBeGreaterThan(0);
    expect(first.body.data.hits[0]).toHaveProperty('suggestion');

    const second = await request(app.getHttpServer())
      .post(`/api/store/themes/${themeId}/precheck`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    expect(second.body.data.cached).toBe(true);
    expect(second.body.data.requestId).toBe(first.body.data.requestId);

    const logCount = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM ai_request_log
        WHERE capability = 'AI-08' AND theme_id = ?`,
      [themeId],
    );
    expect(Number(logCount?.total)).toBe(1);
  });

  it('提交审核：写预检 request 与风险等级，前台无权写', async () => {
    const themeId = createdThemeIds[0];
    await request(app.getHttpServer())
      .post(`/api/store/themes/${themeId}/submit-review`)
      .set('Authorization', `Bearer ${frontToken}`)
      .expect(403);

    const submitted = await request(app.getHttpServer())
      .post(`/api/store/themes/${themeId}/submit-review`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(201);
    expect(submitted.body.data.reviewStatus).toBe('PENDING');
    expect(submitted.body.data.riskLevel).toBe('MEDIUM');
    expect(submitted.body.data.submitNo).toBe(1);

    const review = await db.queryOne<{
      id: number;
      aiRequestId: number | null;
      aiRiskLevel: string;
      status: string;
    }>(
      `SELECT id, ai_request_id AS aiRequestId, ai_risk_level AS aiRiskLevel, status
         FROM theme_review WHERE theme_id = ? ORDER BY submit_no DESC LIMIT 1`,
      [themeId],
    );
    expect(Number(review?.aiRequestId)).toBeGreaterThan(0);
    expect(review?.aiRiskLevel).toBe('MEDIUM');
    expect(review?.status).toBe('SUBMITTED');
    createdReviewIds.push(Number(review?.id));
  });

  it('运营审核列表：门店角色 403、按绑定门店过滤、筛选与等待时长', async () => {
    await request(app.getHttpServer())
      .get('/api/ops/themes/reviews')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    const list = await request(app.getHttpServer())
      .get('/api/ops/themes/reviews')
      .query({ status: 'SUBMITTED', shopId: '1', riskLevel: 'MEDIUM', keyword: `B25主题${suffix}` })
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(200);
    expect(list.body.data.total).toBe(1);
    const item = list.body.data.list[0];
    expect(item.themeName).toBe(`B25主题${suffix}`);
    expect(item.riskLevel).toBe('MEDIUM');
    expect(item.waitingHours).toBeGreaterThanOrEqual(0);
    expect(item.submitNo).toBe(1);

    const empty = await request(app.getHttpServer())
      .get('/api/ops/themes/reviews')
      .query({ status: 'SUBMITTED', riskLevel: 'HIGH', keyword: `B25主题${suffix}` })
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(200);
    expect(empty.body.data.total).toBe(0);

    const shops = await request(app.getHttpServer())
      .get('/api/ops/shops')
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(200);
    expect(shops.body.data.list.map((shop: { shopId: string }) => shop.shopId)).toEqual(['1']);
  });

  it('跨店隔离：未绑定门店的审核记录不可见、详情 403', async () => {
    const shop = (await adminExecute(
      `INSERT INTO shop (name, city, address, phone) VALUES (?, '上海', '隔离验证地址', '021-00000000')`,
      [`B25隔离店${suffix}`],
    )) as { insertId?: number };
    const shopId = Number(shop.insertId ?? 0);
    createdShopIds.push(shopId);

    const theme = (await adminExecute(
      `INSERT INTO theme
         (shop_id, name, type, duration_min, min_players, max_players, description, review_status)
       VALUES (?, ?, 'SCRIPT', 90, 2, 6, '跨店隔离验证主题简介，长度满足二十字要求。', 'PENDING')`,
      [shopId, `B25他店主题${suffix}`],
    )) as { insertId?: number };
    const themeId = Number(theme.insertId ?? 0);
    const review = (await adminExecute(
      `INSERT INTO theme_review (theme_id, submit_no, snapshot, status, submitted_by)
       VALUES (?, 1, JSON_OBJECT('name', ?), 'SUBMITTED', 1)`,
      [themeId, `B25他店主题${suffix}`],
    )) as { insertId?: number };
    const reviewId = Number(review.insertId ?? 0);

    const list = await request(app.getHttpServer())
      .get('/api/ops/themes/reviews')
      .query({ status: 'SUBMITTED', keyword: `B25他店主题${suffix}` })
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(200);
    expect(list.body.data.total).toBe(0);

    await request(app.getHttpServer())
      .get(`/api/ops/themes/reviews/${reviewId}`)
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(403);

    await adminExecute('DELETE FROM theme_review WHERE id = ?', [reviewId]).catch(() => undefined);
    await adminExecute('DELETE FROM theme WHERE id = ?', [themeId]).catch(() => undefined);
  });

  it('审核详情：快照/当前值/AI 命中项，审核通过后玩家端可见', async () => {
    const reviewId = createdReviewIds[0];
    const detail = await request(app.getHttpServer())
      .get(`/api/ops/themes/reviews/${reviewId}`)
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(200);
    expect(detail.body.data.snapshot.name).toBe(`B25主题${suffix}`);
    expect(detail.body.data.current.name).toBe(`B25主题${suffix}`);
    expect(detail.body.data.diffFields).toEqual([]);
    expect(detail.body.data.ai.riskLevel).toBe('MEDIUM');
    expect(detail.body.data.ai.hits.length).toBeGreaterThan(0);
    expect(detail.body.data.canDecide).toBe(true);

    await request(app.getHttpServer())
      .post(`/api/ops/themes/reviews/${reviewId}/decide`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ decision: 'REJECT', rejectReason: '太短' })
      .expect(422);

    const approved = await request(app.getHttpServer())
      .post(`/api/ops/themes/reviews/${reviewId}/decide`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ decision: 'APPROVE', note: '资料齐全，通过' })
      .expect(201);
    expect(approved.body.data.reviewStatus).toBe('APPROVED');

    const theme = await db.queryOne<{
      reviewStatus: string;
      contentReviewStatus: string;
      publishedAt: string | null;
    }>(
      `SELECT review_status AS reviewStatus, content_review_status AS contentReviewStatus,
              published_at AS publishedAt
         FROM theme WHERE id = ?`,
      [createdThemeIds[0]],
    );
    expect(theme?.reviewStatus).toBe('APPROVED');
    expect(theme?.contentReviewStatus).toBe('PASSED');
    expect(theme?.publishedAt).toBeTruthy();

    const reviewer = await db.queryOne<{
      reviewerUserId: number | null;
      reviewerOpsUserId: number | null;
    }>(
      `SELECT reviewer_user_id AS reviewerUserId, reviewer_ops_user_id AS reviewerOpsUserId
         FROM theme_review WHERE id = ?`,
      [reviewId],
    );
    expect(reviewer?.reviewerUserId).toBeNull();
    expect(Number(reviewer?.reviewerOpsUserId)).toBe(platformUserId);

    const publicDetail = await request(app.getHttpServer())
      .get(`/api/public/themes/${createdThemeIds[0]}`)
      .expect(200);
    expect(publicDetail.body.data.name).toBe(`B25主题${suffix}`);

    await request(app.getHttpServer())
      .post(`/api/ops/themes/reviews/${reviewId}/decide`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ decision: 'APPROVE' })
      .expect(409);

    const audit = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log
        WHERE action = 'THEME_REVIEW_DECIDE' AND object_id = ?`,
      [createdThemeIds[0]],
    );
    expect(Number(audit?.total)).toBeGreaterThanOrEqual(1);
  });

  it('编辑已上架主题：生成复审记录且售卖不中断', async () => {
    const themeId = createdThemeIds[0];
    const updatedName = `B25主题${suffix}改`;
    const updated = await request(app.getHttpServer())
      .post(`/api/store/themes/${themeId}/update`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send(themePayload({ name: updatedName, priceSeat: 17800 }))
      .expect(201);
    expect(updated.body.data.reviewSubmitted).toBe(true);
    expect(updated.body.data.reviewStatus).toBe('APPROVED');
    expect(updated.body.data.contentReviewStatus).toBe('PENDING');

    const stillVisible = await request(app.getHttpServer())
      .get(`/api/public/themes/${themeId}`)
      .expect(200);
    expect(stillVisible.body.data.name).toBe(updatedName);

    const pending = await request(app.getHttpServer())
      .get('/api/ops/themes/reviews')
      .query({ status: 'SUBMITTED', keyword: updatedName })
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(200);
    expect(pending.body.data.total).toBe(1);
    const reReviewId = Number(pending.body.data.list[0].reviewId);
    createdReviewIds.push(reReviewId);

    const detail = await request(app.getHttpServer())
      .get(`/api/ops/themes/reviews/${reReviewId}`)
      .set('Authorization', `Bearer ${opsToken}`)
      .expect(200);
    expect(detail.body.data.diffFields).toEqual([]);
    expect(detail.body.data.snapshot.name).toBe(updatedName);

    // 应用账号无 DELETE：旧封面/图集必须软删，读取只看到新素材
    const assets = await db.query<{ assetType: string; deletedAt: string | null }>(
      `SELECT asset_type AS assetType, deleted_at AS deletedAt
         FROM theme_asset WHERE theme_id = ? ORDER BY id`,
      [themeId],
    );
    expect(assets.filter((item) => item.deletedAt === null)).toHaveLength(2);
    expect(assets.filter((item) => item.deletedAt !== null)).toHaveLength(2);

    await request(app.getHttpServer())
      .post(`/api/ops/themes/reviews/${reReviewId}/decide`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ decision: 'APPROVE' })
      .expect(201);
  });

  it('放行下线：原因校验、玩家端立即不可见、审核记录变 TAKEN_DOWN', async () => {
    const themeId = createdThemeIds[0];
    await request(app.getHttpServer())
      .post(`/api/ops/themes/${themeId}/take-down`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ reason: '短' })
      .expect(422);

    const down = await request(app.getHttpServer())
      .post(`/api/ops/themes/${themeId}/take-down`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ reason: '素材授权证明缺失，先行下线' })
      .expect(201);
    expect(down.body.data.reviewStatus).toBe('TAKEN_DOWN');
    expect(down.body.data.themeStatus).toBe('INACTIVE');
    expect(down.body.data.affectedSlotCount).toBeGreaterThanOrEqual(0);

    await request(app.getHttpServer())
      .get(`/api/public/themes/${themeId}`)
      .expect(404);

    const review = await db.queryOne<{ status: string }>(
      'SELECT status FROM theme_review WHERE theme_id = ? ORDER BY submit_no DESC LIMIT 1',
      [themeId],
    );
    expect(review?.status).toBe('TAKEN_DOWN');
  });

  it('场地表单：同店同名 409、状态仅 IDLE/MAINTENANCE、容量不足仅警告', async () => {
    const meta = await request(app.getHttpServer())
      .get('/api/store/rooms/meta')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(meta.body.data.themes.length).toBeGreaterThan(0);
    expect(meta.body.data.templates.length).toBeGreaterThan(0);

    const payload = {
      name: `B25场地${suffix}`,
      capacity: 6,
      bufferMin: 30,
      themeIds: [String(createdThemeIds[0])],
      status: 'IDLE',
      checklistTemplateId: String(meta.body.data.templates[0].id),
      note: 'e2e 场地',
    };
    const created = await request(app.getHttpServer())
      .post('/api/store/rooms')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${managerToken}`)
      .send(payload)
      .expect(201);
    const roomId = Number(created.body.data.roomId);
    createdRoomIds.push(roomId);

    await request(app.getHttpServer())
      .post('/api/store/rooms')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${managerToken}`)
      .send(payload)
      .expect(409);

    await request(app.getHttpServer())
      .post(`/api/store/rooms/${roomId}/update`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ...payload, status: 'OCCUPIED' })
      .expect(422);

    const updated = await request(app.getHttpServer())
      .post(`/api/store/rooms/${roomId}/update`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ ...payload, capacity: 2, status: 'MAINTENANCE' })
      .expect(201);
    expect(updated.body.data.warnings).toContain('容量小于主题最少人数，可能无法成局');

    const saved = await db.queryOne<{ status: string; capacity: number }>(
      'SELECT status, capacity FROM room WHERE id = ?',
      [roomId],
    );
    expect(saved?.status).toBe('MAINTENANCE');
    expect(Number(saved?.capacity)).toBe(2);

    // 场地主题关系同样是软删 + 复合主键 upsert，不应产生重复有效行
    const mapping = await db.queryOne<{ total: number; active: number }>(
      `SELECT COUNT(*) AS total, SUM(deleted_at IS NULL) AS active
         FROM room_theme WHERE room_id = ?`,
      [roomId],
    );
    expect(Number(mapping?.total)).toBe(1);
    expect(Number(mapping?.active)).toBe(1);
  });

  it('运营接口权限收敛：玩家与运营的分工边界', async () => {
    await request(app.getHttpServer())
      .get('/api/ops/themes/reviews')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/store/themes')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${opsToken}`)
      .send(themePayload({ name: `B25运营越权${suffix}` }))
      .expect(403);
  });
});
