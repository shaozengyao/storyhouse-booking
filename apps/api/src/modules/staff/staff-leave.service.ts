import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { addDays, diffMinutes, nowLocal, parseLocal, toIso, todayLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { StaffContextService } from './staff-context.service';
import { isManagerRole, toStaffTaskStatus } from './staff.types';
import type { CreateLeaveDto } from './dto/staff-leave.dto';

const LEAVE_TASK_STATUS_LABEL: Record<string, string> = {
  OPEN: '待接单',
  ACCEPTED: '已接单',
  CHECKED_IN: '进行中',
  DONE: '已完成',
  PENDING_REASSIGN: '待改派',
  ABSENT: '缺岗',
  CANCELLED: '已取消',
};

interface LeaveRow {
  id: number;
  shopId: number;
  staffId: number;
  startAt: string;
  endAt: string;
  reasonType: string;
  reason: string | null;
  status: string;
  reviewedBy: number | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  conflictTaskIds: number[] | null;
  attachmentUrl: string | null;
  platformTicketNo: string | null;
  createdAt: string;
}

const MAX_LEAVE_DAYS = 7;

@Injectable()
export class StaffLeaveService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: StaffContextService,
  ) {}

  async create(user: AuthUser, dto: CreateLeaveDto) {
    const context = await this.context.resolve(user);
    const startAt = parseLocal(dto.startAt);
    const endAt = parseLocal(dto.endAt);
    if (endAt <= startAt) {
      throw new UnprocessableEntityException({ code: 42200, message: '请假结束时间必须晚于开始时间' });
    }
    if (diffMinutes(startAt, endAt) > MAX_LEAVE_DAYS * 24 * 60) {
      throw new UnprocessableEntityException({ code: 42200, message: '单次请假不能超过 7 天' });
    }
    if (endAt < nowLocal()) {
      throw new UnprocessableEntityException({ code: 42200, message: '不能为已过去的时段提交请假' });
    }

    const duplicated = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM staff_leave
        WHERE staff_id = ? AND status IN ('PENDING','APPROVED')
          AND start_at < ? AND end_at > ? LIMIT 1`,
      [context.staffId, endAt, startAt],
    );
    if (duplicated) {
      throw new ConflictException({ code: 40900, message: '该时段已有请假申请，请勿重复提交' });
    }

    const conflicts = await this.findConflicts(context.staffId, startAt, endAt);
    if (conflicts.length && !dto.conflictAck) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该时段有已确认任务，请确认由店长改派后再提交',
        data: { conflicts },
      });
    }

    const inserted = await this.db.execute(
      `INSERT INTO staff_leave
         (shop_id, staff_id, start_at, end_at, reason_type, reason, status, attachment_url, conflict_task_ids)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
      [
        context.shopId,
        context.staffId,
        startAt,
        endAt,
        dto.type,
        dto.reason,
        dto.photo ?? null,
        conflicts.length ? JSON.stringify(conflicts.map((item) => item.taskId)) : null,
      ],
    );

    await this.audit.write({
      shopId: context.shopId,
      actor: user,
      action: 'STAFF_LEAVE_SUBMIT',
      objectType: 'staff_leave',
      objectId: inserted.insertId,
      after: { startAt, endAt, type: dto.type, conflicts: conflicts.map((item) => item.taskId) },
    });

    // 唯一店长本人请假：店内没有第二个可审批的店长 → 生成平台确认工单（AC-27）
    const platformTicketNo = await this.ensurePlatformTicket(context, inserted.insertId, startAt, endAt);

    return {
      leaveId: String(inserted.insertId),
      status: 'PENDING',
      conflicts,
      platformTicketNo,
    };
  }

  /**
   * 唯一店长本人请假：本人不能审批本人，必须有平台出口。
   * 生成 ops_ticket(LEAVE_PLATFORM_CONFIRM, PENDING_CONFIRM) 并回写 staff_leave.platform_ticket_no。
   */
  private async ensurePlatformTicket(
    context: { staffId: number; shopId: number; userId: string | null; role: string; name: string },
    leaveId: number,
    startAt: string,
    endAt: string,
  ): Promise<string | null> {
    if (!isManagerRole(context.role)) {
      return null;
    }
    const accountId = context.userId && /^\d+$/.test(context.userId) ? Number(context.userId) : null;
    const others = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM shop_member
        WHERE shop_id = ? AND status = 'ACTIVE'
          AND role_code IN ('SHOP_MANAGER','SHOP_OWNER')
          AND (? IS NULL OR user_id <> ?)`,
      [context.shopId, accountId, accountId],
    );
    if (Number(others?.total ?? 0) > 0) {
      return null;
    }

    const ticketNo = await this.generateTicketNo();
    const inserted = await this.db.execute(
      `INSERT INTO ops_ticket
         (ticket_no, type, shop_id, subject, description, priority, status, source)
       VALUES (?, 'LEAVE_PLATFORM_CONFIRM', ?, ?, ?, 'P1', 'PENDING_CONFIRM', 'SHOP')`,
      [
        ticketNo,
        context.shopId,
        `唯一店长请假待平台确认 · ${context.name}`.slice(0, 100),
        `员工档案 ${context.staffId} 提交请假 ${startAt} ~ ${endAt}；店内无其他店长可审批，需平台确认。`.slice(
          0,
          1000,
        ),
      ],
    );
    await this.db.execute(`UPDATE staff_leave SET platform_ticket_no = ? WHERE id = ?`, [
      ticketNo,
      leaveId,
    ]);
    await this.db.execute(
      `INSERT INTO ops_ticket_action
         (ticket_id, action, operator_type, operator_id, content, after_status)
       VALUES (?, 'NOTE', 'SYSTEM', NULL, '员工提交请假，系统自动生成平台确认工单', 'PENDING_CONFIRM')`,
      [inserted.insertId],
    );
    await this.audit.write({
      shopId: context.shopId,
      actor: null,
      appSource: 'SYSTEM',
      action: 'STAFF_LEAVE_PLATFORM_TICKET',
      objectType: 'staff_leave',
      objectId: leaveId,
      after: { platformTicketNo: ticketNo, ticketId: inserted.insertId, status: 'PENDING_CONFIRM' },
    });
    return ticketNo;
  }

  private async generateTicketNo(): Promise<string> {
    const stamp = nowLocal().replace(/[-: ]/g, '').slice(0, 14);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const suffix = String(Math.floor(Math.random() * 900) + 100);
      const ticketNo = `OPS-${stamp}-${suffix}`;
      const exists = await this.db.queryOne<{ id: number }>(
        `SELECT id FROM ops_ticket WHERE ticket_no = ? LIMIT 1`,
        [ticketNo],
      );
      if (!exists) {
        return ticketNo;
      }
    }
    return `OPS-${stamp}-${String(Date.now() % 1000).padStart(3, '0')}`;
  }

  async list(user: AuthUser, month?: string) {
    const context = await this.context.resolve(user);
    const period = /^\d{4}-\d{2}$/.test(month ?? '') ? String(month) : todayLocal().slice(0, 7);
    const start = `${period}-01`;
    const [year, monthNo] = period.split('-').map(Number);
    const end =
      monthNo === 12
        ? `${year + 1}-01-01`
        : `${year}-${String(monthNo + 1).padStart(2, '0')}-01`;

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT l.id, l.shop_id AS shopId, l.start_at AS startAt, l.end_at AS endAt,
              l.reason_type AS reasonType, l.reason, l.status, l.reviewed_at AS reviewedAt,
              l.review_note AS reviewNote, l.conflict_task_ids AS conflictTaskIds,
              l.attachment_url AS attachmentUrl, l.platform_ticket_no AS platformTicketNo,
              l.created_at AS createdAt,
              s.name AS approverName
         FROM staff_leave l
         LEFT JOIN staff s ON s.id = l.reviewed_by
        WHERE l.staff_id = ? AND l.start_at >= ? AND l.start_at < ?
        ORDER BY l.start_at DESC`,
      [context.staffId, `${start} 00:00:00`, `${end} 00:00:00`],
    );

    // 请假与任务联动：把该时段仍挂在本人名下的任务一并返回，员工端可直接看到影响面
    const tasks = rows.length
      ? await this.db.query<Record<string, unknown>>(
          `SELECT k.id, k.status, k.role_type AS roleType, k.character_name AS characterName,
                  s.start_at AS startAt, s.end_at AS endAt, t.name AS themeName
             FROM task k
             JOIN slot s ON s.id = k.slot_id
             JOIN theme t ON t.id = s.theme_id
            WHERE k.staff_id = ? AND k.status NOT IN ('DECLINED','REPLACED')
              AND s.start_at >= ? AND s.start_at < ?
            ORDER BY s.start_at`,
          [context.staffId, `${start} 00:00:00`, `${end} 00:00:00`],
        )
      : [];

    return {
      month: period,
      items: rows.map((row) => {
        const leaveStart = parseLocal(row.startAt as string);
        const leaveEnd = parseLocal(row.endAt as string);
        return {
          ...this.toItem(row),
          affectedTasks: tasks
            .filter(
              (task) =>
                parseLocal(task.startAt as string) < leaveEnd &&
                parseLocal(task.endAt as string) > leaveStart,
            )
            .map((task) => ({
              taskId: String(task.id),
              themeName: task.themeName,
              roleType: task.roleType,
              characterName: task.characterName,
              startAt: toIso(task.startAt as string),
              endAt: toIso(task.endAt as string),
              status: toStaffTaskStatus(String(task.status)),
              statusLabel: LEAVE_TASK_STATUS_LABEL[toStaffTaskStatus(String(task.status))] ?? '已安排',
            })),
        };
      }),
    };
  }

  async cancel(user: AuthUser, leaveId: number, reason?: string) {
    const context = await this.context.resolve(user);
    const leave = await this.loadLeave(leaveId);
    if (leave.staffId !== context.staffId) {
      throw new ForbiddenException({ code: 40300, message: '只能撤销本人的请假申请' });
    }
    if (leave.status !== 'PENDING') {
      throw new UnprocessableEntityException({ code: 42200, message: '仅待审批的请假可以撤销' });
    }
    const updated = await this.db.execute(
      `UPDATE staff_leave SET status = 'CANCELLED', cancelled_by = ?, cancelled_at = ?, review_note = ?
        WHERE id = ? AND status = 'PENDING'`,
      [context.staffId, nowLocal(), reason?.slice(0, 200) ?? null, leave.id],
    );
    if (updated.affectedRows === 0) {
      throw new ConflictException({ code: 40900, message: '请假状态已变化，请刷新' });
    }
    await this.audit.write({
      shopId: leave.shopId,
      actor: user,
      action: 'STAFF_LEAVE_CANCEL',
      objectType: 'staff_leave',
      objectId: leave.id,
      reason: reason ?? null,
      after: { status: 'CANCELLED' },
    });
    return { leaveId: String(leave.id), status: 'CANCELLED' };
  }

  async pending(user: AuthUser, type?: string) {
    const manager = await this.context.resolveManager(user);
    const shopFilter = manager.shopIds;
    if (!shopFilter.length) {
      return { leaves: [], appeals: [] };
    }
    const placeholders = shopFilter.map(() => '?').join(',');

    const leaves =
      type === 'appeal'
        ? []
        : (
            await this.db.query<Record<string, unknown>>(
              `SELECT l.id, l.shop_id AS shopId, l.staff_id AS staffId, st.name AS staffName,
                      st.phone, l.start_at AS startAt, l.end_at AS endAt,
                      l.reason_type AS reasonType, l.reason, l.attachment_url AS attachmentUrl,
                      l.conflict_task_ids AS conflictTaskIds, l.platform_ticket_no AS platformTicketNo,
                      l.created_at AS createdAt
                 FROM staff_leave l JOIN staff st ON st.id = l.staff_id
                WHERE l.shop_id IN (${placeholders}) AND l.status = 'PENDING'
                ORDER BY l.start_at`,
              shopFilter,
            )
          ).map((row) => ({
            id: String(row.id),
            staffId: String(row.staffId),
            staffName: row.staffName,
            phoneMasked: row.phone ? `${String(row.phone).slice(0, 3)}****${String(row.phone).slice(-4)}` : null,
            startAt: toIso(row.startAt as string),
            endAt: toIso(row.endAt as string),
            type: row.reasonType,
            reason: row.reason,
            attachmentUrl: row.attachmentUrl,
            conflictCount: this.parseJsonIds(row.conflictTaskIds).length,
            platformTicketNo: row.platformTicketNo ?? null,
            createdAt: toIso(row.createdAt as string),
          }));

    const appeals =
      type === 'leave'
        ? []
        : (
            await this.db.query<Record<string, unknown>>(
              `SELECT r.id, r.staff_id AS staffId, st.name AS staffName, st.phone,
                      r.biz_date AS bizDate, r.attendance_type AS attendanceType,
                      r.target_at AS targetAt, r.reason, r.evidence_url AS evidenceUrl,
                      r.created_at AS createdAt
                 FROM staff_makeup_request r JOIN staff st ON st.id = r.staff_id
                WHERE r.shop_id IN (${placeholders}) AND r.status = 'PENDING'
                ORDER BY r.biz_date, r.created_at`,
              shopFilter,
            )
          ).map((row) => ({
            id: String(row.id),
            staffId: String(row.staffId),
            staffName: row.staffName,
            phoneMasked: row.phone ? `${String(row.phone).slice(0, 3)}****${String(row.phone).slice(-4)}` : null,
            date: row.bizDate,
            type: row.attendanceType,
            targetAt: toIso(row.targetAt as string),
            reason: row.reason,
            evidenceUrl: row.evidenceUrl,
            createdAt: toIso(row.createdAt as string),
          }));

    return { leaves, appeals };
  }

  async approve(user: AuthUser, leaveId: number, note?: string) {
    const manager = await this.context.resolveManager(user);
    const leave = await this.loadLeave(leaveId);
    this.assertShop(manager.shopIds, leave.shopId);
    if (manager.staffId !== null && leave.staffId === manager.staffId) {
      throw new ForbiddenException({ code: 40300, message: '不能审批本人的请假，请由其他店长处理' });
    }

    // 请假与任务联动：进行中的场次不能靠审批直接抽走，避免现场无人
    const inProgress = await this.db.queryOne<{ id: number }>(
      `SELECT k.id FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE k.staff_id = ? AND k.status = 'CHECKED_IN'
          AND s.start_at < ? AND s.end_at > ? LIMIT 1`,
      [leave.staffId, leave.endAt, leave.startAt],
    );
    if (inProgress) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该员工有正在进行的场次，请等场次收工后再审批请假',
      });
    }

    const affected = await this.db.transaction(async (runner) => {
      const taskRows = (await runner.query(
        `SELECT k.id FROM task k JOIN slot s ON s.id = k.slot_id
          WHERE k.staff_id = ? AND k.status IN ('PENDING','CONFIRMED')
            AND s.start_at < ? AND s.end_at > ?`,
        [leave.staffId, leave.endAt, leave.startAt],
      )) as Array<{ id: number }>;
      const taskIds = taskRows.map((row) => Number(row.id));

      const updated = await runner.query(
        `UPDATE staff_leave
            SET status = 'APPROVED', reviewed_by = ?, reviewed_at = ?, review_note = ?, conflict_task_ids = ?
          WHERE id = ? AND status = 'PENDING'`,
        [manager.userAccountId, nowLocal(), note?.slice(0, 200) ?? null, JSON.stringify(taskIds), leave.id],
      );
      if (Number((updated as { affectedRows?: number }).affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '该请假已处理，请刷新' });
      }

      // 冲突任务只转「待改派」（DECLINED，员工视角 PENDING_REASSIGN），不再复制一条仍挂请假人的 OPEN 任务；
      // 否则请假人在休假期间仍会看到「待接单」。补位由店长在派单/排班里重新指派。
      for (const taskId of taskIds) {
        await runner.query(
          `UPDATE task SET status = 'DECLINED', decline_reason = '请假获批，待店长改派'
            WHERE id = ? AND status IN ('PENDING','CONFIRMED')`,
          [taskId],
        );
      }
      return taskIds;
    });

    await this.audit.write({
      shopId: leave.shopId,
      actor: user,
      action: 'STAFF_LEAVE_APPROVE',
      objectType: 'staff_leave',
      objectId: leave.id,
      after: {
        status: 'APPROVED',
        approverStaffId: manager.staffId,
        conflictTaskIds: affected,
      },
    });

    return {
      leaveId: String(leave.id),
      status: 'APPROVED',
      affectedTaskIds: affected.map((id) => String(id)),
    };
  }

  async reject(user: AuthUser, leaveId: number, reason: string) {
    const manager = await this.context.resolveManager(user);
    const leave = await this.loadLeave(leaveId);
    this.assertShop(manager.shopIds, leave.shopId);
    if (manager.staffId !== null && leave.staffId === manager.staffId) {
      throw new ForbiddenException({ code: 40300, message: '不能审批本人的请假，请由其他店长处理' });
    }
    if (!reason || reason.trim().length < 5) {
      throw new UnprocessableEntityException({ code: 42200, message: '驳回理由至少 5 个字' });
    }
    const updated = await this.db.execute(
      `UPDATE staff_leave SET status = 'REJECTED', reviewed_by = ?, reviewed_at = ?, review_note = ?
        WHERE id = ? AND status = 'PENDING'`,
      [manager.userAccountId, nowLocal(), reason.trim().slice(0, 200), leave.id],
    );
    if (updated.affectedRows === 0) {
      throw new ConflictException({ code: 40900, message: '该请假已处理，请刷新' });
    }
    await this.audit.write({
      shopId: leave.shopId,
      actor: user,
      action: 'STAFF_LEAVE_REJECT',
      objectType: 'staff_leave',
      objectId: leave.id,
      reason,
      after: { status: 'REJECTED' },
    });
    return { leaveId: String(leave.id), status: 'REJECTED' };
  }

  /**
   * 平台确认唯一店长请假（AC-27）：供受控脚本调用，ticket→CLOSED、请假→APPROVED，
   * 冲突任务转待改派（DECLINED + 新 OPEN），ops_ticket_action 与 audit 双留痕。
   */
  async confirmPlatformTicket(ticketNo: string, note?: string) {
    const ticket = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, ticket_no AS ticketNo, shop_id AS shopId, status
         FROM ops_ticket WHERE ticket_no = ? AND type = 'LEAVE_PLATFORM_CONFIRM' LIMIT 1`,
      [ticketNo],
    );
    if (!ticket) {
      throw new NotFoundException({ code: 40400, message: '平台确认工单不存在' });
    }
    if (String(ticket.status) !== 'PENDING_CONFIRM') {
      throw new ConflictException({ code: 40900, message: '该工单已处理，请刷新' });
    }
    const leave = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId, staff_id AS staffId, start_at AS startAt, end_at AS endAt, status
         FROM staff_leave WHERE platform_ticket_no = ? LIMIT 1`,
      [ticketNo],
    );
    if (!leave) {
      throw new NotFoundException({ code: 40400, message: '工单对应的请假申请不存在' });
    }

    const ticketId = Number(ticket.id);
    const leaveId = Number(leave.id);
    const affected = await this.db.transaction(async (runner) => {
      const taskRows = (await runner.query(
        `SELECT k.id FROM task k JOIN slot s ON s.id = k.slot_id
          WHERE k.staff_id = ? AND k.status IN ('PENDING','CONFIRMED')
            AND s.start_at < ? AND s.end_at > ?`,
        [leave.staffId, leave.endAt, leave.startAt],
      )) as Array<{ id: number }>;
      const taskIds = taskRows.map((row) => Number(row.id));

      const updated = await runner.query(
        `UPDATE staff_leave
            SET status = 'APPROVED', reviewed_at = ?, review_note = ?, conflict_task_ids = ?
          WHERE id = ? AND status = 'PENDING'`,
        [nowLocal(), (note ?? '平台确认通过').slice(0, 200), JSON.stringify(taskIds), leaveId],
      );
      if (Number((updated as { affectedRows?: number }).affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '该请假已处理，请刷新' });
      }

      for (const taskId of taskIds) {
        await runner.query(
          `UPDATE task SET status = 'DECLINED', decline_reason = '请假获批，待店长改派'
            WHERE id = ? AND status IN ('PENDING','CONFIRMED')`,
          [taskId],
        );
      }

      await runner.query(
        `UPDATE ops_ticket SET status = 'CLOSED', closed_at = ?, close_note = ?
          WHERE id = ? AND status = 'PENDING_CONFIRM'`,
        [nowLocal(), (note ?? '平台确认通过').slice(0, 300), ticketId],
      );
      await runner.query(
        `INSERT INTO ops_ticket_action
           (ticket_id, action, operator_type, operator_id, content, before_status, after_status)
         VALUES (?, 'CLOSE', 'OPS_USER', NULL, ?, 'PENDING_CONFIRM', 'CLOSED')`,
        [ticketId, (note ?? '平台确认店长请假').slice(0, 500)],
      );
      return taskIds;
    });

    await this.audit.write({
      shopId: Number(leave.shopId),
      actor: null,
      appSource: 'OPS',
      action: 'STAFF_LEAVE_PLATFORM_CONFIRM',
      objectType: 'staff_leave',
      objectId: leaveId,
      reason: note ?? null,
      after: {
        platformTicketNo: ticketNo,
        status: 'APPROVED',
        conflictTaskIds: affected,
      },
    });

    return {
      ticketNo,
      leaveId: String(leaveId),
      status: 'APPROVED',
      affectedTaskIds: affected.map((id) => String(id)),
    };
  }

  private async findConflicts(staffId: number, startAt: string, endAt: string) {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT k.id, k.status, k.role_type AS roleType, t.name AS themeName,
              s.start_at AS startAt, s.end_at AS endAt
         FROM task k
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
        WHERE k.staff_id = ? AND k.status IN ('PENDING','CONFIRMED')
          AND s.start_at < ? AND s.end_at > ?
        ORDER BY s.start_at`,
      [staffId, endAt, startAt],
    );
    return rows.map((row) => ({
      taskId: String(row.id),
      themeName: row.themeName,
      roleType: row.roleType,
      startAt: toIso(row.startAt as string),
      endAt: toIso(row.endAt as string),
      status: row.status,
    }));
  }

  private toItem(row: Record<string, unknown>) {
    return {
      id: String(row.id),
      startAt: toIso(row.startAt as string),
      endAt: toIso(row.endAt as string),
      type: row.reasonType,
      reason: row.reason,
      status: row.status,
      approverName: row.approverName ?? null,
      reviewedAt: toIso(row.reviewedAt as string),
      reviewNote: row.reviewNote,
      attachmentUrl: row.attachmentUrl,
      platformTicketNo: row.platformTicketNo ?? null,
      conflictTaskIds: this.parseJsonIds(row.conflictTaskIds),
      createdAt: toIso(row.createdAt as string),
    };
  }

  private parseJsonIds(value: unknown): string[] {
    if (!value) {
      return [];
    }
    try {
      const parsed = typeof value === 'string' ? JSON.parse(value) : value;
      return Array.isArray(parsed) ? parsed.map((id) => String(id)) : [];
    } catch {
      return [];
    }
  }

  private assertShop(shopIds: number[], shopId: number): void {
    if (!shopIds.includes(shopId)) {
      throw new ForbiddenException({ code: 40300, message: '只能审批本店申请' });
    }
  }

  private async loadLeave(leaveId: number): Promise<LeaveRow> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId, staff_id AS staffId, start_at AS startAt, end_at AS endAt,
              reason_type AS reasonType, reason, status, reviewed_by AS reviewedBy,
              reviewed_at AS reviewedAt, review_note AS reviewNote,
              conflict_task_ids AS conflictTaskIds, attachment_url AS attachmentUrl,
              platform_ticket_no AS platformTicketNo, created_at AS createdAt
         FROM staff_leave WHERE id = ?`,
      [leaveId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '请假申请不存在' });
    }
    return {
      id: Number(row.id),
      shopId: Number(row.shopId),
      staffId: Number(row.staffId),
      startAt: String(row.startAt),
      endAt: String(row.endAt),
      reasonType: String(row.reasonType),
      reason: row.reason === null ? null : String(row.reason),
      status: String(row.status),
      reviewedBy: row.reviewedBy === null ? null : Number(row.reviewedBy),
      reviewedAt: row.reviewedAt === null ? null : String(row.reviewedAt),
      reviewNote: row.reviewNote === null ? null : String(row.reviewNote),
      conflictTaskIds: this.parseJsonIds(row.conflictTaskIds).map(Number),
      attachmentUrl: row.attachmentUrl === null ? null : String(row.attachmentUrl),
      platformTicketNo:
        row.platformTicketNo === null || row.platformTicketNo === undefined
          ? null
          : String(row.platformTicketNo),
      createdAt: String(row.createdAt),
    };
  }
}
