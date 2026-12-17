import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import { addDays, addMinutes, dateOnly, nowLocal, parseLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { StaffContextService } from './staff-context.service';
import { StaffCreditService } from './staff-credit.service';
import { ACCEPTABLE_TASK_STATUS, toStaffTaskStatus, type StaffTaskStatus } from './staff.types';
import { resolveCallTime } from './staff-p0.util';
import type { RejectTaskDto } from './dto/staff-task.dto';

interface TaskRow {
  id: number;
  shopId: number;
  slotId: number;
  staffId: number;
  status: string;
  roleType: string;
  characterName: string | null;
  costumeNote: string | null;
  callTime: string | null;
  makeupMin: number;
  releaseAt: string | null;
  feeAmount: number;
  feeBase: number | null;
  feeMakeup: number;
  feeWait: number;
  feeTransport: number;
  declineReason: string | null;
  slotStartAt: string;
  slotEndAt: string;
  themeName: string;
  roomName: string;
  note: string | null;
  conflictHold: string;
  holdByStaffId: number | null;
  conflictWithTaskId: number | null;
  holdExpiresAt: string | null;
}

const TASK_SELECT = `k.id, k.shop_id AS shopId, k.slot_id AS slotId, k.staff_id AS staffId, k.status,
                     k.role_type AS roleType, k.character_name AS characterName, k.fee_amount AS feeAmount,
                     k.decline_reason AS declineReason, k.note,
                     k.conflict_hold AS conflictHold, k.hold_by_staff_id AS holdByStaffId,
                     k.conflict_with_task_id AS conflictWithTaskId, k.hold_expires_at AS holdExpiresAt,
                     k.call_time AS callTime, k.makeup_min AS makeupMin, k.release_at AS releaseAt,
                     k.costume_note AS costumeNote, k.fee_base AS feeBase, k.fee_makeup AS feeMakeup,
                     k.fee_wait AS feeWait, k.fee_transport AS feeTransport,
                     s.start_at AS slotStartAt, s.end_at AS slotEndAt,
                     t.name AS themeName, r.name AS roomName`;

@Injectable()
export class StaffTasksService {
  private readonly logger = new Logger('StaffTasks');

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: StaffContextService,
    private readonly credit: StaffCreditService,
  ) {}

  async list(user: AuthUser, query: { date?: string; scope?: string }) {
    await this.releaseExpiredHolds();
    const scope = await this.resolveScope(user);
    // date/scope 统一归一化为 YYYY-MM-DD：addDays 返回带时分秒的本地时间，
    // 直接拼 `${date} 00:00:00` 会产生 "YYYY-MM-DD hh:mm:ss 00:00:00"，parseLocal 抛错（scope=tomorrow 500）。
    const date = dateOnly(
      query.date?.trim()
        ? query.date.trim()
        : query.scope === 'tomorrow'
          ? addDays(`${todayLocal()} 00:00:00`, 1)
          : todayLocal(),
    );
    const dayStart = `${date} 00:00:00`;
    const dayEnd = addDays(dayStart, 1);

    const filters = ['s.start_at >= ?', 's.start_at < ?'];
    const params: unknown[] = [dayStart, dayEnd];
    if (scope.staffId) {
      filters.push('k.staff_id = ?');
      params.push(scope.staffId);
    } else {
      filters.push(`k.shop_id IN (${scope.shopIds.map(() => '?').join(',')})`);
      params.push(...scope.shopIds);
    }
    // 已改派的替补任务（同一员工）也要出现在列表，用于"新任务可接"
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT ${TASK_SELECT}
         FROM task k
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
        WHERE ${filters.join(' AND ')}
        ORDER BY s.start_at, k.id`,
      params,
    );

    const items = rows.map((row) => this.toItem(row));
    const sorted = [...items].sort((a, b) => {
      const weight = (status: StaffTaskStatus): number =>
        status === 'PENDING_REASSIGN' ? 0 : status === 'DONE' ? 2 : 1;
      const diff = weight(a.status) - weight(b.status);
      if (diff !== 0) {
        return diff;
      }
      return a.startAt.localeCompare(b.startAt);
    });

    const shopOpenCount = await this.countShopOpen(scope, dayStart, dayEnd);
    return {
      date,
      items: sorted,
      counts: {
        pending: items.filter((item) => item.status === 'OPEN').length,
        accepted: items.filter((item) => item.status === 'ACCEPTED').length,
        checkedIn: items.filter((item) => item.status === 'CHECKED_IN').length,
        done: items.filter((item) => item.status === 'DONE').length,
        reassign: items.filter((item) => item.status === 'PENDING_REASSIGN').length,
        shopOpen: scope.staffId ? shopOpenCount : 0,
      },
      scope: scope.staffId ? 'SELF' : 'SHOP',
    };
  }

  async detail(user: AuthUser, taskId: number) {
    await this.releaseExpiredHolds();
    const task = await this.loadTask(taskId);
    const scope = await this.resolveScope(user);
    if (scope.staffId && scope.staffId !== task.staffId) {
      throw new ForbiddenException({ code: 40300, message: '只能查看自己的任务' });
    }
    if (!scope.staffId && !scope.shopIds.includes(task.shopId)) {
      throw new ForbiddenException({ code: 40300, message: '只能查看本店任务' });
    }
    const playerCount = await this.db.queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(seats), 0) AS total FROM booking_order
        WHERE slot_id = ? AND status IN ('CONFIRMED','CHECKED_IN','IN_PROGRESS','COMPLETED')`,
      [task.slotId],
    );
    const item = this.toItem({
      id: task.id,
      shopId: task.shopId,
      slotId: task.slotId,
      staffId: task.staffId,
      status: task.status,
      roleType: task.roleType,
      characterName: task.characterName,
      costumeNote: task.costumeNote,
      callTime: task.callTime,
      makeupMin: task.makeupMin,
      releaseAt: task.releaseAt,
      feeAmount: task.feeAmount,
      feeBase: task.feeBase,
      feeMakeup: task.feeMakeup,
      feeWait: task.feeWait,
      feeTransport: task.feeTransport,
      declineReason: task.declineReason,
      note: task.note,
      slotStartAt: task.slotStartAt,
      slotEndAt: task.slotEndAt,
      themeName: task.themeName,
      roomName: task.roomName,
      conflictHold: task.conflictHold,
      holdExpiresAt: task.holdExpiresAt,
    });
    return { ...item, playerCount: Number(playerCount?.total ?? 0) };
  }

  async accept(user: AuthUser, taskId: number, confirmConflict: boolean) {
    const context = await this.context.resolve(user);
    await this.releaseExpiredHolds();
    const task = await this.loadTask(taskId);

    // 冲突挂起中：任务仍算未分配，他人不可抢（409 TASK_HELD），本人重复提交幂等
    if (task.conflictHold === 'PENDING') {
      if (task.holdByStaffId === context.staffId) {
        return {
          taskId: String(task.id),
          status: 'PENDING_CONFIRM',
          holdExpiresAt: toIso(task.holdExpiresAt),
          idempotent: true,
        };
      }
      throw new ConflictException({
        code: 40900,
        message: '该任务已有人发起冲突确认，等待店长处理',
        data: { errorCode: 'TASK_HELD' },
      });
    }

    this.assertOwnTask(context.staffId, task);

    if (task.status === 'CONFIRMED') {
      return { taskId: String(task.id), status: 'ACCEPTED', idempotent: true };
    }
    if (!ACCEPTABLE_TASK_STATUS.includes(task.status)) {
      throw new UnprocessableEntityException({ code: 42200, message: '该任务已被处理，请刷新列表' });
    }

    const conflicts = await this.findTimeConflicts(context.staffId, task);
    if (conflicts.length && !confirmConflict) {
      throw new ConflictException({
        code: 40900,
        message: '该时段你已有其他任务，请确认后再接单',
        data: { conflicts },
      });
    }
    if (conflicts.length) {
      return this.createHold(user, context.staffId, task, conflicts);
    }

    const updated = await this.db.execute(
      `UPDATE task SET status = 'CONFIRMED', confirm_at = ?
        WHERE id = ? AND status IN ('PENDING','OPEN')`,
      [nowLocal(), task.id],
    );
    if (updated.affectedRows === 0) {
      throw new ConflictException({ code: 40900, message: '任务已被他人接走，请刷新列表' });
    }

    await this.audit.write({
      shopId: task.shopId,
      actor: user,
      action: 'STAFF_TASK_ACCEPT',
      objectType: 'task',
      objectId: task.id,
      after: { status: 'CONFIRMED', staffId: context.staffId, conflictAck: confirmConflict && conflicts.length > 0 },
    });

    // 出勤信用：接受任务 +1（仅记分，不做惩罚；同一任务只记一次）
    const acceptCredit = await this.credit.applyQuiet({
      staffId: context.staffId,
      shopId: task.shopId,
      slotId: task.slotId,
      event: 'ACCEPT',
      refType: 'TASK',
      refId: task.id,
      taskId: task.id,
      reason: '员工接受派单',
      actor: user,
    });
    if (acceptCredit.error) {
      this.logger.error(`接单记分失败 task=${task.id}：${acceptCredit.error}`);
    }

    return {
      taskId: String(task.id),
      status: 'ACCEPTED',
      acceptedAt: toIso(nowLocal()),
      idempotent: false,
    };
  }

  /**
   * 冲突挂起（产品 §4.2）：任务保持 OPEN，写 conflict_hold=PENDING 子态，
   * 到期时间 = 开场前 60 分钟；同一员工最多 1 条挂起。
   */
  private async createHold(
    user: AuthUser,
    staffId: number,
    task: TaskRow,
    conflicts: Array<{ taskId: string }>,
  ) {
    const holdExpiresAt = addMinutes(task.slotStartAt, -60);
    if (holdExpiresAt <= nowLocal()) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '已进入开场前 1 小时，无法发起待确认，请直接联系店长改派',
      });
    }
    const existing = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM task
        WHERE hold_by_staff_id = ? AND conflict_hold = 'PENDING' AND id <> ? LIMIT 1`,
      [staffId, task.id],
    );
    if (existing) {
      throw new ConflictException({
        code: 40900,
        message: '你已有一条待店长确认的任务，请先撤销后再发起',
        data: { errorCode: 'TASK_HELD_EXISTS', heldTaskId: String(existing.id) },
      });
    }

    const updated = await this.db.execute(
      `UPDATE task
          SET conflict_hold = 'PENDING', hold_by_staff_id = ?, conflict_with_task_id = ?,
              hold_at = ?, hold_expires_at = ?
        WHERE id = ? AND status IN ('PENDING','OPEN') AND conflict_hold <> 'PENDING'`,
      [staffId, Number(conflicts[0].taskId), nowLocal(), holdExpiresAt, task.id],
    );
    if (updated.affectedRows === 0) {
      throw new ConflictException({ code: 40900, message: '任务已被他人接走，请刷新列表' });
    }

    await this.audit.write({
      shopId: task.shopId,
      actor: user,
      action: 'STAFF_TASK_HOLD_CREATE',
      objectType: 'task',
      objectId: task.id,
      after: {
        conflictHold: 'PENDING',
        status: 'OPEN',
        holdByStaffId: staffId,
        conflictWithTaskId: Number(conflicts[0].taskId),
        holdExpiresAt,
      },
    });

    return {
      taskId: String(task.id),
      status: 'PENDING_CONFIRM',
      conflictHold: 'PENDING',
      holdExpiresAt: toIso(holdExpiresAt),
      conflicts,
      idempotent: false,
    };
  }

  /** 撤销挂起：任务回 OPEN，可重新发起冲突接单（同一员工只允许 1 条挂起） */
  async cancelHold(user: AuthUser, taskId: number) {
    const context = await this.context.resolve(user);
    const task = await this.loadTask(taskId);
    if (task.conflictHold !== 'PENDING' || task.holdByStaffId !== context.staffId) {
      throw new UnprocessableEntityException({ code: 42200, message: '没有可撤销的待确认任务' });
    }
    const updated = await this.db.execute(
      `UPDATE task
          SET conflict_hold = 'RELEASED', hold_by_staff_id = NULL, conflict_with_task_id = NULL,
              hold_expires_at = NULL
        WHERE id = ? AND conflict_hold = 'PENDING'`,
      [task.id],
    );
    if (updated.affectedRows === 0) {
      throw new ConflictException({ code: 40900, message: '任务状态已变化，请刷新' });
    }
    await this.audit.write({
      shopId: task.shopId,
      actor: user,
      action: 'STAFF_TASK_HOLD_CANCEL',
      objectType: 'task',
      objectId: task.id,
      after: { conflictHold: 'RELEASED', status: 'OPEN', holdByStaffId: context.staffId },
    });
    return { taskId: String(task.id), status: 'OPEN', conflictHold: 'RELEASED' };
  }

  /**
   * 超时释放：到 hold_expires_at 未处理 → RELEASED + 任务回 OPEN + 审计 actor=SYSTEM。
   * 惰性调用（列表/详情/接单入口）与调度器兜底都可触发，天然幂等。
   */
  async releaseExpiredHolds(now = nowLocal()): Promise<number> {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId, hold_by_staff_id AS holdByStaffId
         FROM task
        WHERE conflict_hold = 'PENDING' AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?`,
      [now],
    );
    let released = 0;
    for (const row of rows) {
      const updated = await this.db.execute(
        `UPDATE task
            SET conflict_hold = 'RELEASED', hold_by_staff_id = NULL, conflict_with_task_id = NULL,
                hold_expires_at = NULL
          WHERE id = ? AND conflict_hold = 'PENDING'`,
        [row.id],
      );
      if (updated.affectedRows === 0) {
        continue;
      }
      released += 1;
      await this.audit.write({
        shopId: Number(row.shopId),
        actor: null,
        appSource: 'SYSTEM',
        action: 'STAFF_TASK_HOLD_EXPIRED',
        objectType: 'task',
        objectId: Number(row.id),
        reason: '挂起到期自动释放',
        after: {
          conflictHold: 'RELEASED',
          status: 'OPEN',
          holdByStaffId: row.holdByStaffId === null ? null : Number(row.holdByStaffId),
        },
      });
    }
    return released;
  }

  async reject(user: AuthUser, taskId: number, dto: RejectTaskDto) {
    const context = await this.context.resolve(user);
    const task = await this.loadTask(taskId);
    this.assertOwnTask(context.staffId, task);

    if (task.status === 'DECLINED') {
      const replaced = await this.db.queryOne<{ id: number }>(
        `SELECT id FROM task WHERE substitute_for_task_id = ? ORDER BY id DESC LIMIT 1`,
        [task.id],
      );
      return {
        taskId: String(task.id),
        status: 'PENDING_REASSIGN',
        replacementTaskId: replaced ? String(replaced.id) : null,
        idempotent: true,
      };
    }
    if (!ACCEPTABLE_TASK_STATUS.includes(task.status)) {
      throw new UnprocessableEntityException({ code: 42200, message: '该任务已被处理，请刷新列表' });
    }
    const remark = dto.remark?.trim();
    if (dto.reason === 'OTHER' && (!remark || remark.length < 5)) {
      throw new UnprocessableEntityException({ code: 42200, message: '选择"其他"时请填写至少 5 个字的原因' });
    }
    const reasonText = remark ? `${dto.reason}:${remark}` : dto.reason;

    const replacementTaskId = await this.db.transaction(async (runner) => {
      const updated = await runner.query(
        `UPDATE task SET status = 'DECLINED', decline_reason = ?
          WHERE id = ? AND status IN ('PENDING','OPEN')`,
        [reasonText.slice(0, 200), task.id],
      );
      if (Number((updated as { affectedRows?: number }).affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '该任务已被处理，请刷新列表' });
      }
      const inserted = await runner.query(
        `INSERT INTO task
           (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
            status, substitute_for_task_id, note)
         SELECT shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
                'OPEN', id, '员工拒单，等待店长改派'
           FROM task WHERE id = ?`,
        [task.id],
      );
      return Number((inserted as { insertId?: number }).insertId ?? 0);
    });

    await this.audit.write({
      shopId: task.shopId,
      actor: user,
      action: 'STAFF_TASK_REJECT',
      objectType: 'task',
      objectId: task.id,
      reason: reasonText,
      after: { status: 'DECLINED', replacementTaskId },
    });

    // 出勤信用：拒单 −2（仅记分；缺口由门店改派处理）
    const declineCredit = await this.credit.applyQuiet({
      staffId: context.staffId,
      shopId: task.shopId,
      slotId: task.slotId,
      event: 'DECLINE',
      refType: 'TASK',
      refId: task.id,
      taskId: task.id,
      reason: `员工拒单：${reasonText}`.slice(0, 200),
      actor: user,
    });
    if (declineCredit.error) {
      this.logger.error(`拒单记分失败 task=${task.id}：${declineCredit.error}`);
    }

    return {
      taskId: String(task.id),
      status: 'PENDING_REASSIGN',
      replacementTaskId: String(replacementTaskId),
      idempotent: false,
    };
  }

  async complete(user: AuthUser, taskId: number) {
    const context = await this.context.resolve(user);
    const task = await this.loadTask(taskId);
    this.assertOwnTask(context.staffId, task);

    if (task.status === 'DONE') {
      return { taskId: String(task.id), status: 'DONE', feeAmount: task.feeAmount, idempotent: true };
    }
    if (task.status !== 'CHECKED_IN') {
      throw new UnprocessableEntityException({ code: 42200, message: '请先到场打卡，再标记完成' });
    }

    const updated = await this.db.execute(
      `UPDATE task SET status = 'DONE' WHERE id = ? AND status = 'CHECKED_IN'`,
      [task.id],
    );
    if (updated.affectedRows === 0) {
      throw new ConflictException({ code: 40900, message: '任务状态已变化，请刷新' });
    }

    await this.audit.write({
      shopId: task.shopId,
      actor: user,
      action: 'STAFF_TASK_COMPLETE',
      objectType: 'task',
      objectId: task.id,
      after: { status: 'DONE', feeAmount: task.feeAmount },
    });

    return { taskId: String(task.id), status: 'DONE', feeAmount: task.feeAmount, idempotent: false };
  }

  /** 员工或店长/前台的可见范围：一律来自令牌，不接受入参 */
  async resolveScope(user: AuthUser): Promise<{
    staffId: number | null;
    shopIds: number[];
    isManager: boolean;
    isFront: boolean;
  }> {
    const context = await this.context.tryResolve(user);
    const roles = user.roles ?? [];
    const isManager = context?.isManager || roles.includes(Role.SHOP_MANAGER);
    const isFront = roles.includes(Role.FRONT_DESK);
    if (context) {
      return {
        staffId: isManager || isFront ? null : context.staffId,
        shopIds: [context.shopId],
        isManager,
        isFront,
      };
    }
    if (!isManager && !isFront) {
      throw new ForbiddenException({ code: 40300, message: '未找到你的员工档案，请联系店长完成绑定' });
    }
    const shopIds = user.shopIds.map((id) => Number(id)).filter(Number.isFinite);
    if (!shopIds.length) {
      throw new ForbiddenException({ code: 40300, message: '当前账号未绑定门店' });
    }
    return { staffId: null, shopIds, isManager, isFront };
  }

  private toItem(row: Record<string, unknown>) {
    const status = toStaffTaskStatus(String(row.status));
    const startAt = toIso(row.slotStartAt as string) ?? '';
    const conflictHold = String(row.conflictHold ?? 'NONE');
    const call = resolveCallTime({
      startAt: parseLocal(row.slotStartAt as string),
      endAt: parseLocal(row.slotEndAt as string),
      callTime: row.callTime ? parseLocal(row.callTime as string) : null,
      makeupMin: Number(row.makeupMin ?? 0),
      releaseAt: row.releaseAt ? parseLocal(row.releaseAt as string) : null,
    });
    return {
      id: String(row.id),
      shopId: String(row.shopId),
      slotId: String(row.slotId),
      roleType: row.roleType,
      characterName: row.characterName,
      costumeNote: row.costumeNote ?? null,
      themeName: row.themeName,
      roomName: row.roomName,
      startAt,
      endAt: toIso(row.slotEndAt as string),
      callTime: toIso(call.callTime),
      makeupMin: call.makeupMin,
      makeupEndAt: toIso(call.makeupEndAt),
      releaseAt: toIso(call.releaseAt),
      defaultCallTime: call.defaulted,
      status,
      rawStatus: row.status,
      conflictHold,
      holdExpiresAt: toIso(row.holdExpiresAt as string | null),
      statusLabel: conflictHold === 'PENDING' ? '待店长确认' : undefined,
      feeAmount: Number(row.feeAmount ?? 0),
      feeBase: Number(row.feeBase ?? row.feeAmount ?? 0),
      feeMakeup: Number(row.feeMakeup ?? 0),
      feeWait: Number(row.feeWait ?? 0),
      feeTransport: Number(row.feeTransport ?? 0),
      declineReason: row.declineReason ?? null,
      note: row.note ?? null,
      action: this.actionOf(status),
    };
  }

  private actionOf(status: StaffTaskStatus): string {
    switch (status) {
      case 'OPEN':
        return 'ACCEPT';
      case 'ACCEPTED':
        return 'CHECK_IN';
      case 'CHECKED_IN':
        return 'COMPLETE';
      case 'DONE':
        return 'INCOME';
      case 'PENDING_REASSIGN':
        return 'READONLY';
      default:
        return 'NONE';
    }
  }

  private async loadTask(taskId: number): Promise<TaskRow> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT ${TASK_SELECT}
         FROM task k
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
        WHERE k.id = ?`,
      [taskId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '任务不存在' });
    }
    return {
      id: Number(row.id),
      shopId: Number(row.shopId),
      slotId: Number(row.slotId),
      staffId: Number(row.staffId),
      status: String(row.status),
      roleType: String(row.roleType),
      characterName: row.characterName === null ? null : String(row.characterName),
      costumeNote: row.costumeNote === null ? null : String(row.costumeNote),
      callTime: row.callTime ? parseLocal(row.callTime as string) : null,
      makeupMin: Number(row.makeupMin ?? 0),
      releaseAt: row.releaseAt ? parseLocal(row.releaseAt as string) : null,
      feeAmount: Number(row.feeAmount ?? 0),
      feeBase: row.feeBase === null ? null : Number(row.feeBase),
      feeMakeup: Number(row.feeMakeup ?? 0),
      feeWait: Number(row.feeWait ?? 0),
      feeTransport: Number(row.feeTransport ?? 0),
      declineReason: row.declineReason === null ? null : String(row.declineReason),
      slotStartAt: String(row.slotStartAt),
      slotEndAt: String(row.slotEndAt),
      themeName: String(row.themeName),
      roomName: String(row.roomName),
      note: row.note === null ? null : String(row.note),
      conflictHold: String(row.conflictHold ?? 'NONE'),
      holdByStaffId: row.holdByStaffId === null ? null : Number(row.holdByStaffId),
      conflictWithTaskId: row.conflictWithTaskId === null ? null : Number(row.conflictWithTaskId),
      holdExpiresAt: row.holdExpiresAt === null ? null : String(row.holdExpiresAt),
    };
  }

  private assertOwnTask(staffId: number, task: TaskRow): void {
    if (task.staffId !== staffId) {
      throw new ForbiddenException({ code: 40300, message: '只能操作自己的任务' });
    }
  }

  private async findTimeConflicts(staffId: number, task: TaskRow) {
    return this.db.query<Record<string, unknown>>(
      `SELECT k.id, t.name AS themeName, s.start_at AS startAt, s.end_at AS endAt
         FROM task k
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
        WHERE k.staff_id = ? AND k.id <> ?
          AND k.status IN ('CONFIRMED','CHECKED_IN')
          AND s.start_at < ? AND s.end_at > ?
        ORDER BY s.start_at`,
      [staffId, task.id, task.slotEndAt, task.slotStartAt],
    ).then((rows) =>
      rows.map((row) => ({
        taskId: String(row.id),
        themeName: row.themeName,
        startAt: toIso(row.startAt as string),
        endAt: toIso(row.endAt as string),
      })),
    );
  }

  private async countShopOpen(
    scope: { staffId: number | null; shopIds: number[] },
    dayStart: string,
    dayEnd: string,
  ): Promise<number> {
    if (!scope.shopIds.length) {
      return 0;
    }
    const row = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total
         FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE k.shop_id IN (${scope.shopIds.map(() => '?').join(',')})
          AND k.status IN ('PENDING','OPEN')
          AND s.start_at >= ? AND s.start_at < ?`,
      [...scope.shopIds, parseLocal(dayStart), parseLocal(dayEnd)],
    );
    return Number(row?.total ?? 0);
  }
}
