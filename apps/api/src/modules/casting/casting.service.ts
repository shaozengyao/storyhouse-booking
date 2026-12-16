import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { addMinutes, nowLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { INTENT_ALLOWED_ORDER_STATUS, intentEditState } from '../characters/character-intent.util';
import { OrdersService } from '../orders/orders.service';
import {
  CAST_CHANGE_WINDOW_MINUTES,
  castChangeState,
  normalizeReleaseReason,
  releasedSinceLastSubmit,
  resolvePlayerCastState,
  type CastRowLite,
  type PlayerCastResolution,
} from './character-cast.util';
import type { AssignCastDto, ReleaseCastDto } from './dto/casting.dto';

const CAST_SELECT = `SELECT k.id, k.shop_id AS shopId, k.slot_id AS slotId, k.theme_id AS themeId,
    k.character_id AS characterId, k.order_id AS orderId, k.wx_user_id AS wxUserId,
    k.status, k.active_flag AS activeFlag, k.change_requested AS changeRequested,
    k.change_reason AS changeReason, k.release_cause AS releaseCause,
    k.release_reason AS releaseReason, k.assigned_by AS assignedBy,
    k.assigned_at AS assignedAt, k.released_by AS releasedBy, k.released_at AS releasedAt
  FROM slot_character_cast k`;

/** 场次不允许再调整角色的状态（开场后只记录最终结果，不做临场换角） */
const CAST_LOCKED_SLOT_STATUS = ['IN_PROGRESS', 'RESETTING', 'DONE', 'CANCELLED'];

interface CastCharacterCard {
  id: string;
  name: string;
  archetype: string;
  portraitUrl: string | null;
  costumeCount: number;
}

export interface OrderPlayerCastView {
  resolution: PlayerCastResolution;
  character: CastCharacterCard | null;
  casts: CastRowLite[];
}

/** B2.6 二期 2a：场次角色分配（门店选角工作台 + 玩家 5 态） */
@Injectable()
export class CastingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
  ) {}

  // ---------------------------------------------------------------- 门店工作台

  /** 一场一屏：角色池 + 已分配 + 全部意愿（AC-P2-01） */
  async getBoard(user: AuthUser, slotId: string) {
    const slot = await this.loadSlotForStore(user, slotId);
    await this.releaseOrderCancelledCasts(slot.shopId, slot.id);
    const [characterRows, castRows, orderRows, intentRows] = await Promise.all([
      this.db.query<Record<string, unknown>>(
        `SELECT c.id, c.name, c.archetype, c.difficulty, c.portrait_url AS portraitUrl
           FROM theme_character c
          WHERE c.theme_id = ? AND c.status = 'ONLINE'
          ORDER BY c.sort_no, c.id`,
        [slot.themeId],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT k.id, k.character_id AS characterId, k.order_id AS orderId,
                k.change_requested AS changeRequested, k.change_reason AS changeReason,
                k.source, k.assigned_at AS assignedAt,
                o.order_no AS orderNo, o.contact_name AS contactName, c.name AS characterName
           FROM slot_character_cast k
           JOIN booking_order o ON o.id = k.order_id
           LEFT JOIN theme_character c ON c.id = k.character_id
          WHERE k.slot_id = ? AND k.active_flag = 1`,
        [slot.id],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT o.id, o.order_no AS orderNo, o.status, o.seats,
                o.contact_name AS contactName, o.user_id AS userId
           FROM booking_order o
          WHERE o.slot_id = ? AND o.status <> 'CANCELLED'
          ORDER BY o.created_at, o.id`,
        [slot.id],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT i.order_id AS orderId, i.character_id AS characterId, i.rank_no AS rankNo,
                c.name, c.archetype
           FROM theme_character_intent i
           LEFT JOIN theme_character c ON c.id = i.character_id
          WHERE i.slot_id = ? AND i.status = 'REGISTERED'
          ORDER BY i.rank_no, i.id`,
        [slot.id],
      ),
    ]);

    const castByCharacter = new Map<number, Record<string, unknown>>();
    const castByOrder = new Map<number, Record<string, unknown>>();
    for (const row of castRows) {
      castByCharacter.set(Number(row.characterId), row);
      castByOrder.set(Number(row.orderId), row);
    }
    const intentsByOrder = new Map<number, Array<Record<string, unknown>>>();
    for (const row of intentRows) {
      const list = intentsByOrder.get(Number(row.orderId)) ?? [];
      list.push(row);
      intentsByOrder.set(Number(row.orderId), list);
    }

    const window = this.buildWindow(slot);
    const characters = characterRows.map((row) => {
      const cast = castByCharacter.get(Number(row.id)) ?? null;
      return {
        id: String(row.id),
        name: String(row.name ?? ''),
        archetype: String(row.archetype ?? ''),
        difficulty: Number(row.difficulty ?? 0),
        portraitUrl: (row.portraitUrl as string | null) ?? null,
        cast: cast ? this.mapBoardCast(cast) : null,
      };
    });
    const orders = orderRows.map((row) => {
      const cast = castByOrder.get(Number(row.id)) ?? null;
      const intents = (intentsByOrder.get(Number(row.id)) ?? []).map((item) => ({
        characterId: String(item.characterId),
        name: String(item.name ?? ''),
        archetype: String(item.archetype ?? ''),
        rank: Number(item.rankNo ?? 0),
      }));
      return {
        orderId: String(row.id),
        orderNo: String(row.orderNo ?? ''),
        playerName: String(row.contactName ?? ''),
        orderStatus: String(row.status ?? ''),
        seats: Number(row.seats ?? 0),
        intents,
        cast: cast ? this.mapBoardCast(cast) : null,
        stateText: cast
          ? Number(cast.changeRequested ?? 0) === 1
            ? '已更换（待处理）'
            : '已分配'
          : intents.length
            ? '已登记'
            : '未登记',
      };
    });

    return {
      slot: {
        id: String(slot.id),
        shopId: String(slot.shopId),
        themeId: String(slot.themeId),
        themeName: slot.themeName,
        roomName: slot.roomName,
        startAt: toIso(slot.startAt),
        status: slot.status,
        soldSeats: slot.soldSeats,
        maxPlayers: slot.maxPlayers,
      },
      window,
      stats: {
        characterCount: characters.length,
        assignedCount: characters.filter((item) => item.cast).length,
        orderCount: orders.length,
        pendingOrderCount: orders.filter((item) => !item.cast && item.intents.length > 0).length,
      },
      characters,
      orders,
    };
  }

  /** 分配 / 改派：同一事务内先释放旧角色再占用新角色（AC-P2-02/03） */
  async assign(user: AuthUser, slotId: string, dto: AssignCastDto) {
    const slot = await this.loadSlotForStore(user, slotId);
    this.assertOperable(slot);
    // 先收敛已取消订单占着的角色，避免误判「角色刚被分配」
    await this.releaseOrderCancelledCasts(slot.shopId, slot.id);
    const characterId = this.parseId(dto.characterId, '角色');
    const orderId = this.parseId(dto.orderId, '订单');

    const character = await this.db.queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM theme_character
        WHERE id = ? AND theme_id = ? AND status = 'ONLINE'`,
      [characterId, slot.themeId],
    );
    if (!character) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '角色不存在或已下架，请刷新后重试',
      });
    }
    const order = await this.db.queryOne<{
      id: number;
      orderNo: string;
      status: string;
      contactName: string;
      wxUserId: number | null;
    }>(
      `SELECT id, order_no AS orderNo, status, contact_name AS contactName,
              wx_user_id AS wxUserId
         FROM booking_order WHERE id = ? AND slot_id = ? AND shop_id = ?`,
      [orderId, slot.id, slot.shopId],
    );
    if (!order) {
      throw new UnprocessableEntityException({ code: 42200, message: '订单不属于该场次' });
    }
    if (!(INTENT_ALLOWED_ORDER_STATUS as readonly string[]).includes(order.status)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '订单已结束或已取消，无法分配角色',
      });
    }

    const current = await this.db.queryOne<{
      id: number;
      characterId: number;
      changeRequested: number;
    }>(
      `SELECT id, character_id AS characterId, change_requested AS changeRequested
         FROM slot_character_cast WHERE order_id = ? AND active_flag = 1`,
      [orderId],
    );
    if (current && Number(current.characterId) === characterId) {
      // 幂等：已把该角色分配给该单，不重复写审计
      return this.getBoard(user, slotId);
    }
    const fromIntent = await this.db.queryOne<{ ok: number }>(
      `SELECT 1 AS ok FROM theme_character_intent
        WHERE order_id = ? AND character_id = ? AND status = 'REGISTERED' LIMIT 1`,
      [orderId, characterId],
    );

    try {
      await this.db.transaction(async (runner) => {
        if (current) {
          const honoringChange = Number(current.changeRequested ?? 0) === 1;
          await this.releaseRow(
            runner,
            current.id,
            honoringChange ? 'CHANGE' : 'REASSIGN',
            honoringChange ? '门店已按玩家申请更换角色' : '门店改派，原角色释放',
            user,
          );
        }
        await runner.query(
          `INSERT INTO slot_character_cast
             (shop_id, slot_id, theme_id, character_id, order_id, wx_user_id, status,
              active_flag, source, assigned_by)
           VALUES (?, ?, ?, ?, ?, ?, 'ASSIGNED', 1, ?, ?)`,
          [
            slot.shopId,
            slot.id,
            slot.themeId,
            characterId,
            orderId,
            order.wxUserId ?? null,
            fromIntent ? 'INTENT' : 'MANUAL',
            Number(user.userId),
          ],
        );
      });
    } catch (error) {
      if (this.isDuplicateKey(error)) {
        throw new ConflictException({ code: 40900, message: '该角色刚被分配，请刷新后重试' });
      }
      throw error;
    }

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: current ? 'CHARACTER_CAST_REASSIGN' : 'CHARACTER_CAST_ASSIGN',
      objectType: 'slot_character_cast',
      objectId: orderId,
      before: current
        ? { characterId: String(current.characterId), orderId: String(orderId) }
        : null,
      after: {
        characterId: String(characterId),
        characterName: character.name,
        orderId: String(orderId),
        orderNo: order.orderNo,
        source: fromIntent ? 'INTENT' : 'MANUAL',
      },
    });

    return this.getBoard(user, slotId);
  }

  /** 释放：角色回到可分配池，**不增加玩家人意愿 edit_no**（AC-P2-05） */
  async release(user: AuthUser, slotId: string, dto: ReleaseCastDto) {
    const slot = await this.loadSlotForStore(user, slotId);
    this.assertOperable(slot);
    await this.releaseOrderCancelledCasts(slot.shopId, slot.id);
    const orderId = this.parseId(dto.orderId, '订单');
    const { reason, error } = normalizeReleaseReason(dto.reason);
    if (error) {
      throw new UnprocessableEntityException({ code: 42200, message: error });
    }

    const current = await this.db.queryOne<{
      id: number;
      characterId: number;
      changeRequested: number;
    }>(
      `SELECT id, character_id AS characterId, change_requested AS changeRequested
         FROM slot_character_cast
        WHERE order_id = ? AND slot_id = ? AND active_flag = 1`,
      [orderId, slot.id],
    );
    if (!current) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单当前没有分配角色，无需释放',
      });
    }
    const causingChange = Number(current.changeRequested ?? 0) === 1;

    await this.db.transaction(async (runner) => {
      await this.releaseRow(
        runner,
        current.id,
        causingChange ? 'CHANGE' : 'SHOP',
        reason,
        user,
      );
    });

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'CHARACTER_CAST_RELEASE',
      objectType: 'slot_character_cast',
      objectId: orderId,
      reason,
      before: { characterId: String(current.characterId), status: 'ASSIGNED' },
      // 明确记录：释放不消耗玩家的意愿修改次数
      after: { status: 'RELEASED', activeFlag: null, changeRequested: causingChange },
    });

    return this.getBoard(user, slotId);
  }

  // ---------------------------------------------------------------- 玩家端

  /** 订单维度角色状态（5 态），不改订单主状态 */
  async getOrderCharacter(user: AuthUser, orderId: string) {
    const { order } = await this.requirePlayerOrder(user, orderId);
    const casts = await this.loadCasts([Number(orderId)]);
    const rows = casts.get(Number(orderId)) ?? [];
    const intents = await this.loadOrderIntents(Number(orderId));
    const characters = await this.loadCharacterCards([Number(orderId)]);
    const resolution = resolvePlayerCastState({
      intents: intents.list.length,
      casts: rows,
      lastIntentAt: intents.lastIntentAt,
    });
    const active = rows.find((row) => row.activeFlag === 1) ?? null;
    const change = castChangeState({
      slotStartAt: order.slotStartAt,
      orderStatus: order.status,
      changeUsed: resolution.changeUsed,
      hasActiveCast: Boolean(active),
    });
    const edit = intentEditState({
      slotStartAt: order.slotStartAt,
      orderStatus: order.status,
      editNo: intents.editNo,
      releasedSinceSubmit: releasedSinceLastSubmit(rows, intents.lastIntentAt),
    });

    return {
      orderId: String(order.orderId),
      orderNo: order.orderNo,
      orderStatus: order.status,
      themeId: String(order.themeId),
      themeName: order.themeName,
      shopName: order.shopName,
      slotId: String(order.slotId),
      slotStartAt: toIso(order.slotStartAt),
      state: resolution.state,
      stateText: resolution.stateText,
      stateHint: resolution.hint,
      character: characters.get(Number(orderId)) ?? null,
      change: {
        used: resolution.changeUsed,
        requested: resolution.changeRequested,
        reason: active?.changeReason ?? '',
        editable: change.editable,
        blockedReason: change.reason,
        deadline: change.deadline,
      },
      intents: intents.list.map((item) => ({
        characterId: String(item.characterId),
        name: item.name,
        archetype: item.archetype,
        rank: item.rank,
      })),
      edit: {
        editNo: intents.editNo,
        editable: edit.editable,
        blockedReason: edit.reason,
        deadline: edit.deadline,
      },
    };
  }

  /** 玩家申请更换：角色不悬空（AC-P2-11），消耗唯一一次更换机会（AC-P2-10） */
  async requestChange(user: AuthUser, orderId: string, reasonRaw: unknown) {
    const { order } = await this.requirePlayerOrder(user, orderId);
    const casts = (await this.loadCasts([Number(orderId)])).get(Number(orderId)) ?? [];
    const active = casts.find((row) => row.activeFlag === 1) ?? null;
    const resolution = resolvePlayerCastState({ intents: 0, casts });
    const state = castChangeState({
      slotStartAt: order.slotStartAt,
      orderStatus: order.status,
      changeUsed: resolution.changeUsed,
      hasActiveCast: Boolean(active),
    });
    if (!state.editable || !active) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: state.reason ?? '当前不可申请更换角色',
      });
    }
    const reason = String(reasonRaw ?? '').trim().slice(0, 100);

    await this.db.transaction(async (runner) => {
      const result = (await runner.query(
        `UPDATE slot_character_cast
            SET change_requested = 1, change_reason = ?, updated_at = NOW(3)
          WHERE id = ? AND active_flag = 1 AND change_requested = 0`,
        [reason, active.id],
      )) as { affectedRows?: number };
      if (Number(result.affectedRows ?? 0) === 0) {
        throw new ConflictException({
          code: 40900,
          message: '该订单已提交过更换申请，请等待门店处理',
        });
      }
      // 与一期对齐：申请更换即用掉唯一一次意愿修改机会（edit_no 抬到 2）
      await runner.query(
        `UPDATE theme_character_intent
            SET edit_no = GREATEST(edit_no, 2), updated_at = NOW(3)
          WHERE order_id = ? AND status = 'REGISTERED'`,
        [Number(orderId)],
      );
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'CHARACTER_CAST_CHANGE_REQUEST',
      objectType: 'slot_character_cast',
      objectId: Number(orderId),
      reason: reason || null,
      before: { characterId: String(active.characterId), changeRequested: 0 },
      after: { characterId: String(active.characterId), changeRequested: 1 },
    });

    return this.getOrderCharacter(user, orderId);
  }

  /**
   * 「我的角色」批量状态：一次取完订单的分配与角色卡，避免 N+1。
   * 供 CharactersService.listMyIntentOrders 复用。
   */
  async loadPlayerCastViews(orderIds: number[]): Promise<Map<number, OrderPlayerCastView>> {
    const map = new Map<number, OrderPlayerCastView>();
    if (!orderIds.length) {
      return map;
    }
    const casts = await this.loadCasts(orderIds);
    const characters = await this.loadCharacterCards(orderIds);
    const intents = await this.loadIntentSummaries(orderIds);
    for (const orderId of orderIds) {
      const rows = casts.get(orderId) ?? [];
      const summary = intents.get(orderId) ?? { count: 0, lastIntentAt: null };
      map.set(orderId, {
        resolution: resolvePlayerCastState({
          intents: summary.count,
          casts: rows,
          lastIntentAt: summary.lastIntentAt,
        }),
        character: characters.get(orderId) ?? null,
        casts: rows,
      });
    }
    return map;
  }

  // ---------------------------------------------------------------- 内部

  private buildWindow(slot: {
    startAt: string;
    status: string;
  }): { operable: boolean; blockedReason: string | null; changeDeadline: string | null } {
    const changeDeadline = toIso(addMinutes(String(slot.startAt).slice(0, 19), -CAST_CHANGE_WINDOW_MINUTES));
    if (CAST_LOCKED_SLOT_STATUS.includes(slot.status)) {
      return { operable: false, blockedReason: '场次已开场或已结束，角色不可再调整', changeDeadline };
    }
    if (String(slot.startAt).slice(0, 19) <= nowLocal()) {
      return { operable: false, blockedReason: '场次已到开场时间，角色不可再调整', changeDeadline };
    }
    return { operable: true, blockedReason: null, changeDeadline };
  }

  private assertOperable(slot: { startAt: string; status: string }): void {
    const window = this.buildWindow(slot);
    if (!window.operable) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: window.blockedReason ?? '当前场次不可调整角色',
      });
    }
  }

  private mapBoardCast(row: Record<string, unknown>) {
    return {
      castId: String(row.id),
      orderId: String(row.orderId),
      orderNo: String(row.orderNo ?? ''),
      playerName: String(row.contactName ?? ''),
      characterId: String(row.characterId),
      characterName: String(row.characterName ?? ''),
      changeRequested: Number(row.changeRequested ?? 0) === 1,
      changeReason: String(row.changeReason ?? ''),
      assignedAt: toIso(row.assignedAt as string),
    };
  }

  private async loadSlotForStore(user: AuthUser, slotId: string) {
    const slot = await this.db.queryOne<{
      id: number;
      shopId: number;
      themeId: number;
      themeName: string;
      roomName: string;
      startAt: string;
      status: string;
      soldSeats: number;
      maxPlayers: number;
    }>(
      `SELECT s.id, s.shop_id AS shopId, s.theme_id AS themeId, t.name AS themeName,
              COALESCE(r.name, '') AS roomName, s.start_at AS startAt, s.status,
              s.sold_seats AS soldSeats, s.max_players AS maxPlayers
         FROM slot s
         JOIN theme t ON t.id = s.theme_id
         LEFT JOIN room r ON r.id = s.room_id
        WHERE s.id = ?`,
      [Number(slotId)],
    );
    if (!slot) {
      throw new NotFoundException({ code: 40400, message: '场次不存在' });
    }
    assertShopAccess(user, slot.shopId);
    return slot;
  }

  private async releaseRow(
    runner: QueryRunner,
    castId: number,
    cause: string,
    reason: string,
    user: AuthUser,
  ): Promise<void> {
    await runner.query(
      `UPDATE slot_character_cast
          SET status = 'RELEASED', active_flag = NULL, release_cause = ?, release_reason = ?,
              released_by = ?, released_at = NOW(3), updated_at = NOW(3)
        WHERE id = ? AND active_flag = 1`,
      [cause, reason, Number(user.userId), castId],
    );
  }

  /**
   * 订单取消/退款后其分配自动释放，角色回到池（AC-P2-12）。
   * 门店打开选角工作台时收敛，不改订单/退款流程，也不额外通知玩家。
   */
  private async releaseOrderCancelledCasts(shopId: number, slotId: number): Promise<void> {
    const rows = await this.db.query<{ id: number; orderId: number; characterId: number }>(
      `SELECT k.id, k.order_id AS orderId, k.character_id AS characterId
         FROM slot_character_cast k
         JOIN booking_order o ON o.id = k.order_id
        WHERE k.slot_id = ? AND k.active_flag = 1 AND o.status = 'CANCELLED'`,
      [slotId],
    );
    if (!rows.length) {
      return;
    }
    const reason = '订单已取消，角色自动释放';
    await this.db.transaction(async (runner) => {
      for (const row of rows) {
        await runner.query(
          `UPDATE slot_character_cast
              SET status = 'RELEASED', active_flag = NULL, release_cause = 'ORDER',
                  release_reason = ?, released_by = 0, released_at = NOW(3), updated_at = NOW(3)
            WHERE id = ? AND active_flag = 1`,
          [reason, row.id],
        );
      }
    });
    for (const row of rows) {
      await this.audit.write({
        shopId,
        action: 'CHARACTER_CAST_RELEASE',
        objectType: 'slot_character_cast',
        objectId: row.orderId,
        reason,
        before: { characterId: String(row.characterId), status: 'ASSIGNED' },
        after: { status: 'RELEASED', activeFlag: null, releaseCause: 'ORDER' },
        appSource: 'SYSTEM',
      });
    }
  }

  private async loadCasts(orderIds: number[]): Promise<Map<number, CastRowLite[]>> {
    const map = new Map<number, CastRowLite[]>();
    if (!orderIds.length) {
      return map;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `${CAST_SELECT}
        WHERE k.order_id IN (${orderIds.map(() => '?').join(',')})
        ORDER BY k.id`,
      orderIds,
    );
    for (const row of rows) {
      const list = map.get(Number(row.orderId)) ?? [];
      list.push({
        id: Number(row.id),
        characterId: Number(row.characterId),
        status: String(row.status),
        activeFlag: row.activeFlag === null ? null : Number(row.activeFlag),
        changeRequested: Number(row.changeRequested ?? 0),
        changeReason: String(row.changeReason ?? ''),
        releaseCause: String(row.releaseCause ?? 'NONE'),
        releaseReason: String(row.releaseReason ?? ''),
        assignedAt: String(row.assignedAt ?? ''),
        releasedAt: row.releasedAt ? String(row.releasedAt) : null,
      });
      map.set(Number(row.orderId), list);
    }
    return map;
  }

  private async loadCharacterCards(
    orderIds: number[],
  ): Promise<Map<number, CastCharacterCard>> {
    const map = new Map<number, CastCharacterCard>();
    if (!orderIds.length) {
      return map;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT k.order_id AS orderId, c.id, c.name, c.archetype, c.portrait_url AS portraitUrl,
              (SELECT COUNT(*) FROM theme_costume kc
                WHERE kc.character_id = c.id AND kc.status = 'ONLINE') AS costumeCount
         FROM slot_character_cast k
         JOIN theme_character c ON c.id = k.character_id
        WHERE k.order_id IN (${orderIds.map(() => '?').join(',')}) AND k.active_flag = 1`,
      orderIds,
    );
    for (const row of rows) {
      map.set(Number(row.orderId), {
        id: String(row.id),
        name: String(row.name ?? ''),
        archetype: String(row.archetype ?? ''),
        portraitUrl: (row.portraitUrl as string | null) ?? null,
        costumeCount: Number(row.costumeCount ?? 0),
      });
    }
    return map;
  }

  private async loadOrderIntents(orderId: number) {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT i.character_id AS characterId, i.rank_no AS rankNo, i.edit_no AS editNo,
              c.name, c.archetype, i.updated_at AS updatedAt
         FROM theme_character_intent i
         LEFT JOIN theme_character c ON c.id = i.character_id
        WHERE i.order_id = ? AND i.status = 'REGISTERED'
        ORDER BY i.rank_no, i.id`,
      [orderId],
    );
    return {
      list: rows.map((row) => ({
        characterId: Number(row.characterId),
        name: String(row.name ?? ''),
        archetype: String(row.archetype ?? ''),
        rank: Number(row.rankNo ?? 0),
      })),
      editNo: rows.reduce((max, row) => Math.max(max, Number(row.editNo ?? 1)), 0),
      lastIntentAt: rows.length
        ? String(
            rows
              .map((row) => String(row.updatedAt ?? ''))
              .sort()
              .pop() ?? '',
          )
        : null,
    };
  }

  private async loadIntentSummaries(
    orderIds: number[],
  ): Promise<Map<number, { count: number; lastIntentAt: string | null }>> {
    const map = new Map<number, { count: number; lastIntentAt: string | null }>();
    if (!orderIds.length) {
      return map;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT order_id AS orderId, COUNT(*) AS cnt, MAX(updated_at) AS lastIntentAt
         FROM theme_character_intent
        WHERE order_id IN (${orderIds.map(() => '?').join(',')}) AND status = 'REGISTERED'
        GROUP BY order_id`,
      orderIds,
    );
    for (const row of rows) {
      map.set(Number(row.orderId), {
        count: Number(row.cnt ?? 0),
        lastIntentAt: row.lastIntentAt ? String(row.lastIntentAt) : null,
      });
    }
    return map;
  }

  private async requirePlayerOrder(user: AuthUser, orderId: string) {
    const wxUserId = Number(user.wxUserId ?? 0);
    if (!wxUserId) {
      throw new ForbiddenException({ code: 40300, message: '仅小程序玩家可查看角色状态' });
    }
    const order = await this.orders.loadOrder(Number(orderId), user);
    if (!order.userId || String(order.userId) !== user.userId) {
      throw new ForbiddenException({ code: 40300, message: '只能查看自己订单的角色状态' });
    }
    return { order, wxUserId };
  }

  private parseId(raw: unknown, label: string): number {
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: `${label}参数不合法` });
    }
    return id;
  }

  private isDuplicateKey(error: unknown): boolean {
    const errno = Number(
      (error as { errno?: number; driverError?: { errno?: number } })?.errno ??
        (error as { driverError?: { errno?: number } })?.driverError?.errno ??
        0,
    );
    const code = String(
      (error as { code?: string })?.code ??
        (error as { driverError?: { code?: string } })?.driverError?.code ??
        '',
    );
    return errno === 1062 || code === 'ER_DUP_ENTRY';
  }
}
