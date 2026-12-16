import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import { addDays, nowLocal, parseLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { StaffContextService } from './staff-context.service';
import { ACCEPTABLE_TASK_STATUS, toStaffTaskStatus, type StaffTaskStatus } from './staff.types';
import type { RejectTaskDto } from './dto/staff-task.dto';

interface TaskRow {
  id: number;
  shopId: number;
  slotId: number;
  staffId: number;
  status: string;
  roleType: string;
  characterName: string | null;
  feeAmount: number;
  declineReason: string | null;
  slotStartAt: string;
  slotEndAt: string;
  themeName: string;
  roomName: string;
  note: string | null;
}

const TASK_SELECT = `k.id, k.shop_id AS shopId, k.slot_id AS slotId, k.staff_id AS staffId, k.status,
                     k.role_type AS roleType, k.character_name AS characterName, k.fee_amount AS feeAmount,
                     k.decline_reason AS declineReason, k.note,
                     s.start_at AS slotStartAt, s.end_at AS slotEndAt,
                     t.name AS themeName, r.name AS roomName`;

@Injectable()
export class StaffTasksService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: StaffContextService,
  ) {}

  async list(user: AuthUser, query: { date?: string; scope?: string }) {
    const scope = await this.resolveScope(user);
    const date = query.date || (query.scope === 'tomorrow' ? addDays(todayLocal(), 1) : todayLocal());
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
      feeAmount: task.feeAmount,
      declineReason: task.declineReason,
      note: task.note,
      slotStartAt: task.slotStartAt,
      slotEndAt: task.slotEndAt,
      themeName: task.themeName,
      roomName: task.roomName,
    });
    return { ...item, playerCount: Number(playerCount?.total ?? 0) };
  }

  async accept(user: AuthUser, taskId: number, confirmConflict: boolean) {
    const context = await this.context.resolve(user);
    const task = await this.loadTask(taskId);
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

    return {
      taskId: String(task.id),
      status: 'ACCEPTED',
      acceptedAt: toIso(nowLocal()),
      idempotent: false,
    };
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
    return {
      id: String(row.id),
      shopId: String(row.shopId),
      slotId: String(row.slotId),
      roleType: row.roleType,
      characterName: row.characterName,
      themeName: row.themeName,
      roomName: row.roomName,
      startAt,
      endAt: toIso(row.slotEndAt as string),
      status,
      rawStatus: row.status,
      feeAmount: Number(row.feeAmount ?? 0),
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
      feeAmount: Number(row.feeAmount ?? 0),
      declineReason: row.declineReason === null ? null : String(row.declineReason),
      slotStartAt: String(row.slotStartAt),
      slotEndAt: String(row.slotEndAt),
      themeName: String(row.themeName),
      roomName: String(row.roomName),
      note: row.note === null ? null : String(row.note),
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
