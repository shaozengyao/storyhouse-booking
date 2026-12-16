import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { addMinutes, maskPhone, nowLocal, parseLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StaffContextService } from './staff-context.service';
import { StaffCreditService, type CreditApplyResult } from './staff-credit.service';
import { CREDIT_LEVEL_LABEL, sortCandidates, type CandidateSortKey } from './staff-credit.util';
import type { AttendanceDto, GapInviteDto, GapRespondDto } from './dto/staff-gap.dto';

const ROLE_TYPE_LABEL: Record<string, string> = {
  DM: 'DM',
  NPC: 'NPC',
  CONTROL: '场控',
  MAKEUP: '妆造',
};

/** 批量邀请上限（规格 §4.2 L645「批量邀请最多 3 人」） */
export const INVITE_BATCH_LIMIT = 3;
/** 拒绝冷却：now + 24h，按 (slot_id, staff_id) 判定，不区分角色（R4-3 / AC-NPC-06） */
export const COOLDOWN_HOURS = 24;
/** 开场前多久做缺口汇总提醒（AC-NPC-08） */
export const GAP_ALERT_WINDOW_MIN = 120;
/** 爽约判定：开场 + 30 分钟仍无打卡（§4.1.1 L587） */
export const NO_SHOW_AFTER_MIN = 30;

interface GapSlot {
  slotId: number;
  shopId: number;
  themeId: number;
  roomId: number;
  status: string;
  startAt: string;
  endAt: string;
  bufferEndAt: string;
  themeName: string;
  roomName: string;
}

interface RoleGapRow {
  roleType: string;
  required: number;
  confirmed: number;
  pending: number;
  absent: number;
  gap: number;
}

interface CandidateRow {
  staffId: number;
  name: string;
  phone: string | null;
  employmentType: string | null;
  roles: string[];
}

interface CandidateView extends CandidateSortKey {
  staffId: number;
  name: string;
  phoneMasked: string | null;
  employmentType: string | null;
  roles: string[];
  score: number;
  lastAttendAt: string | null;
  level: 'PRIORITY' | 'NORMAL' | 'RISK';
  levelLabel: string;
  acceptCount: number;
  declineCount: number;
  noShowCount: number;
  onTimeCount: number;
  lateCount: number;
  completeCount: number;
  cooldownUntil: string | null;
  invite: InviteBrief | null;
}

interface InviteBrief {
  inviteId: string;
  status: string;
  requiredRole: string;
  invitedAt: string | null;
  respondedAt: string | null;
  declineReason: string | null;
  cooldownUntil: string | null;
}

interface InviteRow {
  id: number;
  shopId: number;
  slotId: number;
  staffId: number;
  requiredRole: string;
  status: string;
  taskId: number | null;
  declineReason: string;
  cooldownUntil: string | null;
  invitedBy: number | null;
  invitedAt: string;
  respondedAt: string | null;
  expiresAt: string;
}

/**
 * 门店 NPC 缺口 → 本店替补池 → 通知 → 出勤信用（规格 v1.2 §4.1～§4.4）。
 *
 * 口径：
 * - 缺口 = 需求 − 已补（`status IN ('CONFIRMED','CHECKED_IN') AND attendance_status <> 'ABSENT'`），
 *   单角色不小于 0；`PENDING/OPEN` 单列「待确认」不算已补（AC-NPC-01 / R4-1a）；
 * - 候选池只取本店在职、技能匹配、未派本场、时段无冲突、无已批准请假、不在 24h 冷却中的人（AC-NPC-02）；
 * - 排序按信用分降序 + 最近出勤降序（AC-NPC-03）；
 * - 特邀冷却按 (slot_id, staff_id) 判定，换角色不能绕过（R4-3）；
 * - 爽约只写 attendance_status 与信用流水，不回写 task.status（R4-1）。
 */
@Injectable()
export class StaffGapService {
  private readonly logger = new Logger('StaffGap');

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: StaffContextService,
    private readonly credit: StaffCreditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** 门店端缺口看板：按角色给出需求/已补/待确认/缺口 + 本店候选池 */
  async board(user: AuthUser, slotId: number) {
    const slot = await this.loadSlot(slotId);
    assertShopAccess(user, slot.shopId);

    const [roles, candidates, invites] = await Promise.all([
      this.loadRoleGaps(slot),
      this.loadCandidates(slot),
      this.loadInviteMap(slot.slotId),
    ]);

    const summary = roles.reduce(
      (acc, role) => ({
        required: acc.required + role.required,
        confirmed: acc.confirmed + role.confirmed,
        pending: acc.pending + role.pending,
        absent: acc.absent + role.absent,
        gap: acc.gap + role.gap,
      }),
      { required: 0, confirmed: 0, pending: 0, absent: 0, gap: 0 },
    );

    return {
      slot: {
        slotId: String(slot.slotId),
        shopId: String(slot.shopId),
        themeName: slot.themeName,
        roomName: slot.roomName,
        status: slot.status,
        startAt: toIso(slot.startAt),
        endAt: toIso(slot.endAt),
      },
      summary,
      roles: roles.map((role) => ({
        roleType: role.roleType,
        roleLabel: ROLE_TYPE_LABEL[role.roleType] ?? role.roleType,
        required: role.required,
        confirmed: role.confirmed,
        pending: role.pending,
        absent: role.absent,
        gap: role.gap,
        candidates: candidates
          .filter((item) => item.roles.includes(role.roleType))
          .map((item) => ({
            ...item,
            invite: invites.get(`${item.staffId}`) ?? null,
          }))
          .filter((item) => item.invite?.status !== 'ACCEPTED'),
      })),
      invites: [...invites.values()].map((item) => ({
        inviteId: item.inviteId,
        requiredRole: item.requiredRole,
        staffId: (item as InviteBrief & { staffId: number }).staffId,
        staffName: (item as InviteBrief & { staffName: string }).staffName,
        status: item.status,
        taskId: (item as InviteBrief & { taskId: string | null }).taskId ?? null,
        invitedAt: item.invitedAt,
        respondedAt: item.respondedAt,
        declineReason: item.declineReason,
        cooldownUntil: item.cooldownUntil,
      })),
    };
  }

  /** 一键通知：同一场次最多 3 人；同场同人只一条邀请、一条 N-21（AC-NPC-04）。 */
  async invite(user: AuthUser, slotId: number, dto: GapInviteDto) {
    const slot = await this.loadSlot(slotId);
    assertShopAccess(user, slot.shopId);
    if (['DRAFT', 'CANCELLED', 'DONE'].includes(slot.status)) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该场次当前状态不能补位，请先发布场次',
      });
    }
    const invitedBy = Number(user.userId);
    if (!Number.isInteger(invitedBy) || invitedBy <= 0) {
      throw new ForbiddenException({ code: 40300, message: '当前账号缺少门店账号标识，无法发起邀请' });
    }

    const staffIds = [
      ...new Set(dto.staffIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)),
    ];
    if (!staffIds.length) {
      throw new UnprocessableEntityException({ code: 42200, message: '请至少选择 1 位候选人' });
    }
    if (staffIds.length > INVITE_BATCH_LIMIT) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `一次最多邀请 ${INVITE_BATCH_LIMIT} 人`,
      });
    }

    const roles = await this.loadRoleGaps(slot);
    const role = roles.find((item) => item.roleType === dto.roleType);
    if (!role) {
      throw new UnprocessableEntityException({ code: 42200, message: '该场次未配置这个角色需求' });
    }
    if (role.gap <= 0) {
      throw new UnprocessableEntityException({ code: 42200, message: '该角色已补齐，无需再邀请' });
    }

    const candidates = await this.loadCandidates(slot);
    const candidateIds = new Set(
      candidates.filter((item) => item.roles.includes(dto.roleType)).map((item) => item.staffId),
    );
    const nameOf = new Map(candidates.map((item) => [item.staffId, item.name]));

    const invited: Array<Record<string, unknown>> = [];
    const skipped: Array<{ staffId: string; staffName: string; reason: string }> = [];

    for (const staffId of staffIds) {
      const staffName = nameOf.get(staffId) ?? '';
      const existing = await this.loadInvite(slot.slotId, staffId);

      // R4-3：冷却按 (slot_id, staff_id)，不区分角色；换角色也不能绕过
      if (existing && this.inCooldown(existing)) {
        skipped.push({
          staffId: String(staffId),
          staffName,
          reason: `冷却中（24h 内已拒绝本场，截止 ${toIso(existing.cooldownUntil)?.slice(5, 16)}）`,
        });
        continue;
      }
      if (existing && existing.status === 'ACCEPTED') {
        skipped.push({ staffId: String(staffId), staffName, reason: '已接受该场补位' });
        continue;
      }
      if (!candidateIds.has(staffId)) {
        skipped.push({
          staffId: String(staffId),
          staffName,
          reason: '不在候选池（本店在职/技能匹配/时段无冲突/未冷却才可邀请）',
        });
        continue;
      }

      const inviteId = await this.upsertInvite({
        slot,
        staffId,
        requiredRole: dto.roleType,
        invitedBy,
      });

      // N-21：站内信（无真实通道 → MOCK_SENT），按「场次+人」幂等只发 1 条
      const result = await this.notifications.send({
        template: 'NPC_GAP_INVITE',
        channel: 'IN_APP',
        shopId: slot.shopId,
        receiverType: 'STAFF',
        receiverId: staffId,
        receiverName: staffName || undefined,
        slotId: slot.slotId,
        bizKey: `npc-gap:${slot.slotId}:${staffId}`,
        data: {
          inviteId,
          slotId: slot.slotId,
          roleType: dto.roleType,
          themeName: slot.themeName,
          roomName: slot.roomName,
          startAt: toIso(slot.startAt) ?? '',
        },
      });

      invited.push({
        inviteId: String(inviteId),
        staffId: String(staffId),
        staffName,
        deliveryStatus: result.deliveryStatus,
        notificationId: result.notificationId === null ? null : String(result.notificationId),
      });
    }

    if (invited.length) {
      await this.audit.write({
        shopId: slot.shopId,
        actor: user,
        action: 'STAFF_GAP_INVITE',
        objectType: 'slot',
        objectId: slot.slotId,
        after: {
          roleType: dto.roleType,
          staffIds: invited.map((item) => item.staffId),
          gap: role.gap,
        },
      });
    }

    return {
      slotId: String(slot.slotId),
      roleType: dto.roleType,
      invited,
      skipped,
      gap: role.gap,
      channel: 'MOCK_SENT',
    };
  }

  /** 员工端：我的补位邀请（仅本人，未过期） */
  async invites(user: AuthUser) {
    const context = await this.context.resolve(user);
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT i.id, i.slot_id AS slotId, i.required_role AS requiredRole, i.status,
              i.decline_reason AS declineReason, i.cooldown_until AS cooldownUntil,
              i.invited_at AS invitedAt, i.expires_at AS expiresAt, i.task_id AS taskId,
              sh.name AS shopName, t.name AS themeName, r.name AS roomName,
              s.start_at AS startAt, s.end_at AS endAt, k.call_time AS callTime
         FROM gap_invite i
         JOIN slot s ON s.id = i.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
         JOIN shop sh ON sh.id = i.shop_id
         LEFT JOIN task k ON k.id = i.task_id
        WHERE i.staff_id = ? AND i.status IN ('SENT','ACCEPTED')
        ORDER BY s.start_at, i.id
        LIMIT 50`,
      [context.staffId],
    );
    const now = nowLocal();
    return {
      items: rows.map((row) => {
        const startAt = parseLocal(row.startAt as string);
        const callTime = row.callTime ? parseLocal(row.callTime as string) : addMinutes(startAt, -30);
        return {
          inviteId: String(row.id),
          slotId: String(row.slotId),
          roleType: row.requiredRole,
          roleLabel: ROLE_TYPE_LABEL[String(row.requiredRole)] ?? String(row.requiredRole),
          status: row.status,
          shopName: row.shopName,
          themeName: row.themeName,
          roomName: row.roomName,
          startAt: toIso(startAt),
          endAt: toIso(row.endAt as string),
          callTime: toIso(callTime),
          expiresAt: toIso(row.expiresAt as string),
          expired: parseLocal(row.expiresAt as string) <= now,
          cooldownUntil: toIso(row.cooldownUntil as string),
          taskId: row.taskId === null ? null : String(row.taskId),
          declineReason: row.declineReason,
          invitedAt: toIso(row.invitedAt as string),
        };
      }),
    };
  }

  /**
   * 员工接受/拒绝补位邀请（唯一入口，入参不含 taskId，R4-2）：
   * 接受 → 生成 CONFIRMED 任务（is_substitute=1、attendance_status='UNKNOWN'），缺口即时 −1（AC-NPC-05）；
   * 拒绝 → 记 decline_reason + cooldown_until=now+24h，缺口不变（AC-NPC-06）。
   */
  async respond(user: AuthUser, inviteId: number, dto: GapRespondDto) {
    const context = await this.context.resolve(user);
    const invite = await this.loadInviteById(inviteId);
    if (!invite) {
      throw new NotFoundException({ code: 40400, message: '补位邀请不存在' });
    }
    if (invite.staffId !== context.staffId) {
      throw new ForbiddenException({ code: 40300, message: '只能回应发给自己的补位邀请' });
    }
    if (invite.status !== 'SENT') {
      throw new ConflictException({ code: 40900, message: '该邀请已处理，请刷新' });
    }
    if (nowLocal() > invite.expiresAt) {
      await this.db.execute(
        `UPDATE gap_invite SET status = 'EXPIRED' WHERE id = ? AND status = 'SENT'`,
        [invite.id],
      );
      throw new UnprocessableEntityException({ code: 42200, message: '该场次已开场，邀请已过期' });
    }

    if (dto.action === 'DECLINE') {
      const reason = (dto.declineReason ?? '').trim();
      if (!reason) {
        throw new UnprocessableEntityException({ code: 42200, message: '请填写不接的原因，便于门店改派' });
      }
      const now = nowLocal();
      const updated = await this.db.execute(
        `UPDATE gap_invite
            SET status = 'DECLINED', decline_reason = ?, responded_at = ?, cooldown_until = ?
          WHERE id = ? AND status = 'SENT'`,
        [reason.slice(0, 200), now, addMinutes(now, COOLDOWN_HOURS * 60), invite.id],
      );
      if (updated.affectedRows === 0) {
        throw new ConflictException({ code: 40900, message: '该邀请已处理，请刷新' });
      }
      const credit = await this.credit.applyQuiet({
        staffId: context.staffId,
        shopId: invite.shopId,
        slotId: invite.slotId,
        event: 'DECLINE',
        refType: 'INVITE',
        refId: invite.id,
        reason: `拒绝补位：${reason}`.slice(0, 200),
        actor: user,
      });
      await this.audit.write({
        shopId: invite.shopId,
        actor: user,
        action: 'STAFF_GAP_DECLINE',
        objectType: 'gap_invite',
        objectId: invite.id,
        reason,
        after: {
          slotId: invite.slotId,
          staffId: context.staffId,
          requiredRole: invite.requiredRole,
          cooldownUntil: addMinutes(now, COOLDOWN_HOURS * 60),
        },
      });
      return {
        inviteId: String(invite.id),
        status: 'DECLINED',
        taskId: null,
        slotId: String(invite.slotId),
        cooldownUntil: addMinutes(now, COOLDOWN_HOURS * 60),
        credit: this.creditBrief(credit),
      };
    }

    const slot = await this.loadSlot(invite.slotId);
    if (slot.shopId !== invite.shopId) {
      throw new ConflictException({ code: 40900, message: '邀请数据异常，请门店重新发起' });
    }
    if (slot.status === 'CANCELLED' || slot.status === 'DONE') {
      throw new UnprocessableEntityException({ code: 42200, message: '该场次已取消或结束，无法接受' });
    }

    const taskId = await this.db.transaction(async (runner) => {
      // 员工行是该员工时间轴的互斥量：冲突检查与插入必须原子（与 slots.service.assign 同口径）
      const locked = (await runner.query(
        `SELECT id, home_shop_id AS homeShopId, status FROM staff WHERE id = ? FOR UPDATE`,
        [context.staffId],
      )) as Array<Record<string, unknown>>;
      if (!locked.length || String(locked[0].status) !== 'ACTIVE') {
        throw new UnprocessableEntityException({ code: 42200, message: '你的员工档案不在职，无法接单' });
      }
      if (Number(locked[0].homeShopId) !== slot.shopId) {
        throw new ForbiddenException({ code: 40300, message: '仅支持本店替补，不支持跨店接单' });
      }

      const current = (await runner.query(
        `SELECT id, status FROM gap_invite WHERE id = ? FOR UPDATE`,
        [invite.id],
      )) as Array<{ id: number; status: string }>;
      if (!current.length || current[0].status !== 'SENT') {
        throw new ConflictException({ code: 40900, message: '该邀请已处理，请刷新' });
      }

      const skill = (await runner.query(
        `SELECT id FROM staff_skill
          WHERE staff_id = ? AND role_type = ? AND (theme_id = ? OR theme_id IS NULL) LIMIT 1`,
        [context.staffId, invite.requiredRole, slot.themeId],
      )) as Array<{ id: number }>;
      if (!skill.length) {
        throw new UnprocessableEntityException({ code: 42200, message: '你未登记该角色技能，无法接单' });
      }

      const duplicate = (await runner.query(
        `SELECT id FROM task WHERE slot_id = ? AND staff_id = ? AND status NOT IN ('DECLINED','REPLACED')`,
        [slot.slotId, context.staffId],
      )) as Array<{ id: number }>;
      if (duplicate.length) {
        throw new ConflictException({ code: 40900, message: '你在本场次已有有效任务，无需再接' });
      }

      const busy = (await runner.query(
        `SELECT k.id, s.start_at AS startAt
           FROM task k JOIN slot s ON s.id = k.slot_id
          WHERE k.staff_id = ? AND k.status NOT IN ('DECLINED','REPLACED','DONE')
            AND s.status NOT IN ('CANCELLED','DONE')
            AND s.start_at < ? AND s.buffer_end_at > ?
          LIMIT 1`,
        [context.staffId, slot.bufferEndAt, slot.startAt],
      )) as Array<{ id: number; startAt: string }>;
      if (busy.length) {
        throw new ConflictException({
          code: 40900,
          message: `你 ${toIso(busy[0].startAt)} 已有任务，时段冲突`,
        });
      }

      const onLeave = (await runner.query(
        `SELECT id FROM staff_leave
          WHERE staff_id = ? AND status = 'APPROVED' AND start_at < ? AND end_at > ? LIMIT 1`,
        [context.staffId, slot.endAt, slot.startAt],
      )) as Array<{ id: number }>;
      if (onLeave.length) {
        throw new UnprocessableEntityException({ code: 42200, message: '该时段你已批准请假，不能接单' });
      }

      const inserted = (await runner.query(
        `INSERT INTO task
           (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
            status, attendance_status, assigned_by, assigned_at, confirm_at, note,
            is_substitute, gap_source, call_time)
         SELECT ?, ?, ?, ?, NULL, 'B', 'PER_SHOW', COALESCE(per_show_fee, 0),
                'CONFIRMED', 'UNKNOWN', ?, ?, ?, 'NPC 缺口补位（员工接受邀请）', 1, 'NPC_GAP',
                DATE_SUB(?, INTERVAL 30 MINUTE)
           FROM staff WHERE id = ?`,
        [
          slot.shopId,
          slot.slotId,
          context.staffId,
          invite.requiredRole,
          invite.invitedBy ?? 0,
          nowLocal(),
          nowLocal(),
          slot.startAt,
          context.staffId,
        ],
      )) as { insertId: number };
      const newTaskId = Number(inserted.insertId);

      const updated = await runner.query(
        `UPDATE gap_invite SET status = 'ACCEPTED', task_id = ?, responded_at = ?
          WHERE id = ? AND status = 'SENT'`,
        [newTaskId, nowLocal(), invite.id],
      );
      if (Number((updated as { affectedRows?: number }).affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '该邀请已处理，请刷新' });
      }
      return newTaskId;
    });

    const credit = await this.credit.applyQuiet({
      staffId: context.staffId,
      shopId: invite.shopId,
      slotId: invite.slotId,
      event: 'ACCEPT',
      refType: 'INVITE',
      refId: invite.id,
      taskId,
      reason: '接受 NPC 补位邀请',
      actor: user,
    });

    await this.audit.write({
      shopId: invite.shopId,
      actor: user,
      action: 'STAFF_GAP_ACCEPT',
      objectType: 'gap_invite',
      objectId: invite.id,
      after: {
        slotId: invite.slotId,
        staffId: context.staffId,
        requiredRole: invite.requiredRole,
        taskId,
      },
    });

    const roles = await this.loadRoleGaps(slot);
    return {
      inviteId: String(invite.id),
      status: 'ACCEPTED',
      taskId: String(taskId),
      slotId: String(invite.slotId),
      requiredRole: invite.requiredRole,
      gap: roles.find((role) => role.roleType === invite.requiredRole)?.gap ?? 0,
      credit: this.creditBrief(credit),
    };
  }

  /**
   * 门店登记出勤（`POST /store/tasks/:taskId/attendance`，可在 24 小时内改判，ABSENT 为终态）：
   * - `PRESENT` → ON_TIME +2（若该场尚未记过准时/迟到/爽约）；
   * - `LATE` → LATE −1（同上，ON_TIME/LATE 互斥）；
   * - `ABSENT` → NO_SHOW −5；若该场已记 LATE，则回滚那 −1，该场净 −5（§4.1.1 L598）。
   * **只改 attendance_status，绝不改 task.status**（R4-1）。
   */
  async registerAttendance(user: AuthUser, taskId: number, dto: AttendanceDto) {
    const task = await this.db.queryOne<Record<string, unknown>>(
      `SELECT k.id, k.shop_id AS shopId, k.slot_id AS slotId, k.staff_id AS staffId,
              k.status, k.attendance_status AS attendanceStatus, s.start_at AS startAt,
              s.status AS slotStatus
         FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE k.id = ?`,
      [taskId],
    );
    if (!task) {
      throw new NotFoundException({ code: 40400, message: '任务不存在' });
    }
    const shopId = Number(task.shopId);
    const slotId = Number(task.slotId);
    const staffId = Number(task.staffId);
    assertShopAccess(user, shopId);
    if (String(task.slotStatus) === 'CANCELLED') {
      throw new UnprocessableEntityException({ code: 42200, message: '场次已取消，不能登记出勤' });
    }
    if (String(task.attendanceStatus) === 'ABSENT' && dto.attendanceStatus !== 'ABSENT') {
      throw new ConflictException({ code: 40900, message: '该任务已登记爽约，不能改回出勤' });
    }

    await this.db.execute(
      `UPDATE task SET attendance_status = ? WHERE id = ?`,
      [dto.attendanceStatus, taskId],
    );

    let credit: CreditApplyResult | null = null;
    let event: string | null = null;
    const already = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM staff_credit_log
        WHERE task_id = ? AND event_code IN ('ON_TIME','LATE','NO_SHOW') LIMIT 1`,
      [taskId],
    );

    if (dto.attendanceStatus === 'ABSENT') {
      const late = await this.db.queryOne<{ id: number }>(
        `SELECT id FROM staff_credit_log WHERE task_id = ? AND event_code = 'LATE' LIMIT 1`,
        [taskId],
      );
      event = 'NO_SHOW';
      credit = await this.credit.applyQuiet({
        staffId,
        shopId,
        slotId,
        event: 'NO_SHOW',
        refType: 'TASK',
        refId: taskId,
        taskId,
        reverseLate: Boolean(late),
        reason: late ? '迟到升级爽约：回滚 LATE −1，本场净 −5' : '开场后未到岗',
        actor: user,
      });
    } else if (!already) {
      event = dto.attendanceStatus === 'PRESENT' ? 'ON_TIME' : 'LATE';
      credit = await this.credit.applyQuiet({
        staffId,
        shopId,
        slotId,
        event: event as 'ON_TIME' | 'LATE',
        refType: 'TASK',
        refId: taskId,
        taskId,
        reason: dto.reason?.slice(0, 190) || (event === 'ON_TIME' ? '门店登记准时到岗' : '门店登记迟到'),
        actor: user,
      });
    }

    await this.audit.write({
      shopId,
      actor: user,
      action: 'TASK_ATTENDANCE',
      objectType: 'task',
      objectId: taskId,
      reason: dto.reason ?? null,
      before: { attendanceStatus: String(task.attendanceStatus) },
      after: { attendanceStatus: dto.attendanceStatus, taskStatus: String(task.status) },
    });

    return {
      taskId: String(taskId),
      attendanceStatus: dto.attendanceStatus,
      taskStatus: String(task.status),
      event,
      credit: credit ? this.creditBrief(credit) : null,
    };
  }

  /**
   * 爽约扫描：开场 +30 分钟仍无打卡 → `attendance_status='ABSENT'` + NO_SHOW −5。
   * 只改出勤状态与信用，**不写 task.status**（R4-1）；唯一键保证同场同人只记一次。
   */
  async scanNoShow(limit = 100): Promise<number> {
    if (!this.db.enabled) {
      return 0;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT k.id AS taskId, k.shop_id AS shopId, k.slot_id AS slotId, k.staff_id AS staffId,
              s.start_at AS startAt
         FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE k.status IN ('CONFIRMED','CHECKED_IN')
          AND k.attendance_status = 'UNKNOWN'
          AND k.checkin_at IS NULL
          AND s.status <> 'CANCELLED'
          AND s.start_at < DATE_SUB(NOW(), INTERVAL ? MINUTE)
          AND s.start_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
          AND NOT EXISTS (
                SELECT 1 FROM staff_credit_log l
                 WHERE l.task_id = k.id AND l.event_code = 'NO_SHOW')
        ORDER BY s.start_at LIMIT ?`,
      [NO_SHOW_AFTER_MIN, limit],
    );
    let marked = 0;
    for (const row of rows) {
      await this.db.execute(`UPDATE task SET attendance_status = 'ABSENT' WHERE id = ?`, [
        Number(row.taskId),
      ]);
      const credit = await this.credit.applyQuiet({
        staffId: Number(row.staffId),
        shopId: Number(row.shopId),
        slotId: Number(row.slotId),
        event: 'NO_SHOW',
        refType: 'TASK',
        refId: Number(row.taskId),
        taskId: Number(row.taskId),
        reason: `开场 ${NO_SHOW_AFTER_MIN} 分钟后仍无到岗记录（${toIso(row.startAt as string) ?? ''}）`,
      });
      if (credit.applied) {
        marked += 1;
      }
    }
    return marked;
  }

  /** 完成记分：场次已结束且出勤为 PRESENT/LATE → COMPLETE +1（每场只记一次） */
  async scanCompleted(limit = 100): Promise<number> {
    if (!this.db.enabled) {
      return 0;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT k.id AS taskId, k.shop_id AS shopId, k.slot_id AS slotId, k.staff_id AS staffId
         FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE k.attendance_status IN ('PRESENT','LATE')
          AND s.status <> 'CANCELLED'
          AND s.end_at < NOW()
          AND s.end_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
          AND NOT EXISTS (
                SELECT 1 FROM staff_credit_log l
                 WHERE l.task_id = k.id AND l.event_code = 'COMPLETE')
        ORDER BY s.end_at LIMIT ?`,
      [limit],
    );
    let marked = 0;
    for (const row of rows) {
      const credit = await this.credit.applyQuiet({
        staffId: Number(row.staffId),
        shopId: Number(row.shopId),
        slotId: Number(row.slotId),
        event: 'COMPLETE',
        refType: 'TASK',
        refId: Number(row.taskId),
        taskId: Number(row.taskId),
        reason: '场次完成且出勤正常',
      });
      if (credit.applied) {
        marked += 1;
      }
    }
    return marked;
  }

  /**
   * 开场前 2h 缺口汇总（AC-NPC-08）：只给店长发 1 条，缺口为 0 不发，同场次不重复发。
   * 幂等靠 notification_record 的 bizKey（npc-gap-alert:<slotId>:<uid>），重复扫描不新增。
   */
  async scanGapAlerts(): Promise<number> {
    if (!this.db.enabled) {
      return 0;
    }
    const slots = await this.db.query<Record<string, unknown>>(
      `SELECT s.id AS slotId, s.shop_id AS shopId, s.start_at AS startAt,
              t.name AS themeName, r.name AS roomName,
              SUM(GREATEST(rr.role_count - (
                    SELECT COUNT(*) FROM task k
                     WHERE k.slot_id = s.id AND k.role_type = rr.role_type
                       AND k.status IN ('CONFIRMED','CHECKED_IN')
                       AND k.attendance_status <> 'ABSENT'), 0)) AS gap
         FROM slot s
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
         JOIN slot_role_requirement rr ON rr.slot_id = s.id
        WHERE s.status IN ('PUBLISHED','LOCKED')
          AND s.start_at > NOW()
          AND s.start_at <= DATE_ADD(NOW(), INTERVAL ${GAP_ALERT_WINDOW_MIN} MINUTE)
        GROUP BY s.id, s.shop_id, s.start_at, t.name, r.name
       HAVING gap > 0
        ORDER BY s.start_at LIMIT 100`,
    );
    if (!slots.length) {
      return 0;
    }
    const alerted = await this.db.query<{ slotId: number }>(
      `SELECT DISTINCT slot_id AS slotId FROM notification_record
        WHERE scene_code = 'N-22' AND slot_id IS NOT NULL
          AND created_at >= DATE_SUB(NOW(), INTERVAL 3 DAY)`,
    );
    const done = new Set(alerted.map((row) => Number(row.slotId)));

    let sent = 0;
    for (const slot of slots) {
      const slotId = Number(slot.slotId);
      if (done.has(slotId)) {
        continue;
      }
      const shopId = Number(slot.shopId);
      const managers = await this.db.query<{ userId: number; name: string | null }>(
        `SELECT u.id AS userId, COALESCE(u.nickname, u.phone) AS name
           FROM shop_member m JOIN user_account u ON u.id = m.user_id
          WHERE m.shop_id = ? AND m.role_code = 'SHOP_MANAGER' AND m.status = 'ACTIVE'
            AND u.status = 'ACTIVE'
          ORDER BY u.id`,
        [shopId],
      );
      if (!managers.length) {
        continue;
      }
      for (const manager of managers) {
        await this.notifications.send({
          template: 'NPC_GAP_ALERT',
          channel: 'IN_APP',
          shopId,
          receiverType: 'USER_ACCOUNT',
          receiverId: Number(manager.userId),
          receiverName: manager.name ?? undefined,
          slotId,
          bizKey: `npc-gap-alert:${slotId}:${manager.userId}`,
          data: {
            slotId,
            themeName: String(slot.themeName),
            roomName: String(slot.roomName),
            startAt: toIso(slot.startAt as string) ?? '',
            gap: Number(slot.gap),
          },
        });
      }
      sent += 1;
      await this.audit.write({
        shopId,
        actor: null,
        appSource: 'SYSTEM',
        action: 'STAFF_GAP_ALERT',
        objectType: 'slot',
        objectId: slotId,
        after: { gap: Number(slot.gap), managers: managers.length },
      });
    }
    return sent;
  }

  // ---------------------------------------------------------------- 内部

  private creditBrief(credit: CreditApplyResult) {
    return {
      applied: credit.applied,
      duplicate: credit.duplicate,
      capped: credit.capped,
      scoreBefore: credit.scoreBefore,
      scoreAfter: credit.scoreAfter,
      delta: credit.delta,
      error: credit.error ?? null,
    };
  }

  private async loadSlot(slotId: number): Promise<GapSlot> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT s.id AS slotId, s.shop_id AS shopId, s.theme_id AS themeId, s.room_id AS roomId,
              s.status, s.start_at AS startAt, s.end_at AS endAt,
              COALESCE(s.buffer_end_at, s.end_at) AS bufferEndAt,
              t.name AS themeName, r.name AS roomName
         FROM slot s
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
        WHERE s.id = ?`,
      [slotId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '场次不存在' });
    }
    return {
      slotId: Number(row.slotId),
      shopId: Number(row.shopId),
      themeId: Number(row.themeId),
      roomId: Number(row.roomId),
      status: String(row.status),
      startAt: parseLocal(row.startAt as string),
      endAt: parseLocal(row.endAt as string),
      bufferEndAt: parseLocal(row.bufferEndAt as string),
      themeName: String(row.themeName),
      roomName: String(row.roomName),
    };
  }

  /** AC-NPC-01 / R4-1a：已补 = CONFIRMED/CHECKED_IN 且 attendance_status <> 'ABSENT' */
  private async loadRoleGaps(slot: GapSlot): Promise<RoleGapRow[]> {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT r.role_type AS roleType, SUM(r.role_count) AS required,
              (SELECT COUNT(*) FROM task k
                WHERE k.slot_id = r.slot_id AND k.role_type = r.role_type
                  AND k.status IN ('CONFIRMED','CHECKED_IN')
                  AND k.attendance_status <> 'ABSENT') AS confirmed,
              (SELECT COUNT(*) FROM task k
                WHERE k.slot_id = r.slot_id AND k.role_type = r.role_type
                  AND k.status IN ('PENDING','OPEN')) AS pending,
              (SELECT COUNT(*) FROM task k
                WHERE k.slot_id = r.slot_id AND k.role_type = r.role_type
                  AND k.status IN ('CONFIRMED','CHECKED_IN')
                  AND k.attendance_status = 'ABSENT') AS absent
         FROM slot_role_requirement r
        WHERE r.slot_id = ?
        GROUP BY r.role_type, r.slot_id
        ORDER BY FIELD(r.role_type, 'DM','NPC','CONTROL','MAKEUP'), r.role_type`,
      [slot.slotId],
    );
    return rows.map((row) => {
      const required = Number(row.required ?? 0);
      const confirmed = Number(row.confirmed ?? 0);
      return {
        roleType: String(row.roleType),
        required,
        confirmed,
        pending: Number(row.pending ?? 0),
        absent: Number(row.absent ?? 0),
        gap: Math.max(0, required - confirmed),
      };
    });
  }

  /**
   * 本店候选池（AC-NPC-02）：
   * 本店在职 ∩ 技能匹配 ∩ 未派本场 ∩ 时段无冲突（复用派单 overlap 口径）∩ 无已批准请假 ∩ 不在冷却中。
   */
  private async loadCandidates(slot: GapSlot): Promise<CandidateView[]> {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT s.id AS staffId, s.name, s.phone, s.employment_type AS employmentType, sk.role_type AS roleType
         FROM staff s
         JOIN staff_skill sk ON sk.staff_id = s.id AND (sk.theme_id = ? OR sk.theme_id IS NULL)
        WHERE s.status = 'ACTIVE' AND s.home_shop_id = ?
          AND NOT EXISTS (
                SELECT 1 FROM task k2
                 WHERE k2.slot_id = ? AND k2.staff_id = s.id
                   AND k2.status NOT IN ('DECLINED','REPLACED'))
          AND NOT EXISTS (
                SELECT 1 FROM task k JOIN slot os ON os.id = k.slot_id
                 WHERE k.staff_id = s.id
                   AND k.status NOT IN ('DECLINED','REPLACED','DONE')
                   AND os.status NOT IN ('CANCELLED','DONE')
                   AND os.start_at < ? AND os.buffer_end_at > ?)
          AND NOT EXISTS (
                SELECT 1 FROM staff_leave l
                 WHERE l.staff_id = s.id AND l.status = 'APPROVED'
                   AND l.start_at < ? AND l.end_at > ?)
          AND NOT EXISTS (
                SELECT 1 FROM gap_invite gi
                 WHERE gi.slot_id = ? AND gi.staff_id = s.id
                   AND gi.cooldown_until IS NOT NULL AND gi.cooldown_until > NOW())
        ORDER BY s.name`,
      [
        slot.themeId,
        slot.shopId,
        slot.slotId,
        slot.bufferEndAt,
        slot.startAt,
        slot.endAt,
        slot.startAt,
        slot.slotId,
      ],
    );

    const grouped = new Map<number, CandidateRow>();
    for (const row of rows) {
      const staffId = Number(row.staffId);
      const roleType = String(row.roleType);
      const existing = grouped.get(staffId);
      if (existing) {
        if (!existing.roles.includes(roleType)) {
          existing.roles.push(roleType);
        }
        continue;
      }
      grouped.set(staffId, {
        staffId,
        name: String(row.name ?? ''),
        phone: row.phone === null ? null : String(row.phone),
        employmentType: row.employmentType === null ? null : String(row.employmentType),
        roles: [roleType],
      });
    }

    const credits = await this.credit.views([...grouped.keys()]);
    const list: CandidateView[] = [...grouped.values()].map((item) => {
      const credit = credits.get(item.staffId);
      return {
        staffId: item.staffId,
        name: item.name,
        phoneMasked: item.phone ? maskPhone(item.phone) : null,
        employmentType: item.employmentType,
        roles: item.roles,
        score: credit?.score ?? 100,
        lastAttendAt: credit?.lastAttendAt ?? null,
        level: credit?.level ?? 'NORMAL',
        levelLabel: CREDIT_LEVEL_LABEL[credit?.level ?? 'NORMAL'],
        acceptCount: credit?.acceptCount ?? 0,
        declineCount: credit?.declineCount ?? 0,
        noShowCount: credit?.noShowCount ?? 0,
        onTimeCount: credit?.onTimeCount ?? 0,
        lateCount: credit?.lateCount ?? 0,
        completeCount: credit?.completeCount ?? 0,
        cooldownUntil: null,
        invite: null,
      };
    });
    return sortCandidates(list);
  }

  /** 邀请按 (slot_id, staff_id) 唯一，键直接用 staffId（不区分角色，R4-3） */
  private async loadInviteMap(slotId: number) {
    const map = new Map<
      string,
      InviteBrief & { staffId: number; staffName: string; taskId: string | null }
    >();
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT i.id, i.required_role AS requiredRole, i.staff_id AS staffId, i.status,
              i.task_id AS taskId, i.invited_at AS invitedAt, i.responded_at AS respondedAt,
              i.decline_reason AS declineReason, i.cooldown_until AS cooldownUntil,
              s.name AS staffName
         FROM gap_invite i JOIN staff s ON s.id = i.staff_id
        WHERE i.slot_id = ?
        ORDER BY i.id DESC`,
      [slotId],
    );
    for (const row of rows) {
      const staffId = Number(row.staffId);
      map.set(`${staffId}`, {
        inviteId: String(row.id),
        status: String(row.status),
        requiredRole: String(row.requiredRole),
        invitedAt: toIso(row.invitedAt as string),
        respondedAt: toIso(row.respondedAt as string),
        declineReason: String(row.declineReason ?? ''),
        cooldownUntil: toIso(row.cooldownUntil as string),
        staffId,
        staffName: String(row.staffName ?? ''),
        taskId: row.taskId === null ? null : String(row.taskId),
      });
    }
    return map;
  }

  private async loadInvite(slotId: number, staffId: number): Promise<InviteRow | null> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId, slot_id AS slotId, staff_id AS staffId,
              required_role AS requiredRole, status, task_id AS taskId,
              decline_reason AS declineReason, cooldown_until AS cooldownUntil,
              invited_by AS invitedBy, invited_at AS invitedAt,
              responded_at AS respondedAt, expires_at AS expiresAt
         FROM gap_invite WHERE slot_id = ? AND staff_id = ?`,
      [slotId, staffId],
    );
    return row ? this.toInviteRow(row) : null;
  }

  private async loadInviteById(inviteId: number): Promise<InviteRow | null> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId, slot_id AS slotId, staff_id AS staffId,
              required_role AS requiredRole, status, task_id AS taskId,
              decline_reason AS declineReason, cooldown_until AS cooldownUntil,
              invited_by AS invitedBy, invited_at AS invitedAt,
              responded_at AS respondedAt, expires_at AS expiresAt
         FROM gap_invite WHERE id = ?`,
      [inviteId],
    );
    return row ? this.toInviteRow(row) : null;
  }

  private toInviteRow(row: Record<string, unknown>): InviteRow {
    return {
      id: Number(row.id),
      shopId: Number(row.shopId),
      slotId: Number(row.slotId),
      staffId: Number(row.staffId),
      requiredRole: String(row.requiredRole),
      status: String(row.status),
      taskId: row.taskId === null ? null : Number(row.taskId),
      declineReason: String(row.declineReason ?? ''),
      cooldownUntil: row.cooldownUntil === null ? null : parseLocal(row.cooldownUntil as string),
      invitedBy: row.invitedBy === null ? null : Number(row.invitedBy),
      invitedAt: parseLocal(row.invitedAt as string),
      respondedAt: row.respondedAt === null ? null : parseLocal(row.respondedAt as string),
      expiresAt: parseLocal(row.expiresAt as string),
    };
  }

  /**
   * 邀请写入：唯一键 (slot_id, staff_id) 保证同场同人只有一条记录（AC-NPC-04/06）。
   * 换角色重邀只更新 required_role，不新建行、不重复发 N-21。
   */
  private async upsertInvite(input: {
    slot: GapSlot;
    staffId: number;
    requiredRole: string;
    invitedBy: number;
  }): Promise<number> {
    const { slot, staffId, requiredRole, invitedBy } = input;
    const result = await this.db.execute(
      `INSERT INTO gap_invite
         (shop_id, slot_id, staff_id, required_role, status, invited_by, invited_at, expires_at)
       VALUES (?, ?, ?, ?, 'SENT', ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         id = LAST_INSERT_ID(id),
         required_role = VALUES(required_role),
         status = 'SENT',
         invited_by = VALUES(invited_by),
         invited_at = VALUES(invited_at),
         responded_at = NULL,
         decline_reason = '',
         task_id = NULL,
         expires_at = VALUES(expires_at)`,
      [slot.shopId, slot.slotId, staffId, requiredRole, invitedBy, nowLocal(), slot.startAt],
    );
    return Number(result.insertId);
  }

  /** 冷却判定只查 cooldown_until，不看角色（R4-3） */
  private inCooldown(invite: InviteRow): boolean {
    return Boolean(invite.cooldownUntil && invite.cooldownUntil > nowLocal());
  }
}
