import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal, parseLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { StaffContextService } from './staff-context.service';
import {
  resolveCallTime,
  SHIFT_APPROVABLE_STATUS,
  SHIFT_REASON_LABEL,
  SHIFT_STATUS_LABEL,
  swapCutoffAt,
} from './staff-p0.util';
import type { CreateShiftRequestDto, DecideShiftDto, RespondShiftDto } from './dto/staff-shift.dto';

interface ShiftTaskRow {
  id: number;
  shopId: number;
  slotId: number;
  staffId: number;
  status: string;
  roleType: string;
  callTime: string;
  slotStartAt: string;
  slotEndAt: string;
}

interface ShiftRow {
  id: number;
  shopId: number;
  taskId: number;
  fromStaffId: number;
  toStaffId: number | null;
  reason: string;
  note: string | null;
  status: string;
  expiresAt: string;
  reviewNote: string | null;
  newTaskId: number | null;
  createdAt: string;
}

/**
 * 员工间换班（NPC-05 / F4）：
 * 发起（本人，call time 前 2h 截止）→ 替班人接受 → 店长审批 → 原子改派。
 * 只在本店人员间流转（Q-NPC-01 门店资产），不进入跨店抢单池。
 */
@Injectable()
export class StaffShiftService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: StaffContextService,
  ) {}

  /** 可换班的场次 + 可指定替班人（同店、技能匹配、该时段无冲突） */
  async candidates(user: AuthUser, taskId?: number) {
    const context = await this.context.resolve(user);
    if (!taskId || !Number.isInteger(taskId)) {
      const tasks = await this.db.query<Record<string, unknown>>(
        `SELECT k.id, k.role_type AS roleType, k.character_name AS characterName,
                k.call_time AS callTime, s.start_at AS startAt, s.end_at AS endAt,
                t.name AS themeName, r.name AS roomName
           FROM task k
           JOIN slot s ON s.id = k.slot_id
           JOIN theme t ON t.id = s.theme_id
           JOIN room r ON r.id = s.room_id
          WHERE k.staff_id = ? AND k.status = 'CONFIRMED'
            AND s.start_at > ?
          ORDER BY s.start_at`,
        [context.staffId, nowLocal()],
      );
      const callTimeOfRow = (row: Record<string, unknown>): string =>
        this.callTimeOf(
          row.callTime ? parseLocal(row.callTime as string) : null,
          parseLocal(row.startAt as string),
        );
      return {
        tasks: tasks
          .filter((row) => swapCutoffAt(callTimeOfRow(row)) > nowLocal())
          .map((row) => ({
            taskId: String(row.id),
            themeName: row.themeName,
            roomName: row.roomName,
            roleType: row.roleType,
            characterName: row.characterName,
            startAt: toIso(row.startAt as string),
            endAt: toIso(row.endAt as string),
            callTime: toIso(callTimeOfRow(row)),
            swapDeadline: toIso(swapCutoffAt(callTimeOfRow(row))),
          })),
        staff: [],
      };
    }

    const task = await this.loadTask(taskId);
    if (task.staffId !== context.staffId) {
      throw new ForbiddenException({ code: 40300, message: '只能为自己的场次发起换班' });
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT s.id, s.name, sk.role_type AS roleType
         FROM staff s
         JOIN staff_skill sk ON sk.staff_id = s.id AND sk.role_type = ?
        WHERE s.status = 'ACTIVE' AND s.id <> ?
          AND (s.home_shop_id = ? OR EXISTS (
                SELECT 1 FROM staff_shop ss WHERE ss.staff_id = s.id AND ss.shop_id = ?))
          AND NOT EXISTS (
                SELECT 1 FROM task k JOIN slot sl ON sl.id = k.slot_id
                 WHERE k.staff_id = s.id
                   AND k.status NOT IN ('DECLINED','REPLACED','DONE')
                   AND sl.start_at < ? AND sl.end_at > ?)
        ORDER BY s.name`,
      [task.roleType, context.staffId, task.shopId, task.shopId, task.slotEndAt, task.slotStartAt],
    );
    const seen = new Set<number>();
    const staff = rows
      .filter((row) => {
        const id = Number(row.id);
        if (seen.has(id)) {
          return false;
        }
        seen.add(id);
        return true;
      })
      .map((row) => ({ staffId: String(row.id), name: row.name, roleType: row.roleType }));

    return {
      tasks: [],
      staff,
      task: {
        taskId: String(task.id),
        roleType: task.roleType,
        callTime: toIso(task.callTime),
        startAt: toIso(task.slotStartAt),
        swapDeadline: toIso(swapCutoffAt(task.callTime)),
      },
    };
  }

  async create(user: AuthUser, taskId: number, dto: CreateShiftRequestDto) {
    const context = await this.context.resolve(user);
    await this.expireOverdue();
    const task = await this.loadTask(taskId);
    if (task.staffId !== context.staffId) {
      throw new ForbiddenException({ code: 40300, message: '只能为自己的场次发起换班' });
    }
    if (task.status !== 'CONFIRMED') {
      throw new UnprocessableEntityException({ code: 42200, message: '仅已接单的场次可以换班' });
    }
    if (nowLocal() >= swapCutoffAt(task.callTime)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '已过换班截止时间（开场前 2 小时），请联系店长改派',
      });
    }
    const active = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM staff_shift_request
        WHERE task_id = ? AND status IN ('PENDING','TARGET_ACCEPTED') LIMIT 1`,
      [task.id],
    );
    if (active) {
      throw new ConflictException({ code: 40900, message: '该场次已有进行中的换班申请' });
    }

    let toStaffId: number | null = null;
    if (dto.toStaffId !== undefined) {
      toStaffId = Number(dto.toStaffId);
      if (!Number.isInteger(toStaffId) || toStaffId === context.staffId) {
        throw new UnprocessableEntityException({ code: 42200, message: '请选择其他员工作为替班人' });
      }
      await this.assertAssignable(task, toStaffId);
    }

    const inserted = await this.db.execute(
      `INSERT INTO staff_shift_request
         (shop_id, task_id, from_staff_id, to_staff_id, reason, note, status, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
      [
        task.shopId,
        task.id,
        context.staffId,
        toStaffId,
        dto.reason,
        dto.note?.slice(0, 200) ?? null,
        swapCutoffAt(task.callTime),
      ],
    );

    await this.audit.write({
      shopId: task.shopId,
      actor: user,
      action: 'STAFF_SHIFT_CREATE',
      objectType: 'staff_shift_request',
      objectId: inserted.insertId,
      after: { taskId: task.id, fromStaffId: context.staffId, toStaffId, reason: dto.reason },
    });

    return {
      requestId: String(inserted.insertId),
      status: 'PENDING',
      statusLabel: SHIFT_STATUS_LABEL.PENDING,
      reasonLabel: SHIFT_REASON_LABEL[dto.reason] ?? dto.reason,
      toStaffId: toStaffId === null ? null : String(toStaffId),
      expiresAt: toIso(swapCutoffAt(task.callTime)),
    };
  }

  async listMine(user: AuthUser) {
    const context = await this.context.resolve(user);
    await this.expireOverdue();
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT r.*, t.name AS themeName, r2.name AS roomName, s.start_at AS startAt, s.end_at AS endAt,
              k.call_time AS callTime, k.role_type AS roleType,
              f.name AS fromName, t2.name AS toName
         FROM staff_shift_request r
         JOIN task k ON k.id = r.task_id
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r2 ON r2.id = s.room_id
         JOIN staff f ON f.id = r.from_staff_id
         LEFT JOIN staff t2 ON t2.id = r.to_staff_id
        WHERE r.from_staff_id = ? OR r.to_staff_id = ?
        ORDER BY r.created_at DESC
        LIMIT 50`,
      [context.staffId, context.staffId],
    );
    return {
      items: rows.map((row) => this.toItem(row, context.staffId)),
    };
  }

  /** 替班人接受/拒绝（仅被指派的本人） */
  async respond(user: AuthUser, requestId: number, dto: RespondShiftDto) {
    const context = await this.context.resolve(user);
    const request = await this.loadRequest(requestId);
    if (request.toStaffId !== context.staffId) {
      throw new ForbiddenException({ code: 40300, message: '只有被邀请的替班人可以回应' });
    }
    if (request.status !== 'PENDING') {
      throw new ConflictException({ code: 40900, message: '该换班申请已处理，请刷新' });
    }
    if (nowLocal() > request.expiresAt) {
      await this.expireOverdue();
      throw new UnprocessableEntityException({ code: 42200, message: '该换班申请已过期' });
    }
    const nextStatus = dto.action === 'ACCEPT' ? 'TARGET_ACCEPTED' : 'EXPIRED';
    const updated = await this.db.execute(
      `UPDATE staff_shift_request
          SET status = ?, target_responded_at = ?, review_note = ?
        WHERE id = ? AND status = 'PENDING'`,
      [
        nextStatus,
        nowLocal(),
        dto.action === 'DECLINE' ? '替班人已拒绝' : null,
        request.id,
      ],
    );
    if (updated.affectedRows === 0) {
      throw new ConflictException({ code: 40900, message: '该换班申请已处理，请刷新' });
    }
    await this.audit.write({
      shopId: request.shopId,
      actor: user,
      action: dto.action === 'ACCEPT' ? 'STAFF_SHIFT_ACCEPT' : 'STAFF_SHIFT_DECLINE',
      objectType: 'staff_shift_request',
      objectId: request.id,
      after: { status: nextStatus, toStaffId: context.staffId },
    });
    return {
      requestId: String(request.id),
      status: nextStatus,
      statusLabel: SHIFT_STATUS_LABEL[nextStatus],
    };
  }

  async cancel(user: AuthUser, requestId: number) {
    const context = await this.context.resolve(user);
    const request = await this.loadRequest(requestId);
    if (request.fromStaffId !== context.staffId) {
      throw new ForbiddenException({ code: 40300, message: '只能撤销自己发起的换班' });
    }
    if (!SHIFT_APPROVABLE_STATUS.includes(request.status as (typeof SHIFT_APPROVABLE_STATUS)[number])) {
      throw new UnprocessableEntityException({ code: 42200, message: '该换班申请已结束，不能撤销' });
    }
    const updated = await this.db.execute(
      `UPDATE staff_shift_request SET status = 'CANCELLED'
        WHERE id = ? AND status IN ('PENDING','TARGET_ACCEPTED')`,
      [request.id],
    );
    if (updated.affectedRows === 0) {
      throw new ConflictException({ code: 40900, message: '该换班申请已处理，请刷新' });
    }
    await this.audit.write({
      shopId: request.shopId,
      actor: user,
      action: 'STAFF_SHIFT_CANCEL',
      objectType: 'staff_shift_request',
      objectId: request.id,
      after: { status: 'CANCELLED' },
    });
    return { requestId: String(request.id), status: 'CANCELLED' };
  }

  /** 店长审批待办（本店） */
  async inbox(user: AuthUser) {
    const manager = await this.context.resolveManager(user);
    await this.expireOverdue();
    if (!manager.shopIds.length) {
      return { items: [] };
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT r.*, t.name AS themeName, r2.name AS roomName, s.start_at AS startAt, s.end_at AS endAt,
              k.call_time AS callTime, k.role_type AS roleType,
              f.name AS fromName, t2.name AS toName, f.phone AS fromPhone
         FROM staff_shift_request r
         JOIN task k ON k.id = r.task_id
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r2 ON r2.id = s.room_id
         JOIN staff f ON f.id = r.from_staff_id
         LEFT JOIN staff t2 ON t2.id = r.to_staff_id
        WHERE r.shop_id IN (${manager.shopIds.map(() => '?').join(',')})
          AND r.status IN ('PENDING','TARGET_ACCEPTED')
        ORDER BY s.start_at, r.id`,
      manager.shopIds,
    );
    return { items: rows.map((row) => this.toItem(row, manager.staffId)) };
  }

  /** 审批通过：原任务 REPLACED，替班人获得同场同角色新任务（原子） */
  async approve(user: AuthUser, requestId: number, dto: DecideShiftDto) {
    const manager = await this.context.resolveManager(user);
    const request = await this.loadRequest(requestId);
    if (!manager.shopIds.includes(request.shopId)) {
      throw new ForbiddenException({ code: 40300, message: '只能审批本店的换班申请' });
    }
    if (!SHIFT_APPROVABLE_STATUS.includes(request.status as (typeof SHIFT_APPROVABLE_STATUS)[number])) {
      throw new ConflictException({ code: 40900, message: '该换班申请已处理，请刷新' });
    }
    const toStaffId = dto.toStaffId ? Number(dto.toStaffId) : request.toStaffId;
    if (!toStaffId) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该申请还没有替班人，请先指定替班人再通过',
      });
    }

    const newTaskId = await this.db.transaction(async (runner) => {
      const locked = (await runner.query(
        `SELECT id, shop_id AS shopId, slot_id AS slotId, staff_id AS staffId, status
           FROM task WHERE id = ? FOR UPDATE`,
        [request.taskId],
      )) as Array<Record<string, unknown>>;
      if (!locked.length) {
        throw new NotFoundException({ code: 40400, message: '任务不存在' });
      }
      const task = locked[0];
      if (String(task.status) !== 'CONFIRMED' || Number(task.staffId) !== request.fromStaffId) {
        throw new ConflictException({ code: 40900, message: '任务状态已变化，请刷新后重试' });
      }

      const slot = (await runner.query(
        `SELECT start_at AS startAt, end_at AS endAt FROM slot WHERE id = ?`,
        [Number(task.slotId)],
      )) as Array<{ startAt: string; endAt: string }>;
      if (!slot.length) {
        throw new NotFoundException({ code: 40400, message: '场次不存在' });
      }

      const member = (await runner.query(
        `SELECT s.id FROM staff s
          WHERE s.id = ? AND s.status = 'ACTIVE'
            AND (s.home_shop_id = ? OR EXISTS (
                  SELECT 1 FROM staff_shop ss WHERE ss.staff_id = s.id AND ss.shop_id = ?))
          LIMIT 1`,
        [toStaffId, request.shopId, request.shopId],
      )) as Array<{ id: number }>;
      if (!member.length) {
        throw new UnprocessableEntityException({ code: 42200, message: '替班人不是本店在职人员' });
      }

      const busy = (await runner.query(
        `SELECT k.id FROM task k JOIN slot s ON s.id = k.slot_id
          WHERE k.staff_id = ? AND k.status NOT IN ('DECLINED','REPLACED','DONE')
            AND s.start_at < ? AND s.end_at > ?
          LIMIT 1`,
        [toStaffId, parseLocal(slot[0].endAt as string), parseLocal(slot[0].startAt as string)],
      )) as Array<{ id: number }>;
      if (busy.length) {
        throw new ConflictException({ code: 40900, message: '替班人该时段已有任务，无法换班' });
      }

      const archived = await runner.query(
        `UPDATE task SET status = 'REPLACED', conflict_hold = 'NONE',
                decline_reason = ?
          WHERE id = ? AND status = 'CONFIRMED'`,
        [`换班：由 ${request.fromStaffId} 转给 ${toStaffId}`, request.taskId],
      );
      if (Number((archived as { affectedRows?: number }).affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '任务状态已变化，请刷新后重试' });
      }

      const inserted = (await runner.query(
        `INSERT INTO task
           (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
            status, assigned_by, assigned_at, confirm_at, substitute_for_task_id, note,
            call_time, makeup_min, release_at, costume_note,
            fee_base, fee_makeup, fee_wait, fee_transport)
         SELECT shop_id, slot_id, ?, role_type, character_name, difficulty, fee_type, fee_amount,
                'CONFIRMED', ?, ?, ?, id, '换班审批通过',
                call_time, makeup_min, release_at, costume_note,
                fee_base, fee_makeup, fee_wait, fee_transport
           FROM task WHERE id = ?`,
        [toStaffId, manager.userAccountId, nowLocal(), nowLocal(), request.taskId],
      )) as { insertId: number };

      const updated = await runner.query(
        `UPDATE staff_shift_request
            SET status = 'APPROVED', to_staff_id = ?, approver_id = ?, approved_at = ?,
                review_note = ?, new_task_id = ?
          WHERE id = ? AND status IN ('PENDING','TARGET_ACCEPTED')`,
        [
          toStaffId,
          manager.userAccountId,
          nowLocal(),
          dto.note?.slice(0, 200) ?? null,
          Number(inserted.insertId),
          request.id,
        ],
      );
      if (Number((updated as { affectedRows?: number }).affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '该换班申请已处理，请刷新' });
      }
      return Number(inserted.insertId);
    });

    await this.audit.write({
      shopId: request.shopId,
      actor: user,
      action: 'STAFF_SHIFT_APPROVE',
      objectType: 'staff_shift_request',
      objectId: request.id,
      after: {
        status: 'APPROVED',
        taskId: request.taskId,
        fromStaffId: request.fromStaffId,
        toStaffId,
        newTaskId,
      },
    });

    return {
      requestId: String(request.id),
      status: 'APPROVED',
      statusLabel: SHIFT_STATUS_LABEL.APPROVED,
      newTaskId: String(newTaskId),
      toStaffId: String(toStaffId),
    };
  }

  async reject(user: AuthUser, requestId: number, dto: DecideShiftDto) {
    const manager = await this.context.resolveManager(user);
    const request = await this.loadRequest(requestId);
    if (!manager.shopIds.includes(request.shopId)) {
      throw new ForbiddenException({ code: 40300, message: '只能审批本店的换班申请' });
    }
    const reason = (dto.note ?? '').trim();
    if (reason.length < 5) {
      throw new UnprocessableEntityException({ code: 42200, message: '驳回理由至少 5 个字' });
    }
    const updated = await this.db.execute(
      `UPDATE staff_shift_request
          SET status = 'REJECTED', approver_id = ?, approved_at = ?, review_note = ?
        WHERE id = ? AND status IN ('PENDING','TARGET_ACCEPTED')`,
      [manager.userAccountId, nowLocal(), reason.slice(0, 200), request.id],
    );
    if (updated.affectedRows === 0) {
      throw new ConflictException({ code: 40900, message: '该换班申请已处理，请刷新' });
    }
    await this.audit.write({
      shopId: request.shopId,
      actor: user,
      action: 'STAFF_SHIFT_REJECT',
      objectType: 'staff_shift_request',
      objectId: request.id,
      reason,
      after: { status: 'REJECTED' },
    });
    return { requestId: String(request.id), status: 'REJECTED' };
  }

  /** 过截止即过期（惰性调用，天然幂等） */
  async expireOverdue(now = nowLocal()): Promise<number> {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId FROM staff_shift_request
        WHERE status IN ('PENDING','TARGET_ACCEPTED') AND expires_at <= ?`,
      [now],
    );
    let expired = 0;
    for (const row of rows) {
      const updated = await this.db.execute(
        `UPDATE staff_shift_request SET status = 'EXPIRED', review_note = '已过换班截止时间'
          WHERE id = ? AND status IN ('PENDING','TARGET_ACCEPTED')`,
        [row.id],
      );
      if (updated.affectedRows === 0) {
        continue;
      }
      expired += 1;
      await this.audit.write({
        shopId: Number(row.shopId),
        actor: null,
        appSource: 'SYSTEM',
        action: 'STAFF_SHIFT_EXPIRED',
        objectType: 'staff_shift_request',
        objectId: Number(row.id),
        reason: '换班截止自动过期',
        after: { status: 'EXPIRED' },
      });
    }
    return expired;
  }

  private callTimeOf(callTime: string | null, startAt: string): string {
    return resolveCallTime({ startAt, endAt: startAt, callTime }).callTime;
  }

  private async assertAssignable(task: ShiftTaskRow, toStaffId: number): Promise<void> {
    const member = await this.db.queryOne<{ id: number }>(
      `SELECT s.id FROM staff s
        WHERE s.id = ? AND s.status = 'ACTIVE'
          AND (s.home_shop_id = ? OR EXISTS (
                SELECT 1 FROM staff_shop ss WHERE ss.staff_id = s.id AND ss.shop_id = ?))
        LIMIT 1`,
      [toStaffId, task.shopId, task.shopId],
    );
    if (!member) {
      throw new UnprocessableEntityException({ code: 42200, message: '替班人不是本店在职人员' });
    }
    const skill = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM staff_skill WHERE staff_id = ? AND role_type = ?`,
      [toStaffId, task.roleType],
    );
    if (Number(skill?.total ?? 0) === 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '替班人未登记该角色技能' });
    }
    const busy = await this.db.queryOne<{ id: number }>(
      `SELECT k.id FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE k.staff_id = ? AND k.status NOT IN ('DECLINED','REPLACED','DONE')
          AND s.start_at < ? AND s.end_at > ? LIMIT 1`,
      [toStaffId, task.slotEndAt, task.slotStartAt],
    );
    if (busy) {
      throw new ConflictException({ code: 40900, message: '替班人该时段已有任务' });
    }
  }

  private async loadTask(taskId: number): Promise<ShiftTaskRow> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT k.id, k.shop_id AS shopId, k.slot_id AS slotId, k.staff_id AS staffId,
              k.status, k.role_type AS roleType, k.call_time AS callTime,
              s.start_at AS slotStartAt, s.end_at AS slotEndAt
         FROM task k JOIN slot s ON s.id = k.slot_id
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
      callTime: this.callTimeOf(
        row.callTime ? parseLocal(row.callTime as string) : null,
        parseLocal(row.slotStartAt as string),
      ),
      slotStartAt: parseLocal(row.slotStartAt as string),
      slotEndAt: parseLocal(row.slotEndAt as string),
    };
  }

  private async loadRequest(requestId: number): Promise<ShiftRow> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId, task_id AS taskId, from_staff_id AS fromStaffId,
              to_staff_id AS toStaffId, reason, note, status, expires_at AS expiresAt,
              review_note AS reviewNote, new_task_id AS newTaskId, created_at AS createdAt
         FROM staff_shift_request WHERE id = ?`,
      [requestId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '换班申请不存在' });
    }
    return {
      id: Number(row.id),
      shopId: Number(row.shopId),
      taskId: Number(row.taskId),
      fromStaffId: Number(row.fromStaffId),
      toStaffId: row.toStaffId === null ? null : Number(row.toStaffId),
      reason: String(row.reason),
      note: row.note === null ? null : String(row.note),
      status: String(row.status),
      expiresAt: parseLocal(row.expiresAt as string),
      reviewNote: row.reviewNote === null ? null : String(row.reviewNote),
      newTaskId: row.newTaskId === null ? null : Number(row.newTaskId),
      createdAt: String(row.createdAt),
    };
  }

  private toItem(row: Record<string, unknown>, viewerStaffId: number | null) {
    const fromStaffId = Number(row.from_staff_id ?? row.fromStaffId);
    const toStaffId =
      row.to_staff_id === null || row.to_staff_id === undefined
        ? row.toStaffId === null || row.toStaffId === undefined
          ? null
          : Number(row.toStaffId)
        : Number(row.to_staff_id);
    const status = String(row.status);
    const direction = viewerStaffId !== null && toStaffId === viewerStaffId ? 'INCOMING' : 'OUTGOING';
    return {
      id: String(row.id),
      taskId: String(row.task_id ?? row.taskId),
      themeName: row.themeName ?? '',
      roomName: row.roomName ?? '',
      roleType: row.roleType ?? '',
      startAt: toIso(row.startAt as string),
      endAt: toIso(row.endAt as string),
      callTime: toIso(row.callTime as string | null),
      fromStaffId: String(fromStaffId),
      fromName: row.fromName ?? '',
      toStaffId: toStaffId === null ? null : String(toStaffId),
      toName: row.toName ?? null,
      reason: row.reason,
      reasonLabel: SHIFT_REASON_LABEL[String(row.reason)] ?? String(row.reason),
      note: row.note ?? null,
      status,
      statusLabel: SHIFT_STATUS_LABEL[status] ?? status,
      direction,
      reviewNote: row.review_note ?? row.reviewNote ?? null,
      expiresAt: toIso((row.expires_at ?? row.expiresAt) as string),
      newTaskId: row.new_task_id ?? row.newTaskId ?? null,
      createdAt: toIso((row.created_at ?? row.createdAt) as string),
    };
  }
}
