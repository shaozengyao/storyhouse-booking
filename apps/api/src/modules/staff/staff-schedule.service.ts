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
import { addDays, dateOnly, nowLocal, parseLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { StaffContextService } from './staff-context.service';
import { StaffCreditService } from './staff-credit.service';
import { isOnTime } from './staff-credit.util';
import { toStaffTaskStatus } from './staff.types';
import {
  resolveCallTime,
  settlementOf,
  standbyMinutes,
  TASK_EVENT_LABEL,
  TASK_TIME_EVENTS,
  validateEvent,
  waitReferenceFee,
  type TaskTimeEvent,
} from './staff-p0.util';

const ROLE_TYPE_LABEL: Record<string, string> = {
  DM: 'DM',
  NPC: 'NPC',
  CONTROL: '场控',
  MAKEUP: '妆造',
};

const TASK_STATUS_LABEL: Record<string, string> = {
  OPEN: '待接单',
  ACCEPTED: '已接单',
  CHECKED_IN: '已到岗',
  DONE: '已完成',
  PENDING_REASSIGN: '待改派',
  ABSENT: '缺岗',
  CANCELLED: '已取消',
};

interface TaskRow {
  id: number;
  shopId: number;
  shopName: string;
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
  standbyRate: number;
  themeName: string;
  roomName: string;
  note: string | null;
  slotStartAt: string;
  slotEndAt: string;
}

const SCHEDULE_SELECT = `k.id, k.shop_id AS shopId, sh.name AS shopName, k.slot_id AS slotId,
       k.staff_id AS staffId, k.status, k.role_type AS roleType, k.character_name AS characterName,
       k.costume_note AS costumeNote, k.call_time AS callTime, k.makeup_min AS makeupMin,
       k.release_at AS releaseAt, k.fee_amount AS feeAmount, k.fee_base AS feeBase,
       k.fee_makeup AS feeMakeup, k.fee_wait AS feeWait, k.fee_transport AS feeTransport,
       COALESCE(src.standby_rate, 0) AS standbyRate, k.note,
       s.start_at AS slotStartAt, s.end_at AS slotEndAt, t.name AS themeName, r.name AS roomName`;

const SCHEDULE_FROM = `FROM task k
       JOIN slot s ON s.id = k.slot_id
       JOIN theme t ON t.id = s.theme_id
       JOIN room r ON r.id = s.room_id
       JOIN shop sh ON sh.id = k.shop_id
       LEFT JOIN shop_rule_config src ON src.shop_id = k.shop_id`;

/**
 * 我的场次（NPC-02/NPC-03）：call time、妆造、开演、等戏、收工与角色/服装提示。
 * 全部按本人 staff_id 取数，不接受入参指定他人；跨店任务天然聚合。
 */
@Injectable()
export class StaffScheduleService {
  private readonly logger = new Logger('StaffSchedule');

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: StaffContextService,
    private readonly credit: StaffCreditService,
  ) {}

  async schedule(user: AuthUser, from?: string, to?: string) {
    const context = await this.context.resolve(user);
    const fromDate = this.normalizeDate(from) ?? todayLocal();
    const toDate = this.normalizeDate(to) ?? dateOnly(addDays(`${fromDate} 00:00:00`, 6));
    if (toDate < fromDate) {
      throw new UnprocessableEntityException({ code: 42200, message: '结束日期不能早于开始日期' });
    }
    if (fromDate < dateOnly(addDays(`${todayLocal()} 00:00:00`, -180))) {
      throw new UnprocessableEntityException({ code: 42200, message: '只能查看近半年内的场次' });
    }
    if (toDate > dateOnly(addDays(`${todayLocal()} 00:00:00`, 180))) {
      throw new UnprocessableEntityException({ code: 42200, message: '只能查看半年内的场次' });
    }

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT ${SCHEDULE_SELECT}
         ${SCHEDULE_FROM}
        WHERE k.staff_id = ? AND s.start_at >= ? AND s.start_at < ?
          AND k.status NOT IN ('DECLINED','REPLACED')
        ORDER BY s.start_at, k.id`,
      [context.staffId, `${fromDate} 00:00:00`, addDays(`${toDate} 00:00:00`, 1)],
    ).then((list) => list.map((row) => this.toTaskRow(row)));

    const logs = await this.loadLogs(rows.map((row) => row.id));
    const leaves = await this.db.query<Record<string, unknown>>(
      `SELECT id, start_at AS startAt, end_at AS endAt, reason_type AS reasonType, status
         FROM staff_leave
        WHERE staff_id = ? AND status IN ('PENDING','APPROVED')
          AND start_at < ? AND end_at > ?
        ORDER BY start_at`,
      [context.staffId, addDays(`${toDate} 00:00:00`, 1), `${fromDate} 00:00:00`],
    );

    const items = rows.map((row) => this.toScheduleItem(row, logs.get(row.id) ?? []));
    const leaveBlocks = leaves.map((leave) => ({
      id: String(leave.id),
      startAt: toIso(leave.startAt as string) ?? '',
      endAt: toIso(leave.endAt as string) ?? '',
      type: leave.reasonType,
      status: leave.status,
    }));
    const today = todayLocal();
    const days: Array<Record<string, unknown>> = [];
    for (let cursor = fromDate; cursor <= toDate; cursor = dateOnly(addDays(`${cursor} 00:00:00`, 1))) {
      days.push({
        date: cursor,
        weekday: '日一二三四五六'[new Date(`${cursor}T00:00:00+08:00`).getDay()],
        isToday: cursor === today,
        items: items.filter((item) => item.date === cursor),
        leaves: leaveBlocks.filter(
          (leave) => leave.startAt.slice(0, 10) <= cursor && leave.endAt.slice(0, 10) >= cursor,
        ),
      });
    }

    return {
      from: fromDate,
      to: toDate,
      days,
      summary: {
        taskCount: items.length,
        standbyMinutes: items.reduce((sum, item) => sum + item.standbyMinutes, 0),
        pendingCount: items.filter((item) => item.status === 'OPEN').length,
      },
    };
  }

  /** 任务时间轴：详情 + 事件流 + 可用下一步（NPC-03） */
  async timeline(user: AuthUser, taskId: number) {
    const context = await this.context.resolve(user);
    const task = await this.loadTask(taskId, context.staffId);
    const logs = (await this.loadLogs([task.id])).get(task.id) ?? [];
    const item = this.toScheduleItem(task, logs);
    const events = logs.map((log) => log.event as TaskTimeEvent);
    const nextActions =
      task.status === 'CANCELLED' || task.status === 'ABSENT'
        ? []
        : TASK_TIME_EVENTS.filter((event) => validateEvent(events, event) === null).map((event) => ({
            event,
            label: TASK_EVENT_LABEL[event],
          }));

    return {
      task: item,
      logs: logs.map((log) => ({
        id: String(log.id),
        event: log.event,
        eventLabel: TASK_EVENT_LABEL[log.event as TaskTimeEvent] ?? log.event,
        occurredAt: log.occurredAt,
        actorType: log.actorType,
        note: log.note,
      })),
      standby: {
        minutes: item.standbyMinutes,
        ongoing: item.standbyOngoing,
        since: item.standbySince,
        referenceFee: item.fee.waitReference,
      },
      nextActions,
    };
  }

  /**
   * 记录时间轴事件：服务端时间、本人任务、同分钟幂等（唯一键兜底）。
   * 不改主状态机，只做最小联动：到场 → CHECKED_IN；收工 → DONE。
   */
  async appendEvent(user: AuthUser, taskId: number, event: TaskTimeEvent, note?: string) {
    const context = await this.context.resolve(user);
    const task = await this.loadTask(taskId, context.staffId);
    if (['CANCELLED', 'ABSENT', 'DECLINED', 'REPLACED'].includes(task.status)) {
      throw new UnprocessableEntityException({ code: 42200, message: '该任务已失效，不能记录时间' });
    }

    const now = nowLocal();
    const minuteKey = now.slice(0, 16);
    const logs = (await this.loadLogs([task.id])).get(task.id) ?? [];

    // 同分钟同事件重复提交视为同一次记录（AC-NPC-12 幂等），不重复写事件流
    const duplicated = logs.find(
      (log) => log.event === event && log.occurredAt.replace('T', ' ').slice(0, 16) === minuteKey,
    );
    if (duplicated) {
      return {
        taskId: String(task.id),
        recordId: String(duplicated.id),
        event,
        eventLabel: TASK_EVENT_LABEL[event],
        occurredAt: duplicated.occurredAt,
        taskStatus: task.status,
        idempotent: true,
      };
    }

    const error = validateEvent(
      logs.map((log) => log.event as TaskTimeEvent),
      event,
    );
    if (error) {
      throw new UnprocessableEntityException({ code: 42200, message: error });
    }

    let recordId = 0;
    let idempotent = false;
    try {
      const inserted = await this.db.execute(
        `INSERT INTO task_time_log
           (task_id, shop_id, staff_id, event, occurred_at, minute_key, actor_type, actor_id, note)
         VALUES (?, ?, ?, ?, ?, ?, 'STAFF', ?, ?)`,
        [task.id, task.shopId, context.staffId, event, now, minuteKey, context.staffId, note?.slice(0, 200) ?? null],
      );
      recordId = inserted.insertId;
    } catch (error_) {
      if (!this.isDuplicate(error_)) {
        throw error_;
      }
      const existing = await this.db.queryOne<{ id: number }>(
        `SELECT id FROM task_time_log
          WHERE task_id = ? AND event = ? AND minute_key = ? LIMIT 1`,
        [task.id, event, minuteKey],
      );
      if (!existing) {
        throw new ConflictException({ code: 40900, message: '时间记录失败，请重试' });
      }
      recordId = Number(existing.id);
      idempotent = true;
    }

    let taskStatus = task.status;
    if (!idempotent && event === 'ARRIVED' && task.status === 'CONFIRMED') {
      // 出勤状态与任务状态解耦（R4-1）：到岗只写 attendance_status
      const arrivedOnTime = isOnTime(now, task.callTime);
      const attendance = arrivedOnTime === false ? 'LATE' : arrivedOnTime === true ? 'PRESENT' : 'UNKNOWN';
      const updated = await this.db.execute(
        `UPDATE task
            SET status = CASE WHEN status = 'CONFIRMED' THEN 'CHECKED_IN' ELSE status END,
                checkin_at = ?,
                attendance_status = CASE WHEN attendance_status = 'UNKNOWN' THEN ? ELSE attendance_status END
          WHERE id = ?`,
        [now, attendance, task.id],
      );
      if (updated.affectedRows > 0 && task.status === 'CONFIRMED') {
        taskStatus = 'CHECKED_IN';
      }
    }
    // 出勤信用：到场即记准时 +2 / 迟到 −1（仅记分，同一任务只记一次）
    if (!idempotent && event === 'ARRIVED') {
      const credit = await this.credit.recordArrival({
        staffId: context.staffId,
        shopId: task.shopId,
        slotId: task.slotId,
        taskId: task.id,
        arrivedAt: now,
        callTime: task.callTime,
        actor: user,
      });
      if (credit.error) {
        this.logger.error(`到岗记分失败 task=${task.id}：${credit.error}`);
      }
    }
    if (!idempotent && event === 'RELEASED' && task.status === 'CHECKED_IN') {
      await this.db.execute(
        `UPDATE task SET status = 'DONE', release_at = COALESCE(release_at, ?)
          WHERE id = ? AND status = 'CHECKED_IN'`,
        [now, task.id],
      );
      taskStatus = 'DONE';
    }

    if (!idempotent) {
      await this.audit.write({
        shopId: task.shopId,
        actor: user,
        action: 'STAFF_TASK_EVENT',
        objectType: 'task_time_log',
        objectId: recordId,
        after: { taskId: task.id, staffId: context.staffId, event, occurredAt: now, taskStatus },
      });
    }

    return {
      taskId: String(task.id),
      recordId: String(recordId),
      event,
      eventLabel: TASK_EVENT_LABEL[event],
      occurredAt: toIso(now),
      taskStatus,
      idempotent,
    };
  }

  private normalizeDate(value?: string): string | null {
    return /^\d{4}-\d{2}-\d{2}$/.test((value ?? '').trim()) ? String(value).trim() : null;
  }

  private async loadTask(taskId: number, staffId: number): Promise<TaskRow> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT ${SCHEDULE_SELECT} ${SCHEDULE_FROM} WHERE k.id = ?`,
      [taskId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '任务不存在' });
    }
    const task = this.toTaskRow(row);
    if (task.staffId !== staffId) {
      throw new ForbiddenException({ code: 40300, message: '只能查看自己的场次' });
    }
    return task;
  }

  private async loadLogs(taskIds: number[]) {
    const map = new Map<number, Array<{ id: number; event: string; occurredAt: string; actorType: string; note: string | null }>>();
    if (!taskIds.length) {
      return map;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT id, task_id AS taskId, event, occurred_at AS occurredAt, actor_type AS actorType, note
         FROM task_time_log
        WHERE task_id IN (${taskIds.map(() => '?').join(',')})
        ORDER BY occurred_at, id`,
      taskIds,
    );
    for (const row of rows) {
      const taskId = Number(row.taskId);
      const list = map.get(taskId) ?? [];
      list.push({
        id: Number(row.id),
        event: String(row.event),
        occurredAt: toIso(row.occurredAt as string) ?? '',
        actorType: String(row.actorType),
        note: row.note === null ? null : String(row.note),
      });
      map.set(taskId, list);
    }
    return map;
  }

  private toTaskRow(row: Record<string, unknown>): TaskRow {
    return {
      id: Number(row.id),
      shopId: Number(row.shopId),
      shopName: String(row.shopName ?? ''),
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
      standbyRate: Number(row.standbyRate ?? 0),
      themeName: String(row.themeName ?? ''),
      roomName: String(row.roomName ?? ''),
      note: row.note === null ? null : String(row.note),
      slotStartAt: parseLocal(row.slotStartAt as string),
      slotEndAt: parseLocal(row.slotEndAt as string),
    };
  }

  private toScheduleItem(
    task: TaskRow,
    logs: Array<{ event: string; occurredAt: string }>,
  ) {
    const call = resolveCallTime({
      startAt: task.slotStartAt,
      endAt: task.slotEndAt,
      callTime: task.callTime,
      makeupMin: task.makeupMin,
      releaseAt: task.releaseAt,
    });
    const events = logs.map((log) => log.event as TaskTimeEvent);
    const minutes = standbyMinutes(logs, nowLocal());
    const waitReference = waitReferenceFee(task.standbyRate, minutes);
    const fee = settlementOf({
      feeBase: task.feeBase ?? task.feeAmount,
      feeMakeup: task.feeMakeup,
      feeTransport: task.feeTransport,
      feeWait: waitReference,
    });
    const status = toStaffTaskStatus(task.status);
    return {
      taskId: String(task.id),
      date: dateOnly(task.slotStartAt),
      shopId: String(task.shopId),
      shopName: task.shopName,
      themeName: task.themeName,
      roomName: task.roomName,
      roleType: task.roleType,
      roleLabel: ROLE_TYPE_LABEL[task.roleType] ?? task.roleType,
      characterName: task.characterName,
      costumeNote: task.costumeNote,
      note: task.note,
      status,
      statusLabel: TASK_STATUS_LABEL[status] ?? status,
      callTime: toIso(call.callTime),
      makeupMin: call.makeupMin,
      makeupEndAt: toIso(call.makeupEndAt),
      showAt: toIso(call.showAt),
      releaseAt: toIso(call.releaseAt),
      defaultCallTime: call.defaulted,
      standbyMinutes: minutes,
      standbyOngoing: this.isStandbyOngoing(events),
      standbySince: this.standbySince(logs),
      fee: {
        base: task.feeBase ?? task.feeAmount,
        makeup: task.feeMakeup,
        transport: task.feeTransport,
        wait: task.feeWait,
        waitReference: fee.waitReference,
        waitCounted: false,
        total: fee.total,
        lines: fee.lines,
        consistent: fee.consistent,
      },
    };
  }

  private isStandbyOngoing(events: TaskTimeEvent[]): boolean {
    return events.lastIndexOf('STANDBY_START') > events.lastIndexOf('STANDBY_END');
  }

  private standbySince(logs: Array<{ event: string; occurredAt: string }>): string | null {
    for (let index = logs.length - 1; index >= 0; index -= 1) {
      if (logs[index].event === 'STANDBY_END') {
        return null;
      }
      if (logs[index].event === 'STANDBY_START') {
        return logs[index].occurredAt;
      }
    }
    return null;
  }

  private isDuplicate(error: unknown): boolean {
    return Boolean(
      error &&
        typeof error === 'object' &&
        'code' in error &&
        String((error as { code?: string }).code) === 'ER_DUP_ENTRY',
    );
  }
}
