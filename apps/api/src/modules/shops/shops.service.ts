import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type { UpdateShopConfigDto } from './dto/update-shop-config.dto';
import { ThemeEditorService } from './theme-editor.service';
import { buildThemeSnapshot } from './theme-review.util';

export interface ShopRule {
  depositRate: number;
  minDepositPerPerson: number;
  groupDeadlineMinutes: number;
  payTimeoutMinutes: number;
  rescheduleLimitMinutes: number;
  checkinEarlyMinutes: number;
  checkinLateMinutes: number;
  noShowMinutes: number;
  overtimeUnitMinutes: number;
  overtimeMaxMinutes: number;
  overtimeUnitPrice: number;
  defaultBufferMin: number;
  refundRetryLimit: number;
  /** B2-4 今日可约：服务端开关（shop_rule_config.daily_offer_enabled） */
  dailyOfferEnabled: boolean;
  /** 特价下限比例（相对原价），PS-30 最低价保护，默认 0.5 */
  promoMinPriceRatio: number;
  /** 同一用户同店每日营销通知上限，PRD 7.5=1 */
  notifyMarketingDailyLimit: number;
  /** B2-3 经营周报：1=每周一推送（门店可关闭，AC-S23） */
  weeklyReportEnabled: boolean;
  /** B2.6：基础换装是否含票价，默认 false（Q-10，页面不承诺含服装） */
  costumeIncluded: boolean;
}

const DEFAULT_RULE: ShopRule = {
  depositRate: 0.3,
  minDepositPerPerson: 5000,
  groupDeadlineMinutes: 120,
  payTimeoutMinutes: 15,
  rescheduleLimitMinutes: 240,
  checkinEarlyMinutes: 30,
  checkinLateMinutes: 30,
  noShowMinutes: 30,
  overtimeUnitMinutes: 30,
  overtimeMaxMinutes: 120,
  overtimeUnitPrice: 0,
  defaultBufferMin: 30,
  refundRetryLimit: 3,
  dailyOfferEnabled: false,
  promoMinPriceRatio: 0.5,
  notifyMarketingDailyLimit: 1,
  weeklyReportEnabled: true,
  costumeIncluded: false,
};

@Injectable()
export class ShopsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly themeEditor: ThemeEditorService,
  ) {}

  async listVisibleShops(user: AuthUser) {
    if (!user.shopIds.length) {
      return [];
    }
    const ids = user.shopIds.map((id) => Number(id)).filter((id) => Number.isFinite(id));
    if (!ids.length) {
      return [];
    }
    const rows = await this.db.query(
      `SELECT id, name, city, address, phone, timezone,
              business_open_time AS businessOpenTime, business_close_time AS businessCloseTime, status
         FROM shop WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`,
      ids,
    );
    return rows.map((row: Record<string, unknown>) => this.mapShop(row));
  }

  async getShop(user: AuthUser, shopId: string) {
    assertShopAccess(user, shopId);
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, name, city, address, phone, timezone,
              business_open_time AS businessOpenTime, business_close_time AS businessCloseTime, status
         FROM shop WHERE id = ?`,
      [Number(shopId)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '门店不存在' });
    }
    return this.mapShop(row);
  }

  async getRules(shopId: string | number): Promise<ShopRule> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT deposit_rate AS depositRate, min_deposit_per_person AS minDepositPerPerson,
              group_deadline_minutes AS groupDeadlineMinutes, pay_timeout_minutes AS payTimeoutMinutes,
              reschedule_limit_minutes AS rescheduleLimitMinutes, checkin_early_minutes AS checkinEarlyMinutes,
              checkin_late_minutes AS checkinLateMinutes, no_show_minutes AS noShowMinutes,
              overtime_unit_minutes AS overtimeUnitMinutes, overtime_max_minutes AS overtimeMaxMinutes,
              overtime_unit_price AS overtimeUnitPrice, default_buffer_min AS defaultBufferMin,
              refund_retry_limit AS refundRetryLimit, daily_offer_enabled AS dailyOfferEnabled,
              promo_min_price_ratio AS promoMinPriceRatio,
              notify_marketing_daily_limit AS notifyMarketingDailyLimit,
              weekly_report_enabled AS weeklyReportEnabled,
              costume_included AS costumeIncluded
         FROM shop_rule_config WHERE shop_id = ?`,
      [Number(shopId)],
    );
    if (!row) {
      return { ...DEFAULT_RULE };
    }
    return {
      ...DEFAULT_RULE,
      ...row,
      depositRate: Number(row.depositRate ?? DEFAULT_RULE.depositRate),
      dailyOfferEnabled: Number(row.dailyOfferEnabled ?? 0) === 1,
      promoMinPriceRatio: Number(row.promoMinPriceRatio ?? DEFAULT_RULE.promoMinPriceRatio),
      notifyMarketingDailyLimit: Number(
        row.notifyMarketingDailyLimit ?? DEFAULT_RULE.notifyMarketingDailyLimit,
      ),
      weeklyReportEnabled: Number(row.weeklyReportEnabled ?? 1) === 1,
      costumeIncluded: Number(row.costumeIncluded ?? 0) === 1,
    } as ShopRule;
  }

  async updateConfig(user: AuthUser, shopId: string, dto: UpdateShopConfigDto) {
    assertShopAccess(user, shopId);
    const mapping: Record<string, string> = {
      depositRateBp: 'deposit_rate',
      minDepositPerPerson: 'min_deposit_per_person',
      groupDeadlineMinutes: 'group_deadline_minutes',
      payTimeoutMinutes: 'pay_timeout_minutes',
      rescheduleLimitMinutes: 'reschedule_limit_minutes',
      checkinEarlyMinutes: 'checkin_early_minutes',
      checkinLateMinutes: 'checkin_late_minutes',
      overtimeUnitPrice: 'overtime_unit_price',
      defaultBufferMin: 'default_buffer_min',
      dailyOfferEnabled: 'daily_offer_enabled',
      promoMinPriceRatio: 'promo_min_price_ratio',
      notifyMarketingDailyLimit: 'notify_marketing_daily_limit',
      weeklyReportEnabled: 'weekly_report_enabled',
      costumeIncluded: 'costume_included',
    };

    const fields: string[] = [];
    const values: unknown[] = [];
    for (const [key, column] of Object.entries(mapping)) {
      const value = (dto as Record<string, unknown>)[key];
      if (value === undefined) {
        continue;
      }
      fields.push(`${column} = ?`);
      values.push(
        key === 'depositRateBp' || key === 'promoMinPriceRatioBp'
          ? Number(value) / 10000
          : Number(value),
      );
    }

    if (!fields.length) {
      return this.getConfig(user, shopId);
    }

    await this.db.execute(
      `UPDATE shop_rule_config SET ${fields.join(', ')} WHERE shop_id = ?`,
      [...values, Number(shopId)],
    );

    return this.getConfig(user, shopId);
  }

  async getConfig(user: AuthUser, shopId: string) {
    const shop = await this.getShop(user, shopId);
    const rules = await this.getRules(shopId);
    return {
      shop,
      rule: {
        ...rules,
        depositRateBp: Math.round(rules.depositRate * 10000),
        promoMinPriceRatioBp: Math.round(rules.promoMinPriceRatio * 10000),
      },
      updatedAt: nowLocal(),
    };
  }

  async listThemes(user: AuthUser, shopId: string, status?: string) {
    assertShopAccess(user, shopId);
    const params: unknown[] = [Number(shopId)];
    let statusSql = '';
    if (status) {
      statusSql = ' AND t.status = ?';
      params.push(status);
    }

    const themes = await this.db.query<Record<string, unknown>>(
      `SELECT t.id, t.shop_id AS shopId, t.name, t.type, t.duration_min AS durationMin,
              t.buffer_min AS bufferMin, t.min_players AS minPlayers, t.max_players AS maxPlayers,
              t.age_min AS ageMin, t.price_package AS pricePackage, t.price_seat AS priceSeat,
              t.deposit_type AS depositType, t.deposit_value AS depositValue,
              t.min_deposit_per_person AS minDepositPerPerson, t.description,
              t.age_notice AS ageNotice, t.filing_status AS filingStatus, t.filing_no AS filingNo,
              t.content_review_status AS contentReviewStatus, t.review_status AS reviewStatus,
              t.horror_level AS horrorLevel, t.difficulty_level AS difficultyLevel,
              t.selling_points AS sellingPoints, t.ai_enabled AS aiEnabled,
              t.published_at AS publishedAt, t.status
         FROM theme t WHERE t.shop_id = ?${statusSql} ORDER BY t.id`,
      params,
    );

    if (!themes.length) {
      return [];
    }

    const ids = themes.map((theme) => Number(theme.id));
    const placeholders = ids.map(() => '?').join(',');
    const tags = await this.db.query<{ themeId: number; tag: string }>(
      `SELECT theme_id AS themeId, tag FROM theme_tag WHERE theme_id IN (${placeholders})`,
      ids,
    );
    const roles = await this.db.query<{
      themeId: number;
      roleType: string;
      count: number;
      difficulty: string;
    }>(
      `SELECT theme_id AS themeId, role_type AS roleType, SUM(role_count) AS count, difficulty
         FROM theme_role_requirement WHERE theme_id IN (${placeholders})
        GROUP BY theme_id, role_type, difficulty ORDER BY theme_id, role_type`,
      ids,
    );
    const rooms = await this.db.query<{ themeId: number; roomId: number }>(
      `SELECT theme_id AS themeId, room_id AS roomId FROM room_theme
        WHERE deleted_at IS NULL AND theme_id IN (${placeholders})`,
      ids,
    );
    const covers = await this.db.query<{ themeId: number; url: string }>(
      `SELECT theme_id AS themeId, url FROM theme_asset
        WHERE asset_type = 'COVER' AND deleted_at IS NULL AND theme_id IN (${placeholders})`,
      ids,
    );

    return themes.map((theme) => ({
      ...theme,
      depositValue: Number(theme.depositValue ?? 0),
      tags: tags.filter((item) => Number(item.themeId) === Number(theme.id)).map((item) => item.tag),
      roles: roles
        .filter((item) => Number(item.themeId) === Number(theme.id))
        .map((item) => ({ roleType: item.roleType, count: Number(item.count), difficulty: item.difficulty })),
      roomIds: rooms
        .filter((item) => Number(item.themeId) === Number(theme.id))
        .map((item) => String(item.roomId)),
      coverUrl: covers.find((item) => Number(item.themeId) === Number(theme.id))?.url ?? null,
    }));
  }

  /**
   * 主题提交审核：门店把 DRAFT/REJECTED 写成 PENDING，并落最新 24h AI-08 预检。
   * 放行/下线由运营端 /ops/themes/reviews 完成，不再依赖受控 SQL 脚本。
   */
  async submitThemeReview(user: AuthUser, themeId: string) {
    const existing = await this.db.queryOne<{ id: number; shopId: number }>(
      'SELECT id, shop_id AS shopId FROM theme WHERE id = ?',
      [Number(themeId)],
    );
    if (!existing) {
      throw new NotFoundException({ code: 40400, message: '主题不存在' });
    }
    assertShopAccess(user, existing.shopId);

    const result = await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        `SELECT id, shop_id AS shopId, name, type, duration_min AS durationMin,
                buffer_min AS bufferMin, min_players AS minPlayers, max_players AS maxPlayers,
                age_min AS ageMin, horror_level AS horrorLevel, difficulty_level AS difficultyLevel,
                selling_points AS sellingPoints, price_package AS pricePackage,
                price_seat AS priceSeat, deposit_type AS depositType, deposit_value AS depositValue,
                description, age_notice AS ageNotice,
                filing_status AS filingStatus, filing_no AS filingNo,
                content_review_status AS contentReviewStatus, review_status AS reviewStatus
           FROM theme WHERE id = ? AND shop_id = ? FOR UPDATE`,
        [Number(themeId), existing.shopId],
      )) as Array<Record<string, unknown>>;
      const theme = rows[0];
      if (!theme) {
        throw new NotFoundException({ code: 40400, message: '主题不存在' });
      }
      if (!['DRAFT', 'REJECTED'].includes(String(theme.reviewStatus))) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '审核中，请等待结果',
        });
      }

      const cover = (await runner.query(
        `SELECT id FROM theme_asset
          WHERE theme_id = ? AND asset_type = 'COVER' AND deleted_at IS NULL LIMIT 1`,
        [Number(themeId)],
      )) as Array<{ id: number }>;
      if (!cover.length) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '请至少上传 1 张封面后再提交审核',
        });
      }

      const updated = (await runner.query(
        `UPDATE theme SET review_status = 'PENDING', reviewed_at = NULL
          WHERE id = ? AND review_status IN ('DRAFT','REJECTED')`,
        [Number(themeId)],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '主题审核状态已变化，请刷新后重试' });
      }

      const seqRows = (await runner.query(
        'SELECT COALESCE(MAX(submit_no), 0) + 1 AS submitNo FROM theme_review WHERE theme_id = ?',
        [Number(themeId)],
      )) as Array<{ submitNo: number }>;
      const submitNo = Number(seqRows[0]?.submitNo ?? 1);

      const precheck = await this.themeEditor.latestPrecheck(runner, Number(themeId));
      const snapshot = buildThemeSnapshot(theme);
      await runner.query(
        `INSERT INTO theme_review
           (theme_id, submit_no, ai_request_id, ai_risk_level, snapshot, status, submitted_by)
         VALUES (?, ?, ?, ?, ?, 'SUBMITTED', ?)`,
        [
          Number(themeId),
          submitNo,
          precheck?.requestLogId ?? null,
          precheck?.riskLevel ?? 'UNKNOWN',
          JSON.stringify(snapshot),
          Number(user.userId),
        ],
      );
      return { submitNo, snapshot, riskLevel: precheck?.riskLevel ?? 'UNKNOWN' };
    });

    await this.audit.write({
      shopId: existing.shopId,
      actor: user,
      action: 'THEME_SUBMIT_REVIEW',
      objectType: 'theme',
      objectId: Number(themeId),
      reason: '门店提交主题审核',
      after: {
        submitNo: result.submitNo,
        status: 'PENDING',
        riskLevel: result.riskLevel,
      },
    });

    return {
      themeId: String(themeId),
      reviewStatus: 'PENDING',
      submitNo: result.submitNo,
      riskLevel: result.riskLevel,
    };
  }

  async listRooms(user: AuthUser, shopId: string) {
    assertShopAccess(user, shopId);
    const rooms = await this.db.query<Record<string, unknown>>(
      `SELECT r.id, r.shop_id AS shopId, r.name, r.capacity, r.buffer_min AS bufferMin, r.status,
              r.checklist_template_id AS checklistTemplateId, r.note
         FROM room r WHERE r.shop_id = ? ORDER BY r.id`,
      [Number(shopId)],
    );
    if (!rooms.length) {
      return [];
    }
    const ids = rooms.map((room) => Number(room.id));
    const relations = await this.db.query<{ roomId: number; themeId: number }>(
      `SELECT room_id AS roomId, theme_id AS themeId FROM room_theme
        WHERE deleted_at IS NULL AND room_id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    return rooms.map((room) => ({
      ...room,
      themeIds: relations
        .filter((item) => Number(item.roomId) === Number(room.id))
        .map((item) => String(item.themeId)),
    }));
  }

  async listStaff(user: AuthUser, shopId: string, roleType?: string) {
    assertShopAccess(user, shopId);
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT s.id, s.name, s.phone, s.employment_type AS employmentType,
              s.per_show_fee AS perShowFee, s.status, s.note, s.home_shop_id AS homeShopId
         FROM staff s
        WHERE s.home_shop_id = ? AND s.status = 'ACTIVE'
          ${roleType ? 'AND EXISTS (SELECT 1 FROM staff_skill sk WHERE sk.staff_id = s.id AND sk.role_type = ?)' : ''}
        ORDER BY s.id`,
      roleType ? [Number(shopId), roleType] : [Number(shopId)],
    );
    if (!rows.length) {
      return [];
    }
    const ids = rows.map((row) => Number(row.id));
    const skills = await this.db.query<Record<string, unknown>>(
      `SELECT staff_id AS staffId, theme_id AS themeId, role_type AS roleType, difficulty
         FROM staff_skill WHERE staff_id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    return rows.map((row) => {
      const own = skills.filter((item) => Number(item.staffId) === Number(row.id));
      return {
        ...row,
        roleTypes: [...new Set(own.map((item) => String(item.roleType)))],
        skills: own.map((item) => ({
          themeId: item.themeId ? String(item.themeId) : null,
          roleType: item.roleType,
          difficulty: item.difficulty,
        })),
      };
    });
  }

  private mapShop(row: Record<string, unknown>) {
    return {
      id: String(row.id),
      name: row.name,
      city: row.city,
      address: row.address,
      phone: row.phone,
      timezone: row.timezone,
      businessOpenTime: row.businessOpenTime,
      businessCloseTime: row.businessCloseTime,
      status: row.status,
    };
  }

  async getTheme(shopId: string, themeId: string): Promise<Record<string, unknown>> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId, name, type, duration_min AS durationMin, buffer_min AS bufferMin,
              min_players AS minPlayers, max_players AS maxPlayers, age_min AS ageMin,
              price_package AS pricePackage, price_seat AS priceSeat, deposit_type AS depositType,
              deposit_value AS depositValue, min_deposit_per_person AS minDepositPerPerson,
              description, age_notice AS ageNotice, filing_status AS filingStatus, status
         FROM theme WHERE id = ? AND shop_id = ?`,
      [Number(themeId), Number(shopId)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '主题不存在或不属于该门店' });
    }
    return { ...row, depositValue: Number(row.depositValue ?? 0) };
  }
}
