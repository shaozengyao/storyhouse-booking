import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import {
  addDays,
  addMinutes,
  dateOnly,
  diffMinutes,
  nowLocal,
  toIso,
  todayLocal,
} from '../../common/utils/datetime';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';
import { StaffContextService } from './staff-context.service';
import { dailyAttendanceCode, distanceMeters, parseAttendanceScene, staffInviteCode } from './attendance-code';
import type { MakeupAppealDto, PunchDto } from './dto/staff-attendance.dto';

interface NearestTask {
  id: number;
  slotId: number;
  status: string;
  startAt: string;
  endAt: string;
  themeName: string;
}

interface ProofResult {
  source: 'SHOP_CODE' | 'GEO' | 'CODE_GEO';
  siteId: number | null;
  distance: number | null;
  lat: number | null;
  lng: number | null;
}

interface MissingOutCandidate {
  attendanceId: number;
  shopId: number;
  staffId: number;
  bizDate: string;
  punchAt: string;
  taskId: number | null;
  slotId: number | null;
  dueAt: string;
  /** 该班次已有的下班卡状态：null=没有，VALID=已打卡，MISSING_OUT=已日结缺卡 */
  outStatus: string | null;
}

@Injectable()
export class StaffAttendanceService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: StaffContextService,
    private readonly configService: ConfigService<AppConfiguration, true>,
  ) {}

  async punch(user: AuthUser, dto: PunchDto, type: 'IN' | 'OUT') {
    const context = await this.context.resolve(user);
    if (context.status !== 'ACTIVE') {
      throw new ForbiddenException({ code: 40300, message: '账号已停用，请联系店长' });
    }
    const now = nowLocal();
    const task = await this.findNearestTask(context.staffId, now);
    const bizDate = task ? dateOnly(task.startAt) : todayLocal();

    if (type === 'IN' && task) {
      const windowStart = addMinutes(task.startAt, -120);
      const windowEnd = addMinutes(task.startAt, 30);
      if (now < windowStart || now > windowEnd) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '已过打卡窗口，请提交补卡申请',
        });
      }
    }
    if (type === 'OUT') {
      const checkedIn = await this.db.queryOne<{ id: number }>(
        `SELECT id FROM staff_attendance
          WHERE staff_id = ? AND biz_date = ? AND attendance_type = 'IN' AND status = 'VALID'
          LIMIT 1`,
        [context.staffId, bizDate],
      );
      if (!checkedIn) {
        throw new UnprocessableEntityException({ code: 42200, message: '请先完成上班打卡' });
      }
      if (task && now < addMinutes(task.endAt, -60)) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '还未到下班打卡时间，请场次结束后再试',
        });
      }
      // 下班窗口上界：结束后 60 分钟；窗外一律引导补卡，不允许绕过审批
      if (task && now > addMinutes(task.endAt, 60)) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '已过下班打卡时间（场次结束后 60 分钟内），请提交补卡申请',
        });
      }
      const existingOut = await this.db.queryOne<{ id: number; status: string }>(
        `SELECT id, status FROM staff_attendance
          WHERE staff_id = ? AND biz_date = ? AND attendance_type = 'OUT' AND task_key = ?
          LIMIT 1`,
        [context.staffId, bizDate, task?.id ?? 0],
      );
      if (existingOut && String(existingOut.status) === 'MISSING_OUT') {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '该班次已记为缺下班卡，请提交补卡申请，不能直接打卡',
        });
      }
    }

    const proof = await this.verifyProof(context.shopId, dto);
    const lateMinutes =
      type === 'IN' && task ? Math.max(0, diffMinutes(task.startAt, now)) : 0;

    try {
      const inserted = await this.db.execute(
        `INSERT INTO staff_attendance
           (shop_id, staff_id, biz_date, attendance_type, punch_at, source, site_id,
            geo_lat, geo_lng, geo_distance_m, task_id, slot_id, late_flag, late_minutes,
            early_leave_flag, status, device_fingerprint)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VALID', ?)`,
        [
          context.shopId,
          context.staffId,
          bizDate,
          type,
          now,
          proof.source,
          proof.siteId,
          proof.lat,
          proof.lng,
          proof.distance,
          task?.id ?? null,
          task?.slotId ?? null,
          lateMinutes > 0 ? 1 : 0,
          Math.min(lateMinutes, 65535),
          type === 'OUT' && task && now < task.endAt ? 1 : 0,
          dto.deviceId ?? null,
        ],
      );

      if (type === 'IN' && task && task.status === 'CONFIRMED') {
        await this.db.execute(
          `UPDATE task SET status = 'CHECKED_IN', checkin_at = ?, checkin_by = ?, checkin_source = 'STAFF'
            WHERE id = ? AND status = 'CONFIRMED'`,
          [now, context.userId === null ? null : Number(context.userId), task.id],
        );
      }

      await this.audit.write({
        shopId: context.shopId,
        actor: user,
        action: type === 'IN' ? 'STAFF_CHECK_IN' : 'STAFF_CHECK_OUT',
        objectType: 'staff_attendance',
        objectId: inserted.insertId,
        after: {
          staffId: context.staffId,
          taskId: task?.id ?? null,
          source: proof.source,
          lateMinutes,
        },
      });

      return {
        recordId: String(inserted.insertId),
        type,
        status: type === 'IN' ? 'CHECKED_IN' : 'CHECKED_OUT',
        punchAt: toIso(now),
        bizDate,
        lateMinutes,
        taskId: task ? String(task.id) : null,
        source: proof.source,
        distance: proof.distance,
        idempotent: false,
      };
    } catch (error) {
      if (this.isDuplicate(error)) {
        const existing = await this.db.queryOne<Record<string, unknown>>(
          `SELECT id, punch_at AS punchAt, biz_date AS bizDate, source, status
             FROM staff_attendance
            WHERE staff_id = ? AND biz_date = ? AND attendance_type = ?
              AND task_key = ?
            LIMIT 1`,
          [context.staffId, bizDate, type, task?.id ?? 0],
        );
        if (existing && String(existing.status) === 'MISSING_OUT') {
          throw new UnprocessableEntityException({
            code: 42200,
            message: '该班次已记为缺下班卡，请提交补卡申请，不能直接打卡',
          });
        }
        if (existing) {
          return {
            recordId: String(existing.id),
            type,
            status: type === 'IN' ? 'CHECKED_IN' : 'CHECKED_OUT',
            punchAt: toIso(existing.punchAt as string),
            bizDate: existing.bizDate,
            lateMinutes: 0,
            taskId: task ? String(task.id) : null,
            source: existing.source,
            distance: null,
            idempotent: true,
          };
        }
      }
      throw error;
    }
  }

  /**
   * 门店端出码（PS/AC-13）：仅店长可看本店当日码，按日轮换，扫码 scene=att:<shopId>:<YYYYMMDD>:<code>。
   * 码由服务端按「门店 + 日期」派生，不落库；跨天自动失效。
   */
  async attendanceCode(user: AuthUser, shopId: number) {
    const manager = await this.requireManager(user);
    if (!manager.shopIds.includes(shopId)) {
      throw new ForbiddenException({ code: 40300, message: '只能查看本店打卡码' });
    }
    const shop = await this.db.queryOne<{ name: string }>(`SELECT name FROM shop WHERE id = ?`, [shopId]);
    if (!shop) {
      throw new NotFoundException({ code: 40400, message: '门店不存在' });
    }
    const today = todayLocal();
    const secret = this.configService.get('jwt.secret', { infer: true });
    const code = dailyAttendanceCode(shopId, today, secret);
    const expiresAt = addDays(`${today} 00:00:00`, 1);

    // 员工绑定邀请码（6 位，30 分钟轮换）：给不扫码的员工一条入口，页面不暴露 bind:<shopId>
    const now = nowLocal();
    const inviteCode = staffInviteCode(shopId, now, secret);
    const minute = Number(now.slice(14, 16));
    const inviteExpiresAt =
      minute < 30
        ? `${now.slice(0, 13)}:30:00`
        : addMinutes(`${now.slice(0, 10)} ${now.slice(11, 13)}:00:00`, 60);

    return {
      shopId: String(shopId),
      shopName: shop.name,
      date: today,
      code,
      scene: `att:${shopId}:${today.replace(/-/g, '')}:${code}`,
      expiresAt: toIso(expiresAt),
      inviteCode,
      inviteExpiresAt: toIso(inviteExpiresAt),
    };
  }

  async month(user: AuthUser, month?: string) {    const context = await this.context.resolve(user);
    const period = /^\d{4}-\d{2}$/.test(month ?? '') ? String(month) : todayLocal().slice(0, 7);
    const start = `${period}-01`;
    const [year, monthNo] = period.split('-').map(Number);
    const end =
      monthNo === 12
        ? `${year + 1}-01-01`
        : `${year}-${String(monthNo + 1).padStart(2, '0')}-01`;

    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT id, biz_date AS bizDate, attendance_type AS attendanceType, punch_at AS punchAt,
              source, status, task_id AS taskId, late_minutes AS lateMinutes,
              early_leave_flag AS earlyLeaveFlag, geo_distance_m AS distance
         FROM staff_attendance
        WHERE staff_id = ? AND biz_date >= ? AND biz_date < ?
        ORDER BY biz_date DESC, punch_at`,
      [context.staffId, start, end],
    );

    const items = rows.map((row) => ({
      id: String(row.id),
      date: row.bizDate,
      type: row.attendanceType,
      punchAt: toIso(row.punchAt as string),
      source: row.source,
      status: row.status,
      taskId: row.taskId === null ? null : String(row.taskId),
      lateMinutes: Number(row.lateMinutes ?? 0),
      earlyLeave: Number(row.earlyLeaveFlag ?? 0) === 1,
      distance: row.distance === null ? null : Number(row.distance),
    }));

    const appeals = await this.db.query<Record<string, unknown>>(
      `SELECT id, biz_date AS bizDate, attendance_type AS attendanceType, target_at AS targetAt,
              reason, status, review_note AS reviewNote, created_at AS createdAt
         FROM staff_makeup_request
        WHERE staff_id = ? AND biz_date >= ? AND biz_date < ?
        ORDER BY created_at DESC`,
      [context.staffId, start, end],
    );

    // 缺卡：本月（截至今天）有已确认/已完成任务，但没有上班打卡的营业日
    const taskDays = await this.db.query<Record<string, unknown>>(
      `SELECT DISTINCT DATE(s.start_at) AS bizDate
         FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE k.staff_id = ? AND k.status IN ('CONFIRMED','CHECKED_IN','DONE')
          AND s.start_at >= ? AND s.start_at < ?
          AND DATE(s.start_at) <= ?`,
      [context.staffId, `${start} 00:00:00`, `${end} 00:00:00`, todayLocal()],
    );
    const inDays = new Set(items.filter((item) => item.type === 'IN').map((item) => String(item.date)));
    const missingDays = taskDays
      .map((row) => String(row.bizDate))
      .filter((day) => !inDays.has(day));

    const missingOuts = await this.missingOutList(context.staffId, start, end);

    return {
      month: period,
      items,
      missingDays,
      missingOuts,
      appeals: appeals.map((row) => ({
        id: String(row.id),
        date: row.bizDate,
        type: row.attendanceType,
        targetAt: toIso(row.targetAt as string),
        reason: row.reason,
        status: row.status,
        reviewNote: row.reviewNote,
        createdAt: toIso(row.createdAt as string),
      })),
    };
  }

  /**
   * 缺下班卡（AC-28）：有上班卡、无有效下班卡，且已过应下班时刻。
   * 应下班 = 场次结束 + 120 分钟；无关联任务时按上班 + 12 小时；跨天场次按开场日归属、不切割。
   */
  private async missingOutCandidates(
    staffId: number | null,
    fromDate: string,
    toDate: string,
  ): Promise<MissingOutCandidate[]> {
    const inWhere = [
      `a.attendance_type = 'IN'`,
      `a.status = 'VALID'`,
      'a.biz_date >= ?',
      'a.biz_date <= ?',
    ];
    const inParams: unknown[] = [fromDate, toDate];
    if (staffId !== null) {
      inWhere.push('a.staff_id = ?');
      inParams.push(staffId);
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT a.id, a.shop_id AS shopId, a.staff_id AS staffId, a.biz_date AS bizDate,
              a.punch_at AS punchAt, a.task_id AS taskId, a.slot_id AS slotId, s.end_at AS slotEndAt
         FROM staff_attendance a
         LEFT JOIN task k ON k.id = a.task_id
         LEFT JOIN slot s ON s.id = k.slot_id
        WHERE ${inWhere.join(' AND ')}
        ORDER BY a.biz_date, a.id`,
      inParams,
    );

    const outWhere = [`attendance_type = 'OUT'`, 'biz_date >= ?', 'biz_date <= ?'];
    const outParams: unknown[] = [fromDate, toDate];
    if (staffId !== null) {
      outWhere.push('staff_id = ?');
      outParams.push(staffId);
    }
    const outs = await this.db.query<Record<string, unknown>>(
      `SELECT staff_id AS staffId, biz_date AS bizDate, task_key AS taskKey, status
         FROM staff_attendance WHERE ${outWhere.join(' AND ')}`,
      outParams,
    );
    const outMap = new Map<string, string>();
    for (const out of outs) {
      const key = `${Number(out.staffId)}|${String(out.bizDate)}|${Number(out.taskKey ?? 0)}`;
      if (String(out.status) === 'VALID' || !outMap.has(key)) {
        outMap.set(key, String(out.status));
      }
    }

    return rows.map((row) => {
      const punchAt = String(row.punchAt);
      const dueAt = row.slotEndAt
        ? addMinutes(String(row.slotEndAt), 120)
        : addMinutes(punchAt, 12 * 60);
      return {
        attendanceId: Number(row.id),
        shopId: Number(row.shopId),
        staffId: Number(row.staffId),
        bizDate: String(row.bizDate),
        punchAt,
        taskId: row.taskId === null ? null : Number(row.taskId),
        slotId: row.slotId === null ? null : Number(row.slotId),
        dueAt,
        outStatus:
          outMap.get(`${Number(row.staffId)}|${String(row.bizDate)}|${Number(row.taskId ?? 0)}`) ?? null,
      };
    });
  }

  private async missingOutList(staffId: number, fromDate: string, toDate: string) {
    const now = nowLocal();
    const today = todayLocal();
    const candidates = await this.missingOutCandidates(staffId, fromDate, toDate);
    return candidates
      .filter((item) => item.bizDate <= today && now > item.dueAt && item.outStatus !== 'VALID')
      .map((item) => ({
        date: item.bizDate,
        checkInAt: toIso(item.punchAt),
        dueAt: toIso(item.dueAt),
        taskId: item.taskId === null ? null : String(item.taskId),
        settled: item.outStatus === 'MISSING_OUT',
      }));
  }

  /**
   * 缺卡日结：把已过应下班时刻、仍无下班卡的记录补一条 status=MISSING_OUT 的下班卡。
   * 唯一键 (staff,biz_date,type,task_key) 保证幂等；调度器每日 00:10 后触发，e2e 可直接调用。
   */
  async settleMissingOuts(now = nowLocal()): Promise<number> {
    const fromDate = addDays(`${todayLocal()} 00:00:00`, -30).slice(0, 10);
    const candidates = await this.missingOutCandidates(null, fromDate, todayLocal());
    let settled = 0;
    for (const item of candidates) {
      if (now <= item.dueAt || item.outStatus !== null) {
        continue;
      }
      try {
        const inserted = await this.db.execute(
          `INSERT INTO staff_attendance
             (shop_id, staff_id, biz_date, attendance_type, punch_at, source, task_id, slot_id,
              status, remark)
           VALUES (?, ?, ?, 'OUT', ?, 'SYSTEM', ?, ?, 'MISSING_OUT', '缺下班卡，日结自动记录')`,
          [item.shopId, item.staffId, item.bizDate, item.dueAt, item.taskId, item.slotId],
        );
        settled += 1;
        await this.audit.write({
          shopId: item.shopId,
          actor: null,
          appSource: 'SYSTEM',
          action: 'STAFF_ATTENDANCE_MISSING_OUT',
          objectType: 'staff_attendance',
          objectId: inserted.insertId,
          after: {
            staffId: item.staffId,
            taskId: item.taskId,
            bizDate: item.bizDate,
            dueAt: item.dueAt,
            status: 'MISSING_OUT',
          },
        });
      } catch (error) {
        if (!this.isDuplicate(error)) {
          throw error;
        }
      }
    }
    return settled;
  }

  async createAppeal(user: AuthUser, dto: MakeupAppealDto) {
    const context = await this.context.resolve(user);
    const today = todayLocal();
    if (dto.date > today) {
      throw new UnprocessableEntityException({ code: 42200, message: '不能为未来日期提交补卡' });
    }
    if (diffMinutes(`${dto.date} 00:00:00`, `${today} 00:00:00`) > 7 * 24 * 60) {
      throw new UnprocessableEntityException({ code: 42200, message: '超过 7 天的补卡请让店长在门店端处理' });
    }
    const targetAt = dto.actualTime.length === 16 ? `${dto.actualTime}:00` : dto.actualTime;
    try {
      const inserted = await this.db.execute(
        `INSERT INTO staff_makeup_request
           (shop_id, staff_id, biz_date, attendance_type, target_at, reason, evidence_url, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
        [context.shopId, context.staffId, dto.date, dto.type, targetAt, dto.reason, dto.photo ?? null],
      );
      await this.audit.write({
        shopId: context.shopId,
        actor: user,
        action: 'STAFF_MAKEUP_APPLY',
        objectType: 'staff_makeup_request',
        objectId: inserted.insertId,
        after: { date: dto.date, type: dto.type, targetAt },
      });
      return { appealId: String(inserted.insertId), status: 'PENDING' };
    } catch (error) {
      if (this.isDuplicate(error)) {
        throw new ConflictException({ code: 40900, message: '该日期已有待审批的补卡申请' });
      }
      throw error;
    }
  }

  async approveAppeal(user: AuthUser, appealId: number, note: string | undefined) {
    const manager = await this.requireManager(user);
    const appeal = await this.loadAppeal(appealId);
    this.assertShop(manager, appeal.shopId);
    if (appeal.staffId === manager.staffId) {
      throw new ForbiddenException({ code: 40300, message: '不能审批本人的补卡申请' });
    }

    const result = await this.db.transaction(async (runner) => {
      const updated = await runner.query(
        `UPDATE staff_makeup_request
            SET status = 'APPROVED', reviewed_by = ?, reviewed_at = ?, review_note = ?
          WHERE id = ? AND status = 'PENDING'`,
        [manager.userAccountId, nowLocal(), note?.slice(0, 200) ?? null, appeal.id],
      );
      if (Number((updated as { affectedRows?: number }).affectedRows ?? 0) === 0) {
        throw new ConflictException({ code: 40900, message: '该申请已处理' });
      }
      let attendanceId = 0;
      const existing = (await runner.query(
        `SELECT id, status FROM staff_attendance
          WHERE staff_id = ? AND biz_date = ? AND attendance_type = ?
            AND (task_key = ? OR status = 'MISSING_OUT')
          ORDER BY status = 'MISSING_OUT' DESC, id LIMIT 1`,
        [appeal.staffId, appeal.bizDate, appeal.attendanceType, appeal.taskId ?? 0],
      )) as Array<{ id: number; status: string }>;

      if (existing.length && String(existing[0].status) === 'MISSING_OUT') {
        // 日结已写入缺卡记录：补卡审批直接回填为有效，不新增第二条
        await runner.query(
          `UPDATE staff_attendance
              SET punch_at = ?, source = 'MAKEUP', status = 'VALID', approved_by = ?,
                  approved_at = ?, remark = '补卡审批通过（原缺卡）'
            WHERE id = ?`,
          [appeal.targetAt, manager.userAccountId, nowLocal(), existing[0].id],
        );
        attendanceId = Number(existing[0].id);
      } else {
        let inserted;
        try {
          inserted = await runner.query(
            `INSERT INTO staff_attendance
               (shop_id, staff_id, biz_date, attendance_type, punch_at, source, task_id, slot_id,
                status, approved_by, approved_at, remark)
             VALUES (?, ?, ?, ?, ?, 'MAKEUP', ?, ?, 'VALID', ?, ?, '补卡审批通过')`,
            [
              appeal.shopId,
              appeal.staffId,
              appeal.bizDate,
              appeal.attendanceType,
              appeal.targetAt,
              appeal.taskId,
              appeal.slotId,
              manager.userAccountId,
              nowLocal(),
            ],
          );
        } catch (error) {
          if (this.isDuplicate(error)) {
            throw new ConflictException({ code: 40900, message: '该时段已有有效打卡，无需补卡' });
          }
          throw error;
        }
        attendanceId = Number((inserted as { insertId?: number }).insertId ?? 0);
      }
      await runner.query(`UPDATE staff_makeup_request SET attendance_id = ? WHERE id = ?`, [
        attendanceId || null,
        appeal.id,
      ]);
      return attendanceId;
    });

    await this.audit.write({
      shopId: appeal.shopId,
      actor: user,
      action: 'STAFF_MAKEUP_APPROVE',
      objectType: 'staff_makeup_request',
      objectId: appeal.id,
      after: { status: 'APPROVED', attendanceId: result, approverStaffId: manager.staffId },
    });
    return { appealId: String(appeal.id), status: 'APPROVED', attendanceId: String(result) };
  }

  async rejectAppeal(user: AuthUser, appealId: number, reason: string) {
    const manager = await this.requireManager(user);
    const appeal = await this.loadAppeal(appealId);
    this.assertShop(manager, appeal.shopId);
    if (appeal.staffId === manager.staffId) {
      throw new ForbiddenException({ code: 40300, message: '不能审批本人的补卡申请' });
    }
    const updated = await this.db.execute(
      `UPDATE staff_makeup_request
          SET status = 'REJECTED', reviewed_by = ?, reviewed_at = ?, review_note = ?
        WHERE id = ? AND status = 'PENDING'`,
      [manager.userAccountId, nowLocal(), reason.slice(0, 200), appeal.id],
    );
    if (updated.affectedRows === 0) {
      throw new ConflictException({ code: 40900, message: '该申请已处理' });
    }
    await this.audit.write({
      shopId: appeal.shopId,
      actor: user,
      action: 'STAFF_MAKEUP_REJECT',
      objectType: 'staff_makeup_request',
      objectId: appeal.id,
      reason,
      after: { status: 'REJECTED' },
    });
    return { appealId: String(appeal.id), status: 'REJECTED' };
  }

  private async verifyProof(shopId: number, dto: PunchDto): Promise<ProofResult> {
    if (dto.source === 'QR') {
      const scene = parseAttendanceScene(dto.scene);
      if (!scene) {
        throw new UnprocessableEntityException({ code: 42200, message: '门店码无效，请扫描门店当天的打卡码' });
      }
      if (scene.shopId !== shopId) {
        throw new UnprocessableEntityException({ code: 42200, message: '这不是本店的门店码' });
      }
      const today = todayLocal();
      if (scene.date !== today) {
        throw new UnprocessableEntityException({ code: 42200, message: '门店码已过期，请让店长刷新' });
      }
      const secret = this.configService.get('jwt.secret', { infer: true });
      const expected = dailyAttendanceCode(shopId, today, secret);
      if (scene.code !== expected) {
        throw new UnprocessableEntityException({ code: 42200, message: '门店码已过期，请让店长刷新' });
      }
      return { source: 'SHOP_CODE', siteId: null, distance: null, lat: dto.lat ?? null, lng: dto.lng ?? null };
    }

    if (dto.lat === undefined || dto.lng === undefined) {
      throw new UnprocessableEntityException({ code: 42200, message: '定位打卡需要授权位置信息' });
    }
    const sites = await this.db.query<Record<string, unknown>>(
      `SELECT id, geo_lat AS lat, geo_lng AS lng, radius_m AS radius
         FROM shop_attendance_site
        WHERE shop_id = ? AND status = 'ACTIVE' AND geo_lat IS NOT NULL AND geo_lng IS NOT NULL`,
      [shopId],
    );
    if (!sites.length) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '门店未配置打卡坐标，请扫描门店码打卡',
      });
    }
    let nearest: { id: number; distance: number; radius: number } | null = null;
    for (const site of sites) {
      const distance = distanceMeters(
        Number(dto.lat),
        Number(dto.lng),
        Number(site.lat),
        Number(site.lng),
      );
      if (!nearest || distance < nearest.distance) {
        nearest = { id: Number(site.id), distance, radius: Number(site.radius) };
      }
    }
    if (!nearest || nearest.distance > nearest.radius) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `你距打卡点 ${nearest?.distance ?? 0} 米，超过 ${nearest?.radius ?? 0} 米，请到店后重试`,
      });
    }
    return {
      source: 'GEO',
      siteId: nearest.id,
      distance: nearest.distance,
      lat: dto.lat,
      lng: dto.lng,
    };
  }

  private async findNearestTask(staffId: number, now: string): Promise<NearestTask | null> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT k.id, k.slot_id AS slotId, k.status, s.start_at AS startAt, s.end_at AS endAt,
              t.name AS themeName
         FROM task k
         JOIN slot s ON s.id = k.slot_id
         JOIN theme t ON t.id = s.theme_id
        WHERE k.staff_id = ? AND k.status IN ('CONFIRMED','CHECKED_IN')
          AND s.start_at BETWEEN ? AND ?
        ORDER BY ABS(TIMESTAMPDIFF(MINUTE, s.start_at, ?)) LIMIT 1`,
      [staffId, addMinutes(now, -240), addMinutes(now, 240), now],
    );
    if (!row) {
      return null;
    }
    return {
      id: Number(row.id),
      slotId: Number(row.slotId),
      status: String(row.status),
      startAt: String(row.startAt),
      endAt: String(row.endAt),
      themeName: String(row.themeName),
    };
  }

  private async requireManager(user: AuthUser) {
    const manager = await this.context.resolveManager(user);
    return {
      staffId: manager.staffId,
      shopIds: manager.shopIds,
      userAccountId: manager.userAccountId,
    };
  }

  private assertShop(manager: { shopIds: number[] }, shopId: number): void {
    if (!manager.shopIds.includes(shopId)) {
      throw new ForbiddenException({ code: 40300, message: '只能审批本店申请' });
    }
  }

  private async loadAppeal(appealId: number) {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, shop_id AS shopId, staff_id AS staffId, biz_date AS bizDate,
              attendance_type AS attendanceType, target_at AS targetAt, task_id AS taskId,
              slot_id AS slotId, status
         FROM staff_makeup_request WHERE id = ?`,
      [appealId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '补卡申请不存在' });
    }
    return {
      id: Number(row.id),
      shopId: Number(row.shopId),
      staffId: Number(row.staffId),
      bizDate: String(row.bizDate),
      attendanceType: String(row.attendanceType) as 'IN' | 'OUT',
      targetAt: String(row.targetAt),
      taskId: row.taskId === null ? null : Number(row.taskId),
      slotId: row.slotId === null ? null : Number(row.slotId),
      status: String(row.status),
    };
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
