import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type { SqlExecutor } from '../../database/sql-executor';
import { AiService } from '../ai/ai.service';
import type { RoomFormDto, ThemeFormDto } from './dto/theme-form.dto';
import {
  buildThemeSnapshot,
  joinSellingPoints,
  mapOverallToRiskLevel,
  splitSellingPoints,
  summarizePrecheck,
  type PrecheckHit,
  type ReviewRiskLevel,
} from './theme-review.util';

const THEME_COLUMNS = `id, shop_id AS shopId, name, type, duration_min AS durationMin,
  buffer_min AS bufferMin, min_players AS minPlayers, max_players AS maxPlayers,
  age_min AS ageMin, horror_level AS horrorLevel, difficulty_level AS difficultyLevel,
  selling_points AS sellingPoints, price_package AS pricePackage, price_seat AS priceSeat,
  deposit_type AS depositType, deposit_value AS depositValue,
  min_deposit_per_person AS minDepositPerPerson, description, age_notice AS ageNotice,
  filing_status AS filingStatus, filing_no AS filingNo,
  content_review_status AS contentReviewStatus, review_status AS reviewStatus,
  reviewed_at AS reviewedAt, published_at AS publishedAt, ai_enabled AS aiEnabled,
  status, created_at AS createdAt, updated_at AS updatedAt`;

interface ThemeRow extends Record<string, unknown> {
  id: number;
  shopId: number;
  name: string;
  reviewStatus: string;
  contentReviewStatus: string;
}

interface PrecheckRow {
  requestLogId: number | null;
  requestId: string | null;
  resultJson: unknown;
  createdAt: string | Date;
}

export interface PrecheckResult {
  requestId: string | null;
  requestLogId: number | null;
  riskLevel: ReviewRiskLevel;
  overall: string;
  hits: PrecheckHit[];
  checkedAt: string | null;
  cached: boolean;
}

export interface LatestPrecheckLink {
  requestLogId: number | null;
  riskLevel: ReviewRiskLevel;
}

/** 商家素材包四类：封面 / 剧照 / 角色立绘 / 服装参考 */
export type ThemeAssetPackCategoryKey = 'COVER' | 'GALLERY' | 'PORTRAIT' | 'COSTUME';

export interface ThemeAssetPackItem {
  id: string;
  name: string;
  fileName: string;
  url: string;
}

export interface ThemeAssetPackCategory {
  key: ThemeAssetPackCategoryKey;
  label: string;
  items: ThemeAssetPackItem[];
}

export interface ThemeAssetPack {
  themeId: string;
  themeName: string;
  shopId: string;
  totalCount: number;
  categories: ThemeAssetPackCategory[];
}

const ASSET_PACK_LABELS: Record<ThemeAssetPackCategoryKey, string> = {
  COVER: '封面',
  GALLERY: '剧照',
  PORTRAIT: '角色立绘',
  COSTUME: '服装参考',
};

/** 素材 URL 可能是绝对地址或 /api/media 路径：取扩展名做下载文件名，未知时按演示图 webp 处理 */
function assetExtension(url: string): string {
  try {
    const pathname = new URL(url, 'http://localhost').pathname;
    const matched = /\.([A-Za-z0-9]{2,5})$/.exec(pathname);
    return matched ? `.${matched[1].toLowerCase()}` : '.webp';
  } catch {
    return '.webp';
  }
}

/** 演示/媒体地址统一收敛为站内 /api/media 路径，前端下载走同源代理，避免跨域失败 */
function normalizeAssetUrl(url: string): string {
  try {
    const parsed = new URL(url, 'http://localhost');
    if (parsed.pathname.startsWith('/api/media/')) {
      return `${parsed.pathname}${parsed.search}`;
    }
  } catch {
    // 非标准 URL 时原样返回，由前端展示与下载逻辑兜底
  }
  return url;
}

/** 文件名去掉系统保留字符与换行，保留中文；每段限 40 字避免超长 */
function fileNamePart(value: string | number): string {
  return String(value ?? '')
    .replace(/[\\/:*?"<>|\r\n\t]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

function buildAssetFileName(
  parts: Array<string | number>,
  url: string,
  used: Set<string>,
): string {
  const base =
    parts
      .map((part) => fileNamePart(part))
      .filter(Boolean)
      .join('-') || '素材';
  const extension = assetExtension(url);
  let candidate = `${base}${extension}`;
  let index = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${index}${extension}`;
    index += 1;
  }
  used.add(candidate);
  return candidate;
}

/**
 * 门店端供给上新（PS-39 / PS-39b / PS-40）：
 * - 主题与场地最小表单写入；
 * - AI-08 预检调用与 24h 复用；
 * - 已上架主题编辑生成复审记录（Q-12 默认不中断售卖）。
 */
@Injectable()
export class ThemeEditorService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly ai: AiService,
  ) {}

  async getThemeForEdit(user: AuthUser, themeId: string) {
    const theme = await this.db.queryOne<ThemeRow>(
      `SELECT ${THEME_COLUMNS} FROM theme WHERE id = ?`,
      [Number(themeId)],
    );
    if (!theme) {
      throw new NotFoundException({ code: 40400, message: '主题不存在' });
    }
    assertShopAccess(user, theme.shopId);

    const assets = await this.db.query<{ assetType: string; url: string; sortNo: number }>(
      `SELECT asset_type AS assetType, url, sort_no AS sortNo
         FROM theme_asset WHERE theme_id = ? AND deleted_at IS NULL
        ORDER BY asset_type, sort_no, id`,
      [Number(themeId)],
    );
    const lastReview = await this.db.queryOne<{
      status: string;
      reviewNote: string | null;
      rejectReason: string | null;
      submittedAt: string | Date;
      reviewedAt: string | Date | null;
    }>(
      `SELECT status, review_note AS reviewNote, reject_reason AS rejectReason,
              submitted_at AS submittedAt, reviewed_at AS reviewedAt
         FROM theme_review WHERE theme_id = ? ORDER BY submit_no DESC LIMIT 1`,
      [Number(themeId)],
    );
    const precheckRow = await this.db.queryOne<PrecheckRow>(
      `SELECT ai_request_id AS requestLogId, request_id AS requestId,
              result_json AS resultJson, created_at AS createdAt
         FROM ai_asset
        WHERE capability = 'AI-08' AND theme_id = ?
          AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
        ORDER BY id DESC LIMIT 1`,
      [Number(themeId)],
    );
    const precheckSummary = precheckRow ? summarizePrecheck(precheckRow.resultJson) : null;

    return {
      ...theme,
      themeId: String(theme.id),
      shopId: String(theme.shopId),
      sellingPoints: splitSellingPoints(theme.sellingPoints),
      aiDeclaration: Number(theme.aiEnabled) === 1,
      coverUrl: assets.find((item) => item.assetType === 'COVER')?.url ?? null,
      galleryUrls: assets.filter((item) => item.assetType === 'GALLERY').map((item) => item.url),
      precheck: precheckSummary && precheckRow
        ? {
            ...precheckSummary,
            requestId: precheckRow.requestId,
            checkedAt: precheckSummary.checkedAt ?? toIso(precheckRow.createdAt),
          }
        : null,
      lastReview: lastReview
        ? {
            status: lastReview.status,
            reviewNote: lastReview.reviewNote,
            rejectReason: lastReview.rejectReason,
            submittedAt: toIso(lastReview.submittedAt),
            reviewedAt: toIso(lastReview.reviewedAt),
          }
        : null,
    };
  }

  /**
   * 商家素材包清单（门店端主题详情）：
   * - 只取本店、该主题且未软删的上架素材；
   * - 封面/剧照来自 theme_asset，角色立绘来自 theme_character，服装参考来自 theme_costume；
   * - 四类恒定返回，空类给出 0 条，由前端渲染明确空态；
   * - 仅下发清单与公开媒体 URL，不在服务端另存或引入外部存储。
   */
  async getAssetPack(user: AuthUser, themeId: string): Promise<ThemeAssetPack> {
    const theme = await this.db.queryOne<{ id: number; shopId: number; name: string }>(
      'SELECT id, shop_id AS shopId, name FROM theme WHERE id = ?',
      [Number(themeId)],
    );
    if (!theme) {
      throw new NotFoundException({ code: 40400, message: '主题不存在' });
    }
    assertShopAccess(user, theme.shopId);

    const assets = await this.db.query<{ id: number; assetType: string; url: string }>(
      `SELECT id, asset_type AS assetType, url
         FROM theme_asset
        WHERE theme_id = ? AND deleted_at IS NULL
          AND asset_type IN ('COVER', 'GALLERY', 'COSTUME')
        ORDER BY FIELD(asset_type, 'COVER', 'GALLERY', 'COSTUME'), sort_no, id`,
      [theme.id],
    );
    const characters = await this.db.query<{ id: number; name: string; portraitUrl: string }>(
      `SELECT id, name, portrait_url AS portraitUrl
         FROM theme_character
        WHERE theme_id = ? AND shop_id = ? AND status = 'ONLINE'
          AND portrait_url IS NOT NULL AND TRIM(portrait_url) <> ''
        ORDER BY sort_no, id`,
      [theme.id, theme.shopId],
    );
    const costumes = await this.db.query<{
      id: number;
      name: string;
      imageUrl: string;
      characterName: string;
    }>(
      `SELECT k.id, k.name, k.image_url AS imageUrl, c.name AS characterName
         FROM theme_costume k
         JOIN theme_character c ON c.id = k.character_id
        WHERE k.theme_id = ? AND k.shop_id = ? AND k.status = 'ONLINE'
          AND k.image_url IS NOT NULL AND TRIM(k.image_url) <> ''
          AND c.status = 'ONLINE'
        ORDER BY c.sort_no, c.id, k.sort_no, k.id`,
      [theme.id, theme.shopId],
    );

    const usedFileNames = new Set<string>();
    const coverAssets = assets.filter((item) => item.assetType === 'COVER');
    const galleryAssets = assets.filter((item) => item.assetType === 'GALLERY');
    const costumeAssets = assets.filter((item) => item.assetType === 'COSTUME');

    const categories: ThemeAssetPackCategory[] = [
      {
        key: 'COVER',
        label: ASSET_PACK_LABELS.COVER,
        items: coverAssets.map((asset, index) => ({
          id: `asset-${asset.id}`,
          name: coverAssets.length > 1 ? `封面 ${index + 1}` : '封面',
          fileName: buildAssetFileName(
            [theme.name, '封面', ...(coverAssets.length > 1 ? [index + 1] : [])],
            asset.url,
            usedFileNames,
          ),
          url: normalizeAssetUrl(asset.url),
        })),
      },
      {
        key: 'GALLERY',
        label: ASSET_PACK_LABELS.GALLERY,
        items: galleryAssets.map((asset, index) => ({
          id: `asset-${asset.id}`,
          name: `剧照 ${index + 1}`,
          fileName: buildAssetFileName(
            [theme.name, '剧照', index + 1],
            asset.url,
            usedFileNames,
          ),
          url: normalizeAssetUrl(asset.url),
        })),
      },
      {
        key: 'PORTRAIT',
        label: ASSET_PACK_LABELS.PORTRAIT,
        items: characters.map((character) => ({
          id: `character-${character.id}`,
          name: character.name,
          fileName: buildAssetFileName(
            [theme.name, '立绘', character.name],
            character.portraitUrl,
            usedFileNames,
          ),
          url: normalizeAssetUrl(character.portraitUrl),
        })),
      },
      {
        key: 'COSTUME',
        label: ASSET_PACK_LABELS.COSTUME,
        items: [
          ...costumeAssets.map((asset, index) => ({
            id: `asset-${asset.id}`,
            name: costumeAssets.length > 1 ? `服装素材 ${index + 1}` : '服装素材',
            fileName: buildAssetFileName(
              [theme.name, '服装素材', ...(costumeAssets.length > 1 ? [index + 1] : [])],
              asset.url,
              usedFileNames,
            ),
            url: normalizeAssetUrl(asset.url),
          })),
          ...costumes.map((costume) => ({
            id: `costume-${costume.id}`,
            name: `${costume.characterName} · ${costume.name}`,
            fileName: buildAssetFileName(
              [theme.name, '服装', costume.characterName, costume.name],
              costume.imageUrl,
              usedFileNames,
            ),
            url: normalizeAssetUrl(costume.imageUrl),
          })),
        ],
      },
    ];

    return {
      themeId: String(theme.id),
      themeName: theme.name,
      shopId: String(theme.shopId),
      totalCount: categories.reduce((sum, category) => sum + category.items.length, 0),
      categories,
    };
  }

  async createTheme(user: AuthUser, shopId: string | undefined, dto: ThemeFormDto) {
    const targetShopId = this.resolveShopId(user, shopId);
    const fields = this.normalizeTheme(dto);

    const duplicated = await this.db.queryOne<{ id: number }>(
      'SELECT id FROM theme WHERE shop_id = ? AND name = ? LIMIT 1',
      [targetShopId, fields.name],
    );
    if (duplicated) {
      throw new ConflictException({ code: 40900, message: '该名称已被本店其他主题使用' });
    }

    const themeId = await this.db.transaction(async (runner) => {
      const inserted = (await runner.query(
        `INSERT INTO theme
           (shop_id, name, type, duration_min, buffer_min, min_players, max_players, age_min,
            horror_level, difficulty_level, selling_points, price_package, price_seat,
            deposit_type, deposit_value, description, age_notice, filing_status, filing_no,
            content_review_status, status, review_status, ai_enabled,
            license_declared, license_declared_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                 'PENDING', 'ACTIVE', 'DRAFT', ?, ?, ?)`,
        [
          targetShopId,
          fields.name,
          fields.type,
          fields.durationMin,
          fields.bufferMin,
          fields.minPlayers,
          fields.maxPlayers,
          fields.ageMin,
          fields.horrorLevel,
          fields.difficultyLevel,
          joinSellingPoints(fields.sellingPoints),
          fields.pricePackage,
          fields.priceSeat,
          fields.depositType,
          fields.depositValue,
          fields.description,
          fields.ageNotice,
          fields.filingStatus,
          fields.filingNo,
          fields.aiDeclaration ? 1 : 0,
          fields.aiDeclaration ? 1 : 0,
          fields.aiDeclaration ? nowLocal() : null,
        ],
      )) as { insertId?: number };

      const newThemeId = Number(inserted.insertId ?? 0);
      await this.replaceAssets(runner, newThemeId, fields.coverUrl, fields.galleryUrls);
      return newThemeId;
    });

    await this.audit.write({
      shopId: targetShopId,
      actor: user,
      action: 'THEME_CREATE',
      objectType: 'theme',
      objectId: themeId,
      after: { name: fields.name, reviewStatus: 'DRAFT' },
    });

    return {
      themeId: String(themeId),
      reviewStatus: 'DRAFT',
      contentReviewStatus: 'PENDING',
      warnings: this.themeWarnings(fields),
    };
  }

  async updateTheme(user: AuthUser, themeId: string, dto: ThemeFormDto) {
    const existing = await this.db.queryOne<ThemeRow>(
      `SELECT ${THEME_COLUMNS} FROM theme WHERE id = ?`,
      [Number(themeId)],
    );
    if (!existing) {
      throw new NotFoundException({ code: 40400, message: '主题不存在' });
    }
    assertShopAccess(user, existing.shopId);

    if (existing.reviewStatus === 'PENDING') {
      throw new UnprocessableEntityException({ code: 42200, message: '审核中，请等待结果' });
    }
    if (existing.reviewStatus === 'TAKEN_DOWN') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '主题已下线，如需重新上架请联系平台运营',
      });
    }

    const fields = this.normalizeTheme(dto);
    const duplicated = await this.db.queryOne<{ id: number }>(
      'SELECT id FROM theme WHERE shop_id = ? AND name = ? AND id <> ? LIMIT 1',
      [existing.shopId, fields.name, Number(themeId)],
    );
    if (duplicated) {
      throw new ConflictException({ code: 40900, message: '该名称已被本店其他主题使用' });
    }

    const reReview =
      existing.reviewStatus === 'APPROVED' &&
      process.env.THEME_REVIEW_EDIT_APPROVED_REVIEW !== 'false';
    const result = await this.db.transaction(async (runner) => {
      const affected = (await runner.query(
        `UPDATE theme SET
           name = ?, type = ?, duration_min = ?, buffer_min = ?, min_players = ?, max_players = ?,
           age_min = ?, horror_level = ?, difficulty_level = ?, selling_points = ?,
           price_package = ?, price_seat = ?, deposit_type = ?, deposit_value = ?,
           description = ?, age_notice = ?, filing_status = ?, filing_no = ?,
           content_review_status = ?,
           ai_enabled = ?, license_declared = ?,
           license_declared_at = CASE WHEN ? = 1 THEN COALESCE(license_declared_at, ?) ELSE NULL END
         WHERE id = ?`,
        [
          fields.name,
          fields.type,
          fields.durationMin,
          fields.bufferMin,
          fields.minPlayers,
          fields.maxPlayers,
          fields.ageMin,
          fields.horrorLevel,
          fields.difficultyLevel,
          joinSellingPoints(fields.sellingPoints),
          fields.pricePackage,
          fields.priceSeat,
          fields.depositType,
          fields.depositValue,
          fields.description,
          fields.ageNotice,
          fields.filingStatus,
          fields.filingNo,
          reReview ? 'PENDING' : existing.contentReviewStatus,
          fields.aiDeclaration ? 1 : 0,
          fields.aiDeclaration ? 1 : 0,
          fields.aiDeclaration ? 1 : 0,
          nowLocal(),
          Number(themeId),
        ],
      )) as { affectedRows?: number };
      if (Number(affected.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '主题已被修改，请刷新后重试' });
      }

      await this.replaceAssets(runner, Number(themeId), fields.coverUrl, fields.galleryUrls);

      if (!reReview) {
        return { reviewSubmitted: false, submitNo: null as number | null };
      }

      const precheck = await this.latestPrecheck(runner, Number(themeId));
      const submitNo = await this.nextSubmitNo(runner, Number(themeId));
      const snapshot = buildThemeSnapshot({
        ...existing,
        ...fields,
        sellingPoints: joinSellingPoints(fields.sellingPoints),
        pricePackage: fields.pricePackage,
        priceSeat: fields.priceSeat,
      });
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
      return { reviewSubmitted: true, submitNo };
    });

    await this.audit.write({
      shopId: existing.shopId,
      actor: user,
      action: reReview ? 'THEME_UPDATE_REVIEW' : 'THEME_UPDATE',
      objectType: 'theme',
      objectId: Number(themeId),
      before: buildThemeSnapshot(existing),
      after: { ...buildThemeSnapshot({ ...existing, ...fields, sellingPoints: joinSellingPoints(fields.sellingPoints) }), reviewSubmitted: result.reviewSubmitted },
    });

    return {
      themeId: String(themeId),
      reviewStatus: reReview ? 'APPROVED' : existing.reviewStatus,
      contentReviewStatus: reReview ? 'PENDING' : existing.contentReviewStatus,
      reviewSubmitted: result.reviewSubmitted,
      submitNo: result.submitNo,
      warnings: this.themeWarnings(fields),
    };
  }

  async precheckTheme(user: AuthUser, themeId: string, force = false): Promise<PrecheckResult> {
    const theme = await this.db.queryOne<ThemeRow>(
      `SELECT ${THEME_COLUMNS} FROM theme WHERE id = ?`,
      [Number(themeId)],
    );
    if (!theme) {
      throw new NotFoundException({ code: 40400, message: '主题不存在' });
    }
    assertShopAccess(user, theme.shopId);

    const cached = force ? null : await this.latestPrecheck(this.db, Number(themeId));
    if (cached) {
      const row = await this.db.queryOne<PrecheckRow>(
        `SELECT ai_request_id AS requestLogId, request_id AS requestId,
                result_json AS resultJson, created_at AS createdAt
           FROM ai_asset
          WHERE capability = 'AI-08' AND theme_id = ?
            AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
          ORDER BY id DESC LIMIT 1`,
        [Number(themeId)],
      );
      if (row) {
        const summary = summarizePrecheck(row.resultJson);
        return {
          requestId: row.requestId,
          requestLogId: row.requestLogId ? Number(row.requestLogId) : null,
          riskLevel: summary.riskLevel,
          overall: summary.overall,
          hits: summary.hits,
          checkedAt: summary.checkedAt ?? toIso(row.createdAt),
          cached: true,
        };
      }
    }

    const text = [
      theme.name,
      theme.description ?? '',
      splitSellingPoints(theme.sellingPoints).join(' '),
      theme.ageNotice ?? '',
    ]
      .join('\n')
      .slice(0, 2000);
    const result = await this.ai.compliance({ themeId: String(theme.id), text }, user);
    const risks = Array.isArray(result.result.risks) ? result.result.risks : [];
    const riskLevel = mapOverallToRiskLevel(result.result.overall, risks);
    const log = await this.db.queryOne<{ id: number }>(
      'SELECT id FROM ai_request_log WHERE request_id = ? LIMIT 1',
      [result.requestId],
    );
    return {
      requestId: result.requestId,
      requestLogId: log ? Number(log.id) : null,
      riskLevel,
      overall: result.result.overall,
      hits: risks.map((risk) => ({
        type: String(risk.type ?? ''),
        level: String(risk.level ?? ''),
        snippet: String(risk.snippet ?? ''),
        suggestion: String(risk.suggestion ?? ''),
      })),
      checkedAt: result.result.checkedAt ?? null,
      cached: false,
    };
  }

  async listRoomMeta(user: AuthUser, shopId: string) {
    assertShopAccess(user, shopId);
    const [themes, templates] = await Promise.all([
      this.db.query<{ id: number; name: string; minPlayers: number }>(
        `SELECT id, name, min_players AS minPlayers FROM theme
          WHERE shop_id = ? AND status = 'ACTIVE' ORDER BY id`,
        [Number(shopId)],
      ),
      this.db.query<{ id: number; name: string; type: string }>(
        `SELECT id, name, type FROM checklist_template
          WHERE shop_id = ? AND status = 'ACTIVE' ORDER BY type, id`,
        [Number(shopId)],
      ),
    ]);
    return {
      shopId: String(shopId),
      themes: themes.map((item) => ({ ...item, id: String(item.id) })),
      templates: templates.map((item) => ({ ...item, id: String(item.id) })),
    };
  }

  async createRoom(user: AuthUser, shopId: string | undefined, dto: RoomFormDto) {
    const targetShopId = this.resolveShopId(user, shopId);
    const normalized = await this.normalizeRoom(targetShopId, dto);

    const duplicated = await this.db.queryOne<{ id: number }>(
      'SELECT id FROM room WHERE shop_id = ? AND name = ? LIMIT 1',
      [targetShopId, normalized.name],
    );
    if (duplicated) {
      throw new ConflictException({ code: 40900, message: '该场地名已被本店使用' });
    }

    const roomId = await this.db.transaction(async (runner) => {
      const inserted = (await runner.query(
        `INSERT INTO room (shop_id, name, capacity, buffer_min, status, checklist_template_id, note)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          targetShopId,
          normalized.name,
          normalized.capacity,
          normalized.bufferMin,
          normalized.status,
          normalized.checklistTemplateId,
          normalized.note,
        ],
      )) as { insertId?: number };
      const newRoomId = Number(inserted.insertId ?? 0);
      await this.replaceRoomThemes(runner, newRoomId, normalized.themeIds);
      return newRoomId;
    });

    await this.audit.write({
      shopId: targetShopId,
      actor: user,
      action: 'ROOM_CREATE',
      objectType: 'room',
      objectId: roomId,
      after: { name: normalized.name, capacity: normalized.capacity, themeIds: normalized.themeIds },
    });

    return {
      roomId: String(roomId),
      warnings: normalized.warnings,
    };
  }

  async updateRoom(user: AuthUser, roomId: string, dto: RoomFormDto) {
    const existing = await this.db.queryOne<{
      id: number;
      shopId: number;
      name: string;
      status: string;
    }>('SELECT id, shop_id AS shopId, name, status FROM room WHERE id = ?', [Number(roomId)]);
    if (!existing) {
      throw new NotFoundException({ code: 40400, message: '场地不存在' });
    }
    assertShopAccess(user, existing.shopId);

    const normalized = await this.normalizeRoom(existing.shopId, dto);
    // 使用中 / 复位中由现场流程驱动，表单保存不得把这些状态改回 IDLE/MAINTENANCE
    const nextStatus = ['IDLE', 'MAINTENANCE'].includes(existing.status)
      ? normalized.status
      : existing.status;
    const duplicated = await this.db.queryOne<{ id: number }>(
      'SELECT id FROM room WHERE shop_id = ? AND name = ? AND id <> ? LIMIT 1',
      [existing.shopId, normalized.name, Number(roomId)],
    );
    if (duplicated) {
      throw new ConflictException({ code: 40900, message: '该场地名已被本店使用' });
    }

    await this.db.transaction(async (runner) => {
      await runner.query(
        `UPDATE room SET name = ?, capacity = ?, buffer_min = ?, status = ?,
                checklist_template_id = ?, note = ? WHERE id = ?`,
        [
          normalized.name,
          normalized.capacity,
          normalized.bufferMin,
          nextStatus,
          normalized.checklistTemplateId,
          normalized.note,
          Number(roomId),
        ],
      );
      await this.replaceRoomThemes(runner, Number(roomId), normalized.themeIds);
    });

    await this.audit.write({
      shopId: existing.shopId,
      actor: user,
      action: 'ROOM_UPDATE',
      objectType: 'room',
      objectId: Number(roomId),
      before: { name: existing.name, status: existing.status },
      after: {
        name: normalized.name,
        capacity: normalized.capacity,
        status: nextStatus,
        themeIds: normalized.themeIds,
      },
    });

    return { roomId: String(roomId), status: nextStatus, warnings: normalized.warnings };
  }

  /** 供 ShopsService.submitThemeReview 复用：最近 24h 预检 */
  async latestPrecheck(
    executor: SqlExecutor,
    themeId: number,
  ): Promise<LatestPrecheckLink | null> {
    const rows = (await executor.query(
      `SELECT ai_request_id AS requestLogId, result_json AS resultJson
         FROM ai_asset
        WHERE capability = 'AI-08' AND theme_id = ?
          AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
        ORDER BY id DESC LIMIT 1`,
      [themeId],
    )) as Array<{ requestLogId: number | null; resultJson: unknown }>;
    const row = rows[0];
    if (!row) {
      return null;
    }
    const summary = summarizePrecheck(row.resultJson);
    return {
      requestLogId: row.requestLogId ? Number(row.requestLogId) : null,
      riskLevel: summary.riskLevel,
    };
  }

  private resolveShopId(user: AuthUser, shopId?: string): number {
    if (shopId) {
      assertShopAccess(user, shopId);
      return Number(shopId);
    }
    const ids = user.shopIds.map(Number).filter(Number.isFinite);
    if (ids.length === 1) {
      return ids[0];
    }
    throw new BadRequestException({ code: 40000, message: '请指定门店后再保存' });
  }

  private normalizeTheme(dto: ThemeFormDto) {
    const name = dto.name.trim();
    const description = dto.description.trim();
    if (name.length < 2 || name.length > 40) {
      throw new UnprocessableEntityException({ code: 42200, message: '主题名需为 2-40 个字' });
    }
    if (description.length < 20 || description.length > 2000) {
      throw new UnprocessableEntityException({ code: 42200, message: '简介需为 20-2000 个字' });
    }
    if (dto.minPlayers > dto.maxPlayers) {
      throw new UnprocessableEntityException({ code: 42200, message: '最少人数不能大于最多人数' });
    }

    const sellingPoints = splitSellingPoints(dto.sellingPoints);
    if (sellingPoints.length > 3) {
      throw new UnprocessableEntityException({ code: 42200, message: '卖点最多 3 条' });
    }
    if (sellingPoints.some((item) => item.length > 12)) {
      throw new UnprocessableEntityException({ code: 42200, message: '每条卖点最多 12 个字' });
    }

    const depositType = dto.depositType ?? 'RATE';
    const depositValue = dto.depositValue ?? (depositType === 'RATE' ? 0.3 : 0);
    if (depositType === 'RATE' && (depositValue < 0 || depositValue > 1)) {
      throw new UnprocessableEntityException({ code: 42200, message: '定金比例需在 0-1 之间' });
    }
    if (depositType === 'FIXED' && (!Number.isInteger(depositValue) || depositValue < 0)) {
      throw new UnprocessableEntityException({ code: 42200, message: '固定定金需为整数分' });
    }

    return {
      name,
      type: dto.type,
      durationMin: Number(dto.durationMin),
      bufferMin: Number(dto.bufferMin ?? 30),
      minPlayers: Number(dto.minPlayers),
      maxPlayers: Number(dto.maxPlayers),
      ageMin: Number(dto.ageMin ?? 0),
      pricePackage: Number(dto.pricePackage),
      priceSeat: Number(dto.priceSeat),
      depositType,
      depositValue,
      description,
      sellingPoints,
      ageNotice: dto.ageNotice?.trim() || null,
      horrorLevel: Number(dto.horrorLevel ?? 3),
      difficultyLevel: Number(dto.difficultyLevel ?? 3),
      filingStatus: dto.filingStatus ?? 'NOT_FILED',
      filingNo: dto.filingNo?.trim() || null,
      coverUrl: dto.coverUrl?.trim() || null,
      galleryUrls: (dto.galleryUrls ?? []).map((item) => item.trim()).filter(Boolean),
      aiDeclaration: Boolean(dto.aiDeclaration),
    };
  }

  private themeWarnings(fields: ReturnType<ThemeEditorService['normalizeTheme']>): string[] {
    const warnings: string[] = [];
    if (fields.pricePackage >= fields.priceSeat * fields.minPlayers) {
      warnings.push('包场价不低于「人均价 × 最少人数」，请确认定价是否符合预期');
    }
    return warnings;
  }

  private async normalizeRoom(shopId: number, dto: RoomFormDto) {
    const name = dto.name.trim();
    if (name.length < 2 || name.length > 40) {
      throw new UnprocessableEntityException({ code: 42200, message: '场地名需为 2-40 个字' });
    }

    const ids = [...new Set(dto.themeIds.map((item) => Number(item)).filter(Number.isFinite))];
    if (!ids.length) {
      throw new UnprocessableEntityException({ code: 42200, message: '请至少选择一个可承载主题' });
    }
    const themes = await this.db.query<{ id: number; name: string; minPlayers: number }>(
      `SELECT id, name, min_players AS minPlayers FROM theme
        WHERE id IN (${ids.map(() => '?').join(',')}) AND shop_id = ?`,
      [...ids, shopId],
    );
    if (themes.length !== ids.length) {
      throw new UnprocessableEntityException({ code: 42200, message: '可承载主题不属于当前门店' });
    }

    const checklistTemplateId = dto.checklistTemplateId
      ? Number(dto.checklistTemplateId)
      : null;
    if (checklistTemplateId) {
      const template = await this.db.queryOne<{ id: number }>(
        'SELECT id FROM checklist_template WHERE id = ? AND shop_id = ?',
        [checklistTemplateId, shopId],
      );
      if (!template) {
        throw new UnprocessableEntityException({ code: 42200, message: '检查模板不属于当前门店' });
      }
    }

    const warnings: string[] = [];
    const minPlayers = Math.min(...themes.map((theme) => Number(theme.minPlayers)));
    if (dto.capacity < minPlayers) {
      warnings.push('容量小于主题最少人数，可能无法成局');
    }

    return {
      name,
      capacity: Number(dto.capacity),
      bufferMin: Number(dto.bufferMin ?? 30),
      status: dto.status ?? 'IDLE',
      checklistTemplateId,
      note: dto.note?.trim() || null,
      themeIds: ids,
      warnings,
    };
  }

  private async replaceAssets(
    runner: QueryRunner,
    themeId: number,
    coverUrl: string | null,
    galleryUrls: string[],
  ): Promise<void> {
    // 应用账号 sh_app 无 DELETE 权限（deploy/sql/least-privilege-grants.sql）：
    // 旧素材以 deleted_at 软删，读取侧统一过滤 deleted_at IS NULL。
    await runner.query(
      `UPDATE theme_asset SET deleted_at = ?
        WHERE theme_id = ? AND asset_type IN ('COVER','GALLERY') AND deleted_at IS NULL`,
      [nowLocal(), themeId],
    );
    if (coverUrl) {
      await runner.query(
        `INSERT INTO theme_asset (theme_id, asset_type, url, sort_no) VALUES (?, 'COVER', ?, 0)`,
        [themeId, coverUrl],
      );
    }
    for (let index = 0; index < galleryUrls.length; index += 1) {
      await runner.query(
        `INSERT INTO theme_asset (theme_id, asset_type, url, sort_no) VALUES (?, 'GALLERY', ?, ?)`,
        [themeId, galleryUrls[index], index],
      );
    }
  }

  private async replaceRoomThemes(
    runner: QueryRunner,
    roomId: number,
    themeIds: number[],
  ): Promise<void> {
    // 同上：先软删该场地未删除的主题关系，再按本次选择复活/新增（复合主键 upsert）。
    await runner.query(
      `UPDATE room_theme SET deleted_at = ? WHERE room_id = ? AND deleted_at IS NULL`,
      [nowLocal(), roomId],
    );
    for (const themeId of themeIds) {
      await runner.query(
        `INSERT INTO room_theme (room_id, theme_id, deleted_at) VALUES (?, ?, NULL)
         ON DUPLICATE KEY UPDATE deleted_at = NULL`,
        [roomId, themeId],
      );
    }
  }

  private async nextSubmitNo(executor: SqlExecutor, themeId: number): Promise<number> {
    const rows = (await executor.query(
      'SELECT COALESCE(MAX(submit_no), 0) + 1 AS submitNo FROM theme_review WHERE theme_id = ?',
      [themeId],
    )) as Array<{ submitNo: number }>;
    return Number(rows[0]?.submitNo ?? 1);
  }
}
