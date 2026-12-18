import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess, canViewOrderAmount } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { addMinutes, nowLocal, toIso } from '../../common/utils/datetime';
import { toPlayerOrderStatus } from '../../common/utils/order-status';
import { DatabaseService } from '../../database/database.service';
import { INTENT_ALLOWED_ORDER_STATUS, intentEditState } from '../characters/character-intent.util';
import { NotificationsService } from '../notifications/notifications.service';
import { OrdersService } from '../orders/orders.service';
import {
  CAST_CHANGE_WINDOW_MINUTES,
  castChangeState,
  normalizeRejectReason,
  normalizeReleaseReason,
  rejectedAfterLastIntent,
  releasedSinceLastSubmit,
  resolvePlayerCastState,
  type CastRowLite,
  type PlayerCastResolution,
} from './character-cast.util';
import type {
  AssignCastDto,
  AutoAssignDto,
  HandleChangeRequestDto,
  RejectCastDto,
  ReleaseCastDto,
  UndoAutoAssignDto,
} from './dto/casting.dto';

const CAST_SELECT = `SELECT k.id, k.shop_id AS shopId, k.slot_id AS slotId, k.theme_id AS themeId,
    k.character_id AS characterId, k.order_id AS orderId, k.wx_user_id AS wxUserId,
    k.status, k.active_flag AS activeFlag, k.change_requested AS changeRequested,
    k.change_reason AS changeReason, k.change_reject_reason AS changeRejectReason,
    k.release_cause AS releaseCause,
    k.release_reason AS releaseReason, k.reject_reason AS rejectReason,
    k.rejected_at AS rejectedAt, k.assigned_by AS assignedBy,
    k.assigned_at AS assignedAt, k.released_by AS releasedBy, k.released_at AS releasedAt,
    k.notified_at AS notifiedAt
  FROM slot_character_cast k`;

/** 场次不允许再调整角色的状态（开场后只记录最终结果，不做临场换角） */
const CAST_LOCKED_SLOT_STATUS = ['IN_PROGRESS', 'RESETTING', 'DONE', 'CANCELLED'];

/** 已退款/退款中/已取消的订单，角色一律自动释放且不再出现在选角订单池 */
const CAST_INACTIVE_ORDER_STATUS = ['CANCELLED', 'REFUNDING', 'REFUNDED'];

/**
 * 拒绝行不指向任何角色：用 0 占位 + active_flag=NULL。
 * 两个唯一键都含 active_flag，NULL 不参与占用，因此拒绝不会锁住任何角色。
 */
const REJECT_CHARACTER_ID = 0;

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

/** 玩家道具箱状态：未核销 / 已核销待发卡 / 已发卡 / 已散场 / 未到场 / 已取消 */
export type PlayerBoxState =
  | 'LOCKED'
  | 'PENDING_CARD'
  | 'READY'
  | 'FINISHED'
  | 'MISSED'
  | 'CLOSED';

interface PlayerBoxRoleCard {
  characterId: string;
  name: string;
  archetype: string;
  summary: string;
  portraitUrl: string | null;
  assetMissing: boolean;
  tags: string[];
  cardNo: string;
  costumes: Array<{
    name: string;
    imageUrl: string | null;
    sizes: string;
    rentable: boolean;
  }>;
  issuedAt: string | null;
}

/** B2.6 二期 2a：场次角色分配（门店选角工作台 + 玩家 5 态） */
@Injectable()
export class CastingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- 门店工作台

  /** 一场一屏：角色池 + 已分配 + 全部意愿（AC-P2-01） */
  async getBoard(user: AuthUser, slotId: string) {
    const slot = await this.loadSlotForStore(user, slotId);
    await this.releaseInactiveOrderCasts(slot.shopId, slot.id);
    const [characterRows, castRows, orderRows, intentRows, rejectRows] = await Promise.all([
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
                k.change_reject_reason AS changeRejectReason,
                k.source, k.auto_batch AS autoBatch, k.assigned_at AS assignedAt,
                o.order_no AS orderNo, o.contact_name AS contactName, c.name AS characterName
           FROM slot_character_cast k
           JOIN booking_order o ON o.id = k.order_id
           LEFT JOIN theme_character c ON c.id = k.character_id
          WHERE k.slot_id = ? AND k.active_flag = 1`,
        [slot.id],
      ),
      this.db.query<Record<string, unknown>>(
        `SELECT o.id, o.order_no AS orderNo, o.status, o.seats,
                o.contact_name AS contactName, o.user_id AS userId,
                o.total_amount AS totalAmount, o.paid_amount AS paidAmount
           FROM booking_order o
          WHERE o.slot_id = ? AND o.status NOT IN (${CAST_INACTIVE_ORDER_STATUS.map(() => '?').join(',')})
          ORDER BY o.created_at, o.id`,
        [slot.id, ...CAST_INACTIVE_ORDER_STATUS],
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
      this.db.query<Record<string, unknown>>(
        `SELECT r.order_id AS orderId, r.reject_reason AS rejectReason,
                r.rejected_at AS rejectedAt
           FROM slot_character_cast r
          WHERE r.slot_id = ? AND r.status = 'REJECTED'
          ORDER BY r.id DESC`,
        [slot.id],
      ),
    ]);

    const showAmount = canViewOrderAmount(user);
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
    // 拒绝记录按 id 倒序，同一单保留最新一次
    const rejectByOrder = new Map<number, Record<string, unknown>>();
    for (const row of rejectRows) {
      if (!rejectByOrder.has(Number(row.orderId))) {
        rejectByOrder.set(Number(row.orderId), row);
      }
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
      const rejection = rejectByOrder.get(Number(row.id)) ?? null;
      const intents = (intentsByOrder.get(Number(row.id)) ?? []).map((item) => ({
        characterId: String(item.characterId),
        name: String(item.name ?? ''),
        archetype: String(item.archetype ?? ''),
        rank: Number(item.rankNo ?? 0),
      }));
      const totalAmount = Number(row.totalAmount ?? 0);
      const paidAmount = Number(row.paidAmount ?? 0);
      return {
        orderId: String(row.id),
        orderNo: String(row.orderNo ?? ''),
        playerName: String(row.contactName ?? ''),
        orderStatus: String(row.status ?? ''),
        seats: Number(row.seats ?? 0),
        intents,
        cast: cast ? this.mapBoardCast(cast) : null,
        // 付款状态（金额仅对有权限的角色下发）
        payStatus: paidAmount <= 0 ? 'UNPAID' : paidAmount >= totalAmount ? 'PAID' : 'PARTIAL',
        paidAmount: showAmount ? paidAmount : null,
        totalAmount: showAmount ? totalAmount : null,
        rejected: Boolean(rejection) && !cast,
        rejectReason: rejection ? String(rejection.rejectReason ?? '') : '',
        stateText: cast
          ? Number(cast.changeRequested ?? 0) === 1 && !String(cast.changeRejectReason ?? '')
            ? '已更换（待处理）'
            : String(cast.changeRejectReason ?? '')
              ? '已分配（更换被拒）'
              : '已分配'
          : rejection
            ? '未匹配'
            : intents.length
              ? '已登记'
              : '未登记',
      };
    });

    // 本场仍生效的一键分配批次（按分配时间取最新，用于「撤销本次自动分配」入口）
    const autoBatches = castRows
      .filter((row) => String(row.source ?? '') === 'AUTO' && row.autoBatch)
      .sort((a, b) => String(a.assignedAt).localeCompare(String(b.assignedAt)));
    const autoBatchId = autoBatches.length
      ? String(autoBatches[autoBatches.length - 1].autoBatch)
      : null;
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
        pendingOrderCount: orders.filter((item) => !item.cast && !item.rejected && item.intents.length > 0).length,
        unmatchedOrderCount: orders.filter((item) => item.rejected && !item.cast).length,
      },
      // 本场仍生效的一键分配批次（无则前端不显示撤销入口）
      autoBatchId,
      characters,
      orders,
    };
  }

  /** 分配 / 改派：同一事务内先释放旧角色再占用新角色（AC-P2-02/03） */
  async assign(user: AuthUser, slotId: string, dto: AssignCastDto) {
    const slot = await this.loadSlotForStore(user, slotId);
    this.assertOperable(slot);
    // 先收敛已取消订单占着的角色，避免误判「角色刚被分配」
    await this.releaseInactiveOrderCasts(slot.shopId, slot.id);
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
      await this.writeAssign(slot, orderId, characterId, order.wxUserId ?? null, user, fromIntent ? 'INTENT' : 'MANUAL');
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
    await this.releaseInactiveOrderCasts(slot.shopId, slot.id);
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

  /**
   * 拒绝某单（AC-P2-04）：不分配角色，原因 ≥5 字必填，玩家端显示「未匹配 + 原因」。
   * 拒绝行 character_id=0 + active_flag=NULL，不占用任何角色，也不消耗玩家 edit_no。
   */
  async reject(user: AuthUser, slotId: string, dto: RejectCastDto) {
    const slot = await this.loadSlotForStore(user, slotId);
    this.assertOperable(slot);
    await this.releaseInactiveOrderCasts(slot.shopId, slot.id);
    const orderId = this.parseId(dto.orderId, '订单');
    const { reason, error } = normalizeRejectReason(dto.reason);
    if (error) {
      throw new UnprocessableEntityException({ code: 42200, message: error });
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
        message: '订单已结束或已取消，无法拒绝分配',
      });
    }
    const current = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM slot_character_cast WHERE order_id = ? AND active_flag = 1`,
      [orderId],
    );
    if (current) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单已分配角色，如需调整请先释放',
      });
    }

    await this.db.query(
      `INSERT INTO slot_character_cast
         (shop_id, slot_id, theme_id, character_id, order_id, wx_user_id, status,
          active_flag, source, reject_reason, rejected_by, rejected_at, assigned_by)
       VALUES (?, ?, ?, ?, ?, ?, 'REJECTED', NULL, 'MANUAL', ?, ?, NOW(3), ?)`,
      [
        slot.shopId,
        slot.id,
        slot.themeId,
        REJECT_CHARACTER_ID,
        orderId,
        order.wxUserId ?? null,
        reason,
        Number(user.userId),
        Number(user.userId),
      ],
    );

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'CHARACTER_CAST_REJECT',
      objectType: 'slot_character_cast',
      objectId: orderId,
      reason,
      before: { status: 'PENDING_MATCH' },
      after: {
        status: 'REJECTED',
        activeFlag: null,
        orderNo: order.orderNo,
        rejectReason: reason,
      },
    });

    return this.getBoard(user, slotId);
  }

  /**
   * P3-1 手动触发 N-20：仅对「开场前 24h±30min」窗口内的本店场次发送。
   * 复用调度扫描逻辑，仍按订单幂等；重复点击只会有 1 条。
   */
  async notifyCharacterAssigned(user: AuthUser, slotId: string) {
    const slot = await this.loadSlotForStore(user, slotId);
    const now = nowLocal();
    const from = addMinutes(slot.startAt, -24 * 60 - 30);
    const to = addMinutes(slot.startAt, -24 * 60 + 30);
    const cancelled = slot.status === 'CANCELLED';
    const eligible = !cancelled && now >= from && now <= to;
    const window = {
      from: toIso(from),
      to: toIso(to),
      startAt: toIso(slot.startAt),
    };
    if (!eligible) {
      const reason = cancelled ? '场次已取消，无法发送角色提醒' : '不在开场前 24 小时提醒窗口内';
      await this.audit.write({
        shopId: slot.shopId,
        actor: user,
        action: 'CHARACTER_CAST_NOTIFY_MANUAL',
        objectType: 'slot',
        objectId: slot.id,
        reason,
        before: { eligible: false },
        after: { eligible: false, sent: 0, window },
      });
      return { slotId: String(slot.id), sent: 0, eligible: false, reason, window };
    }

    const sent = await this.notifications.scanCharacterAssignedReminders(now, slot.id);
    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'CHARACTER_CAST_NOTIFY_MANUAL',
      objectType: 'slot',
      objectId: slot.id,
      reason: '门店手动触发 T-24h 角色提醒',
      before: { eligible: true },
      after: { eligible: true, sent, window },
    });
    return { slotId: String(slot.id), sent, eligible: true, reason: null, window };
  }

  /**
   * 同意玩家更换：释放旧角色（release_cause=CHANGE），角色回到池。
   * 门店可在开场前任意时间操作，不受玩家 4h 限制；玩家可随后重新登记或由门店直接改派。
   */
  async approveChangeRequest(user: AuthUser, slotId: string, dto: HandleChangeRequestDto) {
    const slot = await this.loadSlotForStore(user, slotId);
    this.assertOperable(slot);
    await this.releaseInactiveOrderCasts(slot.shopId, slot.id);
    const orderId = this.parseId(dto.orderId, '订单');
    const reason = String(dto.reason ?? '').trim().slice(0, 100) || '门店已同意更换角色，可重新登记意愿';

    const current = await this.db.queryOne<{
      id: number;
      characterId: number;
      changeRequested: number;
      changeRejectReason: string;
    }>(
      `SELECT id, character_id AS characterId, change_requested AS changeRequested,
              change_reject_reason AS changeRejectReason
         FROM slot_character_cast
        WHERE order_id = ? AND slot_id = ? AND active_flag = 1`,
      [orderId, slot.id],
    );
    if (!current) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单当前没有分配角色，无需处理更换申请',
      });
    }
    if (Number(current.changeRequested ?? 0) !== 1 || current.changeRejectReason) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单没有待处理的更换申请',
      });
    }

    await this.db.transaction(async (runner) => {
      await this.releaseRow(runner, current.id, 'CHANGE', reason, user);
    });

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'CHARACTER_CAST_CHANGE_APPROVE',
      objectType: 'slot_character_cast',
      objectId: orderId,
      reason,
      before: { characterId: String(current.characterId), changeRequested: 1 },
      after: { status: 'RELEASED', activeFlag: null, releaseCause: 'CHANGE' },
    });

    return this.getBoard(user, slotId);
  }

  /**
   * 拒绝玩家更换：保留当前角色，记录拒绝原因供玩家查看。
   * `change_requested` 保持为 1（玩家更换机会已消耗），避免拒绝后玩家再次申请。
   */
  async rejectChangeRequest(user: AuthUser, slotId: string, dto: HandleChangeRequestDto) {
    const slot = await this.loadSlotForStore(user, slotId);
    this.assertOperable(slot);
    await this.releaseInactiveOrderCasts(slot.shopId, slot.id);
    const orderId = this.parseId(dto.orderId, '订单');
    const { reason, error } = normalizeRejectReason(dto.reason);
    if (error) {
      throw new UnprocessableEntityException({ code: 42200, message: error });
    }

    const current = await this.db.queryOne<{
      id: number;
      characterId: number;
      changeRequested: number;
      changeRejectReason: string;
    }>(
      `SELECT id, character_id AS characterId, change_requested AS changeRequested,
              change_reject_reason AS changeRejectReason
         FROM slot_character_cast
        WHERE order_id = ? AND slot_id = ? AND active_flag = 1`,
      [orderId, slot.id],
    );
    if (!current) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单当前没有分配角色，无需处理更换申请',
      });
    }
    if (Number(current.changeRequested ?? 0) !== 1) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单没有待处理的更换申请',
      });
    }
    if (current.changeRejectReason) {
      throw new ConflictException({
        code: 40900,
        message: '该更换申请已被处理，请刷新后查看',
      });
    }

    const result = await this.db.execute(
      `UPDATE slot_character_cast
          SET change_reject_reason = ?, updated_at = NOW(3)
        WHERE id = ? AND active_flag = 1 AND change_requested = 1
          AND change_reject_reason = ''`,
      [reason, current.id],
    );
    if (Number(result.affectedRows ?? 0) === 0) {
      throw new ConflictException({
        code: 40900,
        message: '该更换申请已被其他账号处理，请刷新后查看',
      });
    }

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'CHARACTER_CAST_CHANGE_REJECT',
      objectType: 'slot_character_cast',
      objectId: orderId,
      reason,
      before: { characterId: String(current.characterId), changeRequested: 1 },
      after: {
        status: 'ASSIGNED',
        changeRequested: 1,
        changeRejectReason: reason,
        playerVisible: true,
      },
    });

    return this.getBoard(user, slotId);
  }

  /**
   * 按第一意愿一键分配（AC-P2-16）：冲突项不静默跳过，逐条返回原因。
   * 已被门店拒绝（拒绝晚于最后一次登记）的订单**不参与**，单独放 skippedRejected；
   * 店长确认覆盖时传 overrideReject=true 才会重新分配，避免静默覆盖拒绝决定。
   */
  async autoAssign(user: AuthUser, slotId: string, dto?: AutoAssignDto) {
    const slot = await this.loadSlotForStore(user, slotId);
    this.assertOperable(slot);
    await this.releaseInactiveOrderCasts(slot.shopId, slot.id);
    const overrideReject = dto?.overrideReject === true;

    const rows = await this.db.query<{
      orderId: number;
      orderNo: string;
      contactName: string;
      characterId: number;
      characterName: string | null;
      characterOk: number;
      wxUserId: number | null;
      rejectedAt: string | null;
      lastIntentAt: string | null;
    }>(
      `SELECT o.id AS orderId, o.order_no AS orderNo, o.contact_name AS contactName,
              i.character_id AS characterId, c.name AS characterName,
              (c.id IS NOT NULL) AS characterOk, o.wx_user_id AS wxUserId,
              (SELECT MAX(r.rejected_at) FROM slot_character_cast r
                WHERE r.order_id = o.id AND r.status = 'REJECTED') AS rejectedAt,
              (SELECT MAX(i2.updated_at) FROM theme_character_intent i2
                WHERE i2.order_id = o.id AND i2.status = 'REGISTERED') AS lastIntentAt
         FROM booking_order o
         JOIN theme_character_intent i
           ON i.order_id = o.id AND i.status = 'REGISTERED' AND i.rank_no = 1
         LEFT JOIN theme_character c
           ON c.id = i.character_id AND c.theme_id = ? AND c.status = 'ONLINE'
        WHERE o.slot_id = ?
          AND o.status IN (${INTENT_ALLOWED_ORDER_STATUS.map(() => '?').join(',')})
          AND NOT EXISTS (
            SELECT 1 FROM slot_character_cast k
             WHERE k.order_id = o.id AND k.active_flag = 1
          )
        ORDER BY o.created_at, o.id`,
      [slot.themeId, slot.id, ...INTENT_ALLOWED_ORDER_STATUS],
    );

    const occupiedRows = await this.db.query<{ characterId: number }>(
      `SELECT character_id AS characterId FROM slot_character_cast
        WHERE slot_id = ? AND active_flag = 1`,
      [slot.id],
    );
    const occupied = new Set(occupiedRows.map((row) => Number(row.characterId)));
    const assigned: Array<Record<string, unknown>> = [];
    const conflicts: Array<Record<string, unknown>> = [];
    const skippedRejected: Array<Record<string, unknown>> = [];
    const autoBatch = `A${Date.now().toString(36).toUpperCase()}`;
    let batchUsed = false;

    for (const row of rows) {
      const characterId = Number(row.characterId);
      const base = {
        orderId: String(row.orderId),
        orderNo: String(row.orderNo ?? ''),
        playerName: String(row.contactName ?? ''),
        characterId: String(characterId),
        characterName: String(row.characterName ?? ''),
        rank: 1,
      };
      // 拒绝晚于最后一次登记 → 门店已决定不分配，默认跳过（避免静默重分配）
      if (!overrideReject && rejectedAfterLastIntent(row.rejectedAt, row.lastIntentAt)) {
        skippedRejected.push({ ...base, reason: '门店已拒绝该单，需二次确认才能覆盖' });
        continue;
      }
      if (!Number(row.characterOk)) {
        conflicts.push({ ...base, reason: '第一意愿角色已下架' });
        continue;
      }
      if (occupied.has(characterId)) {
        conflicts.push({ ...base, reason: '第一意愿角色已被其他订单占用' });
        continue;
      }
      try {
        await this.writeAssign(
          slot,
          Number(row.orderId),
          characterId,
          row.wxUserId,
          user,
          'AUTO',
          autoBatch,
        );
      } catch (err) {
        if (this.isDuplicateKey(err)) {
          conflicts.push({ ...base, reason: '第一意愿角色刚被其他订单占用' });
          continue;
        }
        throw err;
      }
      occupied.add(characterId);
      batchUsed = true;
      assigned.push(base);
      await this.audit.write({
        shopId: slot.shopId,
        actor: user,
        action: 'CHARACTER_CAST_ASSIGN',
        objectType: 'slot_character_cast',
        objectId: Number(row.orderId),
        reason: overrideReject ? '一键分配（覆盖拒绝）' : '一键按第一意愿分配',
        before: null,
        after: {
          characterId: String(characterId),
          characterName: String(row.characterName ?? ''),
          orderNo: String(row.orderNo ?? ''),
          source: 'AUTO',
          autoBatch,
          rank: 1,
          overrideReject: overrideReject || undefined,
        },
      });
    }

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'CHARACTER_CAST_AUTO_ASSIGN',
      objectType: 'slot',
      objectId: slot.id,
      after: {
        autoBatch: batchUsed ? autoBatch : null,
        assignedCount: assigned.length,
        conflictCount: conflicts.length,
        skippedRejectedCount: skippedRejected.length,
        overrideReject,
        assignedCharacterIds: assigned.map((item) => item.characterId),
        conflictReasons: conflicts.map((item) => item.reason),
      },
    });

    return {
      autoBatchId: batchUsed ? autoBatch : null,
      overrideReject,
      assigned,
      conflicts,
      skippedRejected,
      stats: {
        assignedCount: assigned.length,
        conflictCount: conflicts.length,
        skippedRejectedCount: skippedRejected.length,
      },
    };
  }

  /**
   * 撤销一键分配：只撤本场 `source='AUTO'` 的当前生效记录（按批次），
   * 人工分配（MANUAL/INTENT/ONSITE）不受影响；释放走 UPDATE，不删历史。
   */
  async undoAutoAssign(user: AuthUser, slotId: string, dto?: UndoAutoAssignDto) {
    const slot = await this.loadSlotForStore(user, slotId);
    this.assertOperable(slot);
    await this.releaseInactiveOrderCasts(slot.shopId, slot.id);

    const batch = String(dto?.autoBatchId ?? '').trim();
    const batchRow = batch
      ? null
      : await this.db.queryOne<{ autoBatch: string }>(
          `SELECT auto_batch AS autoBatch FROM slot_character_cast
            WHERE slot_id = ? AND active_flag = 1 AND source = 'AUTO' AND auto_batch IS NOT NULL
            ORDER BY assigned_at DESC, id DESC LIMIT 1`,
          [slot.id],
        );
    const autoBatchId = batch || batchRow?.autoBatch || '';
    if (!autoBatchId) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '本场没有可撤销的一键分配',
      });
    }

    const rows = await this.db.query<{
      id: number;
      orderId: number;
      characterId: number;
      characterName: string | null;
    }>(
      `SELECT k.id, k.order_id AS orderId, k.character_id AS characterId,
              c.name AS characterName
         FROM slot_character_cast k
         LEFT JOIN theme_character c ON c.id = k.character_id
        WHERE k.slot_id = ? AND k.active_flag = 1 AND k.source = 'AUTO' AND k.auto_batch = ?`,
      [slot.id, autoBatchId],
    );
    if (!rows.length) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该批次已撤销或角色已不在生效状态',
      });
    }

    const reason = '门店撤销一键分配';
    await this.db.transaction(async (runner) => {
      for (const row of rows) {
        await this.releaseRow(runner, row.id, 'SHOP', reason, user);
      }
    });

    for (const row of rows) {
      await this.audit.write({
        shopId: slot.shopId,
        actor: user,
        action: 'CHARACTER_CAST_AUTO_ASSIGN_UNDO',
        objectType: 'slot_character_cast',
        objectId: row.orderId,
        reason,
        before: {
          characterId: String(row.characterId),
          status: 'ASSIGNED',
          source: 'AUTO',
          autoBatch: autoBatchId,
        },
        after: { status: 'RELEASED', activeFlag: null, releaseCause: 'SHOP' },
      });
    }

    return {
      autoBatchId,
      undone: rows.map((row) => ({
        orderId: String(row.orderId),
        characterId: String(row.characterId),
        characterName: String(row.characterName ?? ''),
      })),
      stats: { undoneCount: rows.length },
    };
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
      // 未匹配是结果标签，不新增第 6 个状态（D4：保留 5 态命名）
      unmatched: resolution.unmatched,
      unmatchedReason: resolution.unmatchedReason,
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

  /**
   * 玩家道具箱（P1）：只读派生，不新增表/列、不改状态机。
   * 开箱条件为到店核销；角色卡取 slot_character_cast 当前占用行 + theme_character/theme_costume。
   * 台词与本场任务暂无内容模型，接口不下发，前端只显示系统提示，不编造。
   */
  async getPlayerBox(user: AuthUser, orderId: string) {
    const { order } = await this.requirePlayerOrder(user, orderId);
    const player = toPlayerOrderStatus(
      order.status,
      order.refundStatus,
      order.latestRefundStatus,
      order.latestRefundRejectReason,
    );
    const casts = (await this.loadCasts([Number(orderId)])).get(Number(orderId)) ?? [];
    const active = casts.find((row) => row.activeFlag === 1) ?? null;
    const checkedIn =
      Boolean(order.checkedInAt) ||
      ['CHECKED_IN', 'IN_PROGRESS', 'COMPLETED'].includes(String(order.status));

    const box = resolveBoxState({
      playerStatus: player.status,
      checkedIn,
      checkedInAt: toIso(order.checkedInAt),
      hasCharacter: Boolean(active),
    });

    let card: PlayerBoxRoleCard | null = null;
    if (active && box.opened) {
      const rows = await this.db.query<Record<string, unknown>>(
        `SELECT c.id, c.name, c.archetype, c.summary, c.fit_tags AS fitTags,
                c.portrait_url AS portraitUrl, c.sort_no AS sortNo,
                (SELECT COUNT(*) FROM theme_character tc
                  WHERE tc.theme_id = c.theme_id AND tc.status = 'ONLINE') AS characterCount
           FROM theme_character c
          WHERE c.id = ?
          LIMIT 1`,
        [active.characterId],
      );
      const row = rows[0];
      if (row) {
        const costumeRows = await this.db.query<Record<string, unknown>>(
          `SELECT name, image_url AS imageUrl, sizes, rentable
             FROM theme_costume
            WHERE character_id = ? AND status = 'ONLINE'
            ORDER BY sort_no, id
            LIMIT 2`,
          [active.characterId],
        );
        const portraitUrl = (row.portraitUrl as string | null) ?? null;
        const total = Math.max(1, Number(row.characterCount ?? 1));
        const index = Math.min(total, Math.max(1, Number(row.sortNo ?? 0) + 1));
        card = {
          characterId: String(row.id),
          name: String(row.name ?? ''),
          archetype: String(row.archetype ?? ''),
          summary: String(row.summary ?? ''),
          portraitUrl,
          // 无立绘时前端走文字卡兜底，不伪装成有图卡面
          assetMissing: !portraitUrl,
          tags: String(row.fitTags ?? '')
            .split('|')
            .map((item) => item.trim())
            .filter(Boolean)
            .slice(0, 3),
          cardNo: `${String(index).padStart(2, '0')}/${String(total).padStart(2, '0')}`,
          costumes: costumeRows.map((item) => ({
            name: String(item.name ?? ''),
            imageUrl: (item.imageUrl as string | null) ?? null,
            sizes: String(item.sizes ?? ''),
            rentable: Number(item.rentable ?? 0) === 1,
          })),
          issuedAt: toIso(active.assignedAt),
        };
      }
    }

    return {
      orderId: String(order.orderId),
      orderNo: order.orderNo,
      shopName: order.shopName,
      themeId: String(order.themeId),
      themeName: order.themeName,
      slotId: String(order.slotId),
      slotStartAt: toIso(order.slotStartAt),
      roomName: order.roomName,
      seats: Number(order.seats ?? 1),
      playerStatus: player.status,
      playerStatusText: player.statusText,
      checkedInAt: toIso(order.checkedInAt),
      checkinCode: order.checkinCode,
      box,
      card,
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
    const changeRejectReason = String(row.changeRejectReason ?? '');
    return {
      castId: String(row.id),
      orderId: String(row.orderId),
      orderNo: String(row.orderNo ?? ''),
      playerName: String(row.contactName ?? ''),
      characterId: String(row.characterId),
      characterName: String(row.characterName ?? ''),
      // 已拒绝的申请不再算「待处理」，但 change_requested 保留用于消耗玩家 1 次机会
      changeRequested: Number(row.changeRequested ?? 0) === 1 && !changeRejectReason,
      changeRejected: Boolean(changeRejectReason),
      changeReason: String(row.changeReason ?? ''),
      changeRejectReason,
      source: String(row.source ?? 'MANUAL'),
      autoBatch: row.autoBatch ? String(row.autoBatch) : null,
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
    try {
      assertShopAccess(user, slot.shopId);
    } catch (error) {
      // AC-P2-13 后半句：越权访问要留痕，审计失败不影响 403 返回
      await this.audit
        .write({
          shopId: slot.shopId,
          actor: user,
          action: 'CHARACTER_CAST_ACCESS_DENIED',
          objectType: 'slot',
          objectId: slot.id,
          reason: '越权访问选角工作台',
          after: { allowedShopIds: user.shopIds },
        })
        .catch(() => undefined);
      throw error;
    }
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
   * 写入一次分配：同一事务内先释放该单旧角色（若有）再占用新角色。
   * assign 与 auto-assign 共用，保证「一单一个角色」在任何入口都成立。
   */
  private async writeAssign(
    slot: { id: number; shopId: number; themeId: number },
    orderId: number,
    characterId: number,
    wxUserId: number | null,
    user: AuthUser,
    source: 'INTENT' | 'MANUAL' | 'AUTO',
    autoBatch: string | null = null,
  ): Promise<void> {
    const current = await this.db.queryOne<{
      id: number;
      characterId: number;
      changeRequested: number;
    }>(
      `SELECT id, character_id AS characterId, change_requested AS changeRequested
         FROM slot_character_cast WHERE order_id = ? AND active_flag = 1`,
      [orderId],
    );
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
            active_flag, source, auto_batch, assigned_by)
         VALUES (?, ?, ?, ?, ?, ?, 'ASSIGNED', 1, ?, ?, ?)`,
        [
          slot.shopId,
          slot.id,
          slot.themeId,
          characterId,
          orderId,
          wxUserId,
          source,
          autoBatch,
          Number(user.userId),
        ],
      );
    });
  }

  /**
   * 订单取消 / 退款中 / 已退款后其分配自动释放，角色回到池（AC-P2-12）。
   * 门店打开选角工作台时收敛，不改订单/退款流程，也不额外通知玩家。
   * 释放原因区分 `ORDER`（取消）与 `REFUND`（退款），便于审计与玩家文案。
   */
  private async releaseInactiveOrderCasts(shopId: number, slotId: number): Promise<void> {
    const rows = await this.db.query<{
      id: number;
      orderId: number;
      characterId: number;
      orderStatus: string;
    }>(
      `SELECT k.id, k.order_id AS orderId, k.character_id AS characterId, o.status AS orderStatus
         FROM slot_character_cast k
         JOIN booking_order o ON o.id = k.order_id
        WHERE k.slot_id = ? AND k.active_flag = 1
          AND o.status IN (${CAST_INACTIVE_ORDER_STATUS.map(() => '?').join(',')})`,
      [slotId, ...CAST_INACTIVE_ORDER_STATUS],
    );
    if (!rows.length) {
      return;
    }
    await this.db.transaction(async (runner) => {
      for (const row of rows) {
        await runner.query(
          `UPDATE slot_character_cast
              SET status = 'RELEASED', active_flag = NULL, release_cause = ?,
                  release_reason = ?, released_by = 0, released_at = NOW(3), updated_at = NOW(3)
            WHERE id = ? AND active_flag = 1`,
          [this.inactiveReleaseCause(row.orderStatus), this.inactiveReleaseReason(row.orderStatus), row.id],
        );
      }
    });
    for (const row of rows) {
      await this.audit.write({
        shopId,
        action: 'CHARACTER_CAST_RELEASE',
        objectType: 'slot_character_cast',
        objectId: row.orderId,
        reason: this.inactiveReleaseReason(row.orderStatus),
        before: { characterId: String(row.characterId), status: 'ASSIGNED' },
        after: {
          status: 'RELEASED',
          activeFlag: null,
          releaseCause: this.inactiveReleaseCause(row.orderStatus),
        },
        appSource: 'SYSTEM',
      });
    }
  }

  private inactiveReleaseCause(orderStatus: string): 'ORDER' | 'REFUND' {
    return orderStatus === 'CANCELLED' ? 'ORDER' : 'REFUND';
  }

  private inactiveReleaseReason(orderStatus: string): string {
    return this.inactiveReleaseCause(orderStatus) === 'ORDER'
      ? '订单已取消，角色自动释放'
      : '订单已退款，角色自动释放';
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
        changeRejectReason: String(row.changeRejectReason ?? ''),
        releaseCause: String(row.releaseCause ?? 'NONE'),
        releaseReason: String(row.releaseReason ?? ''),
        rejectReason: String(row.rejectReason ?? ''),
        rejectedAt: row.rejectedAt ? String(row.rejectedAt) : null,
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

/**
 * 箱子状态：核销前一律锁定；核销后按是否已分配角色区分「待发卡 / 已发卡」；
 * 散场保留角色卡（已散场），未到场与已取消不伪造卡片。
 */
export function resolveBoxState(params: {
  playerStatus: string;
  checkedIn: boolean;
  checkedInAt: string | null;
  hasCharacter: boolean;
}) {
  const opened = params.checkedIn;
  if (params.playerStatus === 'CLOSED') {
    return {
      state: 'CLOSED' as PlayerBoxState,
      stateText: '已取消',
      hint: '本场已取消，箱子不再开启。',
      opened: false,
      openedAt: null,
      lockedReason: '本场已取消',
    };
  }
  if (params.playerStatus === 'MISSED') {
    return {
      state: 'MISSED' as PlayerBoxState,
      stateText: '未到场',
      hint: '本场未到场，名额已释放。',
      opened: false,
      openedAt: null,
      lockedReason: '本场未到场',
    };
  }
  if (!opened) {
    return {
      state: 'LOCKED' as PlayerBoxState,
      stateText: '箱子还锁着',
      hint: '到店核销后，角色卡和第一件道具会一起放进来。',
      opened: false,
      openedAt: null,
      lockedReason: '到店核销后开箱',
    };
  }
  if (params.playerStatus === 'FINISHED') {
    return {
      state: 'FINISHED' as PlayerBoxState,
      stateText: '已散场',
      hint: params.hasCharacter ? '戏散了，角色卡可以带走。' : '这场没有生成角色卡。',
      opened: true,
      openedAt: params.checkedInAt,
      lockedReason: '',
    };
  }
  if (!params.hasCharacter) {
    return {
      state: 'PENDING_CARD' as PlayerBoxState,
      stateText: '角色卡准备中',
      hint: '角色卡正在准备，请稍候。',
      opened: true,
      openedAt: params.checkedInAt,
      lockedReason: '',
    };
  }
  return {
    state: 'READY' as PlayerBoxState,
    stateText: '箱子开了',
    hint: '角色卡已经放进来。',
    opened: true,
    openedAt: params.checkedInAt,
    lockedReason: '',
  };
}
