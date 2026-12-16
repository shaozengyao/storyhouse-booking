import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { ErrorCode } from '../../common/enums/error-code.enum';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { assertShopAccess } from '../../common/access/shop-access';
import { diffMinutes, maskPhone, nowLocal, parseLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type { CreateShopDto, OnboardDecisionDto } from './dto/ops-onboard.dto';

interface ShopRow {
  shopId: number;
  tenantId: number;
  tenantName: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  status: string;
  opsStatus: string;
  onboardedAt: string | Date | null;
  suspendedReason: string | null;
  createdAt: string | Date;
  themeCount: number;
  pendingReviewCount: number;
  managerName: string | null;
  managerPhone: string | null;
}

const SHOP_SELECT = `SELECT s.id AS shopId, s.tenant_id AS tenantId, t.name AS tenantName,
  s.name, s.city, s.address, s.phone, s.status, s.ops_status AS opsStatus,
  s.onboarded_at AS onboardedAt, s.suspended_reason AS suspendedReason, s.created_at AS createdAt,
  (SELECT COUNT(*) FROM theme th WHERE th.shop_id = s.id) AS themeCount,
  (SELECT COUNT(*) FROM theme th WHERE th.shop_id = s.id AND th.review_status = 'PENDING')
    AS pendingReviewCount,
  (SELECT ua.nickname FROM shop_member sm JOIN user_account ua ON ua.id = sm.user_id
    WHERE sm.shop_id = s.id AND sm.role_code = 'SHOP_MANAGER' AND sm.status = 'ACTIVE'
    LIMIT 1) AS managerName,
  (SELECT ua.phone FROM shop_member sm JOIN user_account ua ON ua.id = sm.user_id
    WHERE sm.shop_id = s.id AND sm.role_code = 'SHOP_MANAGER' AND sm.status = 'ACTIVE'
    LIMIT 1) AS managerPhone
  FROM shop s
  JOIN tenant t ON t.id = s.tenant_id`;

/**
 * 门店目录 / 开户 / 复核（OPS-01、OPS-01b；brief §2、§3 第 4~7 条）。
 * - 平台账号跨租户全域，列表必须带 tenantId/tenantName；
 * - 开户 = 在指定租户下开门店 + 初始化店长账号，不新建租户（Q-B3-11）；
 * - 提交人/复核人不同账号：从 audit_log 读提交人，不新增列（brief §4.2）。
 */
@Injectable()
export class OpsTenantService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async listShops(
    user: AuthUser,
    query: {
      tenantId?: string;
      opsStatus?: string;
      status?: string;
      keyword?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20));
    const filters: string[] = [];
    const params: unknown[] = [];

    if (user.scope !== 'platform') {
      const ids = user.shopIds.map(Number).filter(Number.isFinite);
      if (!ids.length) {
        return { list: [], total: 0, page, pageSize };
      }
      filters.push(`s.id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    }

    if (query.tenantId?.trim()) {
      filters.push('s.tenant_id = ?');
      params.push(Number(query.tenantId));
    }
    if (query.opsStatus?.trim()) {
      const opsStatus = query.opsStatus.trim().toUpperCase();
      if (!['PENDING', 'ONBOARDING', 'READY', 'SUSPENDED'].includes(opsStatus)) {
        throw new UnprocessableEntityException({ code: 42200, message: '开通状态不合法' });
      }
      filters.push('s.ops_status = ?');
      params.push(opsStatus);
    }
    if (query.status?.trim()) {
      const status = query.status.trim().toUpperCase();
      if (!['ACTIVE', 'SUSPENDED'].includes(status)) {
        throw new UnprocessableEntityException({ code: 42200, message: '门店状态不合法' });
      }
      filters.push('s.status = ?');
      params.push(status);
    }
    if (query.keyword?.trim()) {
      const like = `%${query.keyword.trim()}%`;
      filters.push('(s.name LIKE ? OR s.city LIKE ? OR t.name LIKE ?)');
      params.push(like, like, like);
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = await this.db.query<ShopRow>(
      `${SHOP_SELECT} ${where} ORDER BY s.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const countRows = await this.db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM shop s JOIN tenant t ON t.id = s.tenant_id ${where}`,
      params,
    );

    const now = nowLocal();
    return {
      list: rows.map((row) => ({
        shopId: String(row.shopId),
        tenantId: String(row.tenantId),
        tenantName: row.tenantName,
        name: row.name,
        city: row.city,
        address: row.address,
        phone: row.phone,
        status: row.status,
        opsStatus: row.opsStatus,
        onboardedAt: toIso(row.onboardedAt),
        suspendedReason: row.suspendedReason,
        createdAt: toIso(row.createdAt),
        // 待开通/配置中门店展示等待时长，超 24h 前端标红（brief §2 OPS-01）
        waitingHours: Math.max(
          0,
          Math.round((diffMinutes(parseLocal(row.createdAt), now) / 60) * 10) / 10,
        ),
        themeCount: Number(row.themeCount ?? 0),
        pendingReviewCount: Number(row.pendingReviewCount ?? 0),
        managerName: row.managerName,
        managerPhoneMasked: maskPhone(row.managerPhone),
      })),
      total: Number(countRows[0]?.total ?? 0),
      page,
      pageSize,
    };
  }

  async createShop(user: AuthUser, dto: CreateShopDto, idempotencyKey?: string) {
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '缺少 Idempotency-Key，请刷新页面后重试',
      });
    }

    const tenantId = Number(dto.tenantId ?? 1);
    return this.idempotency.run(
      'POST:/api/ops/shops',
      key,
      {
        operatorId: String(user.opsUserId ?? user.userId),
        tenantId,
        name: dto.name.trim(),
        city: dto.city.trim(),
        address: dto.address.trim(),
        phone: dto.phone.trim(),
        businessOpenTime: dto.businessOpenTime ?? null,
        businessCloseTime: dto.businessCloseTime ?? null,
        managerPhone: dto.managerPhone,
        managerName: dto.managerName.trim(),
      },
      () => this.insertShop(user, dto, tenantId),
      undefined,
      { resourceType: 'shop' },
    );
  }

  private async insertShop(user: AuthUser, dto: CreateShopDto, tenantId: number) {
    const tenant = await this.db.queryOne<{ id: number; status: string }>(
      'SELECT id, status FROM tenant WHERE id = ? LIMIT 1',
      [tenantId],
    );
    if (!tenant) {
      throw new UnprocessableEntityException({ code: 42200, message: '租户不存在' });
    }
    if (tenant.status !== 'ACTIVE') {
      throw new UnprocessableEntityException({ code: 42200, message: '租户已停用，不能新开门店' });
    }

    const name = dto.name.trim();
    const city = dto.city.trim();
    const duplicated = await this.db.queryOne<{ id: number }>(
      'SELECT id FROM shop WHERE tenant_id = ? AND city = ? AND name = ? LIMIT 1',
      [tenantId, city, name],
    );
    if (duplicated) {
      throw new ConflictException({ code: 40900, message: '该城市已有同名门店，请换名或到门店列表查看' });
    }

    const managerName = dto.managerName.trim();
    const result = await this.db.transaction(async (runner) => {
      const existing = (await runner.query(
        'SELECT id, account_type AS accountType, status FROM user_account WHERE phone = ? LIMIT 1',
        [dto.managerPhone],
      )) as Array<{ id: number; accountType: string; status: string }>;
      if (existing[0] && existing[0].accountType !== 'STAFF') {
        throw new ConflictException({
          code: 40900,
          message: '该手机号已注册为玩家账号，请换一个店长手机号',
        });
      }

      let managerUserId = Number(existing[0]?.id ?? 0);
      if (!managerUserId) {
        const inserted = (await runner.query(
          `INSERT INTO user_account (phone, nickname, account_type, status)
           VALUES (?, ?, 'STAFF', 'ACTIVE')`,
          [dto.managerPhone, managerName],
        )) as { insertId?: number };
        managerUserId = Number(inserted.insertId ?? 0);
      }

      const shopInsert = (await runner.query(
        `INSERT INTO shop
           (tenant_id, name, city, address, phone, business_open_time, business_close_time,
            status, ops_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 'PENDING')`,
        [
          tenantId,
          name,
          city,
          dto.address.trim(),
          dto.phone.trim(),
          normalizeTime(dto.businessOpenTime, '10:00:00'),
          normalizeTime(dto.businessCloseTime, '22:00:00'),
        ],
      )) as { insertId?: number };
      const shopId = Number(shopInsert.insertId ?? 0);

      await runner.query('INSERT IGNORE INTO shop_rule_config (shop_id) VALUES (?)', [shopId]);
      await runner.query(
        `INSERT IGNORE INTO shop_member (shop_id, user_id, role_code, status)
         VALUES (?, ?, 'SHOP_MANAGER', 'ACTIVE')`,
        [shopId, managerUserId],
      );

      return { shopId, managerUserId };
    });

    await this.audit.write({
      shopId: result.shopId,
      actor: user,
      action: 'OPS_SHOP_ONBOARD_CREATE',
      objectType: 'ops.shop',
      objectId: result.shopId,
      reason: '平台开户',
      after: {
        tenantId,
        shopId: result.shopId,
        name,
        city,
        opsStatus: 'PENDING',
        managerUserId: result.managerUserId,
        managerPhoneMasked: maskPhone(dto.managerPhone),
      },
    });

    return {
      shopId: String(result.shopId),
      tenantId: String(tenantId),
      name,
      opsStatus: 'PENDING',
      managerUserId: String(result.managerUserId),
      managerPhoneMasked: maskPhone(dto.managerPhone),
    };
  }

  /** 提交复核：PENDING → ONBOARDING；重复提交幂等返回当前状态 */
  async submitShop(user: AuthUser, shopId: string) {
    const id = Number(shopId);
    const result = await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        'SELECT id, ops_status AS opsStatus, tenant_id AS tenantId FROM shop WHERE id = ? FOR UPDATE',
        [id],
      )) as Array<{ id: number; opsStatus: string; tenantId: number }>;
      const shop = rows[0];
      if (!shop) {
        throw new NotFoundException({ code: 40400, message: '门店不存在' });
      }
      if (shop.opsStatus === 'ONBOARDING') {
        return { shopId: id, tenantId: shop.tenantId, opsStatus: 'ONBOARDING', duplicated: true };
      }
      if (shop.opsStatus !== 'PENDING') {
        throw new ConflictException({
          code: 40900,
          message: '该门店状态已变更，请刷新后重试',
        });
      }
      await runner.query("UPDATE shop SET ops_status = 'ONBOARDING' WHERE id = ?", [id]);
      return { shopId: id, tenantId: shop.tenantId, opsStatus: 'ONBOARDING', duplicated: false };
    });

    if (!result.duplicated) {
      await this.audit.write({
        shopId: result.shopId,
        actor: user,
        action: 'OPS_SHOP_ONBOARD_SUBMIT',
        objectType: 'ops.shop',
        objectId: result.shopId,
        after: { opsStatus: 'ONBOARDING' },
      });
    }

    return {
      shopId: String(result.shopId),
      opsStatus: result.opsStatus,
      duplicated: result.duplicated,
    };
  }

  /** 复核：ONBOARDING → READY / PENDING；提交人=复核人 42200 */
  async approveShop(
    user: AuthUser,
    shopId: string,
    dto: OnboardDecisionDto,
    idempotencyKey?: string,
  ) {
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '缺少 Idempotency-Key，请刷新页面后重试',
      });
    }
    const reason = dto.reason?.trim() ?? '';
    if (dto.decision === 'REJECT' && (reason.length < 5 || reason.length > 200)) {
      throw new UnprocessableEntityException({ code: 42200, message: '驳回原因需为 5-200 字' });
    }

    const id = Number(shopId);
    return this.idempotency.run(
      `POST:/api/ops/shops/${id}/approve`,
      key,
      {
        operatorId: String(user.opsUserId ?? user.userId),
        shopId: id,
        decision: dto.decision,
        reason: reason || null,
      },
      () => this.applyDecision(user, id, dto.decision, reason),
      undefined,
      { resourceType: 'shop' },
    );
  }

  private async applyDecision(
    user: AuthUser,
    shopId: number,
    decision: 'APPROVE' | 'REJECT',
    reason: string,
  ) {
    const opsUserId = Number(user.opsUserId ?? user.userId);
    const submitter = await this.db.queryOne<{ actorId: number }>(
      `SELECT actor_id AS actorId FROM audit_log
        WHERE action = 'OPS_SHOP_ONBOARD_SUBMIT' AND object_type = 'ops.shop' AND object_id = ?
        ORDER BY id DESC LIMIT 1`,
      [shopId],
    );
    if (decision === 'APPROVE' && Number(submitter?.actorId ?? 0) === opsUserId) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '提交人与复核人不能是同一平台账号，请换人复核',
      });
    }

    const reviewedAt = nowLocal();
    const result = await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        'SELECT id, tenant_id AS tenantId, ops_status AS opsStatus FROM shop WHERE id = ? FOR UPDATE',
        [shopId],
      )) as Array<{ id: number; tenantId: number; opsStatus: string }>;
      const shop = rows[0];
      if (!shop) {
        throw new NotFoundException({ code: 40400, message: '门店不存在' });
      }
      if (shop.opsStatus !== 'ONBOARDING') {
        throw new ConflictException({
          code: 40900,
          message: '该门店状态已变更，请刷新后重试',
        });
      }

      if (decision === 'APPROVE') {
        await runner.query(
          `UPDATE shop SET ops_status = 'READY', onboarded_at = COALESCE(onboarded_at, ?)
            WHERE id = ?`,
          [reviewedAt, shopId],
        );
      } else {
        await runner.query("UPDATE shop SET ops_status = 'PENDING' WHERE id = ?", [shopId]);
      }

      return { tenantId: shop.tenantId, before: shop.opsStatus, after: decision === 'APPROVE' ? 'READY' : 'PENDING' };
    });

    await this.audit.write({
      shopId,
      actor: user,
      action: 'OPS_SHOP_ONBOARD_APPROVE',
      objectType: 'ops.shop',
      objectId: shopId,
      reason: reason || null,
      before: { opsStatus: result.before },
      after: { opsStatus: result.after, decision, reviewerOpsUserId: opsUserId },
    });

    return {
      shopId: String(shopId),
      tenantId: String(result.tenantId),
      decision,
      opsStatus: result.after,
      reviewedAt: toIso(reviewedAt),
    };
  }

  /** 单店详情：复核页与转工单共用，平台可跨租户只读 */
  async getShop(user: AuthUser, shopId: string) {
    const id = Number(shopId);
    assertShopAccess(user, id);
    const row = await this.db.queryOne<ShopRow>(`${SHOP_SELECT} WHERE s.id = ?`, [id]);
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '门店不存在' });
    }
    const submitter = await this.db.queryOne<{ actorId: number; actorName: string | null; createdAt: string | Date }>(
      `SELECT a.actor_id AS actorId, ou.name AS actorName, a.created_at AS createdAt
         FROM audit_log a LEFT JOIN ops_user ou ON ou.id = a.actor_id
        WHERE a.action = 'OPS_SHOP_ONBOARD_SUBMIT' AND a.object_type = 'ops.shop' AND a.object_id = ?
        ORDER BY a.id DESC LIMIT 1`,
      [id],
    );
    const reviewer = await this.db.queryOne<{ actorName: string | null; createdAt: string | Date }>(
      `SELECT ou.name AS actorName, a.created_at AS createdAt
         FROM audit_log a LEFT JOIN ops_user ou ON ou.id = a.actor_id
        WHERE a.action = 'OPS_SHOP_ONBOARD_APPROVE' AND a.object_type = 'ops.shop' AND a.object_id = ?
        ORDER BY a.id DESC LIMIT 1`,
      [id],
    );

    return {
      shopId: String(row.shopId),
      tenantId: String(row.tenantId),
      tenantName: row.tenantName,
      name: row.name,
      city: row.city,
      address: row.address,
      phone: row.phone,
      status: row.status,
      opsStatus: row.opsStatus,
      onboardedAt: toIso(row.onboardedAt),
      suspendedReason: row.suspendedReason,
      createdAt: toIso(row.createdAt),
      managerName: row.managerName,
      managerPhoneMasked: maskPhone(row.managerPhone),
      submitterName: submitter?.actorName ?? null,
      submittedAt: toIso(submitter?.createdAt ?? null),
      reviewerName: reviewer?.actorName ?? null,
      reviewedAt: toIso(reviewer?.createdAt ?? null),
    };
  }
}

/** 'HH:mm' → 'HH:mm:00'；缺省走门店默认营业时段 */
function normalizeTime(value: string | undefined, fallback: string): string {
  if (!value) {
    return fallback;
  }
  return value.length === 5 ? `${value}:00` : value;
}
