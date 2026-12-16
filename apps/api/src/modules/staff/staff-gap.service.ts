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
import { StaffCreditService } from './staff-credit.service';
import {
  CREDIT_LEVEL_LABEL,
  sortCandidates,
  type CandidateSortKey,
} from './staff-credit.util';
import type { GapInviteDto, GapRespondDto } from './dto/staff-gap.dto';

const ROLE_TYPE_LABEL: Record<string, string> = {
  DM: 'DM',
  NPC: 'NPC',
  CONTROL: '场控',
  MAKEUP: '妆造',
};

/** 批量邀请上限（规格 §4.2「批量邀请（最多 3 人）」） */
export const INVITE_BATCH_LIMIT = 3;
/** 拒绝后 24h 内不再邀请同场（AC-NPC-06） */
export const DECLINE_COOLDOWN_HOURS = 24;
/** 开场前多久做缺口汇总提醒（AC-NPC-08） */
export const GAP_ALERT_WINDOW_MIN = 120;
/** 爽约判定：开场后 15 分钟仍无到岗记录 */
export const NO_SHOW_GRACE_MIN = 15;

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
}

interface CandidateRow {
  staffId: number;
  name: string;
  phone: string | null;
  employmentType: string | null;
  roleType: string;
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
  invite: InviteBrief | null;
}

interface InviteBrief {
  inviteId: string;
  status: string;
  invitedAt: string | null;
  respondedAt: string | null;
  declineReason: string | null;
}

interface InviteRow {
  id: number;
  shopId: number;
  slotId: number;
  roleType: string;
  staffId: number;
  status: string;
  taskId: number | null;
  declineReason: string | null;
  invitedBy: number | null;
  invitedAt: string;
  respondedAt: string | null;
  expiresAt: string;
}

/**
 * 门店 NPC 缺口 → 本店替补池 → 通知 → 出勤信用（B2.5 ⑤）。
 *
 * 口径（与 slots.service.conflicts 的 roleCoverage 同源）：
 * - 缺口 = slot_role_requirement 需求数 − 已补数（CONFIRMED/CHECKED_IN/DONE），单角色不小于 0；
 * - PENDING/OPEN 单列「待确认」，不算已补（AC-NPC-01）；
 * - 候选池只取本店在职、技能匹配、未派本场、时段无冲突、无已批准请假的人（AC-NPC-02）；
 * - 排序按信用分降序 + 最近出勤降序（AC-NPC-03）；
 * - 不接受跨店：候选池必须 home_shop_id = 场次门店，跨店访问 403。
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
        gap: acc.gap + role.gap,
      }),
      { required: 0, confirmed: 0, pending: 0, gap: 0 },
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
        gap: role.gap,
        candidates: candidates
          .filter((item) => item.roles.includes(role.roleType))
          .map((item) => ({
            ...item,
            invite: invites.get(`${role.roleType}:${item.staffId}`) ?? null,
          }))
          // 已接受该角色补位的人不再出现在候选里（缺口已计入 confirmed）
          .filter((item) => item.invite?.status !== 'ACCEPTED'),
      })),
      invites: [...invites.values()].map((item) => ({
        inviteId: item.inviteId,
        roleType: item.roleType,
        staffId: item.staffId,
        staffName: item.staffName,
        status: item.status,
        invitedAt: item.invitedAt,
        respondedAt: item.respondedAt,
        declineReason: item.declineReason,
      })),
    };
  }

  /** 一键通知：同一场次同一角色最多 3 人，同一人同场只发 1 条（AC-NPC-04） */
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

    const staffIds = [...new Set(dto.staffIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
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
    const candidateIds = new Set(candidates.filter((item) => item.roles.includes(dto.roleType)).map((item) => item.staffId));
    const nameOf = new Map(candidates.map((item) => [item.staffId, item.name]));

    const invited: Array<Record<string, unknown>> = [];
    const skipped: Array<{ staffId: string; staffName: string; reason: string }> = [];

    for (const staffId of staffIds) {
      if (!candidateIds.has(staffId)) {
        skipped.push({
          staffId: String(staffId),
          staffName: nameOf.get(staffId) ?? '',
          reason: '不在候选池（本店在职/技能匹配/时段无冲突才可邀请）',
        });
        continue;
      }
      const existing = await this.loadInvite(slot.slotId, staffId, dto.roleType);
      if (existing && existing.status === 'ACCEPTED') {
        skipped.push({ staffId: String(staffId), staffName: nameOf.get(staffId) ?? '', reason: '已接受该场补位' });
        continue;
      }
      if (existing && existing.status === 'DECLINED' && this.withinCooldown(existing.respondedAt)) {
        skipped.push({
          staffId: String(staffId),
          staffName: nameOf.get(staffId) ?? '',
          reason: `24 小时内已拒绝过本场邀请`,
        });
        continue;
      }

      const inviteId = await this.upsertInvite({
        slot,
        staffId,
        roleType: dto.roleType,
        invitedBy,
        existing,
      });

      // N-21：站内信（无真实通道时 provider=MOCK → MOCK_SENT），按「场次+人」幂等只发 1 条
      const result = await this.notifications.send({
        template: 'NPC_GAP_INVITE',
        channel: 'IN_APP',
        shopId: slot.shopId,
        receiverType: 'STAFF',
        receiverId: staffId,
        receiverName: nameOf.get(staffId) ?? undefined,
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
        staffName: nameOf.get(staffId) ?? '',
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
      `SELECT i.id, i.slot_id AS slotId, i.role_type AS roleType, i.status, i.decline_reason AS declineReason,
              i.invited_at AS invitedAt, i.expires_at AS expiresAt, i.task_id AS taskId,
              sh.name AS shopName, t.name AS themeName, r.name AS roomName,
              s.start_at AS startAt, s.end_at AS endAt, k.call_time AS callTime
         FROM npc_gap_invite i
         JOIN slot s ON s.id = i.slot_id
         JOIN theme t ON t.id = s.theme_id
         JOIN room r ON r.id = s.room_id
         JOIN shop sh ON sh.id = i.shop_id
         LEFT JOIN task k ON k.id = i.task_id
        WHERE i.staff_id = ? AND i.status IN ('INVITED','ACCEPTED')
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
          roleType: row.roleType,
          roleLabel: ROLE_TYPE_LABEL[String(row.roleType)] ?? String(row.roleType),
          status: row.status,
          shopName: row.shopName,
          themeName: row.themeName,
          roomName: row.roomName,
          startAt: toIso(startAt),
          endAt: toIso(row.endAt as string),
          callTime: toIso(callTime),
          expiresAt: toIso(row.expiresAt as string),
          expired: parseLocal(row.expiresAt as string) <= now,
          taskId: row.taskId === null ? null : String(row.taskId),
          declineReason: row.declineReason ?? null,
          invitedAt: toIso(row.invitedAt as string),
        };
      }),
    };
  }

  /**
   * 员工接受/拒绝补位邀请：
   * 接受 → 生成 CONFIRMED 任务（is_substitute=1），缺口即时 −1（AC-NPC-05）；
   * 拒绝 → 记 decline_reason（缺口不变）并进入 24h 冷却（AC-NPC-06）。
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
    if (invite.status !== 'INVITED') {
      throw new ConflictException({ code: 40900, message: '该邀请已处理，请刷新' });
    }
    if (nowLocal() > invite.expiresAt) {
      await this.db.execute(
        `UPDATE npc_gap_invite SET status = 'EXPIRED' WHERE id = ? AND status = 'INVITED'`,
        [invite.id],
      );
      throw new UnprocessableEntityException({ code: 42200, message: '该场次已开场，邀请已过期' });
    }

    if (dto.action === 'DECLINE') {
      const reason = (dto.reason ?? '').trim();
      if (!reason) {
        throw new UnprocessableEntityException({ code: 42200, message: '请填写不接的原因，便于门店改派' });
      }
      const updated = await this.db.execute(
        `UPDATE npc_gap_invite
            SET status = 'DECLINED', decline_reason = ?, responded_at = ?
          WHERE id = ? AND status = 'INVITED'`,
        [reason.slice(0, 200), nowLocal(), invite.id],
      );
      if (updated.affectedRows === 0) {
        throw new ConflictException({ code: 40900, message: '该邀请已处理，请刷新' });
      }
      await this.credit.apply({
        staffId: context.staffId,
        shopId: invite.shopId,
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
        objectType: 'npc_gap_invite',
        objectId: invite.id,
        reason,
        after: { slotId: invite.slotId, staffId: context.staffId, roleType: invite.roleType },
      });
      return {
        inviteId: String(invite.id),
        status: 'DECLINED',
        taskId: null,
        slotId: String(invite.slotId),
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
        `SELECT id, name, home_shop_id AS homeShopId, per_show_fee AS perShowFee, status, user_id AS userId
           FROM staff WHERE id = ? FOR UPDATE`,
        [context.staffId],
      )) as Array<Record<string, unknown>>;
      if (!locked.length || String(locked[0].status) !== 'ACTIVE') {
        throw new UnprocessableEntityException({ code: 42200, message: '你的员工档案不在职，无法接单' });
      }
      if (Number(locked[0].homeShopId) !== slot.shopId) {
        throw new ForbiddenException({ code: 40300, message: '仅支持本店替补，不支持跨店接单' });
      }

      const current = (await runner.query(
        `SELECT id, status FROM npc_gap_invite WHERE id = ? FOR UPDATE`,
        [invite.id],
      )) as Array<{ id: number; status: string }>;
      if (!current.length || current[0].status !== 'INVITED') {
        throw new ConflictException({ code: 40900, message: '该邀请已处理，请刷新' });
      }

      const skill = (await runner.query(
        `SELECT id FROM staff_skill
          WHERE staff_id = ? AND role_type = ? AND (theme_id = ? OR theme_id IS NULL) LIMIT 1`,
        [context.staffId, invite.roleType, slot.themeId],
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
            status, assigned_by, assigned_at, confirm_at, note, is_substitute, gap_source,
            call_time)
         SELECT ?, ?, ?, ?, NULL, 'B', 'PER_SHOW', COALESCE(per_show_fee, 0),
                'CONFIRMED', ?, ?, ?, 'NPC 缺口补位（员工接受邀请）', 1, 'NPC_GAP',
                DATE_SUB(?, INTERVAL 30 MINUTE)
           FROM staff WHERE id = ?`,
        [
          slot.shopId,
          slot.slotId,
          context.staffId,
          invite.roleType,
          invite.invitedBy ?? 0,
          nowLocal(),
          nowLocal(),
          slot.startAt,
          context.staffId,
        ],
      )) as { insertId: number };
      const newTaskId = Number(inserted.insertId);

      const updated = await runner.query(
        `UPDATE npc_gap_invite
            SET status = 'ACCEPTED', task_id = ?, responded_at = ?
          WHERE id = ? AND status = 'INVITED'`,
        [newTaskId, nowLocal(), invite.id],
      );
      if (Number((updated as { affectedRows?: number }).affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '该邀请已处理，请刷新' });
      }
      return newTaskId;
    });

    await this.credit.apply({
      staffId: context.staffId,
      shopId: invite.shopId,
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
      objectType: 'npc_gap_invite',
      objectId: invite.id,
      after: {
        slotId: invite.slotId,
        staffId: context.staffId,
        roleType: invite.roleType,
        taskId,
      },
    });

    const roles = await this.loadRoleGaps(slot);
    return {
      inviteId: String(invite.id),
      status: 'ACCEPTED',
      taskId: String(taskId),
      slotId: String(invite.slotId),
      roleType: invite.roleType,
      gap: roles.find((role) => role.roleType === invite.roleType)?.gap ?? 0,
    };
  }

  /**
   * 爽约扫描（scheduler 惰性调用）：已确认但开场 15 分钟后仍无到岗记录 → 记 NO_SHOW。
   * 只记分，不改任务状态（状态机变更需单独评估），唯一键保证同任务只记一次。
   */
  async scanNoShow(limit = 100): Promise<number> {
    if (!this.db.enabled) {
      return 0;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT k.id AS taskId, k.shop_id AS shopId, k.staff_id AS staffId, s.start_at AS startAt
         FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE k.status = 'CONFIRMED' AND k.checkin_at IS NULL
          AND s.status <> 'CANCELLED'
          AND s.start_at < DATE_SUB(NOW(), INTERVAL ? MINUTE)
          AND s.start_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
          AND NOT EXISTS (
                SELECT 1 FROM staff_credit_log l
                 WHERE l.ref_type = 'TASK' AND l.ref_id = k.id AND l.event = 'NO_SHOW')
        ORDER BY s.start_at LIMIT ?`,
      [NO_SHOW_GRACE_MIN, limit],
    );
    let marked = 0;
    for (const row of rows) {
      const result = await this.credit.apply({
        staffId: Number(row.staffId),
        shopId: Number(row.shopId),
        event: 'NO_SHOW',
        refType: 'TASK',
        refId: Number(row.taskId),
        taskId: Number(row.taskId),
        reason: `开场 ${NO_SHOW_GRACE_MIN} 分钟后仍无到岗记录（${toIso(row.startAt as string) ?? ''}）`,
      });
      if (result.applied) {
        marked += 1;
      }
    }
    return marked;
  }

  /**
   * 开场前 2h 缺口汇总（AC-NPC-08）：只给店长发 1 条，缺口为 0 不发，同场次不重复发。
   * 幂等靠 notification_record 的 bizKey（npc-gap-alert:<slotId>），扫描重复不新增。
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
                       AND k.status IN ('CONFIRMED','CHECKED_IN','DONE')), 0)) AS gap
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

  /** 与 slots.service.conflicts 的 roleCoverage 同源：CONFIRMED/CHECKED_IN/DONE 计入已补 */
  private async loadRoleGaps(slot: GapSlot): Promise<Array<RoleGapRow & { gap: number }>> {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT r.role_type AS roleType, SUM(r.role_count) AS required,
              (SELECT COUNT(*) FROM task k
                WHERE k.slot_id = r.slot_id AND k.role_type = r.role_type
                  AND k.status IN ('CONFIRMED','CHECKED_IN','DONE')) AS confirmed,
              (SELECT COUNT(*) FROM task k
                WHERE k.slot_id = r.slot_id AND k.role_type = r.role_type
                  AND k.status IN ('PENDING','OPEN')) AS pending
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
        gap: Math.max(0, required - confirmed),
      };
    });
  }

  /**
   * 本店候选池（AC-NPC-02）：
   * 本店在职 ∩ 技能匹配 ∩ 未派本场 ∩ 时段无冲突（复用派单 overlap 口径）∩ 无已批准请假。
   * 单人可匹配多个角色（技能多行），按人聚合返回 roles。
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
        ORDER BY s.name`,
      [slot.themeId, slot.shopId, slot.slotId, slot.bufferEndAt, slot.startAt, slot.endAt, slot.startAt],
    );

    const grouped = new Map<number, CandidateRow & { roles: string[] }>();
    for (const row of rows) {
      const staffId = Number(row.staffId);
      const existing = grouped.get(staffId);
      if (existing) {
        const roleType = String(row.roleType);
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
        roleType: String(row.roleType),
        roles: [String(row.roleType)],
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
        invite: null,
      };
    });
    return sortCandidates(list);
  }

  private async loadInviteMap(slotId: number) {
    const map = new Map<
      string,
      InviteBrief & { roleType: string; staffId: number; staffName: string }
    >();
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT i.id, i.role_type AS roleType, i.staff_id AS staffId, i.status, i.invited_at AS invitedAt,
              i.responded_at AS respondedAt, i.decline_reason AS declineReason, s.name AS staffName
         FROM npc_gap_invite i JOIN staff s ON s.id = i.staff_id
        WHERE i.slot_id = ?
        ORDER BY i.id DESC`,
      [slotId],
    );
    for (const row of rows) {
      const roleType = String(row.roleType);
      const staffId = Number(row.staffId);
      map.set(`${roleType}:${staffId}`, {
        inviteId: String(row.id),
        status: String(row.status),
        invitedAt: toIso(row.invitedAt as string),
        respondedAt: toIso(row.respondedAt as string),
        declineReason: row.declineReason === null ? null : String(row.declineReason),
        roleType,
        staffId,
        staffName: String(row.staffName ?? ''),
      });
    }
    return map;
  }

  private async loadInvite(slotId: number, staffId: number, roleType: string): Promise<InviteRow | null> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId, slot_id AS slotId, role_type AS roleType, staff_id AS staffId,
              status, task_id AS taskId, decline_reason AS declineReason, invited_by AS invitedBy,
              invited_at AS invitedAt, responded_at AS respondedAt, expires_at AS expiresAt
         FROM npc_gap_invite
        WHERE slot_id = ? AND staff_id = ? AND role_type = ?`,
      [slotId, staffId, roleType],
    );
    return row ? this.toInviteRow(row) : null;
  }

  private async loadInviteById(inviteId: number): Promise<InviteRow | null> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId, slot_id AS slotId, role_type AS roleType, staff_id AS staffId,
              status, task_id AS taskId, decline_reason AS declineReason, invited_by AS invitedBy,
              invited_at AS invitedAt, responded_at AS respondedAt, expires_at AS expiresAt
         FROM npc_gap_invite WHERE id = ?`,
      [inviteId],
    );
    return row ? this.toInviteRow(row) : null;
  }

  private toInviteRow(row: Record<string, unknown>): InviteRow {
    return {
      id: Number(row.id),
      shopId: Number(row.shopId),
      slotId: Number(row.slotId),
      roleType: String(row.roleType),
      staffId: Number(row.staffId),
      status: String(row.status),
      taskId: row.taskId === null ? null : Number(row.taskId),
      declineReason: row.declineReason === null ? null : String(row.declineReason),
      invitedBy: row.invitedBy === null ? null : Number(row.invitedBy),
      invitedAt: parseLocal(row.invitedAt as string),
      respondedAt: row.respondedAt === null ? null : parseLocal(row.respondedAt as string),
      expiresAt: parseLocal(row.expiresAt as string),
    };
  }

  /** 邀请写入：新建或刷新（已 ACCEPTED 在外层拦掉；已被拒且过冷却期允许重新邀请） */
  private async upsertInvite(input: {
    slot: GapSlot;
    staffId: number;
    roleType: string;
    invitedBy: number;
    existing: InviteRow | null;
  }): Promise<number> {
    const { slot, staffId, roleType, invitedBy, existing } = input;
    if (!existing) {
      const inserted = await this.db.execute(
        `INSERT INTO npc_gap_invite
           (shop_id, slot_id, role_type, staff_id, status, invited_by, invited_at, expires_at)
         VALUES (?, ?, ?, ?, 'INVITED', ?, ?, ?)`,
        [slot.shopId, slot.slotId, roleType, staffId, invitedBy, nowLocal(), slot.startAt],
      );
      return Number(inserted.insertId);
    }
    await this.db.execute(
      `UPDATE npc_gap_invite
          SET status = 'INVITED', invited_by = ?, invited_at = ?, responded_at = NULL,
              decline_reason = NULL, task_id = NULL, expires_at = ?
        WHERE id = ?`,
      [invitedBy, nowLocal(), slot.startAt, existing.id],
    );
    return existing.id;
  }

  /** 拒绝冷却：responded_at 在 24h 内则不再邀请（AC-NPC-06） */
  private withinCooldown(respondedAt: string | null): boolean {
    if (!respondedAt) {
      return false;
    }
    const deadline = addMinutes(respondedAt, DECLINE_COOLDOWN_HOURS * 60);
    return nowLocal() < deadline;
  }
}
