import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { addMinutes, nowLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { OrdersService } from '../orders/orders.service';
import { castChangeState } from '../casting/character-cast.util';
import { CastingService, type OrderPlayerCastView } from '../casting/casting.service';
import {
  intentEditState,
  joinFitTags,
  nextEditNo,
  normalizeCharacterIds,
  splitFitTags,
} from './character-intent.util';
import type { SaveCharactersDto } from './dto/character.dto';

const CHARACTER_SELECT = `SELECT c.id, c.theme_id AS themeId, c.shop_id AS shopId, c.name,
    c.gender_hint AS genderHint, c.archetype, c.summary, c.bio, c.difficulty,
    c.fit_tags AS fitTags, c.is_cross_gender AS isCrossGender, c.emotional_line AS emotionalLine,
    c.intimacy_level AS intimacyLevel, c.portrait_url AS portraitUrl, c.sort_no AS sortNo,
    c.status
  FROM theme_character c`;

const COSTUME_SELECT = `SELECT k.id, k.theme_id AS themeId, k.character_id AS characterId,
    k.name, k.image_url AS imageUrl, k.rentable, k.sizes, k.price_delta AS priceDelta,
    k.sort_no AS sortNo, k.status
  FROM theme_costume k`;

export interface IntentCharacterView {
  id: string;
  name: string;
  archetype: string;
  difficulty: number;
  portraitUrl: string | null;
  costumeCount: number;
  tryonable: boolean;
}

export interface IntentItemView {
  characterId: string;
  name: string;
  archetype: string;
  rank: number;
  status: string;
  /** 门店未确认前只显示「已登记」，不暗示已分配到角色 */
  statusText: string;
}

/** 角色 / 服装 / 选角意愿（B2.6 第一阶段） */
@Injectable()
export class CharactersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
    private readonly casting: CastingService,
  ) {}

  /** 门店级「基础换装是否含票价」：默认 false，页面不承诺含服装（Q-10） */
  async getCostumeIncluded(shopId: number): Promise<boolean> {
    const row = await this.db.queryOne<{ costumeIncluded: number }>(
      'SELECT costume_included AS costumeIncluded FROM shop_rule_config WHERE shop_id = ?',
      [shopId],
    );
    return Number(row?.costumeIncluded ?? 0) === 1;
  }

  /** 公开角色图鉴：默认只返回上架角色，缺服装的角色也可展示（tryonable=false） */
  async listThemeCharacters(themeId: string) {
    const theme = await this.db.queryOne<{
      id: number;
      shopId: number;
      name: string;
      shopName: string;
    }>(
      `SELECT t.id, t.shop_id AS shopId, t.name, s.name AS shopName
         FROM theme t JOIN shop s ON s.id = t.shop_id
        WHERE t.id = ? AND t.status = 'ACTIVE' AND t.review_status = 'APPROVED'
          AND s.status = 'ACTIVE'`,
      [Number(themeId)],
    );
    if (!theme) {
      throw new NotFoundException({ code: 40400, message: '主题不存在或已停售' });
    }
    return {
      themeId: String(theme.id),
      themeName: theme.name,
      shopId: String(theme.shopId),
      shopName: theme.shopName,
      costumeIncluded: await this.getCostumeIncluded(theme.shopId),
      characters: await this.loadCharactersByTheme(theme.id),
    };
  }

  /** 角色半屏：角色 + 服装 + 主题/门店铺垫信息 */
  async getPublicCharacter(characterId: string) {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `${CHARACTER_SELECT}
         JOIN theme t ON t.id = c.theme_id
         JOIN shop s ON s.id = c.shop_id
        WHERE c.id = ? AND c.status = 'ONLINE'
          AND t.status = 'ACTIVE' AND t.review_status = 'APPROVED' AND s.status = 'ACTIVE'`,
      [Number(characterId)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '角色不存在或已下架' });
    }
    const themeInfo = await this.db.queryOne<{ id: number; name: string; shopName: string }>(
      `SELECT t.id, t.name, s.name AS shopName
         FROM theme t JOIN shop s ON s.id = t.shop_id WHERE t.id = ?`,
      [Number(row.themeId)],
    );
    const costumes = await this.loadCostumes([Number(characterId)], true);
    return {
      ...this.mapPublicCharacter(row, costumes.get(Number(characterId)) ?? []),
      themeId: String(row.themeId),
      themeName: themeInfo?.name ?? '',
      shopId: String(row.shopId),
      shopName: themeInfo?.shopName ?? '',
      costumeIncluded: await this.getCostumeIncluded(Number(row.shopId)),
    };
  }

  /** 供公开主题详情复用：一次取完主题下的上架角色与服装 */
  async loadPublicCharacters(themeId: number) {
    return this.loadCharactersByTheme(themeId);
  }

  private async loadCharactersByTheme(themeId: number) {
    const rows = await this.db.query<Record<string, unknown>>(
      `${CHARACTER_SELECT} WHERE c.theme_id = ? AND c.status = 'ONLINE'
        ORDER BY c.sort_no, c.id`,
      [themeId],
    );
    if (!rows.length) {
      return [];
    }
    const costumeMap = await this.loadCostumes(
      rows.map((row) => Number(row.id)),
      true,
    );
    return rows.map((row) =>
      this.mapPublicCharacter(row, costumeMap.get(Number(row.id)) ?? []),
    );
  }

  private async loadCostumes(characterIds: number[], onlineOnly: boolean) {
    const map = new Map<number, Array<Record<string, unknown>>>();
    if (!characterIds.length) {
      return map;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `${COSTUME_SELECT}
        WHERE k.character_id IN (${characterIds.map(() => '?').join(',')})
          ${onlineOnly ? "AND k.status = 'ONLINE'" : ''}
        ORDER BY k.sort_no, k.id`,
      characterIds,
    );
    for (const row of rows) {
      const list = map.get(Number(row.characterId)) ?? [];
      list.push(this.mapCostume(row));
      map.set(Number(row.characterId), list);
    }
    return map;
  }

  private mapCostume(row: Record<string, unknown>) {
    return {
      id: String(row.id),
      name: row.name,
      imageUrl: (row.imageUrl as string | null) ?? null,
      rentable: Number(row.rentable ?? 0) === 1,
      sizes: String(row.sizes ?? ''),
      priceDelta: Number(row.priceDelta ?? 0),
      sortNo: Number(row.sortNo ?? 0),
      status: row.status,
    };
  }

  private mapPublicCharacter(row: Record<string, unknown>, costumes: Array<Record<string, unknown>>) {
    return {
      id: String(row.id),
      name: row.name,
      genderHint: row.genderHint,
      archetype: row.archetype,
      summary: row.summary,
      bio: row.bio,
      difficulty: Number(row.difficulty ?? 0),
      fitTags: splitFitTags(row.fitTags as string),
      isCrossGender: Number(row.isCrossGender ?? 0) === 1,
      emotionalLine: row.emotionalLine,
      intimacyLevel: Number(row.intimacyLevel ?? 0),
      portraitUrl: (row.portraitUrl as string | null) ?? null,
      costumeCount: costumes.length,
      tryonable: costumes.length > 0,
      costumes,
    };
  }

  // ---------------------------------------------------------------- 门店端

  async listForStore(user: AuthUser, themeId: string) {
    const theme = await this.loadThemeForStore(user, themeId);
    const rows = await this.db.query<Record<string, unknown>>(
      `${CHARACTER_SELECT} WHERE c.theme_id = ? ORDER BY c.sort_no, c.id`,
      [Number(themeId)],
    );
    const costumeMap = await this.loadCostumes(
      rows.map((row) => Number(row.id)),
      false,
    );
    return {
      themeId: String(theme.id),
      themeName: theme.name,
      costumeIncluded: await this.getCostumeIncluded(theme.shopId),
      characters: rows.map((row) => ({
        ...this.mapPublicCharacter(row, costumeMap.get(Number(row.id)) ?? []),
        sortNo: Number(row.sortNo ?? 0),
        status: row.status,
      })),
    };
  }

  async saveForStore(user: AuthUser, themeId: string, dto: SaveCharactersDto) {
    const theme = await this.loadThemeForStore(user, themeId);
    const normalized = this.normalizeCharacters(dto);
    const existing = await this.db.query<{ id: number }>(
      'SELECT id FROM theme_character WHERE theme_id = ?',
      [Number(themeId)],
    );
    const existingIds = new Set(existing.map((row) => Number(row.id)));
    const existingCostumes = await this.db.query<{ id: number; characterId: number }>(
      `SELECT id, character_id AS characterId FROM theme_costume WHERE theme_id = ?`,
      [Number(themeId)],
    );
    const existingCostumeIds = new Set(existingCostumes.map((row) => Number(row.id)));

    for (const item of normalized) {
      if (item.id !== null && !existingIds.has(item.id)) {
        throw new UnprocessableEntityException({ code: 42200, message: '角色不属于当前主题' });
      }
      for (const costume of item.costumes) {
        if (costume.id !== null && !existingCostumeIds.has(costume.id)) {
          throw new UnprocessableEntityException({ code: 42200, message: '服装不属于当前主题' });
        }
      }
    }

    const keptCharacterIds = await this.db.transaction(async (runner) => {
      const kept: number[] = [];
      for (const [index, item] of normalized.entries()) {
        const characterId = await this.writeCharacter(runner, theme, item, index);
        kept.push(characterId);
        await this.writeCostumes(runner, theme, characterId, item.costumes);
      }
      await this.offlineMissingCharacters(runner, Number(themeId), kept);
      return kept;
    });

    await this.audit.write({
      shopId: theme.shopId,
      actor: user,
      action: 'THEME_CHARACTER_UPDATE',
      objectType: 'theme',
      objectId: Number(themeId),
      before: { characterCount: existingIds.size, costumeCount: existingCostumeIds.size },
      after: {
        characterCount: keptCharacterIds.length,
        characterNames: normalized.map((item) => item.name),
      },
    });

    return this.listForStore(user, themeId);
  }

  private async loadThemeForStore(user: AuthUser, themeId: string) {
    const theme = await this.db.queryOne<{ id: number; shopId: number; name: string }>(
      'SELECT id, shop_id AS shopId, name FROM theme WHERE id = ?',
      [Number(themeId)],
    );
    if (!theme) {
      throw new NotFoundException({ code: 40400, message: '主题不存在' });
    }
    assertShopAccess(user, theme.shopId);
    return theme;
  }

  private normalizeCharacters(dto: SaveCharactersDto): NormalizedCharacter[] {
    const list = Array.isArray(dto.characters) ? dto.characters : [];
    if (list.length > 20) {
      throw new UnprocessableEntityException({ code: 42200, message: '单主题最多 20 个角色' });
    }
    const names = new Set<string>();
    return list.map((item) => {
      const id = item.id ? Number(item.id) : null;
      if (item.id && (!Number.isInteger(id) || Number(id) <= 0)) {
        throw new UnprocessableEntityException({ code: 42200, message: '角色 ID 不合法' });
      }
      const name = String(item.name ?? '').trim();
      if (name.length < 1 || name.length > 20) {
        throw new UnprocessableEntityException({ code: 42200, message: '角色名需为 1-20 个字' });
      }
      if (names.has(name)) {
        throw new UnprocessableEntityException({ code: 42200, message: '同一主题角色名不可重复' });
      }
      names.add(name);
      const summary = String(item.summary ?? '').trim();
      if (summary.length > 40) {
        throw new UnprocessableEntityException({ code: 42200, message: '角色一句话介绍最多 40 个字' });
      }
      const bio = String(item.bio ?? '').trim();
      if (bio.length > 300) {
        throw new UnprocessableEntityException({ code: 42200, message: '角色介绍最多 300 个字' });
      }
      const difficulty = Number(item.difficulty ?? 3);
      if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5) {
        throw new UnprocessableEntityException({ code: 42200, message: '扮演难度需为 1-5' });
      }
      const intimacyLevel = Number(item.intimacyLevel ?? 0);
      if (!Number.isInteger(intimacyLevel) || intimacyLevel < 0 || intimacyLevel > 3) {
        throw new UnprocessableEntityException({ code: 42200, message: '互动强度需为 0-3' });
      }
      const genderHint = item.genderHint ?? 'ANY';
      if (!['MALE', 'FEMALE', 'ANY'].includes(genderHint)) {
        throw new UnprocessableEntityException({ code: 42200, message: '性别提示不合法' });
      }
      const emotionalLine = item.emotionalLine ?? 'NONE';
      if (!['NONE', 'LIGHT', 'HEAVY'].includes(emotionalLine)) {
        throw new UnprocessableEntityException({ code: 42200, message: '情感线强度不合法' });
      }
      const fitTags = joinFitTags(item.fitTags);
      if (splitFitTags(fitTags).some((tag) => tag.length > 8)) {
        throw new UnprocessableEntityException({ code: 42200, message: '每个适配标签最多 8 个字' });
      }
      const costumes = Array.isArray(item.costumes) ? item.costumes : [];
      if (costumes.length > 8) {
        throw new UnprocessableEntityException({ code: 42200, message: '单个角色最多 8 套服装' });
      }
      return {
        id,
        name,
        genderHint: genderHint as 'MALE' | 'FEMALE' | 'ANY',
        archetype: String(item.archetype ?? '').trim().slice(0, 20),
        summary,
        bio,
        difficulty,
        fitTags,
        isCrossGender: item.isCrossGender ? 1 : 0,
        emotionalLine: emotionalLine as 'NONE' | 'LIGHT' | 'HEAVY',
        intimacyLevel,
        portraitUrl: String(item.portraitUrl ?? '').trim() || null,
        status: item.status === 'OFFLINE' ? 'OFFLINE' : 'ONLINE',
        costumes: costumes.map((costume, index) => {
          const costumeId = costume.id ? Number(costume.id) : null;
          if (costume.id && (!Number.isInteger(costumeId) || Number(costumeId) <= 0)) {
            throw new UnprocessableEntityException({ code: 42200, message: '服装 ID 不合法' });
          }
          const costumeName = String(costume.name ?? '').trim();
          if (costumeName.length < 1 || costumeName.length > 30) {
            throw new UnprocessableEntityException({ code: 42200, message: '服装名需为 1-30 个字' });
          }
          const sizes = String(costume.sizes ?? '').trim();
          if (sizes.length > 30) {
            throw new UnprocessableEntityException({ code: 42200, message: '尺码说明最多 30 个字' });
          }
          const priceDelta = Number(costume.priceDelta ?? 0);
          if (!Number.isInteger(priceDelta) || priceDelta < 0 || priceDelta > 1000000) {
            throw new UnprocessableEntityException({ code: 42200, message: '加价需为 0-10000 元的整数分' });
          }
          return {
            id: costumeId,
            name: costumeName,
            imageUrl: String(costume.imageUrl ?? '').trim() || null,
            rentable: costume.rentable ? 1 : 0,
            sizes,
            priceDelta,
            sortNo: Number.isInteger(costume.sortNo) ? Number(costume.sortNo) : index,
            status: costume.status === 'OFFLINE' ? 'OFFLINE' : 'ONLINE',
          };
        }),
      };
    });
  }

  private async writeCharacter(
    runner: QueryRunner,
    theme: { id: number; shopId: number },
    item: NormalizedCharacter,
    index: number,
  ): Promise<number> {
    if (item.id) {
      const result = (await runner.query(
        `UPDATE theme_character SET name = ?, gender_hint = ?, archetype = ?, summary = ?, bio = ?,
           difficulty = ?, fit_tags = ?, is_cross_gender = ?, emotional_line = ?, intimacy_level = ?,
           portrait_url = ?, sort_no = ?, status = ?
         WHERE id = ? AND theme_id = ?`,
        [
          item.name,
          item.genderHint,
          item.archetype,
          item.summary,
          item.bio,
          item.difficulty,
          item.fitTags,
          item.isCrossGender,
          item.emotionalLine,
          item.intimacyLevel,
          item.portraitUrl,
          index,
          item.status,
          item.id,
          theme.id,
        ],
      )) as { affectedRows?: number };
      if (Number(result.affectedRows ?? 0) === 0) {
        throw new UnprocessableEntityException({ code: 42200, message: '角色已被修改，请刷新后重试' });
      }
      return item.id;
    }
    const inserted = (await runner.query(
      `INSERT INTO theme_character
         (theme_id, shop_id, name, gender_hint, archetype, summary, bio, difficulty, fit_tags,
          is_cross_gender, emotional_line, intimacy_level, portrait_url, sort_no, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        theme.id,
        theme.shopId,
        item.name,
        item.genderHint,
        item.archetype,
        item.summary,
        item.bio,
        item.difficulty,
        item.fitTags,
        item.isCrossGender,
        item.emotionalLine,
        item.intimacyLevel,
        item.portraitUrl,
        index,
        item.status,
      ],
    )) as { insertId?: number };
    return Number(inserted.insertId ?? 0);
  }

  private async writeCostumes(
    runner: QueryRunner,
    theme: { id: number; shopId: number },
    characterId: number,
    costumes: NormalizedCostume[],
  ): Promise<void> {
    const kept: number[] = [];
    for (const costume of costumes) {
      if (costume.id) {
        const result = (await runner.query(
          `UPDATE theme_costume SET character_id = ?, name = ?, image_url = ?, rentable = ?,
             sizes = ?, price_delta = ?, sort_no = ?, status = ?
           WHERE id = ? AND theme_id = ?`,
          [
            characterId,
            costume.name,
            costume.imageUrl,
            costume.rentable,
            costume.sizes,
            costume.priceDelta,
            costume.sortNo,
            costume.status,
            costume.id,
            theme.id,
          ],
        )) as { affectedRows?: number };
        if (Number(result.affectedRows ?? 0) === 0) {
          throw new UnprocessableEntityException({ code: 42200, message: '服装已被修改，请刷新后重试' });
        }
        kept.push(costume.id);
        continue;
      }
      const inserted = (await runner.query(
        `INSERT INTO theme_costume
           (theme_id, character_id, shop_id, name, image_url, rentable, sizes, price_delta,
            sort_no, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          theme.id,
          characterId,
          theme.shopId,
          costume.name,
          costume.imageUrl,
          costume.rentable,
          costume.sizes,
          costume.priceDelta,
          costume.sortNo,
          costume.status,
        ],
      )) as { insertId?: number };
      kept.push(Number(inserted.insertId ?? 0));
    }
    await this.offlineMissingCostumes(runner, characterId, kept);
  }

  /** 门店保存是「全量覆盖」：未提交的角色/服装一律下架，不物理删除 */
  private async offlineMissingCharacters(
    runner: QueryRunner,
    themeId: number,
    keptIds: number[],
  ): Promise<void> {
    const params: unknown[] = [themeId];
    let sql = `UPDATE theme_character SET status = 'OFFLINE' WHERE theme_id = ?`;
    if (keptIds.length) {
      sql += ` AND id NOT IN (${keptIds.map(() => '?').join(',')})`;
      params.push(...keptIds);
    }
    await runner.query(sql, params);
  }

  private async offlineMissingCostumes(
    runner: QueryRunner,
    characterId: number,
    keptIds: number[],
  ): Promise<void> {
    const params: unknown[] = [characterId];
    let sql = `UPDATE theme_costume SET status = 'OFFLINE' WHERE character_id = ?`;
    if (keptIds.length) {
      sql += ` AND id NOT IN (${keptIds.map(() => '?').join(',')})`;
      params.push(...keptIds);
    }
    await runner.query(sql, params);
  }

  // ---------------------------------------------------------------- 玩家选角意愿

  /** 我的角色：可登记订单 + 已登记意愿（不改订单状态、不锁座） */
  async listMyIntentOrders(user: AuthUser) {
    const wxUserId = this.requireWxUser(user);
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT o.id AS orderId, o.order_no AS orderNo, o.status AS orderStatus,
              s.id AS slotId, s.start_at AS slotStartAt, s.theme_id AS themeId,
              t.name AS themeName, sh.name AS shopName
         FROM booking_order o
         JOIN slot s ON s.id = o.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN shop sh ON sh.id = o.shop_id
        WHERE o.user_id = ?
          AND (s.start_at >= ?
               OR EXISTS (SELECT 1 FROM theme_character_intent i
                           WHERE i.order_id = o.id AND i.status = 'REGISTERED'))
          AND (EXISTS (SELECT 1 FROM theme_character c
                        WHERE c.theme_id = s.theme_id AND c.status = 'ONLINE')
               OR EXISTS (SELECT 1 FROM theme_character_intent i
                           WHERE i.order_id = o.id AND i.status = 'REGISTERED'))
        ORDER BY s.start_at ASC
        LIMIT 10`,
      [Number(user.userId), addMinutes(nowLocal(), -120)],
    );
    if (!rows.length) {
      return { list: [] as Array<Record<string, unknown>> };
    }
    const themeIds = [...new Set(rows.map((row) => Number(row.themeId)))];
    const orderIds = rows.map((row) => Number(row.orderId));
    const [characters, intents, castViews] = await Promise.all([
      this.loadIntentCharacters(themeIds),
      this.loadOrderIntents(orderIds),
      this.casting.loadPlayerCastViews(orderIds),
    ]);
    return {
      list: rows.map((row) =>
        this.buildIntentOrderView(
          row,
          characters.get(Number(row.themeId)) ?? [],
          intents.get(Number(row.orderId)) ?? [],
          castViews.get(Number(row.orderId)),
        ),
      ),
    };
  }

  async getOrderIntentState(user: AuthUser, orderId: string) {
    const context = await this.requirePlayerOrder(user, orderId);
    const characters = await this.loadIntentCharacters([context.order.themeId]);
    const intents = await this.loadOrderIntents([Number(orderId)]);
    const castViews = await this.casting.loadPlayerCastViews([Number(orderId)]);
    return this.buildIntentOrderView(
      {
        orderId: context.order.orderId,
        orderNo: context.order.orderNo,
        orderStatus: context.order.status,
        slotId: context.order.slotId,
        slotStartAt: context.order.slotStartAt,
        themeId: context.order.themeId,
        themeName: context.order.themeName,
        shopName: context.order.shopName,
      },
      characters.get(Number(context.order.themeId)) ?? [],
      intents.get(Number(orderId)) ?? [],
      castViews.get(Number(orderId)),
    );
  }

  /** 提交意愿：首次登记 editNo=1，修改一次 editNo=2；只写意愿表，不动订单与座位 */
  async saveOrderIntents(user: AuthUser, orderId: string, characterIds: unknown) {
    const context = await this.requirePlayerOrder(user, orderId);
    const { ids, error } = normalizeCharacterIds(characterIds);
    if (error) {
      throw new UnprocessableEntityException({ code: 42200, message: error });
    }
    const editNoRow = await this.db.queryOne<{ editNo: number }>(
      'SELECT COALESCE(MAX(edit_no), 0) AS editNo FROM theme_character_intent WHERE order_id = ?',
      [Number(orderId)],
    );
    const currentEditNo = Number(editNoRow?.editNo ?? 0);
    const castView = (await this.casting.loadPlayerCastViews([Number(orderId)])).get(
      Number(orderId),
    );
    if (castView?.resolution.activeCastId) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '门店已为你分配角色，如需调整请在开场前 4 小时前申请更换',
      });
    }
    // 门店释放后必须能重新登记，且不消耗玩家的修改次数（修复一期 edit_no>=2 死角）
    const releasedSinceSubmit = castView?.resolution.state === 'RELEASED';
    const state = intentEditState({
      slotStartAt: context.order.slotStartAt,
      orderStatus: context.order.status,
      editNo: currentEditNo,
      releasedSinceSubmit,
    });
    if (!state.editable) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: state.reason ?? '当前订单不可登记角色意愿',
      });
    }

    const characters = await this.db.query<{ id: number }>(
      `SELECT id FROM theme_character
        WHERE theme_id = ? AND status = 'ONLINE' AND id IN (${ids.map(() => '?').join(',')})`,
      [Number(context.order.themeId), ...ids],
    );
    if (characters.length !== ids.length) {
      throw new UnprocessableEntityException({ code: 42200, message: '所选角色已下架，请刷新后重试' });
    }

    const editNo = nextEditNo({ currentEditNo, releasedSinceSubmit });
    await this.db.transaction(async (runner) => {
      await runner.query(
        `UPDATE theme_character_intent SET status = 'CANCELLED'
          WHERE order_id = ? AND status = 'REGISTERED'
            AND character_id NOT IN (${ids.map(() => '?').join(',')})`,
        [Number(orderId), ...ids],
      );
      for (const [index, characterId] of ids.entries()) {
        await runner.query(
          `INSERT INTO theme_character_intent
             (order_id, wx_user_id, theme_id, slot_id, character_id, rank_no, status, edit_no)
           VALUES (?, ?, ?, ?, ?, ?, 'REGISTERED', ?)
           ON DUPLICATE KEY UPDATE
             rank_no = VALUES(rank_no), status = 'REGISTERED', edit_no = VALUES(edit_no),
             wx_user_id = VALUES(wx_user_id), theme_id = VALUES(theme_id),
             slot_id = VALUES(slot_id), updated_at = NOW(3)`,
          [
            Number(orderId),
            Number(user.wxUserId),
            context.order.themeId,
            context.order.slotId,
            characterId,
            index + 1,
            editNo,
          ],
        );
      }
    });

    return this.getOrderIntentState(user, orderId);
  }

  private buildIntentOrderView(
    row: Record<string, unknown>,
    characters: IntentCharacterView[],
    intents: IntentRow[],
    castView?: OrderPlayerCastView,
  ) {
    const editNo = intents.reduce((max, item) => Math.max(max, item.editNo), 0);
    // 门店释放后（无 active 分配且释放晚于最后一次提交）允许重新登记且不增 edit_no
    const releasedSinceSubmit = castView?.resolution.state === 'RELEASED';
    const state = intentEditState({
      slotStartAt: row.slotStartAt ? String(row.slotStartAt) : null,
      orderStatus: String(row.orderStatus ?? ''),
      editNo,
      releasedSinceSubmit,
    });
    const hasActiveCast = Boolean(castView?.resolution.activeCastId);
    const change = castChangeState({
      slotStartAt: row.slotStartAt ? String(row.slotStartAt) : null,
      orderStatus: String(row.orderStatus ?? ''),
      changeUsed: castView?.resolution.changeUsed ?? false,
      hasActiveCast,
    });
    return {
      orderId: String(row.orderId),
      orderNo: row.orderNo ?? '',
      themeId: String(row.themeId),
      themeName: row.themeName ?? '',
      shopName: row.shopName ?? '',
      slotId: String(row.slotId),
      slotStartAt: row.slotStartAt
        ? `${String(row.slotStartAt).slice(0, 19).replace(' ', 'T')}+08:00`
        : null,
      orderStatus: String(row.orderStatus ?? ''),
      characters: characters.map((item) => ({ ...item })),
      intents: intents
        .filter((item) => item.status === 'REGISTERED')
        .sort((a, b) => a.rank - b.rank)
        .map((item) => ({
          characterId: String(item.characterId),
          name: item.name ?? '',
          archetype: item.archetype ?? '',
          rank: item.rank,
          status: item.status,
          statusText: '已登记',
        })),
      // 玩家 5 态：未登记 / 已登记 / 已分配 / 已更换 / 已释放
      castState: castView?.resolution.state ?? 'NOT_REGISTERED',
      castStateText: castView?.resolution.stateText ?? '未登记',
      castHint: castView?.resolution.hint ?? '',
      // 门店拒绝后的结果标签（不新增状态）
      unmatched: castView?.resolution.unmatched ?? false,
      unmatchedReason: castView?.resolution.unmatchedReason ?? '',
      cast: castView?.character
        ? {
            ...castView.character,
            changeRequested: castView.resolution.changeRequested,
            changeUsed: castView.resolution.changeUsed,
            changeEditable: change.editable,
            changeBlockedReason: change.reason,
            changeDeadline: change.deadline,
          }
        : null,
      changeUsed: castView?.resolution.changeUsed ?? false,
      changeEditable: change.editable,
      changeBlockedReason: change.reason,
      changeDeadline: change.deadline,
      editNo,
      editable: state.editable && characters.length > 0 && !hasActiveCast,
      editDeadline: state.deadline,
      blockedReason:
        characters.length === 0
          ? '本主题暂未开放可扮演角色'
          : hasActiveCast
            ? castView?.resolution.hint || '门店已分配角色'
            : state.reason,
    };
  }

  private async loadIntentCharacters(themeIds: number[]) {
    const map = new Map<number, IntentCharacterView[]>();
    if (!themeIds.length) {
      return map;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT c.id, c.theme_id AS themeId, c.name, c.archetype, c.difficulty,
              c.portrait_url AS portraitUrl,
              (SELECT COUNT(*) FROM theme_costume k
                WHERE k.character_id = c.id AND k.status = 'ONLINE') AS costumeCount
         FROM theme_character c
        WHERE c.theme_id IN (${themeIds.map(() => '?').join(',')}) AND c.status = 'ONLINE'
        ORDER BY c.sort_no, c.id`,
      themeIds,
    );
    for (const row of rows) {
      const list = map.get(Number(row.themeId)) ?? [];
      const costumeCount = Number(row.costumeCount ?? 0);
      list.push({
        id: String(row.id),
        name: String(row.name),
        archetype: String(row.archetype ?? ''),
        difficulty: Number(row.difficulty ?? 0),
        portraitUrl: (row.portraitUrl as string | null) ?? null,
        costumeCount,
        tryonable: costumeCount > 0,
      });
      map.set(Number(row.themeId), list);
    }
    return map;
  }

  private async loadOrderIntents(orderIds: number[]) {
    const map = new Map<number, IntentRow[]>();
    if (!orderIds.length) {
      return map;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT i.order_id AS orderId, i.character_id AS characterId, i.rank_no AS rankNo,
              i.status, i.edit_no AS editNo, c.name, c.archetype
         FROM theme_character_intent i
         LEFT JOIN theme_character c ON c.id = i.character_id
        WHERE i.order_id IN (${orderIds.map(() => '?').join(',')})
        ORDER BY i.rank_no, i.id`,
      orderIds,
    );
    for (const row of rows) {
      const list = map.get(Number(row.orderId)) ?? [];
      list.push({
        characterId: Number(row.characterId),
        name: row.name ? String(row.name) : '',
        archetype: row.archetype ? String(row.archetype) : '',
        rank: Number(row.rankNo ?? 0),
        status: String(row.status),
        editNo: Number(row.editNo ?? 1),
      });
      map.set(Number(row.orderId), list);
    }
    return map;
  }

  private requireWxUser(user: AuthUser): number {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!wxUserId) {
      throw new ForbiddenException({ code: 40300, message: '仅小程序玩家可登记角色意愿' });
    }
    return wxUserId;
  }

  private async requirePlayerOrder(user: AuthUser, orderId: string) {
    const wxUserId = this.requireWxUser(user);
    const order = await this.orders.loadOrder(Number(orderId), user);
    if (!order.userId || String(order.userId) !== user.userId) {
      throw new ForbiddenException({ code: 40300, message: '只能登记自己订单的角色意愿' });
    }
    if (!order.themeId || !order.slotId) {
      throw new UnprocessableEntityException({ code: 42200, message: '订单缺少主题或场次信息' });
    }
    return { order, wxUserId };
  }
}
interface IntentRow {
  characterId: number;
  name: string;
  archetype: string;
  rank: number;
  status: string;
  editNo: number;
}

interface NormalizedCostume {
  id: number | null;
  name: string;
  imageUrl: string | null;
  rentable: number;
  sizes: string;
  priceDelta: number;
  sortNo: number;
  status: 'ONLINE' | 'OFFLINE';
}

interface NormalizedCharacter {
  id: number | null;
  name: string;
  genderHint: 'MALE' | 'FEMALE' | 'ANY';
  archetype: string;
  summary: string;
  bio: string;
  difficulty: number;
  fitTags: string;
  isCrossGender: number;
  emotionalLine: 'NONE' | 'LIGHT' | 'HEAVY';
  intimacyLevel: number;
  portraitUrl: string | null;
  status: 'ONLINE' | 'OFFLINE';
  costumes: NormalizedCostume[];
}
