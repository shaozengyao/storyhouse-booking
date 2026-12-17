import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import {
  addDays,
  addMinutes,
  nowLocal,
  parseLocal,
  toIso,
  todayLocal,
} from '../../common/utils/datetime';
import { ensureRefundRecord, recalcSoldSeats } from '../../common/utils/refund';
import { DatabaseService } from '../../database/database.service';
import type { Executor } from '../../database/sql-executor';
import { NotificationsService } from '../notifications/notifications.service';
import { ShopsService } from '../shops/shops.service';
import type { AssignTaskDto, CreateSlotDto, RequiredRoleDto } from './dto/slot.dto';
import type { SlotReasonDto, StartSlotDto } from './dto/slot-actions.dto';

const ROLE_LABEL: Record<string, string> = {
  DM: 'DM',
  NPC: 'NPC',
  CONTROL: '场控',
  MAKEUP: '妆造',
};

const PAID_ORDER_STATUSES = "('PENDING_GROUP','CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED')";

export interface SlotRow {
  slotId: number;
  shopId: number;
  themeId: number;
  roomId: number;
  themeName: string;
  themeType: string;
  roomName: string;
  startAt: string;
  endAt: string;
  durationMin: number;
  bufferMin: number;
  bufferEndAt: string;
  saleMode: string;
  minPlayers: number;
  maxPlayers: number;
  packagePrice: number;
  seatPrice: number;
  depositType: string;
  depositValue: number;
  groupDeadline: string | null;
  soldSeats: number;
  status: string;
  conflictReason: string | null;
  source: string;
  note: string | null;
  version: number;
}

@Injectable()
export class SlotsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly shopsService: ShopsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- 查询

  async list(
    user: AuthUser,
    shopId: string,
    query: { from?: string; to?: string; themeId?: string; status?: string; roomId?: string },
  ) {
    assertShopAccess(user, shopId);
    const from = query.from ? parseLocal(query.from) : parseLocal(`${todayLocal()} 00:00:00`);
    const to = query.to ? addDays(parseLocal(query.to), 1) : addDays(from, 1);

    const params: unknown[] = [Number(shopId), from, to];
    const filters: string[] = ['s.start_at >= ?', 's.start_at < ?'];
    if (query.themeId) {
      filters.push('s.theme_id = ?');
      params.push(Number(query.themeId));
    }
    if (query.status) {
      filters.push('s.status = ?');
      params.push(query.status);
    }
    if (query.roomId) {
      filters.push('s.room_id = ?');
      params.push(Number(query.roomId));
    }

    const rows = await this.db.query<Record<string, unknown>>(
      `${this.slotSelectSql()} WHERE s.shop_id = ? AND ${filters.join(' AND ')}
       ORDER BY s.start_at, s.room_id`,
      params,
    );

    const roomRows = await this.db.query<{ id: number; name: string }>(
      `SELECT id, name FROM room WHERE shop_id = ? ORDER BY id`,
      [Number(shopId)],
    );

    return {
      list: rows.map((row) => this.mapSlotRow(row)),
      rooms: roomRows.map((row) => ({ id: String(row.id), name: row.name })),
      from: from.slice(0, 10),
      to: addDays(to, -1).slice(0, 10),
    };
  }

  async detail(user: AuthUser, slotId: string) {
    const slot = await this.loadSlot(Number(slotId));
    assertShopAccess(user, String(slot.shopId));

    const roles = await this.db.query<Record<string, unknown>>(
      `SELECT role_type AS roleType, role_count AS count, difficulty
         FROM slot_role_requirement WHERE slot_id = ? ORDER BY role_type, difficulty`,
      [slot.slotId],
    );

    const tasks = await this.db.query<Record<string, unknown>>(
      `SELECT k.id, k.role_type AS roleType, k.character_name AS characterName,
              k.difficulty, k.fee_type AS feeType, k.fee_amount AS feeAmount, k.status,
              k.confirm_at AS confirmAt, k.checkin_at AS checkinAt, k.decline_reason AS declineReason,
              st.id AS staffId, st.name AS staffName, st.employment_type AS employmentType
         FROM task k JOIN staff st ON st.id = k.staff_id
        WHERE k.slot_id = ? ORDER BY k.id`,
      [slot.slotId],
    );

    const orders = await this.db.query<Record<string, unknown>>(
      `SELECT id, order_no AS orderNo, mode, seats, contact_name AS contactName,
              total_amount AS totalAmount, deposit_amount AS depositAmount, paid_amount AS paidAmount,
              status, channel, created_at AS createdAt
         FROM booking_order WHERE slot_id = ? ORDER BY id`,
      [slot.slotId],
    );

    const figures = await this.db.query<Record<string, unknown>>(
      `SELECT type, status, completed_at AS completedAt FROM checklist_record WHERE slot_id = ?`,
      [slot.slotId],
    );

    const logs = await this.db.query<Record<string, unknown>>(
      `SELECT action, reason, actor_role AS actorRole, created_at AS createdAt
         FROM audit_log WHERE object_type = 'slot' AND object_id = ? ORDER BY id DESC LIMIT 20`,
      [slot.slotId],
    );

    return {
      slot: this.mapSlotRow(await this.slotWithStats(slot.slotId)),
      roles: roles.map((role) => ({ ...role, count: Number(role.count) })),
      tasks: tasks.map((task) => ({ ...task, id: String(task.id), staffId: String(task.staffId) })),
      orders: orders.map((order) => ({ ...order, id: String(order.id) })),
      checklists: figures.map((item) => ({
        type: item.type,
        status: item.status,
        completedAt: toIso(item.completedAt as string),
      })),
      logs: logs.map((log) => ({ ...log, createdAt: toIso(log.createdAt as string) })),
    };
  }

  // ---------------------------------------------------------------- 建场

  async create(user: AuthUser, dto: CreateSlotDto) {
    assertShopAccess(user, dto.shopId);
    const theme = await this.shopsService.getTheme(dto.shopId, dto.themeId);
    const room = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, name, capacity, status FROM room WHERE id = ? AND shop_id = ?`,
      [Number(dto.roomId), Number(dto.shopId)],
    );
    if (!room) {
      throw new NotFoundException({ code: 40400, message: '场地不存在或不属于该门店' });
    }
    if (room.status === 'MAINTENANCE') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该场地处于维护中，无法建场',
      });
    }

    const mapped = await this.db.queryOne<{ themeId: number }>(
      `SELECT theme_id AS themeId FROM room_theme
        WHERE room_id = ? AND theme_id = ? AND deleted_at IS NULL`,
      [Number(dto.roomId), Number(dto.themeId)],
    );
    if (!mapped) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该场地不可承载所选主题，请先在基础配置中维护场地与主题关系',
      });
    }

    const rules = await this.shopsService.getRules(dto.shopId);
    const startAt = parseLocal(dto.startAt);
    if (startAt <= nowLocal()) {
      throw new UnprocessableEntityException({ code: 42200, message: '开场时间需晚于当前时间' });
    }

    const durationMin = Number(theme.durationMin);
    const bufferMin = dto.bufferMin ?? Number(theme.bufferMin ?? rules.defaultBufferMin);
    const endAt = addMinutes(startAt, durationMin);
    const bufferEndAt = addMinutes(endAt, bufferMin);

    const saleMode = dto.saleMode ?? 'MIXED';
    const packagePrice = dto.packagePrice ?? Number(theme.pricePackage);
    const seatPrice = dto.seatPrice ?? Number(theme.priceSeat);
    if (saleMode === 'MIXED' && (packagePrice <= 0 || seatPrice <= 0)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '拼场+包场模式需同时配置包场价与人均价',
      });
    }
    if (saleMode === 'PACKAGE' && packagePrice <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '仅包场模式需配置包场价' });
    }
    if (saleMode === 'GROUP' && seatPrice <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '仅拼场模式需配置人均价' });
    }

    const minPlayers = dto.minPlayers ?? Number(theme.minPlayers);
    const maxPlayers = dto.maxPlayers ?? Number(theme.maxPlayers);
    if (minPlayers > maxPlayers) {
      throw new UnprocessableEntityException({ code: 42200, message: '最小人数不能大于最大人数' });
    }

    const groupDeadline =
      saleMode === 'PACKAGE'
        ? null
        : dto.groupDeadline
          ? parseLocal(dto.groupDeadline)
          : addMinutes(startAt, -rules.groupDeadlineMinutes);
    if (groupDeadline && groupDeadline >= startAt) {
      throw new UnprocessableEntityException({ code: 42200, message: '拼场截止时间需早于开场时间' });
    }

    const depositType = dto.depositType ?? 'RATE';
    const depositValue = dto.depositValue ?? Number(theme.depositValue ?? 0.3);

    const roles: RequiredRoleDto[] =
      dto.requiredRoles && dto.requiredRoles.length
        ? dto.requiredRoles
        : await this.defaultRoles(Number(dto.themeId));

    const slotId = await this.db.transaction(async (runner) => {
      // 场地行是同一房间排期的互斥量；冲突检查必须在事务内完成。
      const lockedRooms = (await runner.query(
        'SELECT id, status FROM room WHERE id = ? AND shop_id = ? FOR UPDATE',
        [Number(dto.roomId), Number(dto.shopId)],
      )) as Array<{ id: number; status: string }>;
      if (!lockedRooms.length) {
        throw new NotFoundException({ code: 40400, message: '场地不存在或不属于该门店' });
      }
      if (lockedRooms[0].status === 'MAINTENANCE') {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '该场地处于维护中，无法建场',
        });
      }
      await this.assertNoRoomConflict(Number(dto.roomId), startAt, bufferEndAt, undefined, runner);

      const result = await runner.query(
        `INSERT INTO slot
           (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, sale_mode,
            min_players, max_players, package_price, seat_price, deposit_type, deposit_value,
            group_deadline, status, source, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?)`,
        [
          Number(dto.shopId),
          Number(dto.themeId),
          Number(dto.roomId),
          startAt,
          endAt,
          durationMin,
          bufferMin,
          saleMode,
          minPlayers,
          maxPlayers,
          packagePrice,
          seatPrice,
          depositType,
          depositValue,
          groupDeadline,
          dto.source ?? 'SELF',
          dto.note ?? null,
          Number(user.userId),
        ],
      );
      const newId = Number(result.insertId);

      for (const role of roles) {
        await runner.query(
          `INSERT INTO slot_role_requirement (slot_id, role_type, role_count, difficulty)
           VALUES (?, ?, ?, ?)`,
          [newId, role.roleType, role.count, role.difficulty ?? 'B'],
        );
      }

      return newId;
    });

    await this.audit.write({
      shopId: Number(dto.shopId),
      actor: user,
      action: 'SLOT_CREATE',
      objectType: 'slot',
      objectId: slotId,
      after: { startAt, roomId: dto.roomId, themeId: dto.themeId },
    });

    return this.detail(user, String(slotId));
  }

  async publish(user: AuthUser, slotId: string) {
    const slot = await this.loadSlot(Number(slotId));
    assertShopAccess(user, String(slot.shopId));

    if (slot.status !== 'DRAFT') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '仅草稿场次可以发布，请刷新后重试',
      });
    }
    if (slot.startAt <= nowLocal()) {
      throw new UnprocessableEntityException({ code: 42200, message: '开场时间已过，无法发布' });
    }
    await this.db.transaction(async (runner) => {
      const lockedRooms = (await runner.query(
        'SELECT id, status FROM room WHERE id = ? AND shop_id = ? FOR UPDATE',
        [slot.roomId, slot.shopId],
      )) as Array<{ id: number; status: string }>;
      if (!lockedRooms.length) {
        throw new NotFoundException({ code: 40400, message: '场地不存在或不属于该门店' });
      }
      if (lockedRooms[0].status === 'MAINTENANCE') {
        throw new UnprocessableEntityException({ code: 42200, message: '场地维护中，无法发布' });
      }
      await this.assertNoRoomConflict(slot.roomId, slot.startAt, slot.bufferEndAt, slot.slotId, runner);

      const updated = (await runner.query(
        `UPDATE slot
            SET status = 'PUBLISHED', published_at = ?, version = version + 1
          WHERE id = ? AND status = 'DRAFT'`,
        [nowLocal(), slot.slotId],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '场次状态已变化，请刷新后重试' });
      }
    });

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'SLOT_PUBLISH',
      objectType: 'slot',
      objectId: slot.slotId,
      after: { status: 'PUBLISHED' },
    });

    return this.detail(user, String(slot.slotId));
  }

  // ---------------------------------------------------------------- 现场操作

  async cancel(user: AuthUser, slotId: string, dto: SlotReasonDto) {
    const slot = await this.loadSlot(Number(slotId));
    assertShopAccess(user, String(slot.shopId));

    const reason = dto.reason?.trim() || '门店取消场次';
    const now = nowLocal();

    // 先在事务外取订单 ID，事务内按主键加锁，避免 slot_id 二级索引范围锁与支付回调死锁。
    const initialOrderIds = (
      await this.db.query<{ id: number }>(
        'SELECT id FROM booking_order WHERE slot_id = ? ORDER BY id',
        [slot.slotId],
      )
    ).map((item) => Number(item.id));

    const affectedOrders = await this.db.transaction(async (runner) => {
      // 锁序：先订单行，再 slot 行；与支付回调一致。
      if (initialOrderIds.length) {
        const marks = initialOrderIds.map(() => '?').join(',');
        await runner.query(
          `SELECT id FROM booking_order WHERE id IN (${marks}) ORDER BY id FOR UPDATE`,
          initialOrderIds,
        );
      }
      const slotRows = (await runner.query(
        'SELECT id, status FROM slot WHERE id = ? FOR UPDATE',
        [slot.slotId],
      )) as Array<{ id: number; status: string }>;
      const lockedSlot = slotRows[0];
      if (!lockedSlot) {
        throw new NotFoundException({ code: 40400, message: '场次不存在' });
      }
      if (['CANCELLED', 'DONE'].includes(lockedSlot.status)) {
        throw new ConflictException({ code: 40900, message: '场次状态已变化，请刷新后重试' });
      }

      // 拿到 slot 锁后重读：补上等待期间插入的新订单。
      // 这里不再加 FOR UPDATE，否则会与「已锁订单、等待 slot」的支付回调互相死锁；
      // slot 锁已阻止新订单继续插入，后续更新仍有状态条件兜底。
      const orders = (await runner.query(
        `SELECT id, seats, paid_amount AS paidAmount, status
           FROM booking_order WHERE slot_id = ?`,
        [slot.slotId],
      )) as Array<{ id: number; seats: number; paidAmount: number; status: string }>;

      const lockedIdSet = new Set(initialOrderIds);
      if (orders.some((order) => !lockedIdSet.has(Number(order.id)))) {
        // 等待 slot 锁期间又进了新订单；回滚让调用方重试，避免漏单或二次锁死锁。
        throw new ConflictException({ code: 40900, message: '场次有新订单，请刷新后重试取消' });
      }

      if (
        orders.some((order) =>
          ['CHECKED_IN', 'IN_PROGRESS', 'COMPLETED'].includes(order.status),
        )
      ) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '该场次已有玩家核销，不能直接取消，请先处理已到场订单',
        });
      }

      let affected = 0;
      for (const order of orders) {
        if (!['PENDING_PAY', 'PENDING_GROUP', 'CONFIRMED'].includes(order.status)) {
          continue;
        }
        if (Number(order.paidAmount) > 0) {
          const updated = (await runner.query(
            `UPDATE booking_order
                SET status = 'REFUNDING', refund_status = 'PENDING',
                    cancel_reason = ?, cancel_by = 'SHOP', cancelled_at = ?
              WHERE id = ? AND paid_amount > 0
                AND status IN ('PENDING_PAY','PENDING_GROUP','CONFIRMED')`,
            [reason, now, order.id],
          )) as { affectedRows?: number };
          if (Number(updated.affectedRows ?? 0) !== 1) {
            throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
          }
          await ensureRefundRecord(runner, {
            orderId: Number(order.id),
            amount: Number(order.paidAmount),
            reason,
            requestedBy: Number(user.userId),
          });
        } else {
          const updated = (await runner.query(
            `UPDATE booking_order
                SET status = 'CANCELLED', cancel_reason = ?, cancel_by = 'SHOP', cancelled_at = ?
              WHERE id = ? AND paid_amount = 0 AND status = 'PENDING_PAY'`,
            [reason, now, order.id],
          )) as { affectedRows?: number };
          if (Number(updated.affectedRows ?? 0) !== 1) {
            throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
          }
        }
        affected += 1;
      }

      const slotUpdated = (await runner.query(
        `UPDATE slot
            SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?, version = version + 1
          WHERE id = ? AND status NOT IN ('CANCELLED','DONE')`,
        [now, reason, slot.slotId],
      )) as { affectedRows?: number };
      if (Number(slotUpdated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '场次状态已变化，请刷新后重试' });
      }

      await recalcSoldSeats(runner, slot.slotId);
      return affected;
    });

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'SLOT_CANCEL',
      objectType: 'slot',
      objectId: slot.slotId,
      reason,
      before: { status: slot.status },
      after: { status: 'CANCELLED', affectedOrders },
    });

    return this.detail(user, String(slot.slotId));
  }

  async start(user: AuthUser, slotId: string, dto: StartSlotDto = {}) {
    const slot = await this.loadSlot(Number(slotId));
    assertShopAccess(user, String(slot.shopId));

    if (slot.status !== 'CONFIRMED') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '仅已成局的场次可以开场，请先完成拼场或包场支付',
      });
    }

    const checklist = await this.db.queryOne<{ status: string }>(
      `SELECT status FROM checklist_record WHERE slot_id = ? AND type = 'OPEN'`,
      [slot.slotId],
    );
    if (checklist?.status !== 'COMPLETED') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '开场检查未完成，请先完成必检项再开场',
        data: { missing: ['OPEN_CHECKLIST'] },
      });
    }

    const dm = await this.db.queryOne<{ required: number; confirmed: number }>(
      `SELECT
         (SELECT COALESCE(SUM(role_count),0) FROM slot_role_requirement WHERE slot_id = ? AND role_type = 'DM') AS required,
         (SELECT COUNT(*) FROM task WHERE slot_id = ? AND role_type = 'DM' AND status IN ('CONFIRMED','CHECKED_IN','DONE')) AS confirmed`,
      [slot.slotId, slot.slotId],
    );
    if (Number(dm?.required ?? 0) > Number(dm?.confirmed ?? 0)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `DM 尚未确认到岗（需 ${dm?.required} 人，已确认 ${dm?.confirmed} 人），请先完成派单`,
      });
    }

    // 时间守卫：最早可在开场前 30 分钟开场；提前开场需店长手动放行并留痕
    const rules = await this.shopsService.getRules(slot.shopId);
    const earliest = addMinutes(slot.startAt, -rules.checkinEarlyMinutes);
    if (nowLocal() < earliest) {
      if (!dto.force) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: `尚未到开场时间（最早可于 ${toIso(earliest)} 开场），如确需提前开场请店长手动放行`,
          data: { earliestStartAt: toIso(earliest) },
        });
      }
      if (![Role.SHOP_MANAGER, Role.REGIONAL_OPS].some((role) => user.roles.includes(role))) {
        throw new ForbiddenException({ code: 40300, message: '仅店长可手动提前开场' });
      }
      if (!dto.reason?.trim()) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '提前开场需填写原因，便于审计追溯',
        });
      }
    }

    const now = nowLocal();
    await this.db.transaction(async (runner) => {
      await runner.query(
        `UPDATE slot SET status = 'IN_PROGRESS', started_at = ?, version = version + 1 WHERE id = ?`,
        [now, slot.slotId],
      );
      await runner.query(`UPDATE room SET status = 'OCCUPIED' WHERE id = ?`, [slot.roomId]);
      await runner.query(
        `UPDATE booking_order SET status = 'IN_PROGRESS'
          WHERE slot_id = ? AND status = 'CHECKED_IN'`,
        [slot.slotId],
      );
    });

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: dto.force && nowLocal() < earliest ? 'SLOT_START_FORCE' : 'SLOT_START',
      objectType: 'slot',
      objectId: slot.slotId,
      reason: dto.reason ?? null,
      after: { status: 'IN_PROGRESS' },
    });

    return this.detail(user, String(slot.slotId));
  }

  async complete(user: AuthUser, slotId: string) {
    const slot = await this.loadSlot(Number(slotId));
    assertShopAccess(user, String(slot.shopId));

    if (slot.status !== 'IN_PROGRESS') {
      throw new UnprocessableEntityException({ code: 42200, message: '仅进行中的场次可以结束' });
    }

    const now = nowLocal();
    await this.db.transaction(async (runner) => {
      await runner.query(
        `UPDATE slot SET status = 'RESETTING', ended_at = ?, version = version + 1 WHERE id = ?`,
        [now, slot.slotId],
      );
      await runner.query(`UPDATE room SET status = 'RESETTING' WHERE id = ?`, [slot.roomId]);
      await runner.query(
        `UPDATE booking_order SET status = 'COMPLETED' WHERE slot_id = ? AND status = 'IN_PROGRESS'`,
        [slot.slotId],
      );
      await runner.query(
        `UPDATE task SET status = 'DONE', checkout_at = ?
          WHERE slot_id = ? AND status IN ('CONFIRMED','CHECKED_IN')`,
        [now, slot.slotId],
      );
      await this.ensureResetChecklist(runner, slot.slotId, slot.roomId, slot.shopId);
    });

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'SLOT_COMPLETE',
      objectType: 'slot',
      objectId: slot.slotId,
      after: { status: 'RESETTING' },
    });

    return this.detail(user, String(slot.slotId));
  }

  // ---------------------------------------------------------------- 派单

  async assign(user: AuthUser, slotId: string, dto: AssignTaskDto) {
    const slot = await this.loadSlot(Number(slotId));
    assertShopAccess(user, String(slot.shopId));

    if (['DRAFT', 'CANCELLED', 'DONE'].includes(slot.status)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该场次当前状态不可派单，请先发布场次',
      });
    }

    const staff = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, name, home_shop_id AS homeShopId, per_show_fee AS perShowFee, status,
              user_id AS userId, phone
         FROM staff WHERE id = ?`,
      [Number(dto.staffId)],
    );
    if (!staff) {
      throw new NotFoundException({ code: 40400, message: '人员不存在' });
    }
    if (Number(staff.homeShopId) !== slot.shopId) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: 'V1 仅支持派单给本店人员',
      });
    }

    const skill = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM staff_skill
        WHERE staff_id = ? AND role_type = ? AND (theme_id = ? OR theme_id IS NULL)`,
      [Number(dto.staffId), dto.roleType, slot.themeId],
    );
    if (Number(skill?.total ?? 0) === 0) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `该人员未登记「${ROLE_LABEL[dto.roleType]}」技能，无法派单`,
      });
    }

    const taskId = await this.db.transaction(async (runner) => {
      // 员工行是该员工时间轴的互斥量：同一员工的重复/冲突检查与插入必须原子。
      const lockedStaff = (await runner.query(
        `SELECT id, name, home_shop_id AS homeShopId, per_show_fee AS perShowFee, status,
                user_id AS userId, phone
           FROM staff WHERE id = ? FOR UPDATE`,
        [Number(dto.staffId)],
      )) as Array<Record<string, unknown>>;
      if (!lockedStaff.length) {
        throw new NotFoundException({ code: 40400, message: '人员不存在' });
      }
      if (Number(lockedStaff[0].homeShopId) !== slot.shopId) {
        throw new UnprocessableEntityException({ code: 42200, message: 'V1 仅支持派单给本店人员' });
      }

      // 请假与任务联动：已批准的请假时段禁止再派单（NPC-P0）
      const onLeave = (await runner.query(
        `SELECT id FROM staff_leave
          WHERE staff_id = ? AND status = 'APPROVED'
            AND start_at < ? AND end_at > ?
          LIMIT 1`,
        [Number(dto.staffId), slot.endAt, slot.startAt],
      )) as Array<{ id: number }>;
      if (onLeave.length) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '该人员该时段已批准请假，不能派单',
        });
      }

      // 拒单遗留的 OPEN 待改派任务视为本次派单补位，先归档，避免与本次派单冲突
      await runner.query(
        `UPDATE task SET status = 'REPLACED' WHERE slot_id = ? AND role_type = ? AND status = 'OPEN'`,
        [slot.slotId, dto.roleType],
      );

      const duplicate = (await runner.query(
        `SELECT id FROM task WHERE slot_id = ? AND staff_id = ? AND status NOT IN ('DECLINED','REPLACED')`,
        [slot.slotId, Number(dto.staffId)],
      )) as Array<{ id: number }>;
      if (duplicate.length) {
        throw new ConflictException({
          code: 40900,
          message: '该人员在本场次已有有效任务，请勿重复派单',
        });
      }

      const busy = (await runner.query(
        `SELECT k.id, s.start_at AS startAt
           FROM task k JOIN slot s ON s.id = k.slot_id
          WHERE k.staff_id = ? AND k.status NOT IN ('DECLINED','REPLACED','DONE')
            AND s.status NOT IN ('CANCELLED','DONE')
            AND s.start_at < ? AND s.buffer_end_at > ?
          LIMIT 1`,
        [Number(dto.staffId), slot.bufferEndAt, slot.startAt],
      )) as Array<{ id: number; startAt: string }>;
      if (busy.length) {
        throw new ConflictException({
          code: 40900,
          message: `该人员 ${toIso(busy[0].startAt)} 已有任务，时段冲突`,
        });
      }

      const result = (await runner.query(
        `INSERT INTO task
           (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
            status, assigned_by, assigned_at, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
        [
          slot.shopId,
          slot.slotId,
          Number(dto.staffId),
          dto.roleType,
          dto.characterName ?? null,
          dto.difficulty ?? 'B',
          dto.feeType ?? 'PER_SHOW',
          dto.feeAmount ?? Number(staff.perShowFee ?? 0),
          Number(user.userId),
          nowLocal(),
          dto.note ?? null,
        ],
      )) as { insertId: number };
      return Number(result.insertId);
    });

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'TASK_ASSIGN',
      objectType: 'slot',
      objectId: slot.slotId,
      after: { taskId, staffId: dto.staffId, roleType: dto.roleType },
    });

    // 派单通知记录（V2.0 落库不真实下发）
    await this.notifications.send({
      template: 'TASK_ASSIGNED',
      channel: 'WECOM',
      shopId: slot.shopId,
      userId: staff.userId === null ? undefined : Number(staff.userId),
      phone: (staff.phone as string | null) ?? undefined,
      slotId: slot.slotId,
      taskId,
      receiverType: 'STAFF',
      receiverName: String(staff.name ?? ''),
      bizKey: `task-assign-${taskId}`,
      data: {
        taskId,
        slotId: slot.slotId,
        roleType: dto.roleType,
        startAt: toIso(slot.startAt) ?? '',
      },
    });

    return { taskId: String(taskId), status: 'PENDING' };
  }

  // ---------------------------------------------------------------- 冲突检查

  async conflicts(user: AuthUser, slotId: string) {
    const slot = await this.loadSlot(Number(slotId));
    assertShopAccess(user, String(slot.shopId));

    const roomConflicts = await this.db.query<Record<string, unknown>>(
      `SELECT id, start_at AS startAt, end_at AS endAt, buffer_end_at AS bufferEndAt, status
         FROM slot
        WHERE room_id = ? AND id <> ? AND status <> 'CANCELLED'
          AND start_at < ? AND buffer_end_at > ?
        ORDER BY start_at`,
      [slot.roomId, slot.slotId, slot.bufferEndAt, slot.startAt],
    );

    const staffConflicts = await this.db.query<Record<string, unknown>>(
      `SELECT k.id AS taskId, st.name AS staffName, k.role_type AS roleType, s.id AS slotId, s.start_at AS startAt
         FROM task k
         JOIN staff st ON st.id = k.staff_id
         JOIN slot s ON s.id = k.slot_id
        WHERE k.slot_id = ? AND s.status <> 'CANCELLED'
          AND EXISTS (
            SELECT 1 FROM task other JOIN slot os ON os.id = other.slot_id
             WHERE other.staff_id = k.staff_id AND other.id <> k.id
               AND other.status NOT IN ('DECLINED','REPLACED')
               AND os.start_at < ? AND os.buffer_end_at > ?)`,
      [slot.slotId, slot.bufferEndAt, slot.startAt],
    );

    const checklist = await this.db.queryOne<{ status: string }>(
      `SELECT status FROM checklist_record WHERE slot_id = ? AND type = 'OPEN'`,
      [slot.slotId],
    );

    const coverage = await this.db.query<Record<string, unknown>>(
      `SELECT r.role_type AS roleType, SUM(r.role_count) AS required,
              (SELECT COUNT(*) FROM task k WHERE k.slot_id = ? AND k.role_type = r.role_type
                 AND k.status IN ('CONFIRMED','CHECKED_IN','DONE')) AS confirmed
         FROM slot_role_requirement r WHERE r.slot_id = ? GROUP BY r.role_type`,
      [slot.slotId, slot.slotId],
    );

    return {
      roomConflicts: roomConflicts.map((row) => ({
        ...row,
        id: String(row.id),
        startAt: toIso(row.startAt as string),
        endAt: toIso(row.endAt as string),
        bufferEndAt: toIso(row.bufferEndAt as string),
      })),
      staffConflicts,
      checklist: { status: checklist?.status ?? 'NONE' },
      roleCoverage: coverage.map((row) => ({
        roleType: row.roleType,
        required: Number(row.required),
        confirmed: Number(row.confirmed),
        gap: Math.max(0, Number(row.required) - Number(row.confirmed)),
      })),
    };
  }

  // ---------------------------------------------------------------- 拼场放行 / 解散

  async forceConfirm(user: AuthUser, slotId: string, dto: SlotReasonDto) {
    const slot = await this.loadSlot(Number(slotId));
    assertShopAccess(user, String(slot.shopId));

    if (![Role.SHOP_MANAGER, Role.REGIONAL_OPS].some((role) => user.roles.includes(role))) {
      throw new ForbiddenException({
        code: 40300,
        message: '仅店长可手动放行拼场',
      });
    }

    const stats = await this.db.queryOne<{ seats: number; orders: number }>(
      `SELECT COALESCE(SUM(seats),0) AS seats, COUNT(*) AS orders
         FROM booking_order WHERE slot_id = ? AND status IN ${PAID_ORDER_STATUSES}`,
      [slot.slotId],
    );

    const current = Number(stats?.seats ?? 0);
    const gap = slot.minPlayers - current;
    if (gap > 1) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `当前还差 ${gap} 人，仅剩 1 人时可手动放行`,
      });
    }
    if (gap <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '该场次人数已满足成局条件' });
    }

    const reason = dto.reason?.trim();
    if (!reason) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '手动放行需填写原因，便于审计追溯',
      });
    }

    await this.db.transaction(async (runner) => {
      const locked = (await runner.query('SELECT status FROM slot WHERE id = ? FOR UPDATE', [
        slot.slotId,
      ])) as Array<{ status: string }>;
      if (!locked.length || locked[0].status !== 'LOCKED') {
        throw new ConflictException({ code: 40900, message: '场次状态已变化，请刷新后重试' });
      }
      await runner.query(
        `UPDATE booking_order SET status = 'CONFIRMED'
          WHERE slot_id = ? AND status = 'PENDING_GROUP'`,
        [slot.slotId],
      );
      const updated = (await runner.query(
        `UPDATE slot SET status = 'CONFIRMED', version = version + 1
          WHERE id = ? AND status = 'LOCKED'`,
        [slot.slotId],
      )) as { affectedRows?: number };
      if (Number(updated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '场次状态已变化，请刷新后重试' });
      }
    });

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'GROUP_FORCE_CONFIRM',
      objectType: 'slot',
      objectId: slot.slotId,
      reason,
      before: { seats: current, minPlayers: slot.minPlayers },
      after: { status: 'CONFIRMED' },
    });

    return this.detail(user, String(slot.slotId));
  }

  async dissolve(user: AuthUser, slotId: string, dto: SlotReasonDto) {
    const slot = await this.loadSlot(Number(slotId));
    assertShopAccess(user, String(slot.shopId));

    const reason = dto.reason?.trim() || '拼场未成局，门店解散并退款';
    const now = nowLocal();

    const initialOrderIds = (
      await this.db.query<{ id: number }>(
        `SELECT id FROM booking_order
          WHERE slot_id = ? AND status IN ('PENDING_PAY','PENDING_GROUP') ORDER BY id`,
        [slot.slotId],
      )
    ).map((item) => Number(item.id));

    const affectedOrders = await this.db.transaction(async (runner) => {
      // 锁序：订单行（主键） → slot 行
      if (initialOrderIds.length) {
        const marks = initialOrderIds.map(() => '?').join(',');
        await runner.query(
          `SELECT id FROM booking_order WHERE id IN (${marks}) ORDER BY id FOR UPDATE`,
          initialOrderIds,
        );
      }
      const slotRows = (await runner.query(
        'SELECT id, status FROM slot WHERE id = ? FOR UPDATE',
        [slot.slotId],
      )) as Array<{ id: number; status: string }>;
      const lockedSlot = slotRows[0];
      if (!lockedSlot) {
        throw new NotFoundException({ code: 40400, message: '场次不存在' });
      }
      if (lockedSlot.status === 'CONFIRMED') {
        throw new ConflictException({
          code: 40900,
          message: '该场次已满足成局条件，不能解散，请刷新后查看',
        });
      }
      if (['CANCELLED', 'DONE'].includes(lockedSlot.status)) {
        throw new ConflictException({ code: 40900, message: '场次状态已变化，请刷新后重试' });
      }

      // 拿到 slot 锁后普通读，补上等待期间插入的订单；避免与支付回调二次锁订单死锁。
      const orders = (await runner.query(
        `SELECT id, paid_amount AS paidAmount, status
           FROM booking_order
          WHERE slot_id = ? AND status IN ('PENDING_PAY','PENDING_GROUP')`,
        [slot.slotId],
      )) as Array<{ id: number; paidAmount: number; status: string }>;
      const lockedIdSet = new Set(initialOrderIds);
      if (orders.some((order) => !lockedIdSet.has(Number(order.id)))) {
        throw new ConflictException({ code: 40900, message: '场次有新订单，请刷新后重试解散' });
      }
      if (!orders.length) {
        throw new UnprocessableEntityException({ code: 42200, message: '该场次没有待成局订单' });
      }

      for (const order of orders) {
        if (Number(order.paidAmount) > 0) {
          const updated = (await runner.query(
            `UPDATE booking_order
                SET status = 'REFUNDING', refund_status = 'PENDING',
                    cancel_reason = ?, cancel_by = 'SHOP', cancelled_at = ?
              WHERE id = ? AND paid_amount > 0 AND status IN ('PENDING_PAY','PENDING_GROUP')`,
            [reason, now, order.id],
          )) as { affectedRows?: number };
          if (Number(updated.affectedRows ?? 0) !== 1) {
            throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
          }
          await ensureRefundRecord(runner, {
            orderId: Number(order.id),
            amount: Number(order.paidAmount),
            reason,
            requestedBy: Number(user.userId),
          });
        } else {
          const updated = (await runner.query(
            `UPDATE booking_order
                SET status = 'CANCELLED', cancel_reason = ?, cancel_by = 'SHOP', cancelled_at = ?
              WHERE id = ? AND paid_amount = 0 AND status IN ('PENDING_PAY','PENDING_GROUP')`,
            [reason, now, order.id],
          )) as { affectedRows?: number };
          if (Number(updated.affectedRows ?? 0) !== 1) {
            throw new ConflictException({ code: 40900, message: '订单状态已变化，请刷新后重试' });
          }
        }
      }

      const slotUpdated = (await runner.query(
        `UPDATE slot
            SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?, version = version + 1
          WHERE id = ? AND status = 'LOCKED'`,
        [now, reason, slot.slotId],
      )) as { affectedRows?: number };
      if (Number(slotUpdated.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '场次状态已变化，请刷新后重试' });
      }

      await recalcSoldSeats(runner, slot.slotId);
      return orders.length;
    });

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'GROUP_DISSOLVE',
      objectType: 'slot',
      objectId: slot.slotId,
      reason,
      after: { status: 'CANCELLED', affectedOrders },
    });

    return this.detail(user, String(slot.slotId));
  }

  // ---------------------------------------------------------------- 供其他模块复用的领域方法

  async loadSlot(slotId: number, exec: Executor = this.db): Promise<SlotRow> {
    const rows = (await exec.query(
      `SELECT s.id AS slotId, s.shop_id AS shopId, s.theme_id AS themeId, s.room_id AS roomId,
              t.name AS themeName, t.type AS themeType, r.name AS roomName,
              s.start_at AS startAt, s.end_at AS endAt, s.duration_min AS durationMin,
              s.buffer_min AS bufferMin, s.buffer_end_at AS bufferEndAt, s.sale_mode AS saleMode,
              s.min_players AS minPlayers, s.max_players AS maxPlayers,
              s.package_price AS packagePrice, s.seat_price AS seatPrice,
              s.deposit_type AS depositType, s.deposit_value AS depositValue,
              s.group_deadline AS groupDeadline, s.sold_seats AS soldSeats, s.status,
              s.conflict_reason AS conflictReason, s.source, s.note, s.version
         FROM slot s
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
        WHERE s.id = ?`,
      [slotId],
    )) as Record<string, unknown>[];

    const row = rows[0];
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '场次不存在' });
    }
    return {
      ...(row as unknown as SlotRow),
      slotId: Number(row.slotId),
      shopId: Number(row.shopId),
      themeId: Number(row.themeId),
      roomId: Number(row.roomId),
      durationMin: Number(row.durationMin),
      bufferMin: Number(row.bufferMin),
      depositValue: Number(row.depositValue ?? 0),
      minPlayers: Number(row.minPlayers),
      maxPlayers: Number(row.maxPlayers),
      soldSeats: Number(row.soldSeats),
      packagePrice: Number(row.packagePrice),
      seatPrice: Number(row.seatPrice),
    };
  }

  async assertNoRoomConflict(
    roomId: number,
    startAt: string,
    bufferEndAt: string,
    excludeSlotId?: number,
    exec: Executor = this.db,
  ): Promise<void> {
    const rows = (await exec.query(
      `SELECT id, start_at AS startAt, end_at AS endAt, status
         FROM slot
        WHERE room_id = ? AND status NOT IN ('CANCELLED') ${excludeSlotId ? 'AND id <> ?' : ''}
          AND start_at < ? AND buffer_end_at > ?
        ORDER BY start_at LIMIT 1`,
      excludeSlotId
        ? [roomId, excludeSlotId, bufferEndAt, startAt]
        : [roomId, bufferEndAt, startAt],
    )) as Record<string, unknown>[];

    const conflict = rows[0];
    if (conflict) {
      throw new ConflictException({
        code: 40900,
        message: `该场地在 ${toIso(conflict.startAt as string)} 已有场次（含复位缓冲），请调整时间或更换场地`,
        data: {
          conflict: {
            slotId: String(conflict.id),
            startAt: toIso(conflict.startAt as string),
            endAt: toIso(conflict.endAt as string),
          },
        },
      });
    }
  }

  /** 站点锁：订单创建后场次从可约变为待成局 */
  async markLocked(slotId: number, exec: Executor): Promise<void> {
    await exec.query(
      `UPDATE slot SET status = 'LOCKED', version = version + 1
        WHERE id = ? AND status = 'PUBLISHED'`,
      [slotId],
    );
  }

  async setConfirmed(slotId: number, exec: Executor): Promise<boolean> {
    const result = (await exec.query(
      `UPDATE slot SET status = 'CONFIRMED', version = version + 1
        WHERE id = ? AND status IN ('PUBLISHED','LOCKED','CONFIRMED')`,
      [slotId],
    )) as { affectedRows?: number };
    return Number(result.affectedRows ?? 0) === 1;
  }

  /**
   * 拼场支付后校验是否达到最小人数，达到则全场成局。
   * 判据是「已支付订单座位聚合 + 当前读」，禁止用 sold_seats（含未支付预占）。
   * 调用方必须已持有 slot 行锁（支付回调事务内）。
   */
  async tryConfirmGroup(slotId: number, exec: Executor): Promise<boolean> {
    // 当前读 + SKIP LOCKED：并发支付的另一笔正持有自己的订单行等待 slot 锁，
    // 若等待它会死锁；跳过未提交行即可，它提交后会由它自己完成成局判断。
    const rows = (await exec.query(
      `SELECT seats FROM booking_order
        WHERE slot_id = ? AND status IN ${PAID_ORDER_STATUSES}
        FOR UPDATE SKIP LOCKED`,
      [slotId],
    )) as Array<{ seats: number }>;

    const seats = rows.reduce((sum, row) => sum + Number(row.seats), 0);
    if (seats <= 0) {
      return false;
    }

    // 条件更新定成败：满员时只有一笔事务能拿到 affectedRows=1。
    const updated = (await exec.query(
      `UPDATE slot
          SET status = 'CONFIRMED', version = version + 1
        WHERE id = ? AND status = 'LOCKED' AND ? >= min_players`,
      [slotId, seats],
    )) as { affectedRows?: number };
    if (Number(updated.affectedRows ?? 0) !== 1) {
      return false;
    }

    await exec.query(
      `UPDATE booking_order SET status = 'CONFIRMED'
        WHERE slot_id = ? AND status = 'PENDING_GROUP'`,
      [slotId],
    );
    return true;
  }

  /** 释放名额：按有效订单重算，重复调用不会把差额悄悄抹平。 */
  async releaseSeats(slotId: number, _seats: number, exec: Executor): Promise<void> {
    await recalcSoldSeats(exec, slotId);
    await exec.query(
      `UPDATE slot s SET s.status = 'PUBLISHED', s.version = s.version + 1
        WHERE s.id = ? AND s.status IN ('LOCKED','CONFIRMED') AND s.start_at > ?
          AND NOT EXISTS (
            SELECT 1 FROM booking_order o
             WHERE o.slot_id = s.id AND o.status NOT IN ('CANCELLED','REFUNDED','REFUNDING'))`,
      [slotId, nowLocal()],
    );
  }

  // ---------------------------------------------------------------- 内部工具

  private slotSelectSql(): string {
    return `SELECT s.id AS slotId, s.shop_id AS shopId, s.theme_id AS themeId, s.room_id AS roomId,
              t.name AS themeName, t.type AS themeType, r.name AS roomName,
              s.start_at AS startAt, s.end_at AS endAt, s.duration_min AS durationMin,
              s.buffer_min AS bufferMin, s.buffer_end_at AS bufferEndAt, s.sale_mode AS saleMode,
              s.min_players AS minPlayers, s.max_players AS maxPlayers,
              s.package_price AS packagePrice, s.seat_price AS seatPrice,
              s.deposit_type AS depositType, s.deposit_value AS depositValue,
              s.group_deadline AS groupDeadline, s.sold_seats AS soldSeats, s.status,
              s.conflict_reason AS conflictReason, s.source, s.note, s.version,
              (SELECT COUNT(*) FROM booking_order o
                WHERE o.slot_id = s.id AND o.status NOT IN ('CANCELLED','REFUNDED')) AS orderCount,
              (SELECT COUNT(*) FROM task k
                WHERE k.slot_id = s.id AND k.status = 'PENDING') AS pendingTaskCount,
              (SELECT COUNT(*) FROM task k
                WHERE k.slot_id = s.id AND k.status IN ('CONFIRMED','CHECKED_IN')) AS confirmedTaskCount,
              (SELECT GROUP_CONCAT(DISTINCT st.name SEPARATOR '、') FROM task k
                 JOIN staff st ON st.id = k.staff_id
                WHERE k.slot_id = s.id AND k.status IN ('PENDING','CONFIRMED','CHECKED_IN','DONE')) AS staffNames
         FROM slot s
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id`;
  }

  private async slotWithStats(slotId: number): Promise<Record<string, unknown>> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `${this.slotSelectSql()} WHERE s.id = ?`,
      [slotId],
    );
    return row ?? {};
  }

  private mapSlotRow(row: Record<string, unknown>) {
    return {
      ...row,
      id: String(row.slotId),
      shopId: String(row.shopId),
      themeId: String(row.themeId),
      roomId: String(row.roomId),
      depositValue: Number(row.depositValue ?? 0),
      minPlayers: Number(row.minPlayers),
      maxPlayers: Number(row.maxPlayers),
      packagePrice: Number(row.packagePrice),
      seatPrice: Number(row.seatPrice),
      soldSeats: Number(row.soldSeats),
      remainingSeats: Math.max(0, Number(row.maxPlayers) - Number(row.soldSeats)),
      orderCount: Number(row.orderCount ?? 0),
      pendingTaskCount: Number(row.pendingTaskCount ?? 0),
      confirmedTaskCount: Number(row.confirmedTaskCount ?? 0),
      startAt: toIso(row.startAt as string),
      endAt: toIso(row.endAt as string),
      bufferEndAt: toIso(row.bufferEndAt as string),
      groupDeadline: toIso(row.groupDeadline as string),
    };
  }

  private async defaultRoles(themeId: number): Promise<RequiredRoleDto[]> {
    const rows = await this.db.query<{
      roleType: 'DM' | 'NPC' | 'CONTROL' | 'MAKEUP';
      count: number;
      difficulty: 'A' | 'B' | 'C';
    }>(
      `SELECT role_type AS roleType, role_count AS count, difficulty
         FROM theme_role_requirement WHERE theme_id = ?`,
      [themeId],
    );
    return rows.map((row) => ({
      roleType: row.roleType,
      count: Number(row.count),
      difficulty: row.difficulty,
    }));
  }

  private async ensureResetChecklist(
    exec: Executor,
    slotId: number,
    roomId: number,
    shopId: number,
  ): Promise<void> {
    const existing = (await exec.query(
      `SELECT id FROM checklist_record WHERE slot_id = ? AND type = 'RESET'`,
      [slotId],
    )) as Array<{ id: number }>;
    if (existing.length) {
      return;
    }

    const template = (await exec.query(
      `SELECT id FROM checklist_template
        WHERE shop_id = ? AND type = 'RESET' AND status = 'ACTIVE' ORDER BY id LIMIT 1`,
      [shopId],
    )) as Array<{ id: number }>;
    if (!template.length) {
      return;
    }

    const templateId = Number(template[0].id);
    const result = (await exec.query(
      `INSERT INTO checklist_record (slot_id, room_id, type, template_id, status)
       VALUES (?, ?, 'RESET', ?, 'DRAFT')`,
      [slotId, roomId, templateId],
    )) as { insertId: number };
    const recordId = Number(result.insertId);

    const items = (await exec.query(
      `SELECT item_key AS itemKey, label, group_name AS groupName, required
         FROM checklist_template_item WHERE template_id = ? ORDER BY sort_no`,
      [templateId],
    )) as Array<Record<string, unknown>>;

    for (const item of items) {
      await exec.query(
        `INSERT INTO checklist_record_item (record_id, item_key, label, group_name, required)
         VALUES (?, ?, ?, ?, ?)`,
        [recordId, item.itemKey, item.label, item.groupName ?? null, Number(item.required)],
      );
    }
  }
}
