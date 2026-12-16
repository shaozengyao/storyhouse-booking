import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { hash } from 'bcryptjs';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { maskPhone, nowLocal, parseLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type {
  CreateAccountDto,
  CreateBannerDto,
  DisableAccountDto,
  TemplateVersionDto,
} from './dto/ops-config.dto';

interface TemplateRow {
  id: number;
  code: string;
  sceneCode: string;
  sceneName: string | null;
  audience: string;
  channel: string;
  title: string;
  content: string;
  smsContent: string | null;
  variables: unknown;
  status: string;
  version: number;
  reviewedAt: string | Date | null;
  updatedAt: string | Date;
}

/** 消息模板 / 运营位 / 平台账号 / 审计查询（OPS-05、OPS-06、OPS-07，brief §3 第 20~29 条） */
@Injectable()
export class OpsConfigService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
  ) {}

  // ---------------------------------------------------------------------------
  // OPS-05 通知模板
  // ---------------------------------------------------------------------------

  async listTemplates(query: {
    sceneCode?: string;
    channel?: string;
    audience?: string;
    status?: string;
    page?: string;
    pageSize?: string;
  }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20));
    const filters: string[] = [];
    const params: unknown[] = [];

    if (query.sceneCode?.trim()) {
      filters.push('nt.scene_code = ?');
      params.push(query.sceneCode.trim().toUpperCase());
    }
    if (query.channel?.trim()) {
      filters.push('nt.channel = ?');
      params.push(query.channel.trim().toUpperCase());
    }
    if (query.audience?.trim()) {
      filters.push('nt.audience = ?');
      params.push(query.audience.trim().toUpperCase());
    }
    if (query.status?.trim() && query.status.trim().toUpperCase() !== 'ALL') {
      filters.push('nt.status = ?');
      params.push(query.status.trim().toUpperCase());
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = await this.db.query<TemplateRow>(
      `SELECT nt.id, nt.code, nt.scene_code AS sceneCode, d.item_label AS sceneName,
              nt.audience, nt.channel, nt.title, nt.content, nt.sms_content AS smsContent,
              nt.variables, nt.status, nt.version, nt.reviewed_at AS reviewedAt,
              nt.updated_at AS updatedAt
         FROM notification_template nt
         LEFT JOIN dict_item d
           ON d.dict_code = 'notify_scene' AND d.item_value = nt.scene_code
        ${where}
        ORDER BY nt.scene_code, nt.channel
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const countRows = await this.db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM notification_template nt ${where}`,
      params,
    );

    return {
      list: rows.map((row) => ({
        code: row.code,
        sceneCode: row.sceneCode,
        sceneName: row.sceneName,
        audience: row.audience,
        channel: row.channel,
        title: row.title,
        content: row.content,
        smsContent: row.smsContent,
        variables: parseJsonArray(row.variables),
        status: row.status,
        version: Number(row.version),
        reviewedAt: toIso(row.reviewedAt),
        updatedAt: toIso(row.updatedAt),
      })),
      total: Number(countRows[0]?.total ?? 0),
      page,
      pageSize,
    };
  }

  /** 编辑即新版本：版本 +1 并回到待审，未过审不得置 ACTIVE */
  async createTemplateVersion(user: AuthUser, code: string, dto: TemplateVersionDto) {
    const row = await this.db.queryOne<{
      id: number;
      channel: string;
      title: string;
      content: string;
      smsContent: string | null;
      version: number;
      status: string;
    }>(
      `SELECT id, channel, title, content, sms_content AS smsContent, version, status
         FROM notification_template WHERE code = ? LIMIT 1`,
      [code],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '模板不存在' });
    }

    const smsContent = dto.smsContent?.trim() || row.smsContent;
    if (row.channel === 'SMS' && !smsContent) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: 'SMS 渠道必须填写短信兜底文案',
      });
    }

    const nextVersion = Number(row.version) + 1;
    await this.db.execute(
      `UPDATE notification_template
          SET title = ?, content = ?, sms_content = ?, variables = ?, status = 'PENDING_REVIEW',
              version = ?, reviewed_at = NULL, updated_by = ?
        WHERE code = ?`,
      [
        dto.title.trim(),
        dto.content.trim(),
        smsContent ?? null,
        dto.variables?.length ? JSON.stringify(dto.variables) : null,
        nextVersion,
        Number(user.opsUserId ?? user.userId) || null,
        code,
      ],
    );

    await this.audit.write({
      actor: user,
      action: 'OPS_TEMPLATE_VERSION_CREATE',
      objectType: 'ops.template',
      objectId: row.id,
      after: {
        code,
        fromVersion: Number(row.version),
        toVersion: nextVersion,
        status: 'PENDING_REVIEW',
        title: dto.title.trim(),
      },
    });

    return {
      code,
      version: nextVersion,
      status: 'PENDING_REVIEW',
      title: dto.title.trim(),
    };
  }

  async publishTemplate(user: AuthUser, code: string, version: number) {
    const row = await this.db.queryOne<{
      id: number;
      version: number;
      status: string;
      channel: string;
      smsContent: string | null;
    }>(
      `SELECT id, version, status, channel, sms_content AS smsContent
         FROM notification_template WHERE code = ? LIMIT 1`,
      [code],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '模板不存在' });
    }
    if (Number(row.version) !== Number(version)) {
      throw new ConflictException({
        code: 40900,
        message: '模板版本已变更，请刷新后重新发布',
      });
    }
    if (row.status !== 'PENDING_REVIEW') {
      throw new ConflictException({
        code: 40900,
        message: '当前状态不能发布：仅待审版本可发布为启用',
      });
    }
    if (row.channel === 'SMS' && !row.smsContent) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: 'SMS 渠道缺少短信兜底文案，不能发布',
      });
    }

    const reviewedAt = nowLocal();
    await this.db.execute(
      `UPDATE notification_template
          SET status = 'ACTIVE', reviewed_at = ?, updated_by = ?
        WHERE code = ? AND version = ?`,
      [reviewedAt, Number(user.opsUserId ?? user.userId) || null, code, Number(version)],
    );

    await this.audit.write({
      actor: user,
      action: 'OPS_TEMPLATE_PUBLISH',
      objectType: 'ops.template',
      objectId: row.id,
      before: { status: row.status, version: Number(row.version) },
      after: { status: 'ACTIVE', version: Number(row.version), reviewedAt },
    });

    return { code, version: Number(version), status: 'ACTIVE', reviewedAt: toIso(reviewedAt) };
  }

  // ---------------------------------------------------------------------------
  // OPS-06 运营位
  // ---------------------------------------------------------------------------

  async listBanners(query: {
    scopeType?: string;
    position?: string;
    status?: string;
    page?: string;
    pageSize?: string;
  }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20));
    const now = nowLocal();

    // 过期自动下线：不依赖人工任务，列表读取前先收口（AC-B31-10）
    await this.db.execute(
      `UPDATE promo_banner SET status = 'OFFLINE'
        WHERE status = 'PUBLISHED' AND end_at < ?`,
      [now],
    );

    const filters: string[] = [];
    const params: unknown[] = [];
    if (query.scopeType?.trim()) {
      filters.push('b.scope_type = ?');
      params.push(query.scopeType.trim().toUpperCase());
    }
    if (query.position?.trim()) {
      filters.push('b.position = ?');
      params.push(query.position.trim().toUpperCase());
    }
    if (query.status?.trim() && query.status.trim().toUpperCase() !== 'ALL') {
      filters.push('b.status = ?');
      params.push(query.status.trim().toUpperCase());
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = await this.db.query<{
      id: number;
      scopeType: string;
      tenantId: number | null;
      tenantName: string | null;
      shopId: number | null;
      shopName: string | null;
      position: string;
      title: string;
      imageUrl: string;
      linkType: string;
      linkValue: string | null;
      startAt: string | Date;
      endAt: string | Date;
      sortNo: number;
      status: string;
      createdAt: string | Date;
    }>(
      `SELECT b.id, b.scope_type AS scopeType, b.tenant_id AS tenantId, tn.name AS tenantName,
              b.shop_id AS shopId, s.name AS shopName, b.position, b.title, b.image_url AS imageUrl,
              b.link_type AS linkType, b.link_value AS linkValue, b.start_at AS startAt,
              b.end_at AS endAt, b.sort_no AS sortNo, b.status, b.created_at AS createdAt
         FROM promo_banner b
         LEFT JOIN tenant tn ON tn.id = b.tenant_id
         LEFT JOIN shop s ON s.id = b.shop_id
        ${where}
        ORDER BY b.status = 'PUBLISHED' DESC, b.sort_no, b.start_at DESC
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const countRows = await this.db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM promo_banner b ${where}`,
      params,
    );

    return {
      list: rows.map((row) => ({
        id: String(row.id),
        scopeType: row.scopeType,
        tenantId: row.tenantId ? String(row.tenantId) : null,
        tenantName: row.tenantName,
        shopId: row.shopId ? String(row.shopId) : null,
        shopName: row.shopName,
        position: row.position,
        title: row.title,
        imageUrl: row.imageUrl,
        linkType: row.linkType,
        linkValue: row.linkValue,
        startAt: toIso(row.startAt),
        endAt: toIso(row.endAt),
        sortNo: Number(row.sortNo ?? 0),
        status: row.status,
        expired: String(toIso(row.endAt) ?? '') < String(toIso(now)),
        createdAt: toIso(row.createdAt),
      })),
      total: Number(countRows[0]?.total ?? 0),
      page,
      pageSize,
    };
  }

  async createBanner(user: AuthUser, dto: CreateBannerDto, idempotencyKey?: string) {
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '缺少 Idempotency-Key，请刷新页面后重试',
      });
    }
    return this.idempotency.run(
      'POST:/api/ops/banners',
      key,
      { operatorId: String(user.opsUserId ?? user.userId), ...dto },
      () => this.insertBanner(user, dto),
      undefined,
      { resourceType: 'promo_banner' },
    );
  }

  private async insertBanner(user: AuthUser, dto: CreateBannerDto) {
    const startAt = parseLocal(dto.startAt);
    const endAt = parseLocal(dto.endAt);
    if (endAt <= startAt) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '失效时间必须晚于生效时间',
      });
    }

    const scope = validateBannerScope(dto);
    if (scope.tenantId) {
      const tenant = await this.db.queryOne<{ id: number }>('SELECT id FROM tenant WHERE id = ?', [
        scope.tenantId,
      ]);
      if (!tenant) {
        throw new UnprocessableEntityException({ code: 42200, message: '租户不存在' });
      }
    }
    if (scope.shopId) {
      const shop = await this.db.queryOne<{ id: number }>('SELECT id FROM shop WHERE id = ?', [
        scope.shopId,
      ]);
      if (!shop) {
        throw new UnprocessableEntityException({ code: 42200, message: '门店不存在' });
      }
    }

    const inserted = await this.db.execute(
      `INSERT INTO promo_banner
         (scope_type, tenant_id, shop_id, position, title, image_url, link_type, link_value,
          start_at, end_at, sort_no, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?)`,
      [
        dto.scopeType,
        scope.tenantId,
        scope.shopId,
        dto.position,
        dto.title.trim(),
        dto.imageUrl.trim(),
        dto.linkType,
        dto.linkType === 'NONE' ? null : dto.linkValue?.trim() || null,
        startAt,
        endAt,
        dto.sortNo ?? 0,
        Number(user.opsUserId ?? user.userId) || null,
      ],
    );

    await this.audit.write({
      actor: user,
      action: 'OPS_BANNER_CREATE',
      objectType: 'ops.banner',
      objectId: inserted.insertId,
      after: {
        scopeType: dto.scopeType,
        tenantId: scope.tenantId,
        shopId: scope.shopId,
        position: dto.position,
        title: dto.title.trim(),
        status: 'DRAFT',
        startAt,
        endAt,
      },
    });

    return {
      id: String(inserted.insertId),
      status: 'DRAFT',
      title: dto.title.trim(),
      startAt: toIso(startAt),
      endAt: toIso(endAt),
    };
  }

  /** 发布：DRAFT → PUBLISHED；已发布 40900；过期/缺素材 42200 */
  async publishBanner(user: AuthUser, id: string) {
    const bannerId = Number(id);
    const now = nowLocal();
    const row = await this.db.queryOne<{
      id: number;
      status: string;
      title: string;
      imageUrl: string;
      startAt: string | Date;
      endAt: string | Date;
    }>(
      `SELECT id, status, title, image_url AS imageUrl, start_at AS startAt, end_at AS endAt
         FROM promo_banner WHERE id = ? LIMIT 1`,
      [bannerId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '运营位不存在' });
    }
    if (row.status === 'PUBLISHED') {
      throw new ConflictException({ code: 40900, message: '运营位已发布，无需重复发布' });
    }
    if (!row.imageUrl?.trim()) {
      throw new UnprocessableEntityException({ code: 42200, message: '缺少素材，不能发布' });
    }
    if (String(toIso(row.endAt) ?? '') <= String(toIso(now))) {
      throw new UnprocessableEntityException({ code: 42200, message: '运营位已过期，请调整生效期' });
    }

    await this.db.execute("UPDATE promo_banner SET status = 'PUBLISHED' WHERE id = ? AND status <> 'PUBLISHED'", [
      bannerId,
    ]);

    await this.audit.write({
      actor: user,
      action: 'OPS_BANNER_PUBLISH',
      objectType: 'ops.banner',
      objectId: bannerId,
      before: { status: row.status },
      after: { status: 'PUBLISHED', title: row.title },
    });

    return { id: String(bannerId), status: 'PUBLISHED', publishedAt: toIso(now) };
  }

  // ---------------------------------------------------------------------------
  // OPS-07 平台账号
  // ---------------------------------------------------------------------------

  async listAccounts(query: { role?: string; status?: string; page?: string; pageSize?: string }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20));
    const filters: string[] = [];
    const params: unknown[] = [];

    if (query.role?.trim()) {
      filters.push('u.role_code = ?');
      params.push(query.role.trim().toUpperCase());
    }
    if (query.status?.trim()) {
      filters.push('u.status = ?');
      params.push(query.status.trim().toUpperCase());
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = await this.db.query<{
      id: number;
      name: string;
      phone: string;
      roleCode: string;
      roleName: string | null;
      status: string;
      lastLoginAt: string | Date | null;
      createdAt: string | Date;
    }>(
      `SELECT u.id, u.name, u.phone, u.role_code AS roleCode, r.name AS roleName, u.status,
              u.last_login_at AS lastLoginAt, u.created_at AS createdAt
         FROM ops_user u
         LEFT JOIN ops_role r ON r.code = u.role_code
        ${where}
        ORDER BY u.id
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const countRows = await this.db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM ops_user u ${where}`,
      params,
    );

    return {
      list: rows.map((row) => ({
        opsUserId: String(row.id),
        name: row.name,
        phoneMasked: maskPhone(row.phone),
        roleCode: row.roleCode,
        roleName: row.roleName,
        status: row.status,
        lastLoginAt: toIso(row.lastLoginAt),
        createdAt: toIso(row.createdAt),
      })),
      total: Number(countRows[0]?.total ?? 0),
      page,
      pageSize,
    };
  }

  /** 新建平台账号：手机号唯一；初始口令一次性返回，需本人首登后修改 */
  async createAccount(user: AuthUser, dto: CreateAccountDto) {
    const role = await this.db.queryOne<{ code: string; status: string }>(
      'SELECT code, status FROM ops_role WHERE code = ? LIMIT 1',
      [dto.roleCode],
    );
    if (!role || role.status !== 'ACTIVE') {
      throw new UnprocessableEntityException({ code: 42200, message: '平台角色不存在或已停用' });
    }
    const existing = await this.db.queryOne<{ id: number }>(
      'SELECT id FROM ops_user WHERE phone = ? LIMIT 1',
      [dto.phone],
    );
    if (existing) {
      throw new ConflictException({ code: 40900, message: '该手机号已存在平台账号' });
    }

    const initialPassword = randomBytes(9).toString('base64url').slice(0, 12);
    const passwordHash = await hash(initialPassword, 10);
    const inserted = await this.db.execute(
      `INSERT INTO ops_user (phone, name, password_hash, role_code, status, password_changed_at)
       VALUES (?, ?, ?, ?, 'ACTIVE', ?)`,
      [dto.phone, dto.name.trim(), passwordHash, dto.roleCode, nowLocal()],
    );

    await this.audit.write({
      actor: user,
      action: 'OPS_ACCOUNT_CREATE',
      objectType: 'ops.account',
      objectId: inserted.insertId,
      after: {
        name: dto.name.trim(),
        phone_masked: maskPhone(dto.phone),
        roleCode: dto.roleCode,
        status: 'ACTIVE',
      },
    });

    return {
      opsUserId: String(inserted.insertId),
      name: dto.name.trim(),
      phoneMasked: maskPhone(dto.phone),
      roleCode: dto.roleCode,
      status: 'ACTIVE',
      // 一次性返回，不落日志；由创建人线下转交本人
      initialPassword,
    };
  }

  async disableAccount(user: AuthUser, id: string, dto: DisableAccountDto) {
    const opsUserId = Number(id);
    if (opsUserId === Number(user.opsUserId ?? user.userId)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '不能停用当前登录账号',
      });
    }
    const row = await this.db.queryOne<{ id: number; name: string; status: string; roleCode: string }>(
      'SELECT id, name, status, role_code AS roleCode FROM ops_user WHERE id = ? LIMIT 1',
      [opsUserId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '平台账号不存在' });
    }
    if (row.status === 'DISABLED') {
      throw new ConflictException({ code: 40900, message: '账号已停用' });
    }

    const reason = dto.reason.trim();
    await this.db.execute("UPDATE ops_user SET status = 'DISABLED' WHERE id = ?", [opsUserId]);

    await this.audit.write({
      actor: user,
      action: 'OPS_ACCOUNT_DISABLE',
      objectType: 'ops.account',
      objectId: opsUserId,
      reason,
      before: { status: row.status },
      after: { status: 'DISABLED', roleCode: row.roleCode },
    });

    return { opsUserId: String(opsUserId), status: 'DISABLED', reason };
  }

  // ---------------------------------------------------------------------------
  // 审计查询（B3-2 前置，brief §3 第 29 条）
  // ---------------------------------------------------------------------------

  async listAuditLogs(query: {
    objectType?: string;
    objectId?: string;
    actorId?: string;
    action?: string;
    from?: string;
    to?: string;
    page?: string;
    pageSize?: string;
  }) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20));
    const filters: string[] = [];
    const params: unknown[] = [];

    if (query.objectType?.trim()) {
      filters.push('a.object_type = ?');
      params.push(query.objectType.trim());
    }
    if (query.objectId?.trim()) {
      filters.push('a.object_id = ?');
      params.push(Number(query.objectId));
    }
    if (query.actorId?.trim()) {
      filters.push('a.actor_id = ?');
      params.push(Number(query.actorId));
    }
    if (query.action?.trim()) {
      filters.push('a.action = ?');
      params.push(query.action.trim());
    }
    if (query.from) {
      filters.push('a.created_at >= ?');
      params.push(parseLocal(query.from));
    }
    if (query.to) {
      filters.push('a.created_at <= ?');
      params.push(parseLocal(`${query.to.slice(0, 10)} 23:59:59`));
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = await this.db.query<{
      id: number;
      shopId: number | null;
      actorId: number | null;
      actorRole: string | null;
      action: string;
      objectType: string;
      objectId: number;
      reason: string | null;
      beforeData: unknown;
      afterData: unknown;
      appSource: string | null;
      ip: string | null;
      createdAt: string | Date;
    }>(
      `SELECT a.id, a.shop_id AS shopId, a.actor_id AS actorId, a.actor_role AS actorRole,
              a.action, a.object_type AS objectType, a.object_id AS objectId, a.reason,
              a.before_data AS beforeData, a.after_data AS afterData, a.app_source AS appSource,
              a.ip, a.created_at AS createdAt
         FROM audit_log a
        ${where}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const countRows = await this.db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log a ${where}`,
      params,
    );

    return {
      list: rows.map((row) => ({
        id: String(row.id),
        shopId: row.shopId ? String(row.shopId) : null,
        actorId: row.actorId ? String(row.actorId) : null,
        actorRole: row.actorRole,
        action: row.action,
        objectType: row.objectType,
        objectId: String(row.objectId),
        reason: row.reason,
        before: parseJsonObject(row.beforeData),
        after: parseJsonObject(row.afterData),
        appSource: row.appSource,
        ip: row.ip,
        createdAt: toIso(row.createdAt),
      })),
      total: Number(countRows[0]?.total ?? 0),
      page,
      pageSize,
    };
  }
}

/** 作用域校验：PLATFORM 不带租户/门店；TENANT 必须带租户；SHOP 必须带门店（库 CHECK 同口径） */
function validateBannerScope(dto: CreateBannerDto): {
  tenantId: number | null;
  shopId: number | null;
} {
  if (dto.scopeType === 'PLATFORM') {
    if (dto.tenantId || dto.shopId) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '平台级运营位不能指定租户或门店',
      });
    }
    return { tenantId: null, shopId: null };
  }
  if (dto.scopeType === 'TENANT') {
    if (!dto.tenantId || dto.shopId) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '租户级运营位必须且只能指定租户',
      });
    }
    return { tenantId: Number(dto.tenantId), shopId: null };
  }
  if (!dto.shopId) {
    throw new UnprocessableEntityException({ code: 42200, message: '门店级运营位必须指定门店' });
  }
  return { tenantId: dto.tenantId ? Number(dto.tenantId) : null, shopId: Number(dto.shopId) };
}

function parseJsonArray(value: unknown): string[] {
  const parsed = parseJsonObject(value);
  return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
}

function parseJsonObject(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}
