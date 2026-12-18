import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import {
  assertShopAccess,
  canRevealPhone,
  canViewOrderAmount,
  canViewPhone,
  isRestrictedStaff,
} from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import { toPlayerOrderStatus, toPlayerRefundStatus } from '../../common/utils/order-status';
import { AddonReleaseService } from '../addons/addon-release.service';
import { AddonMigrationService } from '../addons/addon-migration.service';
import { RoleCardService } from '../role-card/role-card.service';
import {
  insertDiffRefundItem,
  insertFullOrderRefundItems,
  mapRefundItems,
  refreshRefundRecordAmount,
  REFUND_ITEM_STATUS_TEXT,
  settleRefundRecordSuccess,
  type RefundItemStatus,
} from '../../common/utils/refund-item';
import { appSourceOf } from '../../common/utils/app-source';
import {
  addDays,
  addMinutes,
  calcDeposit,
  maskPhone,
  nowLocal,
  parseLocal,
  toIso,
  todayLocal,
} from '../../common/utils/datetime';
import { ensureRefundRecord, recalcSoldSeats } from '../../common/utils/refund';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ShopsService } from '../shops/shops.service';
import { SlotsService } from '../slots/slots.service';
import type {
  CancelOrderDto,
  CheckinOrderDto,
  CheckinRevertDto,
  CreateOrderDto,
  RefundOrderDto,
  RefundRequestDto,
  RescheduleOrderDto,
} from './dto/order.dto';

interface OrderRow {
  orderId: number;
  orderNo: string;
  shopId: number;
  slotId: number;
  userId: number | null;
  mode: string;
  seats: number;
  contactName: string;
  contactPhone: string;
  totalAmount: number;
  depositAmount: number;
  paidAmount: number;
  refundedAmount: number;
  extraFee: number;
  status: string;
  refundStatus: string;
  /** 最新一条退款单状态（REQUESTED/REJECTED 只存在于明细表，用于玩家子态） */
  latestRefundStatus: string | null;
  latestRefundRejectReason: string | null;
  /** 撤回过的退款申请数量：规格 C-04 风险项「每单 1 次，撤回后不可再申请」 */
  withdrawnRefundCount: number;
  channel: string;
  groupDeadline: string | null;
  payExpireAt: string | null;
  paidAt: string | null;
  checkedInAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  rescheduleCount: number;
  parentOrderId: number | null;
  createdAt: string;
  slotStartAt: string;
  slotEndAt: string;
  slotStatus: string;
  themeId: number;
  themeName: string;
  /** 门店名（B2.5 C-08：订单列表/详情补 shopName，便于跨店分组） */
  shopName: string;
  roomName: string;
  minPlayers: number;
  maxPlayers: number;
  soldSeats: number;
  checkinCode: string | null;
  checkinExpireAt: string | null;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly slotsService: SlotsService,
    private readonly shopsService: ShopsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly configService: ConfigService<AppConfiguration, true>,
    private readonly addonRelease: AddonReleaseService,
    private readonly addonMigration: AddonMigrationService,
    private readonly roleCard: RoleCardService,
  ) {}

  // ---------------------------------------------------------------- 查询

  async list(
    user: AuthUser,
    query: {
      status?: string;
      date?: string;
      channel?: string;
      themeId?: string;
      shopId?: string;
      refund?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    const isPlayer = user.roles.includes(Role.PLAYER) && user.roles.length === 1;
    const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? '20', 10) || 20));

    const scopeShopIds = isPlayer
      ? undefined
      : query.shopId
        ? [Number(query.shopId)]
        : user.shopIds.map((id) => Number(id)).filter(Number.isFinite);
    await this.expireDueOrders({
      shopIds: scopeShopIds,
      userId: isPlayer ? Number(user.userId) : undefined,
    });

    const filters: string[] = [];
    const params: unknown[] = [];

    if (isPlayer) {
      filters.push('o.user_id = ?');
      params.push(Number(user.userId));
    } else if (isRestrictedStaff(user)) {
      // DM/NPC 仅能查看本人任务相关场次的订单（PRD 3.2 / 3.3）
      filters.push(
        `EXISTS (SELECT 1 FROM task k JOIN staff st ON st.id = k.staff_id
                  WHERE k.slot_id = o.slot_id AND st.user_id = ?
                    AND k.status NOT IN ('DECLINED','REPLACED'))`,
      );
      params.push(Number(user.userId));
      if (query.shopId) {
        filters.push('o.shop_id = ?');
        params.push(Number(query.shopId));
      }
    } else if (query.shopId) {
      assertShopAccess(user, query.shopId);
      filters.push('o.shop_id = ?');
      params.push(Number(query.shopId));
    } else {
      const shopIds = user.shopIds.map((id) => Number(id)).filter(Number.isFinite);
      if (!shopIds.length) {
        return { list: [], total: 0, page, pageSize };
      }
      filters.push(`o.shop_id IN (${shopIds.map(() => '?').join(',')})`);
      params.push(...shopIds);
    }

    if (query.status) {
      const statuses = query.status.split(',').filter(Boolean);
      filters.push(`o.status IN (${statuses.map(() => '?').join(',')})`);
      params.push(...statuses);
    }
    // 退款筛选（C-02/R5）：默认「待处理」= 退款中(PENDING/PROCESSING) + 退款失败(FAILED)；SUCCESS 为已退款
    if (query.refund === 'pending') {
      filters.push(
        `EXISTS (SELECT 1 FROM refund_record rf
                  WHERE rf.order_id = o.id AND rf.status IN ('PENDING','PROCESSING','FAILED'))`,
      );
    } else if (query.refund === 'refunded') {
      filters.push(
        `EXISTS (SELECT 1 FROM refund_record rf
                  WHERE rf.order_id = o.id AND rf.status = 'SUCCESS')`,
      );
    }
    if (query.channel) {
      filters.push('o.channel = ?');
      params.push(query.channel);
    }
    if (query.themeId) {
      filters.push('s.theme_id = ?');
      params.push(Number(query.themeId));
    }
    if (query.date) {
      filters.push('s.start_at >= ? AND s.start_at < ?');
      params.push(parseLocal(query.date), addDays(parseLocal(query.date), 1));
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

    const totalRow = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM booking_order o JOIN slot s ON s.id = o.slot_id ${where}`,
      params,
    );

    const rows = await this.db.query<Record<string, unknown>>(
      `${this.orderSelectSql()} ${where}
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize],
    );

    return {
      list: rows.map((row) => this.mapOrder(row, user)),
      total: Number(totalRow?.total ?? 0),
      page,
      pageSize,
    };
  }

  async detail(user: AuthUser, orderId: string) {
    let order = await this.loadOrder(Number(orderId), user);
    if (this.isOrderDue(order)) {
      await this.expireDueOrders({ shopIds: [order.shopId] });
      order = await this.loadOrder(Number(orderId), user);
    }

    if (!order.checkinCode && this.needsCheckinCode(order.status)) {
      order.checkinCode = await this.ensureCheckinCode(order);
    }

    const showAmounts = this.isPlayerOnly(user) ? true : canViewOrderAmount(user);
    const playerOnly = this.isPlayerOnly(user);
    const participants = await this.db.query<Record<string, unknown>>(
      `SELECT id, name, phone_masked AS phoneMasked, is_lead AS isLead, checked_in_at AS checkedInAt
         FROM order_participant WHERE order_id = ? ORDER BY is_lead DESC, id`,
      [order.orderId],
    );
    const payments = await this.db.query<Record<string, unknown>>(
      `SELECT id, out_trade_no AS outTradeNo, pay_type AS payType, amount, status,
              paid_at AS paidAt, provider_txn_id AS providerTxnId
         FROM payment_record WHERE order_id = ? ORDER BY id DESC`,
      [order.orderId],
    );
    const refunds = await this.db.query<Record<string, unknown>>(
      `SELECT id, refund_no AS refundNo, amount, reason, status, retry_count AS retryCount,
              requested_at AS requestedAt, approved_at AS approvedAt,
              reject_reason AS rejectReason, request_source AS requestSource,
              finished_at AS finishedAt, item_mode AS itemMode,
              refunded_amount AS recordRefundedAmount
         FROM refund_record WHERE order_id = ? ORDER BY id DESC`,
      [order.orderId],
    );
    const refundItemRows = await this.db.query<Record<string, unknown>>(
      `SELECT id, refund_id AS refundId, item_type AS itemType, ref_id AS refId,
              sku_type AS skuType, item_name AS itemName, rule_code AS ruleCode,
              rule_text AS ruleText, base_amount AS baseAmount, amount, status,
              reject_reason AS rejectReason, fail_reason AS failReason,
              approved_at AS approvedAt, finished_at AS finishedAt
         FROM refund_item WHERE order_id = ? ORDER BY id`,
      [order.orderId],
    );
    const itemsOf = (refundId: unknown): Record<string, unknown>[] =>
      refundItemRows.filter((item) => Number(item.refundId) === Number(refundId));
    const playerItems = (refundId: unknown) =>
      itemsOf(refundId).map((item) => ({
        id: String(item.id),
        itemName: String(item.itemName ?? ''),
        itemTypeLabel:
          item.itemType === 'TICKET' ? '票款' : item.itemType === 'DEPOSIT' ? '押金' : '加购服务',
        ruleText: String(item.ruleText ?? ''),
        amount: Number(item.amount ?? 0),
        statusText: REFUND_ITEM_STATUS_TEXT[String(item.status) as RefundItemStatus] ?? '处理中',
        rejectReason:
          String(item.status) === 'EXCLUDED'
            ? ((item.rejectReason as string | null) ?? '按规则不可退')
            : ((item.rejectReason as string | null) ?? null),
      }));
    const slot = await this.slotsService.loadSlot(order.slotId).catch(() => null);

    return {
      order: this.mapOrder(order as unknown as Record<string, unknown>, user, true),
      participants: participants.map((item) => ({
        ...item,
        checkedInAt: toIso(item.checkedInAt as string),
      })),
      payments: payments.map((item) => ({
        ...item,
        amount: showAmounts ? item.amount : null,
        paidAt: toIso(item.paidAt as string),
      })),
      refunds: refunds
        // 玩家撤回的申请不作为「退款记录」展示，避免误读为被门店驳回
        .filter((item) => !(playerOnly && item.rejectReason === '玩家撤回申请'))
        .map((item) => {
        // 玩家侧不暴露退款内部枚举（C-04/C-06）：转成 6 值子态 + 中文文案
        if (!playerOnly) {
          return {
            ...item,
            amount: showAmounts ? item.amount : null,
            finishedAt: toIso(item.finishedAt as string),
            items: mapRefundItems(
              itemsOf(item.id).map((row) => ({
                ...row,
                approvedAt: toIso(row.approvedAt as string | null),
                finishedAt: toIso(row.finishedAt as string | null),
              })),
              { player: false },
            ),
          };
        }
        const mapped = toPlayerRefundStatus(String(item.status));
        return {
          ...item,
          status: mapped.status,
          statusText: mapped.statusText,
          amount: showAmounts ? item.amount : null,
          finishedAt: toIso(item.finishedAt as string),
          items: playerItems(item.id),
        };
      }),
      slot: slot
        ? {
            id: String(slot.slotId),
            themeName: slot.themeName,
            roomName: slot.roomName,
            startAt: toIso(slot.startAt),
            endAt: toIso(slot.endAt),
            groupDeadline: toIso(slot.groupDeadline),
            minPlayers: slot.minPlayers,
            maxPlayers: slot.maxPlayers,
            soldSeats: slot.soldSeats,
            status: slot.status,
          }
        : null,
    };
  }

  // ---------------------------------------------------------------- 下单

  async create(user: AuthUser, dto: CreateOrderDto, idempotencyKey?: string) {
    const key = (idempotencyKey ?? dto.idempotencyKey ?? '').trim() || null;

    if (key) {
      const existing = await this.db.queryOne<{ id: number }>(
        'SELECT id FROM booking_order WHERE idempotency_key = ?',
        [key],
      );
      if (existing) {
        return this.summaryFor(await this.loadOrder(Number(existing.id), user), user);
      }
    }

    const slot = await this.slotsService.loadSlot(Number(dto.slotId));
    assertShopAccessForPlayerOrShop(user, slot.shopId);

    const isPlayer = user.roles.length === 1 && user.roles.includes(Role.PLAYER);
    // C-01：代客开单 user_id 为空（订单归属门店而非操作员），玩家下单仍写本人
    const buyerUserId = isPlayer ? Number(user.userId) : null;
    if (isPlayer && dto.rulesAccepted !== true) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '请先勾选并确认「适龄提示、退改与拼场规则」后再提交订单',
      });
    }

    // 停用门店不可新下单（已有订单仍可履约，PRD v2 §5.2 / AC-X06）
    const shop = await this.db.queryOne<{ status: string }>('SELECT status FROM shop WHERE id = ?', [
      slot.shopId,
    ]);
    if (!shop || shop.status !== 'ACTIVE') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '门店已停用，暂不可下单，如有疑问请联系门店',
      });
    }

    // 未通过审核的主题不可下单（PRD v2 §6.8 / AC-O03）
    const themeReview = await this.db.queryOne<{ reviewStatus: string }>(
      'SELECT review_status AS reviewStatus FROM theme WHERE id = ?',
      [slot.themeId],
    );
    if (!themeReview || themeReview.reviewStatus !== 'APPROVED') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该主题尚未通过审核，暂不可预订',
      });
    }

    const theme = await this.shopsService.getTheme(String(slot.shopId), String(slot.themeId));
    const rules = await this.shopsService.getRules(slot.shopId);

    if (!['PUBLISHED', 'LOCKED'].includes(slot.status)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该场次当前不可预订，请选择其他场次',
      });
    }
    // 包场与公开选场的 orderable 同步：只有 PUBLISHED 且无人下单才可包场，
    // LOCKED 的拼场场次仍可继续加入（由下方 groupDeadline/余位校验兜底）。
    if (slot.saleMode === 'PACKAGE' && slot.status !== 'PUBLISHED') {
      throw new ConflictException({
        code: 40900,
        message: '这场包场已被订走，请选择其他场次',
      });
    }
    if (slot.startAt <= nowLocal()) {
      throw new UnprocessableEntityException({ code: 42200, message: '该场次已开场，无法下单' });
    }
    if (dto.mode === 'PACKAGE' && slot.saleMode === 'GROUP') {
      throw new UnprocessableEntityException({ code: 42200, message: '该场次仅支持拼场' });
    }
    if (dto.mode === 'GROUP' && slot.saleMode === 'PACKAGE') {
      throw new UnprocessableEntityException({ code: 42200, message: '该场次仅支持包场' });
    }
    if (dto.mode === 'GROUP' && slot.groupDeadline && slot.groupDeadline <= nowLocal()) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '拼场已截止，可选择包场或邻近场次',
      });
    }

    const seats = dto.mode === 'PACKAGE' ? slot.maxPlayers : dto.seats;
    if (dto.mode === 'PACKAGE' && slot.soldSeats > 0) {
      throw new ConflictException({
        code: 40900,
        message: '该场次已有拼场订单，无法包场，请选择其他场次',
      });
    }
    if (dto.mode === 'GROUP' && dto.seats > slot.maxPlayers - slot.soldSeats) {
      throw new ConflictException({
        code: 40900,
        message: `剩余名额不足（仅剩 ${Math.max(0, slot.maxPlayers - slot.soldSeats)} 个），请调整人数`,
      });
    }

    const totalAmount = dto.mode === 'PACKAGE' ? slot.packagePrice : slot.seatPrice * seats;
    const depositPerPerson = Number(theme.minDepositPerPerson) || rules.minDepositPerPerson;
    const depositAmount = calcDeposit(
      totalAmount,
      seats,
      Number(slot.depositValue) || rules.depositRate,
      depositPerPerson,
    );
    const payExpireAt = addMinutes(nowLocal(), rules.payTimeoutMinutes);

    // V2 归因：小程序身份 + 分享链接（PL-13）+ 物料二维码（PRD 2.6）；门店代下单保持 V1 语义
    // 分享码只对「同一场次」生效，跨场次复用不归因，避免把自然流量算成分享转化（D-16）
    const wxUserId = user.wxUserId ? Number(user.wxUserId) : null;
    const shareLink = dto.shareNo
      ? await this.db.queryOne<{ id: number }>(
          `SELECT id FROM share_link WHERE share_no = ? AND status = 'ACTIVE' AND slot_id = ?`,
          [dto.shareNo, slot.slotId],
        )
      : null;
    // 跨场次分享不静默降级为自然流量：明确拒绝并提示回原场次下单（PL-13 / D-16）
    if (dto.shareNo && !shareLink) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '这场邀请只适用于原场次，请从邀请链接重新选择场次',
      });
    }
    const qrCode = dto.qrCodeId
      ? await this.db.queryOne<{ id: number; shopId: number; campaignCode: string | null }>(
          `SELECT id, shop_id AS shopId, campaign_code AS campaignCode
             FROM qr_code WHERE id = ? AND status = 'ACTIVE'`,
          [Number(dto.qrCodeId)],
        )
      : null;
    if (dto.qrCodeId && !qrCode) {
      throw new UnprocessableEntityException({ code: 42200, message: '二维码无效或已停用' });
    }
    if (qrCode && Number(qrCode.shopId) !== slot.shopId) {
      throw new UnprocessableEntityException({ code: 42200, message: '二维码不属于当前门店' });
    }
    const channel = wxUserId
      ? 'MINI'
      : (dto.channel ??
        (user.roles.includes(Role.PLAYER) && user.roles.length === 1 ? 'SELF' : 'OFFLINE'));
    const sourceChannel = qrCode ? 'QR_MATERIAL' : shareLink ? 'SHARE' : 'NATURAL';

    const orderId = await this.db.transaction(async (runner) => {
      const reserved = await runner.query(
        `UPDATE slot SET sold_seats = sold_seats + ?
          WHERE id = ? AND sold_seats + ? <= max_players AND status IN ('PUBLISHED','LOCKED')`,
        [seats, slot.slotId, seats],
      );
      if (Number(reserved.affectedRows ?? 0) === 0) {
        throw new ConflictException({
          code: 40900,
          message: '名额刚被其他玩家订走，请刷新后选择其他场次',
        });
      }

      if (key) {
        const duplicated = await runner.query(
          'SELECT id FROM booking_order WHERE idempotency_key = ?',
          [key],
        );
        if (duplicated.length) {
          await runner.query('UPDATE slot SET sold_seats = GREATEST(0, sold_seats - ?) WHERE id = ?', [
            seats,
            slot.slotId,
          ]);
          return Number(duplicated[0].id);
        }
      }

      const tempNo = `TMP${Date.now()}${Math.floor(Math.random() * 1000)}`;
      const result = await runner.query(
        `INSERT INTO booking_order
           (order_no, shop_id, slot_id, user_id, wx_user_id, mode, seats, contact_name, contact_phone,
            total_amount, deposit_amount, status, channel, source_channel, share_link_id, qr_code_id,
            campaign_code, group_deadline, pay_expire_at, idempotency_key, remark)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PAY', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tempNo.slice(0, 24),
          slot.shopId,
          slot.slotId,
          buyerUserId,
          wxUserId,
          dto.mode,
          seats,
          dto.contactName,
          dto.contactPhone,
          totalAmount,
          depositAmount,
          channel,
          sourceChannel,
          shareLink ? Number(shareLink.id) : null,
          qrCode ? Number(qrCode.id) : null,
          qrCode?.campaignCode ?? null,
          slot.groupDeadline,
          payExpireAt,
          key,
          dto.remark ?? null,
        ],
      );

      const newId = Number(result.insertId);
      const orderNo = `SH${todayLocal().replace(/-/g, '')}${String(newId).padStart(4, '0')}`;
      await runner.query('UPDATE booking_order SET order_no = ? WHERE id = ?', [orderNo, newId]);

      const participants = dto.participants?.length
        ? dto.participants
        : [{ name: dto.contactName, phone: dto.contactPhone }];
      for (let index = 0; index < participants.length; index += 1) {
        const person = participants[index];
        await runner.query(
          `INSERT INTO order_participant (order_id, name, phone_masked, is_lead) VALUES (?, ?, ?, ?)`,
          [newId, person.name, person.phone ? maskPhone(person.phone) : null, index === 0 ? 1 : 0],
        );
      }

      await this.slotsService.markLocked(slot.slotId, runner);
      return newId;
    });

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'ORDER_CREATE',
      objectType: 'booking_order',
      objectId: orderId,
      after: { mode: dto.mode, seats, totalAmount, depositAmount, rulesAccepted: dto.rulesAccepted === true },
    });

    // 分享计数异步口径的同步兜底：下单即累加，失败不阻断
    if (shareLink) {
      try {
        await this.db.execute('UPDATE share_link SET order_count = order_count + 1 WHERE id = ?', [
          shareLink.id,
        ]);
      } catch {
        // 计数失败由对账任务修正
      }
    }

    return this.summaryFor(await this.loadOrder(orderId, user), user);
  }

  // ---------------------------------------------------------------- 取消 / 改签

  async cancel(user: AuthUser, orderId: string, dto: CancelOrderDto) {
    const order = await this.loadOrder(Number(orderId), user);
    const isPlayer = user.roles.length === 1 && user.roles.includes(Role.PLAYER);

    // C-04（Q-15 / D-3）：待到场订单的玩家取消改为「退款申请」，订单保持 CONFIRMED、名额不释放
    if (isPlayer && order.status === 'CONFIRMED' && order.paidAmount > 0) {
      const rules = await this.shopsService.getRules(order.shopId);
      const deadline = addMinutes(order.slotStartAt, -rules.rescheduleLimitMinutes);
      if (nowLocal() > deadline) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: `距开场不足 ${Math.round(rules.rescheduleLimitMinutes / 60)} 小时，无法自助取消，请联系门店`,
        });
      }
      await this.createPlayerRefundRequest(user, order, dto.reason?.trim() || '玩家申请取消');
      return this.detail(user, String(order.orderId));
    }

    if (['CANCELLED', 'REFUNDED', 'REFUNDING', 'COMPLETED', 'NO_SHOW'].includes(order.status)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该订单当前状态不可取消',
      });
    }
    if (order.status === 'CHECKED_IN' || order.status === 'IN_PROGRESS') {
      throw new UnprocessableEntityException({ code: 42200, message: '订单已核销，无法取消' });
    }
    if (isPlayer) {
      const rules = await this.shopsService.getRules(order.shopId);
      const deadline = addMinutes(order.slotStartAt, -rules.rescheduleLimitMinutes);
      if (nowLocal() > deadline) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: `开场前 ${Math.round(rules.rescheduleLimitMinutes / 60)} 小时内不可自助取消，请联系门店`,
        });
      }
    }

    const reason = dto.reason?.trim() || (isPlayer ? '玩家取消' : '门店取消');
    const now = nowLocal();

    const nextStatus = await this.db.transaction(async (runner) => {
      // 锁序：订单行 → slot 行；与支付回调一致。
      const lockedRows = (await runner.query(
        `SELECT id, slot_id AS slotId, seats, paid_amount AS paidAmount, status
           FROM booking_order WHERE id = ? FOR UPDATE`,
        [order.orderId],
      )) as Array<{
        id: number;
        slotId: number;
        seats: number;
        paidAmount: number;
        status: string;
      }>;
      const locked = lockedRows[0];
      if (!locked) {
        throw new NotFoundException({ code: 40400, message: '订单不存在' });
      }
      if (['CANCELLED', 'REFUNDED', 'REFUNDING', 'COMPLETED', 'NO_SHOW'].includes(locked.status)) {
        throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
      }
      if (['CHECKED_IN', 'IN_PROGRESS'].includes(locked.status)) {
        throw new UnprocessableEntityException({ code: 42200, message: '订单已核销，无法取消' });
      }

      await runner.query('SELECT id FROM slot WHERE id = ? FOR UPDATE', [Number(locked.slotId)]);

      if (Number(locked.paidAmount) > 0) {
        const updated = (await runner.query(
          `UPDATE booking_order
              SET status = 'REFUNDING', refund_status = 'PENDING',
                  cancelled_at = ?, cancel_reason = ?, cancel_by = ?
            WHERE id = ? AND paid_amount > 0
              AND status IN ('PENDING_PAY','PENDING_GROUP','CONFIRMED')`,
          [now, reason, isPlayer ? 'PLAYER' : 'SHOP', order.orderId],
        )) as { affectedRows?: number };
        if (Number(updated.affectedRows ?? 0) !== 1) {
          throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
        }
        const ensured = await ensureRefundRecord(runner, {
          orderId: order.orderId,
          amount: Number(locked.paidAmount),
          reason,
          requestedBy: Number(user.userId),
        });
        // B2.7-2：取消即整单退款，按分项规则拆分（票款全退、加购按时间窗）
        await insertFullOrderRefundItems(runner, {
          refundId: ensured.refundId,
          orderId: order.orderId,
          now,
          itemStatus: 'APPROVED',
        });
      } else {
        const updated = (await runner.query(
          `UPDATE booking_order
              SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?, cancel_by = ?
            WHERE id = ? AND paid_amount = 0
              AND status IN ('PENDING_PAY','PENDING_GROUP','CONFIRMED')`,
          [now, reason, isPlayer ? 'PLAYER' : 'SHOP', order.orderId],
        )) as { affectedRows?: number };
        if (Number(updated.affectedRows ?? 0) !== 1) {
          throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
        }
      }

      await recalcSoldSeats(runner, Number(locked.slotId));
      // B2.7-1：加购项与订单取消同事务释放容量并冲减加购应收，避免「订单已取消但容量仍占用」
      await this.addonRelease.releaseForOrder(
        runner,
        order.orderId,
        isPlayer ? '订单已取消，加购项自动释放' : '订单已取消，加购项自动释放（门店操作）',
      );
      return Number(locked.paidAmount) > 0 ? 'REFUNDING' : 'CANCELLED';
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'ORDER_CANCEL',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason,
      before: { status: order.status, paidAmount: order.paidAmount },
      after: { status: nextStatus },
    });

    return this.detail(user, String(order.orderId));
  }

  /** C-05 可改签场次：同店、已成局、未开场、余位足够、模式一致、未过时限 */
  async rescheduleCandidates(
    user: AuthUser,
    orderId: string,
    query: { from?: string; to?: string } = {},
  ) {
    this.assertPlayer(user);
    const order = await this.loadOrder(Number(orderId), user);
    const rules = await this.ensurePlayerReschedule(order);

    const from = query.from ? parseLocal(query.from) : parseLocal(nowLocal());
    const to = query.to ? addDays(parseLocal(query.to), 1) : addDays(parseLocal(nowLocal()), 14);
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT s.id AS slotId, s.start_at AS startAt, s.end_at AS endAt, r.name AS roomName,
              s.sale_mode AS saleMode, s.max_players AS maxPlayers, s.sold_seats AS soldSeats,
              s.package_price AS packagePrice, s.seat_price AS seatPrice,
              s.deposit_value AS depositValue
         FROM slot s
         JOIN room r ON r.id = s.room_id
        WHERE s.shop_id = ? AND s.id <> ? AND s.status = 'CONFIRMED'
          AND s.start_at > ? AND s.start_at >= ? AND s.start_at < ?
          AND s.sold_seats + ? <= s.max_players
          ${order.mode === 'PACKAGE' ? "AND s.sale_mode IN ('PACKAGE','MIXED') AND s.sold_seats = 0" : "AND s.sale_mode IN ('GROUP','MIXED')"}
        ORDER BY s.start_at ASC
        LIMIT 50`,
      [order.shopId, order.slotId, nowLocal(), from, to, order.seats],
    );

    return {
      orderId: String(order.orderId),
      list: rows.map((row) => {
        const total =
          order.mode === 'PACKAGE'
            ? Number(row.packagePrice)
            : Number(row.seatPrice) * order.seats;
        return {
          slotId: String(row.slotId),
          startAt: toIso(row.startAt as string),
          endAt: toIso(row.endAt as string),
          roomName: String(row.roomName),
          remaining: Math.max(0, Number(row.maxPlayers) - Number(row.soldSeats)),
          price: total,
          diff: total - order.totalAmount,
        };
      }),
      notice: rules.notice,
    };
  }

  /** C-05 改签差价预览：diff>0 到店补差；diff<0 原路退回（需门店确认）；diff=0 无需补差 */
  async rescheduleQuote(user: AuthUser, orderId: string, targetSlotId: string) {
    this.assertPlayer(user);
    const order = await this.loadOrder(Number(orderId), user);
    await this.ensurePlayerReschedule(order);
    const target = await this.resolvePlayerTarget(order, targetSlotId);
    const totalAmount =
      order.mode === 'PACKAGE' ? target.packagePrice : target.seatPrice * order.seats;
    const diff = totalAmount - order.totalAmount;
    // AC-CP-12：改签确认页前置列出将取消的加购项与退款金额
    const addonPreview = await this.addonMigration.previewForOrder({
      orderId: order.orderId,
      fromSlotStartAt: order.slotStartAt,
      target: { slotId: target.slotId, startAt: target.startAt, endAt: target.endAt },
      now: nowLocal(),
    });
    const cancelText = addonPreview.cancelled.length
      ? `将取消 ${addonPreview.cancelled.length} 项加购，预计退款 ${(
          addonPreview.cancelled.reduce((sum, item) => sum + item.refundAmount, 0) / 100
        ).toFixed(2)} 元`
      : '';
    return {
      orderId: String(order.orderId),
      targetSlotId: String(target.slotId),
      diff,
      diffType: diff > 0 ? 'PAY' : diff < 0 ? 'REFUND' : 'NONE',
      depositAmount: target.depositAmount,
      addons: addonPreview,
      notice: [
        diff > 0
          ? `需到店补差价 ${(diff / 100).toFixed(2)} 元`
          : diff < 0
            ? `降差 ${(-diff / 100).toFixed(2)} 元将原路退回（需门店确认）`
            : '无需补差',
        addonPreview.blockedReason ?? '',
        cancelText,
      ]
        .filter(Boolean)
        .join('；'),
    };
  }

  private async ensurePlayerReschedule(order: OrderRow): Promise<{ notice: string }> {
    if (order.status !== 'CONFIRMED') {
      throw new UnprocessableEntityException({ code: 42200, message: '仅待到场订单可改签' });
    }
    if (order.rescheduleCount >= 1) {
      throw new UnprocessableEntityException({ code: 42200, message: '每单仅可改签 1 次' });
    }
    const rules = await this.shopsService.getRules(order.shopId);
    if (nowLocal() > addMinutes(order.slotStartAt, -rules.rescheduleLimitMinutes)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `开场前 ${Math.round(rules.rescheduleLimitMinutes / 60)} 小时内不可改签，请联系门店`,
      });
    }
    return {
      notice: `每单仅可改签 1 次，需在开场前 ${Math.round(rules.rescheduleLimitMinutes / 60)} 小时办理`,
    };
  }

  private async resolvePlayerTarget(order: OrderRow, targetSlotId: string) {
    const target = await this.slotsService.loadSlot(Number(targetSlotId));
    if (target.shopId !== order.shopId) {
      throw new UnprocessableEntityException({ code: 42200, message: '仅支持改签同一门店的场次' });
    }
    if (target.slotId === order.slotId) {
      throw new UnprocessableEntityException({ code: 42200, message: '目标场次与原场次相同' });
    }
    if (target.startAt <= nowLocal()) {
      throw new UnprocessableEntityException({ code: 42200, message: '目标场次已开场，无法改签' });
    }
    if (target.status !== 'CONFIRMED') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '目标场次尚未成局，请选择已成局的场次',
      });
    }
    if (target.saleMode === 'PACKAGE' && order.mode === 'GROUP') {
      throw new UnprocessableEntityException({ code: 42200, message: '目标场次仅支持包场，无法拼场改签' });
    }
    if (target.saleMode === 'GROUP' && order.mode === 'PACKAGE') {
      throw new UnprocessableEntityException({ code: 42200, message: '目标场次仅支持拼场，无法包场改签' });
    }
    const remaining = target.maxPlayers - target.soldSeats;
    if (order.mode === 'GROUP') {
      if (order.seats > remaining) {
        throw new ConflictException({
          code: 40900,
          message: `目标场次余位不足（仅剩 ${Math.max(0, remaining)} 个），请选择其他场次`,
        });
      }
    } else if (target.soldSeats > 0) {
      throw new ConflictException({ code: 40900, message: '目标场次已有拼场订单，无法包场改签' });
    }
    const totalAmount =
      order.mode === 'PACKAGE' ? target.packagePrice : target.seatPrice * order.seats;
    const rules = await this.shopsService.getRules(order.shopId);
    const depositAmount = calcDeposit(
      totalAmount,
      order.seats,
      Number(target.depositValue) || rules.depositRate,
      rules.minDepositPerPerson,
    );
    return { ...target, totalAmount, depositAmount };
  }

  /**
   * 改签（PRD v2 §6.3 / R-11 / D-01）：
   * - 保留原订单号，只变更场次与金额，不新建订单、不整单退款；
   * - 差价正数补付、负数退回，写 order_change_log 与审计；
   * - 目标场次必须已成局且有余位（包场需无拼场订单）；未成局拼场（LOCKED）不可改签（D-02/D-18）。
   */
  async reschedule(user: AuthUser, orderId: string, dto: RescheduleOrderDto) {
    const order = await this.loadOrder(Number(orderId), user);
    const isPlayer = this.isPlayerOnly(user);
    // C-05：玩家自助改签仅 CONFIRMED（未核销），门店操作保留原范围
    const allowedStatuses = isPlayer
      ? ['CONFIRMED']
      : ['CONFIRMED', 'PENDING_GROUP', 'PENDING_PAY'];
    if (!allowedStatuses.includes(order.status)) {
      throw new UnprocessableEntityException({ code: 42200, message: '该订单当前状态不可改签' });
    }
    if (order.rescheduleCount >= 1) {
      throw new UnprocessableEntityException({ code: 42200, message: '每单仅可改签 1 次' });
    }
    const rules = await this.shopsService.getRules(order.shopId);
    if (nowLocal() > addMinutes(order.slotStartAt, -rules.rescheduleLimitMinutes)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `开场前 ${Math.round(rules.rescheduleLimitMinutes / 60)} 小时内不可改签`,
      });
    }

    const target = await this.slotsService.loadSlot(Number(dto.targetSlotId));
    if (isPlayer && target.status !== 'CONFIRMED') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '目标场次尚未成局，请选择已成局的场次',
      });
    }
    if (target.shopId !== order.shopId) {
      throw new UnprocessableEntityException({ code: 42200, message: '仅支持改签同一门店的场次' });
    }
    if (target.slotId === order.slotId) {
      throw new UnprocessableEntityException({ code: 42200, message: '目标场次与原场次相同' });
    }
    if (target.startAt <= nowLocal()) {
      throw new UnprocessableEntityException({ code: 42200, message: '目标场次已开场，无法改签' });
    }
    // 未成局拼场（LOCKED）不可作为改签目标，避免改签后再次流局退款（D-02）
    if (target.status === 'LOCKED') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '目标场次尚未成局，暂不支持改签，请选择已成局场次',
      });
    }
    if (!['PUBLISHED', 'CONFIRMED'].includes(target.status)) {
      throw new UnprocessableEntityException({ code: 42200, message: '目标场次不可改签' });
    }
    if (target.saleMode === 'PACKAGE' && order.mode === 'GROUP') {
      throw new UnprocessableEntityException({ code: 42200, message: '目标场次仅支持包场，无法拼场改签' });
    }
    if (target.saleMode === 'GROUP' && order.mode === 'PACKAGE') {
      throw new UnprocessableEntityException({ code: 42200, message: '目标场次仅支持拼场，无法包场改签' });
    }
    const remaining = target.maxPlayers - target.soldSeats;
    if (order.mode === 'GROUP') {
      // D-18：已成局且有余位可改签；PUBLISHED（未成局）不可直接改签
      if (target.status !== 'CONFIRMED') {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '目标场次尚未成局，暂不支持改签，请选择已成局场次',
        });
      }
      if (order.seats > remaining) {
        // D-17：满场/余位不足返回明确文案，而不是笼统的「不可预订」
        throw new ConflictException({
          code: 40900,
          message: `目标场次余位不足（仅剩 ${Math.max(0, remaining)} 个），请选择其他场次`,
        });
      }
    } else if (target.soldSeats > 0) {
      throw new ConflictException({ code: 40900, message: '目标场次已有拼场订单，无法包场改签' });
    }

    const totalAmount =
      order.mode === 'PACKAGE' ? target.packagePrice : target.seatPrice * order.seats;
    const depositAmount = calcDeposit(
      totalAmount,
      order.seats,
      Number(target.depositValue) || rules.depositRate,
      rules.minDepositPerPerson,
    );
    const diffAmount = totalAmount - order.totalAmount;
    const nextStatus = target.status === 'CONFIRMED' ? 'CONFIRMED' : order.status;
    const now = nowLocal();
    const reason = dto.reason?.trim() || '改签';
    const appSource = appSourceOf(user);

    const settlement = await this.db.transaction(async (runner) => {
      const reserved = await runner.query(
        `UPDATE slot SET sold_seats = sold_seats + ?
          WHERE id = ? AND sold_seats + ? <= max_players AND status IN ('PUBLISHED','CONFIRMED')`,
        [order.seats, target.slotId, order.seats],
      );
      if (Number(reserved.affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '目标场次名额刚被订走，请重新选择' });
      }

      const updated = await runner.query(
        `UPDATE booking_order
            SET slot_id = ?, total_amount = ?, deposit_amount = ?, group_deadline = ?,
                status = ?, reschedule_count = reschedule_count + 1,
                last_rescheduled_at = ?, reschedule_diff_fen = ?, remark = COALESCE(?, remark)
          WHERE id = ? AND reschedule_count = ?`,
        [
          target.slotId,
          totalAmount,
          depositAmount,
          target.groupDeadline,
          nextStatus,
          now,
          diffAmount,
          reason,
          order.orderId,
          order.rescheduleCount,
        ],
      );
      if (Number(updated.affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '订单已被其他操作更新，请刷新后重试' });
      }

      // 核销码跟随新场次的有效期
      await runner.query('UPDATE checkin_code SET expire_at = ? WHERE order_id = ?', [
        target.endAt,
        order.orderId,
      ]);

      // B2.7-2：改期时加购项优先迁移到新场次（同 SKU / 同资源位有余量）；
      // 无余量或时间窗不成立的项在同一事务内取消、释放原容量并按规则退款，不静默丢。
      const migration = await this.addonMigration.migrateForReschedule(runner, {
        orderId: order.orderId,
        shopId: order.shopId,
        fromSlotId: order.slotId,
        fromSlotStartAt: order.slotStartAt,
        target: { slotId: target.slotId, startAt: target.startAt, endAt: target.endAt },
        now,
        requestSource: isPlayer ? 'PLAYER' : 'SHOP',
        operatorId: Number(user.userId),
        reason: '订单改期，加购项迁移失败自动退款',
      });

      let paymentId: number | null = null;
      let refundId: number | null = null;
      let outTradeNo: string | null = null;
      let refundNo: string | null = null;
      let settlementNotice: string | null = null;

      if (diffAmount > 0) {
        if (isPlayer) {
          // Q-02：线上不补差，改签到店登记；订单总额已更新，实收待门店收取
          settlementNotice = `需到店补差价 ${(diffAmount / 100).toFixed(2)} 元`;
        } else {
          // 门店发起：当场登记补差，现金入账并留收款人
          outTradeNo = `PAY${Date.now()}${order.orderId}E`.slice(0, 32);
          const payment = await runner.query(
            `INSERT INTO payment_record
               (order_id, out_trade_no, pay_type, provider, amount, status, paid_at,
                provider_txn_id, collected_by, collected_note, raw_callback)
             VALUES (?, ?, 'EXTRA', 'CASH', ?, 'SUCCESS', ?, ?, ?, ?, ?)`,
            [
              order.orderId,
              outTradeNo,
              diffAmount,
              now,
              `CSH${Date.now()}`,
              Number(user.userId),
              '改签补差到店登记',
              JSON.stringify({ offline: true, scene: 'RESCHEDULE_DIFF' }),
            ],
          );
          paymentId = Number(payment.insertId);
          await runner.query('UPDATE booking_order SET paid_amount = paid_amount + ? WHERE id = ?', [
            diffAmount,
            order.orderId,
          ]);
        }
      } else if (diffAmount < 0) {
        // 退差价：只退差额，原单继续有效；玩家发起需门店审批（REQUESTED）
        const amount = -diffAmount;
        refundNo = `RF${Date.now()}${order.orderId}`.slice(0, 32);
        const refund = await runner.query(
          `INSERT INTO refund_record
             (order_id, refund_no, amount, reason, status, requested_by, approved_by,
              approved_at, finished_at, request_source, item_mode)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DIFF')`,
          [
            order.orderId,
            refundNo,
            amount,
            '改签退差',
            isPlayer ? 'REQUESTED' : 'SUCCESS',
            Number(user.userId),
            isPlayer ? null : Number(user.userId),
            isPlayer ? null : now,
            isPlayer ? null : now,
            isPlayer ? 'PLAYER' : 'SHOP',
          ],
        );
        refundId = Number(refund.insertId);
        // 退差分项留痕：票款单分项，不释放座位/角色
        await insertDiffRefundItem(runner, {
          refundId,
          orderId: order.orderId,
          amount,
          status: isPlayer ? 'REQUESTED' : 'SUCCESS',
        });
        if (isPlayer) {
          await runner.query(
            `UPDATE booking_order SET refund_status = 'PENDING'
              WHERE id = ? AND status NOT IN ('REFUNDED')`,
            [order.orderId],
          );
          settlementNotice = `降差 ${(amount / 100).toFixed(2)} 元将原路退回（需门店确认）`;
        } else {
          await runner.query(
            'UPDATE booking_order SET refunded_amount = refunded_amount + ? WHERE id = ?',
            [amount, order.orderId],
          );
        }
      }

      await runner.query(
        `INSERT INTO order_change_log
           (order_id, change_type, from_slot_id, to_slot_id, from_status, to_status,
            amount_delta_fen, refund_id, payment_id, reason, operator_type, operator_id,
            app_source, snapshot)
         VALUES (?, 'RESCHEDULE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          order.orderId,
          order.slotId,
          target.slotId,
          order.status,
          nextStatus,
          diffAmount,
          refundId,
          paymentId,
          reason,
          appSource === 'MINI' ? 'PLAYER' : 'SHOP',
          Number(user.userId),
          appSource,
          JSON.stringify({
            orderNo: order.orderNo,
            fromTotalAmount: order.totalAmount,
            toTotalAmount: totalAmount,
            fromSlotStartAt: toIso(order.slotStartAt),
            toSlotStartAt: toIso(target.startAt),
          }),
        ],
      );

      await this.slotsService.releaseSeats(order.slotId, order.seats, runner);
      if (nextStatus === 'CONFIRMED') {
        await this.slotsService.setConfirmed(target.slotId, runner);
      }
      return { outTradeNo, refundNo, settlementNotice, migration };
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'ORDER_RESCHEDULE',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason,
      before: { slotId: order.slotId, status: order.status, totalAmount: order.totalAmount },
      after: {
        orderNo: order.orderNo,
        targetSlotId: target.slotId,
        totalAmount,
        diffAmount,
        paymentNo: settlement.outTradeNo,
        refundNo: settlement.refundNo,
      },
    });

    const updated = await this.loadOrder(order.orderId, user);
    return {
      ...this.summary(updated),
      slotId: String(target.slotId),
      reschedule: {
        orderNo: order.orderNo,
        fromSlotId: String(order.slotId),
        toSlotId: String(target.slotId),
        diffAmount,
        direction: diffAmount > 0 ? 'PAY' : diffAmount < 0 ? 'REFUND' : 'NONE',
        paymentNo: settlement.outTradeNo,
        refundNo: settlement.refundNo,
        notice: settlement.settlementNotice,
        addonMigration: {
          migrated: settlement.migration.migrated.map((item) => ({
            addonId: String(item.addonId),
            name: item.name,
            qty: item.qty,
          })),
          cancelled: settlement.migration.cancelled,
          refundNo: settlement.migration.refundNo,
          refundAmount: settlement.migration.refundAmount,
        },
        settledAt: toIso(now),
      },
    };
  }

  // ---------------------------------------------------------------- 核销 / 退款

  private needsCheckinCode(status: string): boolean {
    return ['CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED'].includes(status);
  }

  /** 成局后按需生成 6 位核销码（checkin_code 一单一码，码可回收复用）。 */
  private async ensureCheckinCode(order: OrderRow): Promise<string | null> {
    const existing = await this.db.queryOne<{ code6: string }>(
      `SELECT code6 FROM checkin_code WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
      [order.orderId],
    );
    if (existing) {
      return existing.code6;
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code6 = String(Math.floor(100000 + Math.random() * 900000));
      try {
        await this.db.execute(
          `INSERT INTO checkin_code (order_id, shop_id, code6, expire_at) VALUES (?, ?, ?, ?)`,
          [order.orderId, order.shopId, code6, order.slotEndAt],
        );
        return code6;
      } catch {
        // 同店 6 位码唯一，冲突后重试
      }
    }
    return null;
  }

  async checkin(user: AuthUser, orderId: string, dto: CheckinOrderDto) {
    const order = await this.loadOrder(Number(orderId), user);
    if (user.roles.length === 1 && user.roles.includes(Role.PLAYER)) {
      throw new ForbiddenException({ code: 40300, message: '核销需由门店工作人员操作' });
    }

    const rules = await this.shopsService.getRules(order.shopId);
    const windowStart = addMinutes(order.slotStartAt, -rules.checkinEarlyMinutes);
    const windowEnd = addMinutes(order.slotStartAt, rules.checkinLateMinutes);
    const now = nowLocal();
    const outsideWindow = now < windowStart || now > windowEnd;

    const checkinCode = order.checkinCode ?? (await this.ensureCheckinCode(order));
    const codeType = checkinCode ? 'CODE6' : 'ORDER_NO';
    const codeValue = checkinCode ?? order.orderNo;

    // 原子闸门：以 UPDATE ... WHERE status='CONFIRMED' 的 affectedRows 定成败。
    const outcome = await this.db.transaction(async (runner) => {
      const lockedRows = (await runner.query(
        'SELECT id, status FROM booking_order WHERE id = ? FOR UPDATE',
        [order.orderId],
      )) as Array<{ id: number; status: string }>;
      const locked = lockedRows[0];
      if (!locked) {
        throw new NotFoundException({ code: 40400, message: '订单不存在' });
      }
      if (['CHECKED_IN', 'IN_PROGRESS', 'COMPLETED'].includes(locked.status)) {
        return { type: 'DUPLICATE' as const };
      }
      if (locked.status !== 'CONFIRMED') {
        return { type: 'INVALID' as const, status: locked.status };
      }
      if (outsideWindow && !dto.force) {
        return { type: 'OUT_OF_WINDOW' as const };
      }

      const updated = (await runner.query(
        `UPDATE booking_order SET status = 'CHECKED_IN', checked_in_at = ?, checked_in_by = ?
          WHERE id = ? AND status = 'CONFIRMED'`,
        [now, Number(user.userId), order.orderId],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        return { type: 'DUPLICATE' as const };
      }

      await runner.query(
        'UPDATE order_participant SET checked_in_at = ? WHERE order_id = ? AND is_lead = 1',
        [now, order.orderId],
      );
      if (checkinCode) {
        await runner.query(
          `UPDATE checkin_code SET status = 'USED', used_at = ?, used_by = ?
            WHERE order_id = ? AND status = 'ACTIVE'`,
          [now, Number(user.userId), order.orderId],
        );
      }
      await runner.query(
        `INSERT INTO checkin_record
           (order_id, slot_id, shop_id, channel, code_type, code_value, result, operator_id, operator_role)
         VALUES (?, ?, ?, 'MANUAL_ORDER', ?, ?, 'SUCCESS', ?, ?)`,
        [
          order.orderId,
          order.slotId,
          order.shopId,
          codeType,
          codeValue,
          Number(user.userId),
          user.roles.join(',').slice(0, 32),
        ],
      );
      // P1：核销成功即固定发卡；无生效角色时不发卡（玩家端显示准备中），不编造
      await this.roleCard.issueForOrder(runner, order, now);
      return { type: 'SUCCESS' as const };
    });

    if (outcome.type !== 'SUCCESS') {
      const result = outcome.type;
      await this.db.execute(
        `INSERT INTO checkin_record
           (order_id, slot_id, shop_id, channel, code_type, code_value, result, operator_id, operator_role, reason)
         VALUES (?, ?, ?, 'MANUAL_ORDER', ?, ?, ?, ?, ?, ?)`,
        [
          order.orderId,
          order.slotId,
          order.shopId,
          codeType,
          codeValue,
          result,
          Number(user.userId),
          user.roles.join(',').slice(0, 32),
          result === 'DUPLICATE' ? '重复核销，已被他人核销' : result === 'OUT_OF_WINDOW' ? '核销时间窗外' : '订单状态不允许核销',
        ],
      );

      if (result === 'DUPLICATE') {
        throw new ConflictException({ code: 40900, message: '该订单已核销，请勿重复操作' });
      }
      if (result === 'OUT_OF_WINDOW') {
        throw new UnprocessableEntityException({
          code: 42200,
          message: `不在核销时间窗（开场前 ${rules.checkinEarlyMinutes} 分钟至开场后 ${rules.checkinLateMinutes} 分钟），如确需核销请前台手动确认`,
          data: { windowStart: toIso(windowStart), windowEnd: toIso(windowEnd) },
        });
      }
      throw new UnprocessableEntityException({
        code: 42200,
        message: '仅已成局订单可核销，请确认支付与拼场状态',
      });
    }

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: dto.force ? 'ORDER_CHECKIN_FORCE' : 'ORDER_CHECKIN',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason: dto.reason?.trim() || undefined,
      after: { status: 'CHECKED_IN', forced: Boolean(dto.force) },
    });

    return this.detail(user, String(order.orderId));
  }

  /**
   * 撤销核销（AC-S08）：仅店长，核销时间窗内可操作。
   * 订单回 CONFIRMED、作废最近一条成功核销记录、恢复核销码并写审计。
   */
  async revertCheckin(user: AuthUser, orderId: string, dto: CheckinRevertDto) {
    const order = await this.loadOrder(Number(orderId), user);
    if (!user.roles.includes(Role.SHOP_MANAGER)) {
      throw new ForbiddenException({ code: 40300, message: '仅店长可撤销核销' });
    }

    const rules = await this.shopsService.getRules(order.shopId);
    const windowStart = addMinutes(order.slotStartAt, -rules.checkinEarlyMinutes);
    const windowEnd = addMinutes(order.slotStartAt, rules.checkinLateMinutes);
    const now = nowLocal();
    if (now < windowStart || now > windowEnd) {
      throw new UnprocessableEntityException({
        code: 42205,
        message: `撤销核销需在核销时间窗内（开场前 ${rules.checkinEarlyMinutes} 分钟至开场后 ${rules.checkinLateMinutes} 分钟）`,
        data: { windowStart: toIso(windowStart), windowEnd: toIso(windowEnd) },
      });
    }

    const outcome = await this.db.transaction(async (runner) => {
      const lockedRows = (await runner.query(
        'SELECT id, status, checked_in_at AS checkedInAt FROM booking_order WHERE id = ? FOR UPDATE',
        [order.orderId],
      )) as Array<{ id: number; status: string; checkedInAt: string | null }>;
      const locked = lockedRows[0];
      if (!locked) {
        throw new NotFoundException({ code: 40400, message: '订单不存在' });
      }
      if (locked.status !== 'CHECKED_IN') {
        return { type: 'INVALID' as const, status: locked.status };
      }

      const updated = (await runner.query(
        `UPDATE booking_order
            SET status = 'CONFIRMED', checked_in_at = NULL, checked_in_by = NULL
          WHERE id = ? AND status = 'CHECKED_IN'`,
        [order.orderId],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        return { type: 'INVALID' as const, status: 'CONCURRENT' };
      }

      await runner.query(
        'UPDATE order_participant SET checked_in_at = NULL WHERE order_id = ?',
        [order.orderId],
      );
      // P1：撤销核销即作废角色卡；不删除记录，保留发放证据
      await this.roleCard.voidForOrder(runner, order.orderId);

      // 只追加：保留原 SUCCESS 作为证据，新增一条 REVERTED 记录
      const lastSuccess = (await runner.query(
        `SELECT slot_id AS slotId, shop_id AS shopId, channel, code_type AS codeType, code_value AS codeValue
           FROM checkin_record
          WHERE order_id = ? AND result = 'SUCCESS'
          ORDER BY id DESC
          LIMIT 1`,
        [order.orderId],
      )) as Array<{
        slotId: number;
        shopId: number;
        channel: string;
        codeType: string;
        codeValue: string | null;
      }>;
      const source = lastSuccess[0];
      await runner.query(
        `INSERT INTO checkin_record
           (order_id, slot_id, shop_id, channel, code_type, code_value, result,
            operator_id, operator_role, reason, revert_by, reverted_at)
         VALUES (?, ?, ?, ?, ?, ?, 'REVERTED', ?, ?, ?, ?, NOW())`,
        [
          order.orderId,
          source?.slotId ?? order.slotId,
          source?.shopId ?? order.shopId,
          source?.channel ?? 'MANUAL_ORDER',
          source?.codeType ?? 'ORDER_NO',
          source?.codeValue ?? null,
          Number(user.userId),
          user.roles.join(',').slice(0, 32),
          dto.reason,
          Number(user.userId),
        ],
      );

      // 无活跃码时恢复最近一张已用码；若已重发新码则保留新码
      const active = (await runner.query(
        `SELECT id FROM checkin_code WHERE order_id = ? AND status = 'ACTIVE' LIMIT 1`,
        [order.orderId],
      )) as Array<{ id: number }>;
      let codeReactivated = false;
      if (!active.length) {
        const reactivated = (await runner.query(
          `UPDATE checkin_code
              SET status = 'ACTIVE', used_at = NULL, used_by = NULL
            WHERE order_id = ? AND status = 'USED'
            ORDER BY id DESC
            LIMIT 1`,
          [order.orderId],
        )) as { affectedRows?: number };
        codeReactivated = Number(reactivated.affectedRows ?? 0) === 1;
      }

      return {
        type: 'SUCCESS' as const,
        checkedInAt: locked.checkedInAt,
        codeReactivated,
      };
    });

    if (outcome.type !== 'SUCCESS') {
      throw new ConflictException({
        code: 40901,
        message: '该订单当前不是已核销状态，无法撤销',
      });
    }

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'ORDER_CHECKIN_REVERT',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason: dto.reason,
      before: { status: 'CHECKED_IN', checkedInAt: outcome.checkedInAt },
      after: { status: 'CONFIRMED', codeReactivated: outcome.codeReactivated },
    });

    return this.detail(user, String(order.orderId));
  }

  /**
   * 核销台按 6 位码检索：只读，不产生核销记录。
   * 返回可核销订单、首次核销人/时间、时间窗，供前台决定下一步。
   */
  async lookupCheckinCode(user: AuthUser, shopId: number, code: string) {
    const code6 = String(code ?? '').trim();
    assertShopAccess(user, String(shopId));
    if (!/^\d{6}$/.test(code6)) {
      throw new NotFoundException({
        code: 40400,
        message: '没有找到这个核销码，请核对 6 位数字',
      });
    }

    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT cc.code6, cc.status AS codeStatus, cc.used_at AS usedAt,
              ua.nickname AS usedByName,
              o.id AS orderId, o.order_no AS orderNo, o.shop_id AS shopId, o.slot_id AS slotId,
              o.status AS orderStatus, o.seats, o.contact_name AS contactName,
              o.contact_phone AS contactPhone, o.total_amount AS totalAmount,
              o.paid_amount AS paidAmount, o.deposit_amount AS depositAmount,
              s.start_at AS slotStartAt, s.end_at AS slotEndAt,
              t.name AS themeName, t.id AS themeId, r.name AS roomName
         FROM checkin_code cc
         JOIN booking_order o ON o.id = cc.order_id
         JOIN slot s ON s.id = o.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
         LEFT JOIN user_account ua ON ua.id = cc.used_by
        WHERE cc.code6 = ? AND cc.shop_id = ?
        ORDER BY (cc.status = 'ACTIVE') DESC, cc.id DESC
        LIMIT 1`,
      [code6, shopId],
    );

    if (!row) {
      throw new NotFoundException({
        code: 40400,
        message: '没有找到这个核销码，请核对 6 位数字',
      });
    }

    const orderStatus = String(row.orderStatus);
    const slotStartAt = String(row.slotStartAt);
    const base = {
      order: {
        orderId: String(row.orderId),
        orderNo: String(row.orderNo),
        status: orderStatus,
        seats: Number(row.seats),
        contactName: String(row.contactName),
        contactPhoneMasked: maskPhone(String(row.contactPhone)),
        totalAmount: Number(row.totalAmount),
        paidAmount: Number(row.paidAmount),
        depositAmount: Number(row.depositAmount),
        themeId: String(row.themeId),
        themeName: String(row.themeName),
        roomName: String(row.roomName),
        slotStartAt,
        slotEndAt: String(row.slotEndAt),
      },
      code: code6,
    };

    if (['CANCELLED', 'REFUNDED', 'REFUNDING'].includes(orderStatus)) {
      throw new UnprocessableEntityException({
        code: 42201,
        message: '订单已取消，不能核销',
        data: base,
      });
    }

    if (
      String(row.codeStatus) === 'USED' ||
      ['CHECKED_IN', 'IN_PROGRESS', 'COMPLETED'].includes(orderStatus)
    ) {
      throw new ConflictException({
        code: 40900,
        message: `已于 ${row.usedAt ? toIso(new Date(String(row.usedAt))) : '先前'} 由${
          row.usedByName ? String(row.usedByName) : '前台'
        }核销`,
        data: { ...base, usedAt: row.usedAt, usedByName: row.usedByName ?? null },
      });
    }

    if (orderStatus !== 'CONFIRMED') {
      throw new UnprocessableEntityException({
        code: 42202,
        message: '仅已成局订单可核销，请确认支付与拼场状态',
        data: base,
      });
    }

    const slotDate = String(slotStartAt).slice(0, 10);
    if (slotDate !== todayLocal()) {
      throw new UnprocessableEntityException({
        code: 42203,
        message: `这张码属于 ${slotDate} 的场次，不是今天`,
        data: base,
      });
    }

    const rules = await this.shopsService.getRules(Number(row.shopId));
    const windowStart = addMinutes(slotStartAt, -rules.checkinEarlyMinutes);
    const windowEnd = addMinutes(slotStartAt, rules.checkinLateMinutes);
    const now = nowLocal();
    const inside = now >= windowStart && now <= windowEnd;

    if (!inside && !user.roles.includes(Role.SHOP_MANAGER)) {
      throw new UnprocessableEntityException({
        code: 42204,
        message: `核销时间 ${toIso(windowStart)}–${toIso(windowEnd)}，当前不在时间窗`,
        data: { ...base, window: { startAt: toIso(windowStart), endAt: toIso(windowEnd) }, inside },
      });
    }

    return {
      ...base,
      window: { startAt: toIso(windowStart), endAt: toIso(windowEnd) },
      inside,
      canForce: user.roles.includes(Role.SHOP_MANAGER),
    };
  }

  async refund(user: AuthUser, orderId: string, dto: RefundOrderDto) {
    const order = await this.loadOrder(Number(orderId), user);
    const approverRole = this.configService.get('refund.approverRole', { infer: true }) as Role;
    if (!user.roles.includes(approverRole)) {
      throw new ForbiddenException({
        code: 40300,
        message: `退款审批需要 ${approverRole} 角色，请联系对应负责人`,
      });
    }
    if (order.paidAmount <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '该订单没有已支付金额' });
    }

    const reason = dto.reason?.trim() || '门店退款';
    const now = nowLocal();

    // B2.7-2：整单退款按分项执行——票款全退、加购按规则退、押金只展示；
    // 只有票款分项成功才把订单置 REFUNDED 并释放座位/角色。
    const settlement = await this.db.transaction(async (runner) => {
      const lockedRows = (await runner.query(
        `SELECT id, status, paid_amount AS paidAmount, refunded_amount AS refundedAmount
           FROM booking_order WHERE id = ? FOR UPDATE`,
        [order.orderId],
      )) as Array<{ id: number; status: string; paidAmount: number; refundedAmount: number }>;
      const locked = lockedRows[0];
      if (!locked) {
        throw new NotFoundException({ code: 40400, message: '订单不存在' });
      }
      if (String(locked.status) === 'REFUNDED') {
        throw new UnprocessableEntityException({ code: 42200, message: '该订单已退款完成' });
      }

      let refundId = 0;
      const pending = (await runner.query(
        `SELECT id FROM refund_record
          WHERE order_id = ? AND status IN ('REQUESTED','PENDING','PROCESSING','FAILED')
          ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [order.orderId],
      )) as Array<{ id: number }>;
      if (pending.length) {
        refundId = Number(pending[0].id);
        await runner.query(
          `UPDATE refund_record SET status = 'PENDING', item_mode = 'FULL', reason = ?
            WHERE id = ?`,
          [reason, refundId],
        );
      } else {
        const inserted = (await runner.query(
          `INSERT INTO refund_record
             (order_id, refund_no, amount, reason, status, requested_by, approved_by, item_mode)
           VALUES (?, ?, 1, ?, 'PENDING', ?, ?, 'FULL')`,
          [
            order.orderId,
            `RF${Date.now()}${order.orderId}`,
            reason,
            Number(user.userId),
            Number(user.userId),
          ],
        )) as { insertId?: number };
        refundId = Number(inserted.insertId ?? 0);
      }

      await insertFullOrderRefundItems(runner, {
        refundId,
        orderId: order.orderId,
        now,
        itemStatus: 'APPROVED',
      });
      const expected = await refreshRefundRecordAmount(runner, refundId);
      if (expected <= 0) {
        throw new UnprocessableEntityException({ code: 42200, message: '该订单已没有可退金额' });
      }
      if (dto.amount !== undefined && Number(dto.amount) !== Number(expected)) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: `退款金额需等于规则可退金额 ${(expected / 100).toFixed(2)} 元，逐项处理请走退款队列`,
        });
      }
      await runner.query(
        `UPDATE refund_item SET status = 'APPROVED', approved_by = ?, approved_at = ?
          WHERE refund_id = ? AND status = 'REQUESTED'`,
        [Number(user.userId), now, refundId],
      );

      return settleRefundRecordSuccess(runner, this.slotsService, {
        refundId,
        orderId: order.orderId,
        now,
        cancelReason: reason,
        cancelBy: 'SHOP',
        approvedBy: Number(user.userId),
      });
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'REFUND_APPROVE',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason,
      before: { paidAmount: order.paidAmount, refundedAmount: order.refundedAmount },
      after: {
        refunded: settlement.refundedThisTime,
        status: settlement.orderStatus,
        itemMode: settlement.itemMode,
      },
    });

    // 退款结果通知（N-07）：订阅消息为主，站内 + 短信兜底（D-11）
    await this.notifications.sendWithFallback({
      template: 'REFUND_RESULT',
      shopId: order.shopId,
      userId: order.userId ?? undefined,
      phone: order.contactPhone ?? undefined,
      orderId: order.orderId,
      slotId: order.slotId,
      bizKey: `refund-result-${order.orderId}-${settlement.refundedThisTime}`,
      data: { orderId: order.orderId, amount: settlement.refundedThisTime, reason, status: 'SUCCESS' },
    });

    return this.detail(user, String(order.orderId));
  }

  // ---------------------------------------------------------------- 玩家退款申请（C-04）

  /**
   * 玩家申请退款：生成 refund_record(REQUESTED, request_source=PLAYER)，
   * 订单主状态保持 CONFIRMED、名额不释放；门店审批后再执行退款。
   */
  async requestRefund(user: AuthUser, orderId: string, dto: RefundRequestDto) {
    this.assertPlayer(user);
    const order = await this.loadOrder(Number(orderId), user);
    if (order.status !== 'CONFIRMED') {
      throw new UnprocessableEntityException({
        code: 42200,
        message:
          order.status === 'PENDING_PAY' || order.status === 'PENDING_GROUP'
            ? '该订单尚未成局，请直接取消订单'
            : '该订单当前状态不可申请退款',
      });
    }
    if (order.paidAmount - order.refundedAmount <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '该订单没有可退金额' });
    }
    const rules = await this.shopsService.getRules(order.shopId);
    if (nowLocal() > addMinutes(order.slotStartAt, -rules.rescheduleLimitMinutes)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `距开场不足 ${Math.round(rules.rescheduleLimitMinutes / 60)} 小时，无法自助取消，请联系门店`,
      });
    }
    const reasonMap: Record<string, string> = {
      NO_TIME: '临时有事无法到场',
      CHANGE_PLAN: '行程有变',
    };
    const reason =
      dto.reasonCode === 'OTHER'
        ? dto.reason?.trim() || '玩家申请退款'
        : reasonMap[dto.reasonCode] ?? '玩家申请退款';

    const created = await this.createPlayerRefundRequest(user, order, reason);
    return {
      refundNo: created.refundNo,
      status: 'REQUESTED',
      statusText: '申请已提交，等待门店确认',
      amount: created.amount,
      expectedAt: null,
    };
  }

  /** 玩家退款进度：只返回中文状态，不含内部枚举 */
  async refundProgress(user: AuthUser, orderId: string) {
    this.assertPlayer(user);
    const order = await this.loadOrder(Number(orderId), user);
    const refund = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, refund_no AS refundNo, amount, status, requested_at AS requestedAt,
              approved_at AS approvedAt, finished_at AS finishedAt, reject_reason AS rejectReason
         FROM refund_record WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
      [order.orderId],
    );
    if (!refund) {
      return {
        orderId: String(order.orderId),
        status: 'NONE',
        statusText: '暂无退款申请',
        amount: 0,
        requestedAt: null,
        approvedAt: null,
        finishedAt: null,
        rejectReason: null,
        items: [],
      };
    }
    const refundItemRows = await this.db.query<Record<string, unknown>>(
      `SELECT item_type AS itemType, item_name AS itemName, rule_text AS ruleText, amount,
              status, reject_reason AS rejectReason
         FROM refund_item WHERE refund_id = ? ORDER BY id`,
      [refund.id],
    );
    const mapped = toPlayerRefundStatus(String(refund.status));
    return {
      orderId: String(order.orderId),
      refundNo: refund.refundNo,
      status: mapped.status,
      statusText: mapped.statusText,
      amount: Number(refund.amount ?? 0),
      requestedAt: toIso(refund.requestedAt as string | null),
      approvedAt: toIso(refund.approvedAt as string | null),
      finishedAt: toIso(refund.finishedAt as string | null),
      rejectReason: refund.rejectReason ?? null,
      // 玩家端按项展示中文，不暴露 item_type / status 内部枚举
      items: refundItemRows.map((item) => ({
        itemName: String(item.itemName ?? ''),
        itemTypeLabel:
          item.itemType === 'TICKET' ? '票款' : item.itemType === 'DEPOSIT' ? '押金' : '加购服务',
        ruleText: String(item.ruleText ?? ''),
        amount: Number(item.amount ?? 0),
        statusText: REFUND_ITEM_STATUS_TEXT[String(item.status) as RefundItemStatus] ?? '处理中',
        rejectReason:
          String(item.status) === 'EXCLUDED'
            ? ((item.rejectReason as string | null) ?? '按规则不可退')
            : ((item.rejectReason as string | null) ?? null),
      })),
    };
  }

  /** 撤回退款申请：仅 REQUESTED 可撤回，订单保持 CONFIRMED */
  async withdrawRefund(user: AuthUser, orderId: string) {
    this.assertPlayer(user);
    const order = await this.loadOrder(Number(orderId), user);
    const refund = await this.db.queryOne<{ id: number; status: string }>(
      `SELECT id, status FROM refund_record WHERE order_id = ? ORDER BY id DESC LIMIT 1`,
      [order.orderId],
    );
    if (!refund || refund.status !== 'REQUESTED') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '仅待审批的退款申请可撤回',
      });
    }

    const now = nowLocal();
    await this.db.transaction(async (runner) => {
      const updated = (await runner.query(
        `UPDATE refund_record
            SET status = 'REJECTED', reject_reason = '玩家撤回申请', finished_at = ?
          WHERE id = ? AND status = 'REQUESTED'`,
        [now, refund.id],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '退款申请已被处理，请刷新后重试' });
      }
      // B2.7-2：撤回申请同时驳回其分项，避免留下待审批分项
      await runner.query(
        `UPDATE refund_item SET status = 'REJECTED', reject_reason = '玩家撤回申请'
          WHERE refund_id = ? AND status IN ('REQUESTED','APPROVED')`,
        [refund.id],
      );
      await runner.query(
        `UPDATE booking_order SET refund_status = 'NONE' WHERE id = ? AND status = 'CONFIRMED'`,
        [order.orderId],
      );
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'REFUND_WITHDRAW',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason: '玩家撤回退款申请',
      after: { orderStatus: 'CONFIRMED' },
    });

    return { orderId: String(order.orderId), orderStatus: 'CONFIRMED' };
  }

  private assertPlayer(user: AuthUser): void {
    if (!(user.roles.length === 1 && user.roles.includes(Role.PLAYER))) {
      throw new ForbiddenException({ code: 40300, message: '仅玩家本人可申请退款' });
    }
  }

  /** 生成 REQUESTED 退款单（幂等：已有进行中的申请直接 409） */
  private async createPlayerRefundRequest(
    user: AuthUser,
    order: OrderRow,
    reason: string,
  ): Promise<{ refundNo: string; amount: number }> {
    const availableAmount = order.paidAmount - order.refundedAmount;
    if (availableAmount <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '该订单没有可退金额' });
    }

    const created = await this.db.transaction(async (runner) => {
      const lockedRows = (await runner.query(
        `SELECT id, status, paid_amount AS paidAmount, refunded_amount AS refundedAmount
           FROM booking_order WHERE id = ? FOR UPDATE`,
        [order.orderId],
      )) as Array<{ id: number; status: string; paidAmount: number; refundedAmount: number }>;
      const locked = lockedRows[0];
      if (!locked || locked.status !== 'CONFIRMED') {
        throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
      }
      const active = await runner.query(
        `SELECT id FROM refund_record
          WHERE order_id = ? AND status IN ('REQUESTED','PENDING','PROCESSING') LIMIT 1`,
        [order.orderId],
      );
      if ((active as unknown[]).length) {
        throw new ConflictException({
          code: 40900,
          message: '这笔订单已有进行中的退款申请',
        });
      }
      // 规格 C-04 风险项：每单仅 1 次申请，撤回后不可再次提交
      const withdrawn = await runner.query(
        `SELECT id FROM refund_record
          WHERE order_id = ? AND reject_reason = '玩家撤回申请' LIMIT 1`,
        [order.orderId],
      );
      if ((withdrawn as unknown[]).length) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '这笔订单的退款申请已撤回，不可再次提交，请联系门店',
        });
      }

      const no = `RF${Date.now()}${order.orderId}P`.slice(0, 32);
      const inserted = (await runner.query(
        `INSERT INTO refund_record
           (order_id, refund_no, amount, reason, status, requested_by, request_source, item_mode)
         VALUES (?, ?, 1, ?, 'REQUESTED', ?, 'PLAYER', 'FULL')`,
        [order.orderId, no, reason, Number(user.userId)],
      )) as { insertId?: number };
      const refundId = Number(inserted.insertId ?? 0);
      await insertFullOrderRefundItems(runner, {
        refundId,
        orderId: order.orderId,
        now: nowLocal(),
        itemStatus: 'REQUESTED',
      });
      const amount = await refreshRefundRecordAmount(runner, refundId);
      if (amount <= 0) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '按退款规则当前没有可退金额，请联系门店',
        });
      }
      await runner.query(
        `UPDATE booking_order SET refund_status = 'PENDING' WHERE id = ? AND status = 'CONFIRMED'`,
        [order.orderId],
      );
      return { refundNo: no, amount };
    });
    const { refundNo, amount } = created;

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'REFUND_REQUEST',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason,
      before: { orderStatus: order.status, refundStatus: order.refundStatus },
      after: { refundNo, amount, status: 'REQUESTED', requestSource: 'PLAYER' },
    });

    // N-19 门店退款待办：站内通知店长
    const manager = await this.db.queryOne<{ userId: number }>(
      `SELECT user_id AS userId FROM shop_member
        WHERE shop_id = ? AND role_code = 'SHOP_MANAGER' ORDER BY user_id LIMIT 1`,
      [order.shopId],
    );
    await this.notifications
      .send({
        template: 'REFUND_REQUESTED',
        shopId: order.shopId,
        orderId: order.orderId,
        slotId: order.slotId,
        receiverType: 'STAFF',
        receiverId: Number(manager?.userId ?? 0),
        bizKey: `refund-request-${order.orderId}-${refundNo}`,
        data: { orderNo: order.orderNo, amount, reason },
      })
      .catch(() => undefined);

    return { refundNo, amount };
  }

  // ---------------------------------------------------------------- 超时 / 到期清理

  /**
   * 清理到期订单（惰性回收 + 定时任务共用）：
   * - PENDING_PAY 超过 pay_expire_at：关单并释放名额；
   * - LOCKED 拼场场次超过 group_deadline：自动流局，已付订单转退款、未付订单取消。
   */
  async expireDueOrders(scope: { shopIds?: number[]; userId?: number } = {}): Promise<number> {
    const now = nowLocal();
    const orderFilters: string[] = [];
    const orderParams: unknown[] = [];
    if (scope.shopIds?.length) {
      orderFilters.push(`shop_id IN (${scope.shopIds.map(() => '?').join(',')})`);
      orderParams.push(...scope.shopIds);
    }
    if (scope.userId) {
      orderFilters.push('user_id = ?');
      orderParams.push(scope.userId);
    }
    const orderWhere = orderFilters.length ? ` AND ${orderFilters.join(' AND ')}` : '';

    const dueOrders = await this.db.query<{ id: number }>(
      `SELECT id FROM booking_order
        WHERE status = 'PENDING_PAY' AND pay_expire_at IS NOT NULL AND pay_expire_at <= ?${orderWhere}
        ORDER BY id LIMIT 50`,
      [now, ...orderParams],
    );

    let affected = 0;
    for (const item of dueOrders) {
      if (await this.expireOrder(Number(item.id), '支付超时，系统自动关单')) {
        affected += 1;
      }
    }

    const slotFilters: string[] = [];
    const slotParams: unknown[] = [];
    if (scope.shopIds?.length) {
      slotFilters.push(`s.shop_id IN (${scope.shopIds.map(() => '?').join(',')})`);
      slotParams.push(...scope.shopIds);
    }
    if (scope.userId) {
      slotFilters.push('o.user_id = ?');
      slotParams.push(scope.userId);
    }
    const slotWhere = slotFilters.length ? ` AND ${slotFilters.join(' AND ')}` : '';

    const dueSlots = await this.db.query<{ id: number }>(
      `SELECT DISTINCT s.id FROM slot s
         JOIN booking_order o ON o.slot_id = s.id
        WHERE s.status = 'LOCKED' AND s.group_deadline IS NOT NULL AND s.group_deadline <= ?
          AND o.status IN ('PENDING_GROUP','PENDING_PAY')${slotWhere}
        ORDER BY s.id LIMIT 50`,
      [now, ...slotParams],
    );

    for (const item of dueSlots) {
      if (await this.expireGroupSlot(Number(item.id))) {
        affected += 1;
      }
    }

    return affected;
  }

  /**
   * 开场前 2 小时提醒（N-05）：由调度任务触发，按订单幂等（同一订单只落一次）。
   * 订阅消息为主，站内 + 短信兜底（D-11）。
   */
  async sendClassReminders(): Promise<number> {
    if (!this.db.enabled) {
      return 0;
    }
    const now = nowLocal();
    const rows = await this.db.query<{
      orderId: number;
      shopId: number;
      slotId: number;
      userId: number | null;
      wxUserId: number | null;
      contactPhone: string | null;
      startAt: string;
      themeName: string;
      roomName: string;
    }>(
      `SELECT o.id AS orderId, o.shop_id AS shopId, o.slot_id AS slotId, o.user_id AS userId,
              o.wx_user_id AS wxUserId, o.contact_phone AS contactPhone, s.start_at AS startAt,
              t.name AS themeName, r.name AS roomName
         FROM booking_order o
         JOIN slot s ON s.id = o.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
        WHERE o.status = 'CONFIRMED' AND o.checked_in_at IS NULL
          AND s.status IN ('PUBLISHED','LOCKED','CONFIRMED')
          AND s.start_at > ? AND s.start_at <= DATE_ADD(?, INTERVAL 2 HOUR)
          AND NOT EXISTS (
            SELECT 1 FROM notification_record n
             WHERE n.order_id = o.id AND n.scene_code = 'N-05'
          )
        ORDER BY s.start_at LIMIT 100`,
      [now, now],
    );

    for (const row of rows) {
      await this.notifications.sendWithFallback({
        template: 'CLASS_REMINDER',
        shopId: Number(row.shopId),
        receiverType: row.wxUserId ? 'WX_USER' : 'USER_ACCOUNT',
        receiverId: Number(row.wxUserId ?? row.userId ?? 0),
        phone: row.contactPhone ?? undefined,
        orderId: Number(row.orderId),
        slotId: Number(row.slotId),
        bizKey: `class-reminder-${row.orderId}`,
        data: {
          orderId: row.orderId,
          themeName: row.themeName,
          roomName: row.roomName,
          startAt: toIso(row.startAt) ?? '',
        },
      });
    }
    return rows.length;
  }

  private isOrderDue(order: OrderRow): boolean {
    const now = nowLocal();
    if (order.status === 'PENDING_PAY' && order.payExpireAt && order.payExpireAt <= now) {
      return true;
    }
    if (order.status === 'PENDING_GROUP' && order.groupDeadline && order.groupDeadline <= now) {
      return true;
    }
    return false;
  }

  private async expireOrder(orderId: number, reason: string): Promise<boolean> {
    const now = nowLocal();
    const result = await this.db.transaction(async (runner) => {
      const rows = await runner.query(
        `SELECT id, shop_id AS shopId, slot_id AS slotId, seats, status,
                user_id AS userId, contact_phone AS contactPhone
           FROM booking_order WHERE id = ? FOR UPDATE`,
        [orderId],
      );
      const order = rows[0] as
        | {
            id: number;
            shopId: number;
            slotId: number;
            seats: number;
            status: string;
            userId: number | null;
            contactPhone: string | null;
          }
        | undefined;
      if (!order || order.status !== 'PENDING_PAY') {
        return null;
      }

      const updated = await runner.query(
        `UPDATE booking_order SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?,
                cancel_by = 'SYSTEM'
          WHERE id = ? AND status = 'PENDING_PAY'`,
        [now, reason, orderId],
      );
      if (Number(updated.affectedRows ?? 0) === 0) {
        return null;
      }

      await this.slotsService.releaseSeats(Number(order.slotId), Number(order.seats), runner);
      // B2.7-1 收尾：支付超时关单同样释放加购容量，避免场次容量被死单占用
      await this.addonRelease.releaseForOrder(runner, orderId, '支付超时关单，加购项自动释放');
      return {
        shopId: Number(order.shopId),
        slotId: Number(order.slotId),
        userId: order.userId === null ? undefined : Number(order.userId),
        contactPhone: order.contactPhone ?? undefined,
      };
    });

    if (!result) {
      return false;
    }

    await this.audit.write({
      shopId: result.shopId,
      action: 'ORDER_PAY_TIMEOUT_CANCEL',
      objectType: 'booking_order',
      objectId: orderId,
      reason,
      after: { status: 'CANCELLED' },
      appSource: 'SYSTEM',
    });

    await this.notifications.send({
      template: 'PAY_TIMEOUT',
      shopId: result.shopId,
      userId: result.userId,
      phone: result.contactPhone,
      orderId,
      slotId: result.slotId,
      bizKey: `pay-timeout-${orderId}`,
      data: { orderId, reason },
    });
    return true;
  }

  private async expireGroupSlot(slotId: number): Promise<boolean> {
    const now = nowLocal();
    const reason = '拼场未成局，系统自动流局并退款';
    // 事务外取 ID，避免普通读建立旧快照；事务内按主键加锁。
    const initialRows = (await this.db.query(
      `SELECT id FROM booking_order
        WHERE slot_id = ? AND status IN ('PENDING_GROUP','PENDING_PAY') ORDER BY id`,
      [slotId],
    )) as Array<{ id: number }>;
    const initialOrderIds = initialRows.map((item) => Number(item.id));

    const result = await this.db.transaction(async (runner) => {
      // 锁序：先订单行（主键），再 slot 行；避免 slot_id 范围锁与支付回调死锁。
      if (initialOrderIds.length) {
        const marks = initialOrderIds.map(() => '?').join(',');
        await runner.query(
          `SELECT id FROM booking_order WHERE id IN (${marks}) ORDER BY id FOR UPDATE`,
          initialOrderIds,
        );
      }

      const slots = await runner.query(
        `SELECT id, shop_id AS shopId, status, group_deadline AS groupDeadline,
                min_players AS minPlayers
           FROM slot WHERE id = ? FOR UPDATE`,
        [slotId],
      );
      const slot = slots[0] as
        | {
            id: number;
            shopId: number;
            status: string;
            groupDeadline: string | null;
            minPlayers: number;
          }
        | undefined;
      if (!slot || slot.status !== 'LOCKED' || !slot.groupDeadline || String(slot.groupDeadline) > now) {
        return null;
      }

      // slot 锁已阻止新订单继续插入；普通读补上等待期间已提交的订单，避免漏退。
      const orders = (await runner.query(
        `SELECT id, seats, paid_amount AS paidAmount, status,
                user_id AS userId, contact_phone AS contactPhone
           FROM booking_order
          WHERE slot_id = ? AND status IN ('PENDING_GROUP','PENDING_PAY')`,
        [slotId],
      )) as Array<{
        id: number;
        seats: number;
        paidAmount: number;
        status: string;
        userId: number | null;
        contactPhone: string | null;
      }>;
      const lockedIdSet = new Set(initialOrderIds);
      if (orders.some((order) => !lockedIdSet.has(Number(order.id)))) {
        // 等待期间有新订单，交给下一轮扫描，避免漏退或二次锁死锁。
        return null;
      }
      if (!orders.length) {
        return null;
      }

      // 已支付座位聚合达到成局线时绝不流局；补一次成局，避免误退。
      const paidSeats = orders
        .filter((order) => Number(order.paidAmount) > 0 && order.status === 'PENDING_GROUP')
        .reduce((sum, order) => sum + Number(order.seats), 0);
      if (paidSeats >= Number(slot.minPlayers)) {
        await this.slotsService.tryConfirmGroup(slotId, runner);
        return null;
      }

      for (const order of orders) {
        if (Number(order.paidAmount) > 0) {
          const updated = (await runner.query(
            `UPDATE booking_order SET status = 'REFUNDING', refund_status = 'PENDING',
                    cancelled_at = ?, cancel_reason = ?, cancel_by = 'SYSTEM'
              WHERE id = ? AND paid_amount > 0 AND status IN ('PENDING_GROUP','PENDING_PAY')`,
            [now, reason, order.id],
          )) as { affectedRows?: number };
          if (Number(updated.affectedRows ?? 0) !== 1) {
            throw new ConflictException({ code: 40900, message: '订单状态已变化，流局已取消' });
          }
          const ensured = await ensureRefundRecord(runner, {
            orderId: Number(order.id),
            amount: Number(order.paidAmount),
            reason,
          });
          await insertFullOrderRefundItems(runner, {
            refundId: ensured.refundId,
            orderId: Number(order.id),
            now,
            itemStatus: 'APPROVED',
          });
        } else {
          const updated = (await runner.query(
            `UPDATE booking_order SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?,
                    cancel_by = 'SYSTEM'
              WHERE id = ? AND paid_amount = 0 AND status IN ('PENDING_GROUP','PENDING_PAY')`,
            [now, reason, order.id],
          )) as { affectedRows?: number };
          if (Number(updated.affectedRows ?? 0) !== 1) {
            throw new ConflictException({ code: 40900, message: '订单状态已变化，流局已取消' });
          }
          // B2.7-1 收尾：流局未付款订单同样释放加购容量
          await this.addonRelease.releaseForOrder(runner, Number(order.id), reason);
        }
      }

      const slotUpdated = (await runner.query(
        `UPDATE slot SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?,
                version = version + 1 WHERE id = ? AND status = 'LOCKED'`,
        [now, reason, slotId],
      )) as { affectedRows?: number };
      if (Number(slotUpdated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '场次状态已变化，流局已取消' });
      }
      await recalcSoldSeats(runner, slotId);

      return {
        shopId: Number(slot.shopId),
        affectedOrders: orders.length,
        orders: orders.map((order) => ({
          id: Number(order.id),
          userId: order.userId === null ? undefined : Number(order.userId),
          contactPhone: order.contactPhone ?? undefined,
        })),
      };
    });

    if (!result) {
      return false;
    }

    await this.audit.write({
      shopId: result.shopId,
      action: 'GROUP_AUTO_DISSOLVE',
      objectType: 'slot',
      objectId: slotId,
      reason,
      after: { status: 'CANCELLED', affectedOrders: result.affectedOrders },
      appSource: 'SYSTEM',
    });

    for (const order of result.orders) {
      await this.notifications.sendWithFallback({
        template: 'GROUP_CANCELLED_REFUND',
        shopId: result.shopId,
        userId: order.userId,
        phone: order.contactPhone,
        orderId: order.id,
        slotId,
        bizKey: `group-dissolve-${order.id}`,
        data: { orderId: order.id, reason },
      });
    }
    return true;
  }

  // ---------------------------------------------------------------- 退款 worker

  /**
   * 退款消费者：由 SchedulerService 按 REFUND_WORKER_ENABLED 开关调用。
   * - 当前只有 mock 通道；真实通道未接入时返回 0，退款单保留 PENDING 走人工兜底；
   * - 失败按 2^n 分钟退避，超过 REFUND_RETRY_LIMIT 进人工队列（status=FAILED、next_retry_at=NULL）；
   * - 只有订单下所有退款单都成功后才把订单置 REFUNDED。
   */
  async processDueRefunds(): Promise<number> {
    if (!this.db.enabled) {
      return 0;
    }
    if (!this.configService.get('refund.workerEnabled', { infer: true })) {
      return 0;
    }
    const isProduction = this.configService.get('nodeEnv', { infer: true }) === 'production';
    if (isProduction || this.configService.get('payment.provider', { infer: true }) !== 'mock') {
      // 真实退款通道未接入，禁止在生产/真实通道下伪造成功。
      return 0;
    }

    const now = nowLocal();
    const retryLimit = this.configService.get('refund.retryLimit', { infer: true });
    const mockFailTimes = this.configService.get('refund.mockFailTimes', { infer: true });
    const candidates = await this.db.query<{ id: number }>(
      `SELECT r.id FROM refund_record r
        WHERE (r.status = 'PENDING'
               OR (r.status = 'FAILED' AND r.retry_count < ? AND r.next_retry_at IS NOT NULL
                   AND r.next_retry_at <= ?))
          AND NOT EXISTS (
            SELECT 1 FROM refund_item i WHERE i.refund_id = r.id AND i.status = 'REQUESTED'
          )
        ORDER BY r.id LIMIT 20`,
      [retryLimit, now],
    );

    let processed = 0;
    for (const candidate of candidates) {
      const outcome = await this.db.transaction(async (runner) => {
        const rows = (await runner.query(
          `SELECT id, order_id AS orderId, amount, retry_count AS retryCount, status
             FROM refund_record WHERE id = ? FOR UPDATE`,
          [Number(candidate.id)],
        )) as Array<{
          id: number;
          orderId: number;
          amount: number;
          retryCount: number;
          status: string;
        }>;
        const refund = rows[0];
        if (!refund || !['PENDING', 'FAILED'].includes(String(refund.status))) {
          return null;
        }
        // 仍有待审批分项：不自动执行，等门店逐项确认
        const pendingItems = (await runner.query(
          `SELECT id FROM refund_item WHERE refund_id = ? AND status = 'REQUESTED' LIMIT 1`,
          [refund.id],
        )) as Array<{ id: number }>;
        if (pendingItems.length) {
          return null;
        }
        const retryCount = Number(refund.retryCount);

        if (retryCount < mockFailTimes) {
          const nextRetryCount = retryCount + 1;
          const exhausted = nextRetryCount >= retryLimit;
          await runner.query(
            `UPDATE refund_record
                SET status = 'FAILED', fail_reason = ?, retry_count = ?, next_retry_at = ?
              WHERE id = ? AND status IN ('PENDING','FAILED')`,
            [
              'mock 退款通道模拟失败',
              nextRetryCount,
              exhausted ? null : addMinutes(now, 2 ** nextRetryCount),
              refund.id,
            ],
          );
          return { success: false as const, orderId: Number(refund.orderId) };
        }

        const settled = await settleRefundRecordSuccess(runner, this.slotsService, {
          refundId: Number(refund.id),
          orderId: Number(refund.orderId),
          now,
          cancelReason: '退款完成',
          cancelBy: 'SYSTEM',
          providerRefundId: `MOCKREF${refund.id}${Date.now()}`,
        });

        return {
          success: true as const,
          orderId: Number(refund.orderId),
          amount: settled.refundedThisTime,
          shopId: settled.shopId,
          userId: settled.userId,
          contactPhone: settled.contactPhone,
          slotId: settled.slotId,
        };
      });

      if (!outcome) {
        continue;
      }
      processed += 1;
      if (outcome.success) {
        const receiver = await this.notifications.resolvePlayerReceiver(outcome.orderId, {
          userId: outcome.userId === null ? undefined : Number(outcome.userId),
          phone: outcome.contactPhone ?? undefined,
        });
        await this.notifications.sendWithFallback({
          template: 'REFUND_RESULT_B25',
          shopId: outcome.shopId,
          receiverType: receiver.receiverType,
          receiverId: receiver.receiverId,
          phone: receiver.phone,
          orderId: outcome.orderId,
          slotId: outcome.slotId,
          bizKey: `refund-result-${outcome.orderId}-${outcome.amount}`,
          data: { orderId: outcome.orderId, amount: outcome.amount, status: 'SUCCESS' },
        });
      }
    }
    return processed;
  }

  /** 人工兜底监控：退款单滞留与 REFUNDING 超时订单。 */
  async refundBacklog(): Promise<{ pending: number; stuckOrders: number }> {
    if (!this.db.enabled) {
      return { pending: 0, stuckOrders: 0 };
    }
    const refunds = await this.db.queryOne<{ pending: number }>(
      `SELECT COUNT(*) AS pending FROM refund_record
        WHERE status IN ('PENDING','FAILED') AND created_at < DATE_SUB(NOW(), INTERVAL 2 HOUR)`,
    );
    const orders = await this.db.queryOne<{ stuck: number }>(
      `SELECT COUNT(*) AS stuck FROM booking_order
        WHERE status = 'REFUNDING' AND cancelled_at < DATE_SUB(NOW(), INTERVAL 2 HOUR)`,
    );
    return { pending: Number(refunds?.pending ?? 0), stuckOrders: Number(orders?.stuck ?? 0) };
  }

  // ---------------------------------------------------------------- 内部工具

  async loadOrder(orderId: number, user: AuthUser): Promise<OrderRow> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `${this.orderSelectSql()} WHERE o.id = ?`,
      [orderId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '订单不存在' });
    }
    const order = this.normalizeOrder(row);
    await this.assertOrderAccess(user, order);
    return order;
  }

  private async assertOrderAccess(user: AuthUser, order: OrderRow): Promise<void> {
    const isPlayer = user.roles.length === 1 && user.roles.includes(Role.PLAYER);
    if (isPlayer) {
      if (String(order.userId) !== user.userId) {
        throw new ForbiddenException({ code: 40300, message: '只能查看自己的订单' });
      }
      return;
    }
    if (isRestrictedStaff(user)) {
      const related = await this.db.queryOne<{ ok: number }>(
        `SELECT 1 AS ok FROM task k JOIN staff st ON st.id = k.staff_id
          WHERE k.slot_id = ? AND st.user_id = ?
            AND k.status NOT IN ('DECLINED','REPLACED') LIMIT 1`,
        [order.slotId, Number(user.userId)],
      );
      if (!related) {
        throw new ForbiddenException({
          code: 40300,
          message: '只能查看本人任务相关场次的订单',
        });
      }
      return;
    }
    assertShopAccess(user, order.shopId);
  }

  private orderSelectSql(): string {
    return `SELECT o.id AS orderId, o.order_no AS orderNo, o.shop_id AS shopId, o.slot_id AS slotId,
              o.user_id AS userId, o.mode, o.seats, o.contact_name AS contactName,
              o.contact_phone AS contactPhone, o.total_amount AS totalAmount,
              o.deposit_amount AS depositAmount, o.paid_amount AS paidAmount,
              o.refunded_amount AS refundedAmount, o.extra_fee AS extraFee, o.status,
              o.refund_status AS refundStatus, o.channel, o.group_deadline AS groupDeadline,
              (SELECT r.status FROM refund_record r WHERE r.order_id = o.id
                ORDER BY r.id DESC LIMIT 1) AS latestRefundStatus,
              (SELECT r.reject_reason FROM refund_record r WHERE r.order_id = o.id
                ORDER BY r.id DESC LIMIT 1) AS latestRefundRejectReason,
              (SELECT COUNT(*) FROM refund_record r WHERE r.order_id = o.id
                AND r.reject_reason = '玩家撤回申请') AS withdrawnRefundCount,
              o.pay_expire_at AS payExpireAt, o.paid_at AS paidAt, o.checked_in_at AS checkedInAt,
              o.cancelled_at AS cancelledAt, o.cancel_reason AS cancelReason,
              o.reschedule_count AS rescheduleCount, o.parent_order_id AS parentOrderId,
              o.created_at AS createdAt,
              s.start_at AS slotStartAt, s.end_at AS slotEndAt, s.status AS slotStatus,
              s.theme_id AS themeId, t.name AS themeName, sh.name AS shopName, r.name AS roomName,
              s.min_players AS minPlayers, s.max_players AS maxPlayers, s.sold_seats AS soldSeats,
              cc.code6 AS checkinCode, cc.expire_at AS checkinExpireAt
         FROM booking_order o
         JOIN slot s ON s.id = o.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN shop sh ON sh.id = o.shop_id
         JOIN room r ON r.id = s.room_id
         LEFT JOIN checkin_code cc ON cc.order_id = o.id AND cc.status IN ('ACTIVE','USED')`;
  }

  private normalizeOrder(row: Record<string, unknown>): OrderRow {
    return {
      ...(row as unknown as OrderRow),
      orderId: Number(row.orderId),
      shopId: Number(row.shopId),
      slotId: Number(row.slotId),
      userId: row.userId === null ? null : Number(row.userId),
      seats: Number(row.seats),
      totalAmount: Number(row.totalAmount),
      depositAmount: Number(row.depositAmount),
      paidAmount: Number(row.paidAmount),
      refundedAmount: Number(row.refundedAmount),
      extraFee: Number(row.extraFee),
      rescheduleCount: Number(row.rescheduleCount),
      minPlayers: Number(row.minPlayers),
      maxPlayers: Number(row.maxPlayers),
      soldSeats: Number(row.soldSeats),
    };
  }

  private mapOrder(row: Record<string, unknown>, user: AuthUser, forDetail = false) {
    const order = this.normalizeOrder(row);
    const playerOnly = this.isPlayerOnly(user);
    // 玩家只看自己的手机号；店长/财务直接明文；前台默认脱敏，明文需走查看接口并留审计（D-06）
    const showPhone = playerOnly
      ? order.userId === Number(user.userId)
      : canViewPhone(user);
    // 玩家可看自己订单金额；门店侧按角色（场地/执行角色不可见金额，D-10）
    const showAmounts = playerOnly ? true : canViewOrderAmount(user);
    const maskedPhone = maskPhone(order.contactPhone);
    // 玩家端只暴露对外 7 态，内部枚举不外泄（D-04 / PRD §7.2）
    const playerStatus = playerOnly
      ? toPlayerOrderStatus(
          order.status,
          order.refundStatus,
          order.latestRefundStatus,
          order.latestRefundRejectReason,
        )
      : null;
    return {
      id: String(order.orderId),
      orderNo: order.orderNo,
      shopId: String(order.shopId),
      slotId: String(order.slotId),
      userId: order.userId ? String(order.userId) : null,
      mode: order.mode,
      seats: order.seats,
      contactName: order.contactName,
      contactPhone: showPhone ? order.contactPhone : maskedPhone,
      contactPhoneMasked: maskedPhone,
      phoneVisible: showPhone,
      canRevealPhone: !showPhone && !playerOnly && canRevealPhone(user),
      totalAmount: showAmounts ? order.totalAmount : null,
      depositAmount: showAmounts ? order.depositAmount : null,
      paidAmount: showAmounts ? order.paidAmount : null,
      refundedAmount: showAmounts ? order.refundedAmount : null,
      amountVisible: showAmounts,
      status: playerStatus ? playerStatus.status : order.status,
      statusText: playerStatus ? playerStatus.statusText : null,
      refundSubStatus: playerStatus ? playerStatus.refundSubStatus : null,
      refundSubStatusText: playerStatus ? playerStatus.refundSubStatusText : null,
      canRequestRefund: playerStatus
        ? order.status === 'CONFIRMED' && Number(order.withdrawnRefundCount ?? 0) === 0
        : undefined,
      refundStatus: order.refundStatus,
      channel: order.channel,
      checkinCode: order.checkinCode ?? null,
      checkinExpireAt: toIso(order.checkinExpireAt),
      groupDeadline: toIso(order.groupDeadline),
      payExpireAt: toIso(order.payExpireAt),
      paidAt: toIso(order.paidAt),
      checkedInAt: toIso(order.checkedInAt),
      cancelledAt: toIso(order.cancelledAt),
      cancelReason: order.cancelReason,
      rescheduleCount: order.rescheduleCount,
      createdAt: toIso(order.createdAt),
      slotStartAt: toIso(order.slotStartAt),
      slotEndAt: toIso(order.slotEndAt),
      slotStatus: order.slotStatus,
      themeId: String(order.themeId),
      themeName: order.themeName,
      shopName: order.shopName,
      roomName: order.roomName,
      minPlayers: order.minPlayers,
      maxPlayers: order.maxPlayers,
      soldSeats: order.soldSeats,
      ...(forDetail ? { canCheckin: order.status === 'CONFIRMED' } : {}),
    };
  }

  private summary(order: OrderRow) {
    return {
      orderId: String(order.orderId),
      orderNo: order.orderNo,
      slotId: String(order.slotId),
      status: order.status,
      statusText: null,
      totalAmount: order.totalAmount,
      depositAmount: order.depositAmount,
      payExpireAt: toIso(order.payExpireAt),
      groupDeadline: toIso(order.groupDeadline),
    };
  }

  /** 仅玩家身份（不含任何门店角色）时启用对外状态映射 */
  private isPlayerOnly(user: AuthUser): boolean {
    return user.roles.length === 1 && user.roles.includes(Role.PLAYER);
  }

  private summaryFor(order: OrderRow, user: AuthUser) {
    const base = this.summary(order);
    if (!this.isPlayerOnly(user)) {
      return base;
    }
    const view = toPlayerOrderStatus(
      order.status,
      order.refundStatus,
      order.latestRefundStatus,
      order.latestRefundRejectReason,
    );
    return {
      ...base,
      status: view.status,
      statusText: view.statusText,
      refundSubStatus: view.refundSubStatus,
    };
  }

  /**
   * 前台查看完整手机号（PRD v2 §5.4 / D-06）：
   * 默认脱敏，查看明文需二次确认并写审计，供当场核销/联系使用。
   */
  async revealPhone(user: AuthUser, orderId: string, reason?: string) {
    if (!canRevealPhone(user)) {
      throw new ForbiddenException({ code: 40300, message: '当前角色无权查看完整手机号' });
    }
    const order = await this.loadOrder(Number(orderId), user);
    const note = (reason ?? '').trim();
    if (!note) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '查看完整手机号需填写用途，便于审计追溯',
      });
    }

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'ORDER_PHONE_REVEAL',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason: note,
      after: { orderNo: order.orderNo, phoneMasked: maskPhone(order.contactPhone) },
    });

    return {
      orderId: String(order.orderId),
      contactPhone: order.contactPhone,
      expiresInSeconds: 60,
      audited: true,
    };
  }
}

/** 玩家可下单任意门店；店员只能为本门店下单 */
function assertShopAccessForPlayerOrShop(user: AuthUser, shopId: number): void {
  const isPlayer = user.roles.length === 1 && user.roles.includes(Role.PLAYER);
  if (isPlayer) {
    return;
  }
  assertShopAccess(user, shopId);
}
