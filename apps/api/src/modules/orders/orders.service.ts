import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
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
import { toPlayerOrderStatus } from '../../common/utils/order-status';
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
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ShopsService } from '../shops/shops.service';
import { SlotsService } from '../slots/slots.service';
import type {
  CancelOrderDto,
  CheckinOrderDto,
  CreateOrderDto,
  RefundOrderDto,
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
  roomName: string;
  minPlayers: number;
  maxPlayers: number;
  soldSeats: number;
  checkinCode: string | null;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly slotsService: SlotsService,
    private readonly shopsService: ShopsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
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
              finished_at AS finishedAt
         FROM refund_record WHERE order_id = ? ORDER BY id DESC`,
      [order.orderId],
    );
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
      refunds: refunds.map((item) => ({
        ...item,
        amount: showAmounts ? item.amount : null,
        finishedAt: toIso(item.finishedAt as string),
      })),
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
        message: '该场次拼场已截止，可选择包场或邻近场次',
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
          Number(user.userId),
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

    await this.db.transaction(async (runner) => {
      if (order.paidAmount > 0) {
        await runner.query(
          `UPDATE booking_order SET status = 'REFUNDING', refund_status = 'PENDING',
                  cancelled_at = ?, cancel_reason = ?, cancel_by = ? WHERE id = ?`,
          [now, reason, isPlayer ? 'PLAYER' : 'SHOP', order.orderId],
        );
        await runner.query(
          `INSERT INTO refund_record (order_id, refund_no, amount, reason, status, requested_by)
           VALUES (?, ?, ?, ?, 'PENDING', ?)`,
          [order.orderId, `RF${Date.now()}${order.orderId}`, order.paidAmount, reason, Number(user.userId)],
        );
      } else {
        await runner.query(
          `UPDATE booking_order SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?, cancel_by = ?
            WHERE id = ?`,
          [now, reason, isPlayer ? 'PLAYER' : 'SHOP', order.orderId],
        );
      }
      await this.slotsService.releaseSeats(order.slotId, order.seats, runner);
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'ORDER_CANCEL',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason,
      before: { status: order.status, paidAmount: order.paidAmount },
      after: { status: order.paidAmount > 0 ? 'REFUNDING' : 'CANCELLED' },
    });

    return this.detail(user, String(order.orderId));
  }

  /**
   * 改签（PRD v2 §6.3 / R-11 / D-01）：
   * - 保留原订单号，只变更场次与金额，不新建订单、不整单退款；
   * - 差价正数补付、负数退回，写 order_change_log 与审计；
   * - 目标场次必须已成局且有余位（包场需无拼场订单）；未成局拼场（LOCKED）不可改签（D-02/D-18）。
   */
  async reschedule(user: AuthUser, orderId: string, dto: RescheduleOrderDto) {
    const order = await this.loadOrder(Number(orderId), user);
    if (!['CONFIRMED', 'PENDING_GROUP', 'PENDING_PAY'].includes(order.status)) {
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

      let paymentId: number | null = null;
      let refundId: number | null = null;
      let outTradeNo: string | null = null;
      let refundNo: string | null = null;

      if (diffAmount > 0) {
        // 补差价：复用 payment_record(EXTRA)，按 mock 支付即时入账，不重复收定金
        outTradeNo = `PAY${Date.now()}${order.orderId}E`.slice(0, 32);
        const payment = await runner.query(
          `INSERT INTO payment_record
             (order_id, out_trade_no, pay_type, provider, amount, status, paid_at,
              provider_txn_id, raw_callback)
           VALUES (?, ?, 'EXTRA', 'WECHAT', ?, 'SUCCESS', ?, ?, ?)`,
          [
            order.orderId,
            outTradeNo,
            diffAmount,
            now,
            `MOCK${Date.now()}`,
            JSON.stringify({ mock: true, scene: 'RESCHEDULE_DIFF' }),
          ],
        );
        paymentId = Number(payment.insertId);
        await runner.query('UPDATE booking_order SET paid_amount = paid_amount + ? WHERE id = ?', [
          diffAmount,
          order.orderId,
        ]);
      } else if (diffAmount < 0) {
        // 退差价：只退差额，原单继续有效
        const amount = -diffAmount;
        refundNo = `RF${Date.now()}${order.orderId}`.slice(0, 32);
        const refund = await runner.query(
          `INSERT INTO refund_record
             (order_id, refund_no, amount, reason, status, requested_by, approved_by, finished_at)
           VALUES (?, ?, ?, ?, 'SUCCESS', ?, ?, ?)`,
          [order.orderId, refundNo, amount, '改签退差价', Number(user.userId), Number(user.userId), now],
        );
        refundId = Number(refund.insertId);
        await runner.query(
          'UPDATE booking_order SET refunded_amount = refunded_amount + ? WHERE id = ?',
          [amount, order.orderId],
        );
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
      return { outTradeNo, refundNo };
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
    if (order.status === 'CHECKED_IN' || order.status === 'IN_PROGRESS') {
      throw new UnprocessableEntityException({ code: 42200, message: '该订单已核销，请勿重复操作' });
    }
    if (order.status !== 'CONFIRMED') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '仅已成局订单可核销，请确认支付与拼场状态',
      });
    }

    const rules = await this.shopsService.getRules(order.shopId);
    const windowStart = addMinutes(order.slotStartAt, -rules.checkinEarlyMinutes);
    const windowEnd = addMinutes(order.slotStartAt, rules.checkinLateMinutes);
    const now = nowLocal();
    if (!dto.force && (now < windowStart || now > windowEnd)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `不在核销时间窗（开场前 ${rules.checkinEarlyMinutes} 分钟至开场后 ${rules.checkinLateMinutes} 分钟），如确需核销请前台手动确认`,
        data: { windowStart: toIso(windowStart), windowEnd: toIso(windowEnd) },
      });
    }

    const checkinCode = order.checkinCode ?? (await this.ensureCheckinCode(order));

    await this.db.transaction(async (runner) => {
      await runner.query(
        `UPDATE booking_order SET status = 'CHECKED_IN', checked_in_at = ?, checked_in_by = ?
          WHERE id = ? AND status = 'CONFIRMED'`,
        [now, Number(user.userId), order.orderId],
      );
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
          checkinCode ? 'CODE6' : 'ORDER_NO',
          checkinCode ?? order.orderNo,
          Number(user.userId),
          user.roles.join(',').slice(0, 32),
        ],
      );
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: dto.force ? 'ORDER_CHECKIN_FORCE' : 'ORDER_CHECKIN',
      objectType: 'booking_order',
      objectId: order.orderId,
      after: { status: 'CHECKED_IN', forced: Boolean(dto.force) },
    });

    return this.detail(user, String(order.orderId));
  }

  async refund(user: AuthUser, orderId: string, dto: RefundOrderDto) {
    const order = await this.loadOrder(Number(orderId), user);
    if (![Role.SHOP_MANAGER, Role.FINANCE].some((role) => user.roles.includes(role))) {
      throw new ForbiddenException({ code: 40300, message: '仅店长/财务可执行退款' });
    }
    if (order.paidAmount <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '该订单没有已支付金额' });
    }
    const amount = dto.amount ?? order.paidAmount - order.refundedAmount;
    if (amount <= 0 || amount > order.paidAmount - order.refundedAmount) {
      throw new UnprocessableEntityException({ code: 42200, message: '退款金额超出可退范围' });
    }

    const reason = dto.reason?.trim() || '门店退款';
    const now = nowLocal();

    await this.db.transaction(async (runner) => {
      const pendingRefund = await runner.query(
        `SELECT id FROM refund_record WHERE order_id = ? AND status IN ('PENDING','PROCESSING','FAILED') LIMIT 1`,
        [order.orderId],
      );
      if (pendingRefund.length) {
        await runner.query(
          `UPDATE refund_record SET status = 'SUCCESS', finished_at = ?, provider_refund_id = ?
            WHERE id = ?`,
          [now, `MOCK${Date.now()}`, Number(pendingRefund[0].id)],
        );
      } else {
        await runner.query(
          `INSERT INTO refund_record
             (order_id, refund_no, amount, reason, status, provider_refund_id, requested_by, finished_at)
           VALUES (?, ?, ?, ?, 'SUCCESS', ?, ?, ?)`,
          [order.orderId, `RF${Date.now()}${order.orderId}`, amount, reason, `MOCK${Date.now()}`, Number(user.userId), now],
        );
      }

      if (!['REFUNDING', 'CANCELLED', 'REFUNDED'].includes(order.status)) {
        await runner.query(
          `UPDATE booking_order SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?, cancel_by = 'SHOP'
            WHERE id = ?`,
          [now, reason, order.orderId],
        );
        await this.slotsService.releaseSeats(order.slotId, order.seats, runner);
      }

      await runner.query(
        `UPDATE booking_order SET status = 'REFUNDED', refund_status = 'SUCCESS',
                refunded_amount = refunded_amount + ? WHERE id = ?`,
        [amount, order.orderId],
      );
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'REFUND_APPROVE',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason,
      before: { paidAmount: order.paidAmount, refundedAmount: order.refundedAmount },
      after: { refunded: amount, status: 'REFUNDED' },
    });

    // 退款结果通知（N-07）：订阅消息为主，站内 + 短信兜底（D-11）
    await this.notifications.sendWithFallback({
      template: 'REFUND_RESULT',
      shopId: order.shopId,
      userId: order.userId ?? undefined,
      phone: order.contactPhone ?? undefined,
      orderId: order.orderId,
      slotId: order.slotId,
      bizKey: `refund-result-${order.orderId}-${amount}`,
      data: { orderId: order.orderId, amount, reason, status: 'SUCCESS' },
    });

    return this.detail(user, String(order.orderId));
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
      contactPhone: string | null;
      startAt: string;
      themeName: string;
      roomName: string;
    }>(
      `SELECT o.id AS orderId, o.shop_id AS shopId, o.slot_id AS slotId, o.user_id AS userId,
              o.contact_phone AS contactPhone, s.start_at AS startAt,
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
        userId: row.userId === null ? undefined : Number(row.userId),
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
    const result = await this.db.transaction(async (runner) => {
      const slots = await runner.query(
        `SELECT id, shop_id AS shopId, status, group_deadline AS groupDeadline
           FROM slot WHERE id = ? FOR UPDATE`,
        [slotId],
      );
      const slot = slots[0] as
        | { id: number; shopId: number; status: string; groupDeadline: string | null }
        | undefined;
      if (!slot || slot.status !== 'LOCKED' || !slot.groupDeadline || String(slot.groupDeadline) > now) {
        return null;
      }

      const orders = (await runner.query(
        `SELECT id, seats, paid_amount AS paidAmount, status,
                user_id AS userId, contact_phone AS contactPhone
           FROM booking_order
          WHERE slot_id = ? AND status IN ('PENDING_GROUP','PENDING_PAY') FOR UPDATE`,
        [slotId],
      )) as Array<{
        id: number;
        seats: number;
        paidAmount: number;
        status: string;
        userId: number | null;
        contactPhone: string | null;
      }>;
      if (!orders.length) {
        return null;
      }

      for (const order of orders) {
        if (Number(order.paidAmount) > 0) {
          await runner.query(
            `UPDATE booking_order SET status = 'REFUNDING', refund_status = 'PENDING',
                    cancelled_at = ?, cancel_reason = ?, cancel_by = 'SYSTEM' WHERE id = ?`,
            [now, reason, order.id],
          );
          await runner.query(
            `INSERT INTO refund_record (order_id, refund_no, amount, reason, status)
             VALUES (?, ?, ?, ?, 'PENDING')`,
            [order.id, `RF${Date.now()}${order.id}`, Number(order.paidAmount), reason],
          );
        } else {
          await runner.query(
            `UPDATE booking_order SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?,
                    cancel_by = 'SYSTEM' WHERE id = ?`,
            [now, reason, order.id],
          );
        }
        await this.slotsService.releaseSeats(slotId, Number(order.seats), runner);
      }

      await runner.query(
        `UPDATE slot SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?,
                version = version + 1 WHERE id = ?`,
        [now, reason, slotId],
      );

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
              o.pay_expire_at AS payExpireAt, o.paid_at AS paidAt, o.checked_in_at AS checkedInAt,
              o.cancelled_at AS cancelledAt, o.cancel_reason AS cancelReason,
              o.reschedule_count AS rescheduleCount, o.parent_order_id AS parentOrderId,
              o.created_at AS createdAt,
              s.start_at AS slotStartAt, s.end_at AS slotEndAt, s.status AS slotStatus,
              s.theme_id AS themeId, t.name AS themeName, r.name AS roomName,
              s.min_players AS minPlayers, s.max_players AS maxPlayers, s.sold_seats AS soldSeats,
              cc.code6 AS checkinCode
         FROM booking_order o
         JOIN slot s ON s.id = o.slot_id
         JOIN theme t ON t.id = s.theme_id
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
      ? toPlayerOrderStatus(order.status, order.refundStatus)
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
      refundStatus: order.refundStatus,
      channel: order.channel,
      checkinCode: order.checkinCode ?? null,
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
    const view = toPlayerOrderStatus(order.status, order.refundStatus);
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
