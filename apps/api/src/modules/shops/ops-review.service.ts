import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { diffMinutes, nowLocal, parseLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type { ReviewDecisionDto, TakeDownDto } from './dto/review-decision.dto';
import {
  buildThemeSnapshot,
  diffThemeSnapshot,
  parseJson,
  summarizePrecheck,
  type ThemeSnapshot,
} from './theme-review.util';

const THEME_COLUMNS = `t.id, t.shop_id AS shopId, t.name, t.type, t.duration_min AS durationMin,
  t.buffer_min AS bufferMin, t.min_players AS minPlayers, t.max_players AS maxPlayers,
  t.age_min AS ageMin, t.horror_level AS horrorLevel, t.difficulty_level AS difficultyLevel,
  t.selling_points AS sellingPoints, t.price_package AS pricePackage, t.price_seat AS priceSeat,
  t.deposit_type AS depositType, t.deposit_value AS depositValue, t.description,
  t.age_notice AS ageNotice, t.filing_status AS filingStatus, t.filing_no AS filingNo,
  t.content_review_status AS contentReviewStatus, t.review_status AS reviewStatus,
  t.status AS themeStatus`;

interface ReviewRow {
  reviewId: number;
  themeId: number;
  shopId: number;
  shopName: string;
  themeName: string;
  submitNo: number;
  aiRequestId: number | null;
  aiRiskLevel: string;
  snapshot: unknown;
  status: string;
  reviewNote: string | null;
  rejectReason: string | null;
  submittedBy: number | null;
  submittedByName: string | null;
  submittedAt: string | Date;
  reviewedAt: string | Date | null;
  reviewerUserId: number | null;
  reviewerOpsUserId: number | null;
  reviewerName: string | null;
  themeStatus: string;
  themeReviewStatus: string;
  contentReviewStatus: string;
  snapshotCurrent: Record<string, unknown>;
}

const THEME_REVIEW_RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'UNKNOWN'];
const REVIEW_STATUSES = ['SUBMITTED', 'APPROVED', 'REJECTED', 'TAKEN_DOWN'];

@Injectable()
export class OpsReviewService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async listReviews(
    user: AuthUser,
    query: {
      status?: string;
      shopId?: string;
      riskLevel?: string;
      from?: string;
      to?: string;
      keyword?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20));
    const status = (query.status ?? 'SUBMITTED').trim().toUpperCase();
    const filters: string[] = [];
    const params: unknown[] = [];

    if (status && status !== 'ALL') {
      if (!REVIEW_STATUSES.includes(status)) {
        throw new UnprocessableEntityException({ code: 42200, message: '审核状态不合法' });
      }
      filters.push('tr.status = ?');
      params.push(status);
    }

    const shopScope = this.scopeShops(user, query.shopId);
    if (shopScope === 'NONE') {
      return { list: [], total: 0, page, pageSize };
    }
    if (Array.isArray(shopScope)) {
      filters.push(`t.shop_id IN (${shopScope.map(() => '?').join(',')})`);
      params.push(...shopScope);
    }

    if (query.riskLevel) {
      const riskLevel = query.riskLevel.trim().toUpperCase();
      if (!THEME_REVIEW_RISK_LEVELS.includes(riskLevel)) {
        throw new UnprocessableEntityException({ code: 42200, message: '风险等级不合法' });
      }
      filters.push('tr.ai_risk_level = ?');
      params.push(riskLevel);
    }
    if (query.from) {
      filters.push('tr.submitted_at >= ?');
      params.push(parseLocal(query.from));
    }
    if (query.to) {
      filters.push('tr.submitted_at <= ?');
      params.push(parseLocal(`${query.to.slice(0, 10)} 23:59:59`));
    }
    if (query.keyword?.trim()) {
      const like = `%${query.keyword.trim()}%`;
      filters.push('(t.name LIKE ? OR s.name LIKE ?)');
      params.push(like, like);
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const baseFrom = `FROM theme_review tr
      JOIN theme t ON t.id = tr.theme_id
      JOIN shop s ON s.id = t.shop_id
      LEFT JOIN user_account ua ON ua.id = tr.submitted_by`;

    const countRows = await this.db.query<{ total: number }>(
      `SELECT COUNT(*) AS total ${baseFrom} ${where}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);

    const rows = await this.db.query<ReviewRow>(
      `SELECT tr.id AS reviewId, tr.theme_id AS themeId, t.shop_id AS shopId,
              s.name AS shopName, t.name AS themeName, tr.submit_no AS submitNo,
              tr.ai_risk_level AS aiRiskLevel, tr.submitted_at AS submittedAt,
              tr.status, ua.nickname AS submittedByName
         ${baseFrom} ${where}
        ORDER BY tr.submitted_at ASC, tr.id ASC
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );

    const now = nowLocal();
    return {
      list: rows.map((row) => ({
        reviewId: String(row.reviewId),
        themeId: String(row.themeId),
        shopId: String(row.shopId),
        shopName: row.shopName,
        themeName: row.themeName,
        submitNo: Number(row.submitNo),
        riskLevel: row.aiRiskLevel ?? 'UNKNOWN',
        submittedAt: toIso(row.submittedAt),
        submittedBy: row.submittedByName,
        waitingHours: Math.max(
          0,
          Math.round((diffMinutes(parseLocal(row.submittedAt), now) / 60) * 10) / 10,
        ),
        status: row.status,
      })),
      total,
      page,
      pageSize,
    };
  }

  async getReview(user: AuthUser, reviewId: string) {
    const review = await this.db.queryOne<ReviewRow>(
      `SELECT tr.id AS reviewId, tr.theme_id AS themeId, t.shop_id AS shopId,
              s.name AS shopName, t.name AS themeName, tr.submit_no AS submitNo,
              tr.ai_request_id AS aiRequestId, tr.ai_risk_level AS aiRiskLevel,
              tr.snapshot, tr.status, tr.review_note AS reviewNote,
              tr.reject_reason AS rejectReason, tr.submitted_by AS submittedBy,
              ub.nickname AS submittedByName, tr.submitted_at AS submittedAt,
              tr.reviewed_at AS reviewedAt, tr.reviewer_user_id AS reviewerUserId,
              tr.reviewer_ops_user_id AS reviewerOpsUserId,
              COALESCE(ur.nickname, ou.name) AS reviewerName,
              t.status AS themeStatus, t.review_status AS themeReviewStatus,
              t.content_review_status AS contentReviewStatus,
              ${THEME_COLUMNS}
         FROM theme_review tr
         JOIN theme t ON t.id = tr.theme_id
         JOIN shop s ON s.id = t.shop_id
         LEFT JOIN user_account ub ON ub.id = tr.submitted_by
         LEFT JOIN user_account ur ON ur.id = tr.reviewer_user_id
         LEFT JOIN ops_user ou ON ou.id = tr.reviewer_ops_user_id
        WHERE tr.id = ?`,
      [Number(reviewId)],
    );
    if (!review) {
      throw new NotFoundException({ code: 40400, message: '审核记录不存在' });
    }
    assertShopAccess(user, review.shopId);

    const snapshot = parseJson<Partial<ThemeSnapshot> | null>(review.snapshot, null);
    const current = buildThemeSnapshot(review as unknown as Record<string, unknown>);
    const diffFields = diffThemeSnapshot(snapshot, current);

    let ai: {
      riskLevel: string;
      overall: string | null;
      checkedAt: string | null;
      requestId: string | null;
      hits: Array<{ type: string; level: string; snippet: string; suggestion: string }>;
    } | null = null;
    if (review.aiRequestId) {
      const asset = await this.db.queryOne<{
        resultJson: unknown;
        requestId: string | null;
        createdAt: string | Date;
      }>(
        `SELECT result_json AS resultJson, request_id AS requestId, created_at AS createdAt
           FROM ai_asset WHERE ai_request_id = ? ORDER BY id DESC LIMIT 1`,
        [Number(review.aiRequestId)],
      );
      const summary = summarizePrecheck(asset?.resultJson);
      ai = {
        riskLevel: summary.riskLevel === 'UNKNOWN' ? review.aiRiskLevel : summary.riskLevel,
        overall: summary.overall || null,
        checkedAt: summary.checkedAt ?? (asset ? toIso(asset.createdAt) : null),
        requestId: asset?.requestId ?? null,
        hits: summary.hits,
      };
    }

    return {
      reviewId: String(review.reviewId),
      status: review.status,
      submitNo: Number(review.submitNo),
      riskLevel: review.aiRiskLevel,
      submittedAt: toIso(review.submittedAt),
      submittedBy: review.submittedByName,
      submittedById: review.submittedBy ? String(review.submittedBy) : null,
      reviewedAt: toIso(review.reviewedAt),
      reviewerUserId: review.reviewerUserId ? String(review.reviewerUserId) : null,
      reviewerOpsUserId: review.reviewerOpsUserId ? String(review.reviewerOpsUserId) : null,
      reviewerName: review.reviewerName,
      reviewNote: review.reviewNote,
      rejectReason: review.rejectReason,
      shop: { id: String(review.shopId), name: review.shopName },
      theme: {
        id: String(review.themeId),
        name: review.themeName,
        status: review.themeStatus,
        reviewStatus: review.themeReviewStatus,
        contentReviewStatus: review.contentReviewStatus,
      },
      snapshot,
      current,
      diffFields,
      ai,
      canDecide: review.status === 'SUBMITTED',
    };
  }

  async decide(user: AuthUser, reviewId: string, dto: ReviewDecisionDto) {
    const review = await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        `SELECT tr.id, tr.status, tr.theme_id AS themeId, t.shop_id AS shopId,
                t.review_status AS themeReviewStatus
           FROM theme_review tr
           JOIN theme t ON t.id = tr.theme_id
          WHERE tr.id = ? FOR UPDATE`,
        [Number(reviewId)],
      )) as Array<{
        id: number;
        status: string;
        themeId: number;
        shopId: number;
        themeReviewStatus: string;
      }>;
      const row = rows[0];
      if (!row) {
        throw new NotFoundException({ code: 40400, message: '审核记录不存在' });
      }
      assertShopAccess(user, row.shopId);
      if (row.status !== 'SUBMITTED') {
        throw new ConflictException({ code: 40900, message: '这次提交已被处理，请刷新' });
      }

      const note = dto.note?.trim() || null;
      const rejectReason = dto.rejectReason?.trim() || null;
      if (dto.decision === 'REJECT') {
        if (!rejectReason || rejectReason.length < 5 || rejectReason.length > 200) {
          throw new UnprocessableEntityException({
            code: 42200,
            message: '驳回原因需为 5-200 字',
          });
        }
      }

      const approve = dto.decision === 'APPROVE';
      const reviewedAt = nowLocal();
      const [reviewerUserId, reviewerOpsUserId] = reviewerIds(user);
      await runner.query(
        `UPDATE theme_review
            SET status = ?, review_note = ?, reject_reason = ?,
                reviewer_user_id = ?, reviewer_ops_user_id = ?, reviewed_at = ?
          WHERE id = ? AND status = 'SUBMITTED'`,
        [
          approve ? 'APPROVED' : 'REJECTED',
          note,
          approve ? null : rejectReason,
          reviewerUserId,
          reviewerOpsUserId,
          reviewedAt,
          Number(reviewId),
        ],
      );

      if (approve) {
        await runner.query(
          `UPDATE theme
              SET review_status = 'APPROVED', content_review_status = 'PASSED',
                  reviewed_at = ?, published_at = COALESCE(published_at, ?)
            WHERE id = ?`,
          [reviewedAt, reviewedAt, row.themeId],
        );
      } else {
        await runner.query(
          `UPDATE theme
              SET review_status = 'REJECTED', content_review_status = 'REJECTED', reviewed_at = ?
            WHERE id = ?`,
          [reviewedAt, row.themeId],
        );
      }

      return {
        reviewId: Number(row.id),
        themeId: row.themeId,
        shopId: row.shopId,
        before: row.themeReviewStatus,
        after: approve ? 'APPROVED' : 'REJECTED',
        reviewedAt,
        note,
        rejectReason,
      };
    });

    await this.audit.write({
      shopId: review.shopId,
      actor: user,
      action: 'THEME_REVIEW_DECIDE',
      objectType: 'theme',
      objectId: review.themeId,
      reason: review.rejectReason ?? review.note,
      before: { reviewStatus: review.before },
      after: { reviewStatus: review.after, reviewId: review.reviewId },
    });

    return {
      reviewId: String(review.reviewId),
      reviewStatus: review.after,
      themeReviewStatus: review.after,
      decision: review.after === 'APPROVED' ? 'APPROVE' : 'REJECT',
      reviewedAt: toIso(review.reviewedAt),
    };
  }

  async takeDown(user: AuthUser, themeId: string, dto: TakeDownDto) {
    const reason = dto.reason.trim();
    if (reason.length < 5 || reason.length > 200) {
      throw new UnprocessableEntityException({ code: 42200, message: '下线原因需为 5-200 字' });
    }

    const result = await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        `SELECT id, shop_id AS shopId, review_status AS reviewStatus, status
           FROM theme WHERE id = ? FOR UPDATE`,
        [Number(themeId)],
      )) as Array<{ id: number; shopId: number; reviewStatus: string; status: string }>;
      const theme = rows[0];
      if (!theme) {
        throw new NotFoundException({ code: 40400, message: '主题不存在' });
      }
      assertShopAccess(user, theme.shopId);

      const reviewedAt = nowLocal();
      await runner.query(
        `UPDATE theme SET review_status = 'TAKEN_DOWN', status = 'INACTIVE', reviewed_at = ?
          WHERE id = ?`,
        [reviewedAt, Number(themeId)],
      );

      const latest = (await runner.query(
        `SELECT id FROM theme_review
          WHERE theme_id = ? AND status IN ('SUBMITTED','APPROVED')
          ORDER BY submit_no DESC LIMIT 1`,
        [Number(themeId)],
      )) as Array<{ id: number }>;
      if (latest[0]) {
        const [reviewerUserId, reviewerOpsUserId] = reviewerIds(user);
        await runner.query(
          `UPDATE theme_review
              SET status = 'TAKEN_DOWN', review_note = ?,
                  reviewer_user_id = ?, reviewer_ops_user_id = ?, reviewed_at = ?
            WHERE id = ?`,
          [reason, reviewerUserId, reviewerOpsUserId, reviewedAt, latest[0].id],
        );
      }

      const slotRows = (await runner.query(
        `SELECT COUNT(*) AS count FROM slot
          WHERE theme_id = ? AND start_at >= ? AND status NOT IN ('CANCELLED','DONE')`,
        [Number(themeId), nowLocal()],
      )) as Array<{ count: number }>;

      return {
        shopId: theme.shopId,
        before: theme.reviewStatus,
        reviewedAt,
        affectedSlotCount: Number(slotRows[0]?.count ?? 0),
      };
    });

    await this.audit.write({
      shopId: result.shopId,
      actor: user,
      action: 'THEME_TAKE_DOWN',
      objectType: 'theme',
      objectId: Number(themeId),
      reason,
      before: { reviewStatus: result.before },
      after: { reviewStatus: 'TAKEN_DOWN', status: 'INACTIVE' },
    });

    return {
      themeId: String(themeId),
      reviewStatus: 'TAKEN_DOWN',
      themeStatus: 'INACTIVE',
      affectedSlotCount: result.affectedSlotCount,
      reviewedAt: toIso(result.reviewedAt),
    };
  }

  async listShops(user: AuthUser) {
    if (user.scope === 'platform') {
      const rows = await this.db.query<{
        shopId: number;
        name: string;
        city: string;
        status: string;
        themeCount: number;
        pendingReviewCount: number;
        managerPhone: string | null;
      }>(
        `SELECT s.id AS shopId, s.name, s.city, s.status,
                (SELECT COUNT(*) FROM theme t WHERE t.shop_id = s.id) AS themeCount,
                (SELECT COUNT(*) FROM theme t WHERE t.shop_id = s.id AND t.review_status = 'PENDING')
                  AS pendingReviewCount,
                (SELECT ua.phone FROM shop_member sm
                   JOIN user_account ua ON ua.id = sm.user_id
                  WHERE sm.shop_id = s.id AND sm.role_code = 'SHOP_MANAGER'
                    AND sm.status = 'ACTIVE' LIMIT 1) AS managerPhone
           FROM shop s
          ORDER BY s.id`,
      );
      return {
        list: rows.map((row) => ({
          shopId: String(row.shopId),
          name: row.name,
          city: row.city,
          status: row.status,
          themeCount: Number(row.themeCount ?? 0),
          pendingReviewCount: Number(row.pendingReviewCount ?? 0),
          managerPhone: row.managerPhone,
        })),
        total: rows.length,
      };
    }

    const ids = user.shopIds.map(Number).filter(Number.isFinite);
    if (!ids.length) {
      return { list: [], total: 0 };
    }
    const rows = await this.db.query<{
      shopId: number;
      name: string;
      city: string;
      status: string;
      themeCount: number;
      pendingReviewCount: number;
      managerPhone: string | null;
    }>(
      `SELECT s.id AS shopId, s.name, s.city, s.status,
              (SELECT COUNT(*) FROM theme t WHERE t.shop_id = s.id) AS themeCount,
              (SELECT COUNT(*) FROM theme t WHERE t.shop_id = s.id AND t.review_status = 'PENDING')
                AS pendingReviewCount,
              (SELECT ua.phone FROM shop_member sm
                 JOIN user_account ua ON ua.id = sm.user_id
                WHERE sm.shop_id = s.id AND sm.role_code = 'SHOP_MANAGER'
                  AND sm.status = 'ACTIVE' LIMIT 1) AS managerPhone
         FROM shop s
        WHERE s.id IN (${ids.map(() => '?').join(',')})
        ORDER BY s.id`,
      ids,
    );
    return {
      list: rows.map((row) => ({
        shopId: String(row.shopId),
        name: row.name,
        city: row.city,
        status: row.status,
        themeCount: Number(row.themeCount ?? 0),
        pendingReviewCount: Number(row.pendingReviewCount ?? 0),
        managerPhone: row.managerPhone,
      })),
      total: rows.length,
    };
  }

  /** 运营可见门店 = 账号 shop_member 绑定门店；平台账号跨租户全域（传 null 表示不加门店过滤） */
  private scopeShops(user: AuthUser, shopId?: string): number[] | 'NONE' | null {
    if (shopId) {
      assertShopAccess(user, shopId);
      return [Number(shopId)];
    }
    if (user.scope === 'platform') {
      return null;
    }
    const ids = user.shopIds.map(Number).filter(Number.isFinite);
    return ids.length ? ids : 'NONE';
  }
}

/** 审核人落库：门店令牌写 user_account.id；平台令牌写 ops_user.id（两个列各有 FK） */
function reviewerIds(user: AuthUser): [number | null, number | null] {
  if (user.scope === 'platform') {
    return [null, Number(user.opsUserId ?? user.userId)];
  }
  return [Number(user.userId), null];
}
