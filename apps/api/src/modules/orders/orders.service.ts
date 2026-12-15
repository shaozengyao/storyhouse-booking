import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess, canViewPhone, isRestrictedStaff } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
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

    const showAmounts = !isRestrictedStaff(user);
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
        return this.summary(await this.loadOrder(Number(existing.id), user));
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
    const wxUserId = user.wxUserId ? Number(user.wxUserId) : null;
    const shareLink = dto.shareNo
      ? await this.db.queryOne<{ id: number }>(
          `SELECT id FROM share_link WHERE share_no = ? AND status = 'ACTIVE'`,
          [dto.shareNo],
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

    return this.summary(await this.loadOrder(orderId, user));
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
    if (!['PUBLISHED', 'LOCKED'].includes(target.status)) {
      throw new UnprocessableEntityException({ code: 42200, message: '目标场次不可预订' });
    }
    if (order.mode === 'PACKAGE' && target.soldSeats > 0) {
      throw new ConflictException({ code: 40900, message: '目标场次已有拼场订单，无法包场改签' });
    }
    if (order.mode === 'GROUP' && order.seats > target.maxPlayers - target.soldSeats) {
      throw new ConflictException({
        code: 40900,
        message: `目标场次余位不足（仅剩 ${target.maxPlayers - target.soldSeats} 个）`,
      });
    }

    const totalAmount =
      order.mode === 'PACKAGE' ? target.packagePrice : target.seatPrice * order.seats;
    const depositAmount = calcDeposit(
      totalAmount,
      order.seats,
      Number(target.depositValue) || rules.depositRate,
      rules.minDepositPerPerson,
    );

    const newOrderId = await this.db.transaction(async (runner) => {
      const reserved = await runner.query(
        `UPDATE slot SET sold_seats = sold_seats + ?
          WHERE id = ? AND sold_seats + ? <= max_players`,
        [order.seats, target.slotId, order.seats],
      );
      if (Number(reserved.affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '目标场次名额刚被订走，请重新选择' });
      }

      const result = await runner.query(
        `INSERT INTO booking_order
           (order_no, shop_id, slot_id, user_id, mode, seats, contact_name, contact_phone,
            total_amount, deposit_amount, status, channel, group_deadline, pay_expire_at,
            reschedule_count, parent_order_id, remark)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PAY', ?, ?, ?, ?, ?, ?)`,
        [
          `TMP${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(0, 24),
          target.shopId,
          target.slotId,
          order.userId,
          order.mode,
          order.seats,
          order.contactName,
          order.contactPhone,
          totalAmount,
          depositAmount,
          order.channel,
          target.groupDeadline,
          addMinutes(nowLocal(), rules.payTimeoutMinutes),
          order.rescheduleCount + 1,
          order.orderId,
          dto.reason ?? '改签',
        ],
      );
      const newId = Number(result.insertId);
      await runner.query(
        'UPDATE booking_order SET order_no = ? WHERE id = ?',
        [`SH${todayLocal().replace(/-/g, '')}${String(newId).padStart(4, '0')}`, newId],
      );

      await runner.query(
        `UPDATE booking_order SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?, cancel_by = ?
          WHERE id = ?`,
        [nowLocal(), `改签至场次 ${target.slotId}`, 'PLAYER', order.orderId],
      );
      if (order.paidAmount > 0) {
        await runner.query(
          `INSERT INTO refund_record (order_id, refund_no, amount, reason, status, requested_by)
           VALUES (?, ?, ?, ?, 'PENDING', ?)`,
          [order.orderId, `RF${Date.now()}${order.orderId}`, order.paidAmount, '改签退款', Number(user.userId)],
        );
        await runner.query(
          `UPDATE booking_order SET status = 'REFUNDING', refund_status = 'PENDING' WHERE id = ?`,
          [order.orderId],
        );
      }

      await this.slotsService.releaseSeats(order.slotId, order.seats, runner);
      await this.slotsService.markLocked(target.slotId, runner);
      return newId;
    });

    await this.audit.write({
      shopId: order.shopId,
      actor: user,
      action: 'ORDER_RESCHEDULE',
      objectType: 'booking_order',
      objectId: order.orderId,
      reason: dto.reason ?? '改签',
      before: { slotId: order.slotId, status: order.status },
      after: { newOrderId, targetSlotId: target.slotId, totalAmount },
    });

    return this.summary(await this.loadOrder(newOrderId, user));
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
        `SELECT id, shop_id AS shopId, slot_id AS slotId, seats, status
           FROM booking_order WHERE id = ? FOR UPDATE`,
        [orderId],
      );
      const order = rows[0] as
        | { id: number; shopId: number; slotId: number; seats: number; status: string }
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
      return { shopId: Number(order.shopId), slotId: Number(order.slotId) };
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
        `SELECT id, seats, paid_amount AS paidAmount, status
           FROM booking_order
          WHERE slot_id = ? AND status IN ('PENDING_GROUP','PENDING_PAY') FOR UPDATE`,
        [slotId],
      )) as Array<{ id: number; seats: number; paidAmount: number; status: string }>;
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

      return { shopId: Number(slot.shopId), affectedOrders: orders.length };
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
    });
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
    const showPhone = !user.roles.includes(Role.PLAYER) && canViewPhone(user);
    const showAmounts = !isRestrictedStaff(user);
    return {
      id: String(order.orderId),
      orderNo: order.orderNo,
      shopId: String(order.shopId),
      slotId: String(order.slotId),
      userId: order.userId ? String(order.userId) : null,
      mode: order.mode,
      seats: order.seats,
      contactName: order.contactName,
      contactPhone: showPhone ? order.contactPhone : maskPhone(order.contactPhone),
      totalAmount: showAmounts ? order.totalAmount : null,
      depositAmount: showAmounts ? order.depositAmount : null,
      paidAmount: showAmounts ? order.paidAmount : null,
      refundedAmount: showAmounts ? order.refundedAmount : null,
      amountVisible: showAmounts,
      status: order.status,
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
      totalAmount: order.totalAmount,
      depositAmount: order.depositAmount,
      payExpireAt: toIso(order.payExpireAt),
      groupDeadline: toIso(order.groupDeadline),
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
