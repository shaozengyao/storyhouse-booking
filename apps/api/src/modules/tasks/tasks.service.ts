import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { Role } from '../../common/enums/role.enum';
import { addDays, nowLocal, parseLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type { DeclineTaskDto } from './dto/task.dto';

interface TaskRow {
  id: number;
  shopId: number;
  slotId: number;
  staffId: number;
  staffUserId: number | null;
  status: string;
  staffName: string;
  roleType: string;
  slotStartAt: string;
  slotEndAt: string;
  themeName: string;
  roomName: string;
}

@Injectable()
export class TasksService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async list(
    user: AuthUser,
    query: { date?: string; staffId?: string; status?: string; role?: string; shopId?: string },
  ) {
    const isSelfScope = user.roles.includes(Role.DM) || user.roles.includes(Role.NPC);
    const filters: string[] = [];
    const params: unknown[] = [];

    if (isSelfScope && !user.roles.includes(Role.SHOP_MANAGER)) {
      filters.push('st.user_id = ?');
      params.push(Number(user.userId));
    } else if (query.shopId) {
      assertShopAccess(user, query.shopId);
      filters.push('k.shop_id = ?');
      params.push(Number(query.shopId));
    } else {
      const shopIds = user.shopIds.map((id) => Number(id)).filter(Number.isFinite);
      if (!shopIds.length) {
        return { list: [], summary: { pending: 0, confirmed: 0, declined: 0 } };
      }
      filters.push(`k.shop_id IN (${shopIds.map(() => '?').join(',')})`);
      params.push(...shopIds);
    }

    if (query.date) {
      filters.push('s.start_at >= ? AND s.start_at < ?');
      params.push(parseLocal(query.date), addDays(parseLocal(query.date), 1));
    }
    if (query.staffId) {
      filters.push('k.staff_id = ?');
      params.push(Number(query.staffId));
    }
    if (query.status) {
      const statuses = query.status.split(',').filter(Boolean);
      filters.push(`k.status IN (${statuses.map(() => '?').join(',')})`);
      params.push(...statuses);
    }
    // 缺 DM 落页（PS-08）：与 PS-37 chip 同一 WHERE（today + PENDING + role=DM）
    if (query.role) {
      const roles = query.role.split(',').filter(Boolean);
      filters.push(`k.role_type IN (${roles.map(() => '?').join(',')})`);
      params.push(...roles);
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT k.id, k.shop_id AS shopId, k.slot_id AS slotId, k.staff_id AS staffId,
              st.name AS staffName, st.user_id AS staffUserId, st.employment_type AS employmentType,
              k.role_type AS roleType, k.character_name AS characterName, k.difficulty,
              k.fee_type AS feeType, k.fee_amount AS feeAmount, k.status,
              k.confirm_at AS confirmAt, k.checkin_at AS checkinAt, k.decline_reason AS declineReason,
              k.note, k.created_at AS createdAt,
              s.start_at AS slotStartAt, s.end_at AS slotEndAt, s.status AS slotStatus,
              t.name AS themeName, t.type AS themeType, r.name AS roomName
         FROM task k
         JOIN staff st ON st.id = k.staff_id
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
         ${where}
        ORDER BY s.start_at, k.id`,
      params,
    );

    const list = rows.map((row) => ({
      id: String(row.id),
      shopId: String(row.shopId),
      slotId: String(row.slotId),
      staffId: String(row.staffId),
      staffName: row.staffName,
      employmentType: row.employmentType,
      roleType: row.roleType,
      characterName: row.characterName,
      difficulty: row.difficulty,
      feeType: row.feeType,
      feeAmount: Number(row.feeAmount),
      status: row.status,
      confirmAt: toIso(row.confirmAt as string),
      checkinAt: toIso(row.checkinAt as string),
      declineReason: row.declineReason,
      note: row.note,
      createdAt: toIso(row.createdAt as string),
      slotStartAt: toIso(row.slotStartAt as string),
      slotEndAt: toIso(row.slotEndAt as string),
      slotStatus: row.slotStatus,
      themeName: row.themeName,
      themeType: row.themeType,
      roomName: row.roomName,
    }));

    return {
      list,
      summary: {
        pending: list.filter((item) => String(item.status) === 'PENDING').length,
        confirmed: list.filter((item) => ['CONFIRMED', 'CHECKED_IN'].includes(String(item.status))).length,
        declined: list.filter((item) => String(item.status) === 'DECLINED').length,
      },
    };
  }

  async accept(user: AuthUser, taskId: string) {
    const task = await this.loadTask(Number(taskId), user);
    if (task.status !== 'PENDING') {
      throw new UnprocessableEntityException({ code: 42200, message: '仅待确认任务可接单' });
    }

    await this.db.execute(
      `UPDATE task SET status = 'CONFIRMED', confirm_at = ? WHERE id = ? AND status = 'PENDING'`,
      [nowLocal(), task.id],
    );

    await this.audit.write({
      shopId: task.shopId,
      actor: user,
      action: 'TASK_ACCEPT',
      objectType: 'task',
      objectId: task.id,
      after: { status: 'CONFIRMED' },
    });

    return { taskId: String(task.id), status: 'CONFIRMED' };
  }

  /**
   * 拒单（PRD v2 R-12 / D-08）：
   * - 保留本次 DECLINED 记录用于追溯；
   * - 同岗位生成新的 OPEN 待改派任务，场次岗位缺口重新暴露给门店；
   * - 响应里的 slotStatus 返回真实场次状态，而不是任务状态。
   */
  async decline(user: AuthUser, taskId: string, dto: DeclineTaskDto) {
    const task = await this.loadTask(Number(taskId), user);
    if (task.status !== 'PENDING') {
      throw new UnprocessableEntityException({ code: 42200, message: '仅待确认任务可拒单' });
    }
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new UnprocessableEntityException({ code: 42200, message: '拒单需填写原因，便于门店改派' });
    }

    const replacementTaskId = await this.db.transaction(async (runner) => {
      const updated = await runner.query(
        `UPDATE task SET status = 'DECLINED', decline_reason = ? WHERE id = ? AND status = 'PENDING'`,
        [reason, task.id],
      );
      if (Number(updated.affectedRows ?? 0) === 0) {
        throw new UnprocessableEntityException({ code: 42200, message: '任务状态已变化，请刷新后重试' });
      }

      const inserted = await runner.query(
        `INSERT INTO task
           (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
            status, substitute_for_task_id, note)
         SELECT shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
                'OPEN', id, ?
           FROM task WHERE id = ?`,
        ['拒单后待改派', task.id],
      );
      return Number(inserted.insertId);
    });

    await this.audit.write({
      shopId: task.shopId,
      actor: user,
      action: 'TASK_DECLINE',
      objectType: 'task',
      objectId: task.id,
      reason,
      after: { status: 'DECLINED', replacementTaskId },
    });

    const slot = await this.db.queryOne<{ status: string }>('SELECT status FROM slot WHERE id = ?', [
      task.slotId,
    ]);

    return {
      taskId: String(task.id),
      status: 'DECLINED',
      slotStatus: slot?.status ?? null,
      replacementTaskId: String(replacementTaskId),
      replacementStatus: 'OPEN',
    };
  }

  async checkin(user: AuthUser, taskId: string) {
    const task = await this.loadTask(Number(taskId), user);
    if (task.status !== 'CONFIRMED') {
      throw new UnprocessableEntityException({ code: 42200, message: '仅已确认任务可签到' });
    }

    await this.db.execute(
      `UPDATE task SET status = 'CHECKED_IN', checkin_at = ? WHERE id = ? AND status = 'CONFIRMED'`,
      [nowLocal(), task.id],
    );

    await this.audit.write({
      shopId: task.shopId,
      actor: user,
      action: 'TASK_CHECKIN',
      objectType: 'task',
      objectId: task.id,
      after: { status: 'CHECKED_IN' },
    });

    return { taskId: String(task.id), status: 'CHECKED_IN' };
  }

  private async loadTask(taskId: number, user: AuthUser): Promise<TaskRow> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT k.id, k.shop_id AS shopId, k.slot_id AS slotId, k.staff_id AS staffId,
              st.user_id AS staffUserId, k.status,
              st.name AS staffName, k.role_type AS roleType,
              s.start_at AS slotStartAt, s.end_at AS slotEndAt,
              t.name AS themeName, r.name AS roomName
         FROM task k
         JOIN staff st ON st.id = k.staff_id
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
        WHERE k.id = ?`,
      [taskId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '任务不存在' });
    }

    const task: TaskRow = {
      id: Number(row.id),
      shopId: Number(row.shopId),
      slotId: Number(row.slotId),
      staffId: Number(row.staffId),
      staffUserId: row.staffUserId === null ? null : Number(row.staffUserId),
      status: String(row.status),
      staffName: String(row.staffName),
      roleType: String(row.roleType),
      slotStartAt: String(row.slotStartAt),
      slotEndAt: String(row.slotEndAt),
      themeName: String(row.themeName),
      roomName: String(row.roomName),
    };

    const isOperator = [Role.SHOP_MANAGER, Role.FRONT_DESK].some((role) => user.roles.includes(role));
    if (!isOperator) {
      if (task.staffUserId === null || String(task.staffUserId) !== user.userId) {
        throw new ForbiddenException({ code: 40300, message: '只能操作自己的任务' });
      }
    } else {
      assertShopAccess(user, task.shopId);
    }

    return task;
  }
}
