import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuthService } from '../src/auth/auth.service';
import { Role } from '../src/common/enums/role.enum';
import { dailyAttendanceCode } from '../src/modules/staff/attendance-code';
import { StaffAttendanceService } from '../src/modules/staff/staff-attendance.service';
import { StaffLeaveService } from '../src/modules/staff/staff-leave.service';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

const NOTE = 'b21-e2e';
const SITE_NAME = 'b21-site';

function localAt(offsetMinutes: number): string {
  const date = new Date(Date.now() + offsetMinutes * 60_000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:00`;
}

function localDate(offsetDays: number): string {
  return localAt(offsetDays * 24 * 60).slice(0, 10);
}

/**
 * 「今日」时段：now+offset 若跨日（深夜跑 e2e），收敛到当天 23:50。
 * 保证 `/api/staff/tasks` 的 today 列表与上班打卡窗口不随墙钟抖动。
 */
function todaySlotAt(offsetMinutes: number): string {
  const value = localAt(offsetMinutes);
  const today = localDate(0);
  return value.slice(0, 10) === today ? value : `${today} 23:50:00`;
}

/**
 * 固定「业务日 + 明确时刻」的场次开始时间。
 * 纯接单/冲突类夹具不依赖墙钟，放在远离 seed 演示场次的业务日，
 * 避免 now±N 在任意时刻扫到演示任务（seed 今日/次日 19:00 有已确认任务）。
 */
function businessSlotAt(dayOffset: number, hour: number, minute = 0): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${localDate(dayOffset)} ${pad(hour)}:${pad(minute)}:00`;
}

describe('B2-1 员工自助 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let playerToken = '';
  let staffToken = '';
  let managerToken = '';
  let taskTodayId = 0;
  let slotTodayId = 0;
  let previousStaffFlag: string | undefined;
  let soleManagerStaffId = 0;
  let platformTicketNo = '';
  /** seed 演示任务快照：套件运行期间临时挪开，避免与 now 附近的夹具窗口冲突 */
  let parkedSeedTasks: Array<{ id: number; status: string }> = [];
  /** 专用场地：todaySlotAt(90) 等 now±N 场次在部分时段会正好落在 seed 场次上，独立 room 规避唯一键冲突 */
  let testRoomId = 0;

  /** 直接签发员工令牌（用于"他人"跨员工断言，避免再走一次微信绑定） */
  async function signStaffToken(staffId: number, roles: Role[] = [Role.DM]): Promise<string> {
    return app.get(AuthService).signToken(
      {
        userId: '0',
        name: `员工${staffId}`,
        phone: '',
        roles,
        shopIds: ['1'],
        scope: 'staff',
        staffId: String(staffId),
        staffShopId: '1',
      },
      3600,
    );
  }

  async function createSlot(startAt: string, note = NOTE): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, sale_mode,
          min_players, max_players, package_price, seat_price, status, source, note, published_at)
       VALUES (1, 1, ?, ?, ?, 120, 30, 'MIXED', 4, 8, 128800, 16800, 'PUBLISHED', 'SELF', ?, ?)`,
      [testRoomId, startAt, localAtFrom(startAt, 120), note, startAt],
    )) as { insertId: number };
    return Number(result.insertId);
  }

  function localAtFrom(value: string, minutes: number): string {
    const base = new Date(`${value.replace(' ', 'T')}+08:00`);
    return localAtFixed(base.getTime() + minutes * 60_000);
  }

  function localAtFixed(timestamp: number): string {
    const date = new Date(timestamp);
    const pad = (item: number) => String(item).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
      date.getHours(),
    )}:${pad(date.getMinutes())}:00`;
  }

  async function createTask(
    slotId: number,
    status: string,
    staffId = 1,
    note = NOTE,
  ): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO task
         (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
          status, assigned_by, assigned_at, note)
       VALUES (1, ?, ?, 'DM', '林深', 'B', 'PER_SHOW', 30000, ?, 1, ?, ?)`,
      [slotId, staffId, status, localAt(0), note],
    )) as { insertId: number };
    return Number(result.insertId);
  }

  /**
   * seed 演示数据会在「今日/次日 19:00」给员工 1 留一条已确认任务。
   * 本套件的接单/打卡夹具围绕 now 构造，任意时刻都可能与该窗口重叠；
   * 运行期间把这条演示任务临时挪出 CONFIRMED（不删除），结束时原样还原。
   */
  async function parkSeedTasks(): Promise<void> {
    parkedSeedTasks = await db.query<{ id: number; status: string }>(
      `SELECT k.id, k.status
         FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE k.staff_id = 1 AND s.note = '__seed__'
          AND k.status IN ('CONFIRMED','CHECKED_IN')`,
    );
    if (!parkedSeedTasks.length) {
      return;
    }
    const marks = parkedSeedTasks.map(() => '?').join(',');
    await adminExecute(
      `UPDATE task SET status = 'DECLINED' WHERE id IN (${marks})`,
      parkedSeedTasks.map((item) => Number(item.id)),
    );
  }

  async function restoreSeedTasks(): Promise<void> {
    for (const item of parkedSeedTasks) {
      await adminExecute(`UPDATE task SET status = ? WHERE id = ?`, [item.status, item.id]);
    }
    parkedSeedTasks = [];
  }

  beforeAll(async () => {
    previousStaffFlag = process.env.V1_STAFF_NAMESPACE_ENABLED;
    process.env.V1_STAFF_NAMESPACE_ENABLED = 'true';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    await cleanUp();
    await parkSeedTasks();
    await adminExecute(
      `DELETE FROM room_theme WHERE room_id IN (SELECT id FROM room WHERE note = 'b2-1-e2e')`,
    );
    await adminExecute(`DELETE FROM room WHERE note = 'b2-1-e2e'`);
    const room = (await adminExecute(
      `INSERT INTO room (shop_id, name, capacity, buffer_min, status, checklist_template_id, note)
       VALUES (1, ?, 8, 30, 'IDLE', 1, 'b2-1-e2e')`,
      [`b2-1-e2e-room-${Date.now()}`],
    )) as { insertId: number };
    testRoomId = Number(room.insertId);
    await adminExecute('INSERT INTO room_theme (room_id, theme_id) VALUES (?, 1)', [testRoomId]);
    await adminExecute(
      `INSERT INTO shop_attendance_site (shop_id, name, site_type, geo_lat, geo_lng, radius_m, status)
       VALUES (1, ?, 'FRONT', 31.230400, 121.473700, 200, 'ACTIVE')`,
      [SITE_NAME],
    );

    playerToken = (
      await request(app.getHttpServer())
        .post('/api/mini/auth/login')
        .send({ code: 'demo' })
        .expect(201)
    ).body.data.token;

    staffToken = (
      await request(app.getHttpServer())
        .post('/api/staff/auth/bind')
        .set('Authorization', `Bearer ${playerToken}`)
        .send({ scene: 'bind:1', phone: '13800000003', smsCode: '123456' })
        .expect(200)
    ).body.data.accessToken;

    managerToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13800000000', code: '123456' })
        .expect(200)
    ).body.data.accessToken;
  });

  afterAll(async () => {
    await restoreSeedTasks();
    await cleanUp();
    await app.close();
    if (previousStaffFlag === undefined) {
      delete process.env.V1_STAFF_NAMESPACE_ENABLED;
    } else {
      process.env.V1_STAFF_NAMESPACE_ENABLED = previousStaffFlag;
    }
  });

  async function cleanUp(): Promise<void> {
    if (!db) {
      return;
    }
    await adminExecute(`DELETE FROM staff_wechat_bind WHERE staff_id = 1`);
    await adminExecute(`DELETE FROM staff_makeup_request WHERE staff_id = 1`);
    await adminExecute(`DELETE FROM staff_attendance WHERE staff_id = 1`);
    await adminExecute(`DELETE FROM staff_attendance WHERE staff_id = 2`);
    await adminExecute(`DELETE FROM staff_leave WHERE staff_id = 1`);
    if (soleManagerStaffId) {
      await adminExecute(`DELETE FROM staff_leave WHERE staff_id = ?`, [soleManagerStaffId]);
      await adminExecute(`DELETE FROM staff WHERE id = ?`, [soleManagerStaffId]);
      soleManagerStaffId = 0;
    }
    if (platformTicketNo) {
      const ticket = await db.queryOne<{ id: number }>(
        `SELECT id FROM ops_ticket WHERE ticket_no = ?`,
        [platformTicketNo],
      );
      if (ticket) {
        await adminExecute(`DELETE FROM ops_ticket_action WHERE ticket_id = ?`, [ticket.id]);
        await adminExecute(`DELETE FROM ops_ticket WHERE id = ?`, [ticket.id]);
      }
      platformTicketNo = '';
    }
    // 兜底清理上次中断留下的平台工单与店长档案
    const staleTickets = await db.query<{ id: number }>(
      `SELECT id FROM ops_ticket WHERE subject LIKE '唯一店长请假待平台确认%'`,
    );
    for (const ticket of staleTickets) {
      await adminExecute(`DELETE FROM ops_ticket_action WHERE ticket_id = ?`, [ticket.id]);
      await adminExecute(`DELETE FROM ops_ticket WHERE id = ?`, [ticket.id]);
    }
    await adminExecute(`DELETE FROM staff WHERE name = 'b21-店长甲'`);
    await adminExecute(`DELETE FROM staff WHERE home_shop_id = 99`);
    await adminExecute(`DELETE FROM shop WHERE id = 99`);
    await adminExecute(
      `DELETE FROM task
        WHERE note = ?
           OR slot_id IN (SELECT id FROM slot WHERE note = ?)
           OR (staff_id = 1 AND note IN ('员工拒单，等待店长改派','请假获批，待店长改派'))`,
      [NOTE, NOTE],
    );
    await adminExecute(`DELETE FROM slot WHERE note = ?`, [NOTE]);
    await adminExecute(`DELETE FROM shop_attendance_site WHERE name = ?`, [SITE_NAME]);
    if (testRoomId) {
      await adminExecute('DELETE FROM room_theme WHERE room_id = ?', [testRoomId]);
      await adminExecute('DELETE FROM room WHERE id = ?', [testRoomId]);
      testRoomId = 0;
    }
  }

  it('AC-05 玩家令牌访问员工接口返回 403', async () => {
    await request(app.getHttpServer())
      .get('/api/staff/me')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(403);
  });

  it('AC-04 员工令牌读玩家订单返回 403，不返回订单字段', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/mini/orders')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);
    expect(response.body.data).toBeNull();
  });

  it('AC-02 扫码绑定成功，/staff/me 返回本人档案', async () => {
    const me = await request(app.getHttpServer())
      .get('/api/staff/me')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(me.body.data.name).toBe('阿杰');
    expect(me.body.data.shopName).toBeTruthy();
    expect(me.body.data.role).toBe('DM');
    expect(me.body.data.phoneMasked).toContain('****');
    expect(me.body.data.canApprove).toBe(false);
  });

  it('AC-03 绑定失败：手机号不在本店员工名单', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/staff/auth/bind')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ scene: 'bind:1', phone: '13800000099', smsCode: '123456' })
      .expect(409);
    expect(response.body.message).toContain('未找到');
  });

  it('AC-07/08 接单成功且重复接单幂等', async () => {
    slotTodayId = await createSlot(todaySlotAt(90));
    taskTodayId = await createTask(slotTodayId, 'PENDING');

    const list = await request(app.getHttpServer())
      .get('/api/staff/tasks')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(list.body.data.items.some((item: { id: string }) => item.id === String(taskTodayId))).toBe(true);

    const accepted = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskTodayId}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(200);
    expect(accepted.body.data.status).toBe('ACCEPTED');

    const again = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskTodayId}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(200);
    expect(again.body.data.idempotent).toBe(true);
  });

  it('AC-06 只能看本人任务：他人任务 403', async () => {
    const otherSlot = await createSlot(localAt(200));
    const otherTask = await createTask(otherSlot, 'PENDING', 2);
    await request(app.getHttpServer())
      .get(`/api/staff/tasks/${otherTask}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);
  });

  it('AC-09/10 拒单 → 待改派并保留原任务，生成新的待接任务', async () => {
    const slotId = await createSlot(localAt(400));
    const taskId = await createTask(slotId, 'PENDING');

    const rejected = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskId}/reject`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ reason: 'TEMPORARY', remark: '临时家里有事' })
      .expect(200);
    expect(rejected.body.data.status).toBe('PENDING_REASSIGN');
    expect(rejected.body.data.replacementTaskId).toBeTruthy();

    const detail = await request(app.getHttpServer())
      .get(`/api/staff/tasks/${taskId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(detail.body.data.status).toBe('PENDING_REASSIGN');

    const replacement = await request(app.getHttpServer())
      .get(`/api/staff/tasks/${rejected.body.data.replacementTaskId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(replacement.body.data.status).toBe('OPEN');
  });

  it('AC-13/16 定位打卡成功且重复打卡幂等', async () => {
    const first = await request(app.getHttpServer())
      .post('/api/staff/attendance/check-in')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ source: 'GPS', lat: 31.2304, lng: 121.4737, accuracy: 20 })
      .expect(200);
    expect(first.body.data.status).toBe('CHECKED_IN');
    expect(first.body.data.taskId).toBe(String(taskTodayId));

    const second = await request(app.getHttpServer())
      .post('/api/staff/attendance/check-in')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ source: 'GPS', lat: 31.2304, lng: 121.4737, accuracy: 20 })
      .expect(200);
    expect(second.body.data.idempotent).toBe(true);
    expect(second.body.data.recordId).toBe(first.body.data.recordId);
  });

  it('AC-14 定位越界 422 并给出距离', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/staff/attendance/check-in')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ source: 'GPS', lat: 31.2404, lng: 121.4737, accuracy: 20 })
      .expect(422);
    expect(response.body.message).toContain('米');
  });

  it('AC-13 门店码打卡：正确码幂等，错误码 422', async () => {
    const today = localDate(0).replace(/-/g, '');
    const code = dailyAttendanceCode(1, localDate(0), process.env.JWT_SECRET as string);
    const ok = await request(app.getHttpServer())
      .post('/api/staff/attendance/check-in')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ source: 'QR', scene: `att:1:${today}:${code}` })
      .expect(200);
    expect(ok.body.data.idempotent).toBe(true);

    await request(app.getHttpServer())
      .post('/api/staff/attendance/check-in')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ source: 'QR', scene: `att:1:${today}:00000000` })
      .expect(422);
  });

  it('AC-11 完成后收入条目出现，且合计=明细之和', async () => {
    const completed = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskTodayId}/complete`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(200);
    expect(completed.body.data.status).toBe('DONE');

    // 夹具：下班打卡只对 findNearestTask 返回的「进行中任务（CONFIRMED/CHECKED_IN）」
    // 校验 end_at∈[now−60min, now+60min]。这里造一条「刚结束且已完成」的任务，并把该员工
    // now±4h 内其余活跃任务收敛为 DONE，使打卡走「没有进行中任务」的常规分支（bizDate=今天、
    // 不参与场次窗口校验），不再依赖时间窗抖动或场次时长。
    const endedSlotId = await createSlot(localAt(-150));
    const endedTaskId = await createTask(endedSlotId, 'CHECKED_IN');
    await adminExecute(`UPDATE task SET status = 'DONE' WHERE id = ?`, [endedTaskId]);
    await adminExecute(
      `UPDATE task k JOIN slot s ON s.id = k.slot_id
          SET k.status = 'DONE'
        WHERE k.staff_id = 1 AND k.status IN ('CONFIRMED','CHECKED_IN') AND k.id <> ?
          AND s.start_at BETWEEN ? AND ?`,
      [endedTaskId, localAt(-240), localAt(240)],
    );

    await request(app.getHttpServer())
      .post('/api/staff/attendance/check-out')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ source: 'QR', scene: `att:1:${localDate(0).replace(/-/g, '')}:${dailyAttendanceCode(
        1,
        localDate(0),
        process.env.JWT_SECRET as string,
      )}` })
      .expect(200);

    const income = await request(app.getHttpServer())
      .get('/api/staff/income')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    const sum = income.body.data.items.reduce(
      (total: number, item: { amount: number }) => total + item.amount,
      0,
    );
    expect(income.body.data.totalAmount).toBe(sum);
    expect(
      income.body.data.items.some(
        (item: { taskId: string; amount: number }) =>
          item.taskId === String(taskTodayId) && item.amount === 30000,
      ),
    ).toBe(true);
    expect(income.body.data.notice).toContain('不构成工资单');
  });

  it('AC-15 窗口外打卡 422 并引导补卡', async () => {
    const slotId = await createSlot(localAt(180));
    await createTask(slotId, 'CONFIRMED');
    const response = await request(app.getHttpServer())
      .post('/api/staff/attendance/check-in')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ source: 'GPS', lat: 31.2304, lng: 121.4737 })
      .expect(422);
    expect(response.body.message).toContain('补卡');
  });

  it('AC-18/19/20 请假：无冲突直接提交；有冲突需确认；审批通过后任务转待改派', async () => {
    const noConflict = await request(app.getHttpServer())
      .post('/api/staff/leaves')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        type: 'PERSONAL',
        startAt: `${localDate(1)} 06:00`,
        endAt: `${localDate(1)} 08:00`,
        reason: '家中有事需要处理',
      })
      .expect(200);
    expect(noConflict.body.data.status).toBe('PENDING');

    const approved = await request(app.getHttpServer())
      .post(`/api/staff/leaves/${noConflict.body.data.leaveId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '同意' })
      .expect(200);
    expect(approved.body.data.status).toBe('APPROVED');

    const conflictSlot = await createSlot(`${localDate(1)} 10:00:00`);
    const conflictTask = await createTask(conflictSlot, 'PENDING');

    const blocked = await request(app.getHttpServer())
      .post('/api/staff/leaves')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        type: 'SICK',
        startAt: `${localDate(1)} 10:00`,
        endAt: `${localDate(1)} 12:00`,
        reason: '身体不适需要就医',
      })
      .expect(422);
    expect(blocked.body.data.conflicts.length).toBeGreaterThan(0);

    const withAck = await request(app.getHttpServer())
      .post('/api/staff/leaves')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        type: 'SICK',
        startAt: `${localDate(1)} 10:00`,
        endAt: `${localDate(1)} 12:00`,
        reason: '身体不适需要就医',
        conflictAck: true,
      })
      .expect(200);
    expect(withAck.body.data.status).toBe('PENDING');

    const approvedConflict = await request(app.getHttpServer())
      .post(`/api/staff/leaves/${withAck.body.data.leaveId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '同意，已安排改派' })
      .expect(200);
    expect(approvedConflict.body.data.affectedTaskIds).toContain(String(conflictTask));

    const taskRow = await db.queryOne<{ status: string }>(`SELECT status FROM task WHERE id = ?`, [
      conflictTask,
    ]);
    expect(taskRow?.status).toBe('DECLINED');
  });

  it('AC-21/22 驳回理由必填 ≥5 字；非店长不能审批', async () => {
    const leave = await request(app.getHttpServer())
      .post('/api/staff/leaves')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        type: 'PERSONAL',
        startAt: `${localDate(1)} 14:00`,
        endAt: `${localDate(1)} 15:00`,
        reason: '需要外出处理事务',
      })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/staff/leaves/${leave.body.data.leaveId}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: '不行' })
      .expect(400);

    const rejected = await request(app.getHttpServer())
      .post(`/api/staff/leaves/${leave.body.data.leaveId}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: '该时段人手不足，请改期' })
      .expect(200);
    expect(rejected.body.data.status).toBe('REJECTED');

    const pendingAsStaff = await request(app.getHttpServer())
      .get('/api/staff/leaves/pending')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);
    expect(pendingAsStaff.body.code).toBe(40300);
  });

  it('AC-17 补卡申请：提交 → 店长通过 → 生成补卡记录；驳回给理由', async () => {
    const appeal = await request(app.getHttpServer())
      .post('/api/staff/attendance/appeals')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        date: localDate(-1),
        type: 'OUT',
        actualTime: `${localDate(-1)} 21:30`,
        reason: '昨晚下班忘记打卡',
      })
      .expect(200);
    expect(appeal.body.data.status).toBe('PENDING');

    const approved = await request(app.getHttpServer())
      .post(`/api/staff/attendance/appeals/${appeal.body.data.appealId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '已核实' })
      .expect(200);
    expect(approved.body.data.status).toBe('APPROVED');
    expect(approved.body.data.attendanceId).toBeTruthy();

    const second = await request(app.getHttpServer())
      .post('/api/staff/attendance/appeals')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        date: localDate(-2),
        type: 'IN',
        actualTime: `${localDate(-2)} 13:00`,
        reason: '到场忘记打卡',
      })
      .expect(200);

    const rejected = await request(app.getHttpServer())
      .post(`/api/staff/attendance/appeals/${second.body.data.appealId}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: '当天没有排班记录' })
      .expect(200);
    expect(rejected.body.data.status).toBe('REJECTED');

    const month = await request(app.getHttpServer())
      .get(`/api/staff/attendance?month=${localDate(0).slice(0, 7)}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(
      month.body.data.appeals.some(
        (item: { id: string }) => item.id === String(second.body.data.appealId),
      ),
    ).toBe(true);
  });

  it('P0-01 同一微信重复绑定同一档案幂等 200，令牌过期后仍可重绑', async () => {
    const again = await request(app.getHttpServer())
      .post('/api/staff/auth/bind')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ scene: 'bind:1', phone: '13800000003', smsCode: '123456' })
      .expect(200);
    expect(again.body.data.accessToken).toBeTruthy();
    expect(again.body.data.staff.staffId).toBe('1');

    // 模拟 7 天免登已过期：重绑必须仍成功并顺延
    await adminExecute(`UPDATE staff_wechat_bind SET expire_at = '2020-01-01 00:00:00' WHERE staff_id = 1`);
    const rebind = await request(app.getHttpServer())
      .post('/api/staff/auth/bind')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ scene: 'bind:1', phone: '13800000003', smsCode: '123456' })
      .expect(200);
    expect(rebind.body.data.accessToken).toBeTruthy();
    const bind = await db.queryOne<{ expireAt: string }>(
      `SELECT expire_at AS expireAt FROM staff_wechat_bind WHERE staff_id = 1 AND status = 'ACTIVE'`,
    );
    expect(bind?.expireAt).toBeTruthy();
    expect(String(bind?.expireAt).slice(0, 4)).not.toBe('2020');
  });

  it('P0-01 同一微信绑定另一门店档案仍返回 409', async () => {
    await adminExecute(
      `INSERT INTO shop (id, name, city, address, phone, business_open_time, business_close_time)
       VALUES (99, 'b21-跨店店', '上海', '测试地址 1 号', '021-00000000', '10:00:00', '22:00:00')`,
    );
    await adminExecute(
      `INSERT INTO staff (home_shop_id, name, phone, status)
       VALUES (99, 'b21-跨店员工', '13800000077', 'ACTIVE')`,
    );
    const response = await request(app.getHttpServer())
      .post('/api/staff/auth/bind')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ scene: 'bind:99', phone: '13800000077', smsCode: '123456' })
      .expect(409);
    expect(response.body.message).toContain('跨店');
  });

  it('P0-01 邀请码绑定：店长取 6 位码后可绑定，格式错误 422', async () => {
    const codeRes = await request(app.getHttpServer())
      .get('/api/store/staff/attendance-code')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const inviteCode = codeRes.body.data.inviteCode;
    expect(inviteCode).toMatch(/^\d{6}$/);

    const bound = await request(app.getHttpServer())
      .post('/api/staff/auth/bind')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ code: inviteCode, phone: '13800000003', smsCode: '123456' })
      .expect(200);
    expect(bound.body.data.staff.staffId).toBe('1');

    const invalid = await request(app.getHttpServer())
      .post('/api/staff/auth/bind')
      .set('Authorization', `Bearer ${playerToken}`)
      .send({ code: 'abcdef', phone: '13800000003', smsCode: '123456' })
      .expect(400);
    expect(String(invalid.body.message)).toContain('邀请码');
  });

  it('P1-01 任务列表 today/tomorrow/date 三种入口均 200 且日期正确', async () => {
    const today = await request(app.getHttpServer())
      .get('/api/staff/tasks')
      .query({ scope: 'today' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(today.body.data.date).toBe(localDate(0));

    const tomorrow = await request(app.getHttpServer())
      .get('/api/staff/tasks')
      .query({ scope: 'tomorrow' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(tomorrow.body.data.date).toBe(localDate(1));

    const byDate = await request(app.getHttpServer())
      .get('/api/staff/tasks')
      .query({ date: localDate(1) })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(byDate.body.data.date).toBe(localDate(1));

    // 默认（不带参数）等价 today
    const fallback = await request(app.getHttpServer())
      .get('/api/staff/tasks')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(fallback.body.data.date).toBe(localDate(0));
  });

  it('P1-01 冲突接单进入挂起：OPEN+PENDING，他人 409 TASK_HELD，店长确认转 ACCEPTED', async () => {
    const baseSlot = await createSlot(businessSlotAt(10, 9));
    const baseTask = await createTask(baseSlot, 'PENDING');
    await request(app.getHttpServer())
      .post(`/api/staff/tasks/${baseTask}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(200);

    const conflictSlot = await createSlot(businessSlotAt(10, 10));
    const conflictTask = await createTask(conflictSlot, 'PENDING');

    const blocked = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${conflictTask}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(409);
    expect(blocked.body.data.conflicts.length).toBeGreaterThan(0);

    const held = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${conflictTask}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ confirmConflict: true })
      .expect(200);
    expect(held.body.data.status).toBe('PENDING_CONFIRM');
    expect(held.body.data.holdExpiresAt).toBeTruthy();

    const row = await db.queryOne<Record<string, unknown>>(
      `SELECT status, conflict_hold AS conflictHold, hold_by_staff_id AS holdByStaffId,
              hold_expires_at AS holdExpiresAt
         FROM task WHERE id = ?`,
      [conflictTask],
    );
    // 挂起期间任务仍算未分配：库内主状态保持 PENDING/OPEN（员工视角统一为 OPEN）
    expect(['PENDING', 'OPEN']).toContain(String(row?.status));
    expect(row?.status).not.toBe('CONFIRMED');
    expect(row?.conflictHold).toBe('PENDING');
    expect(Number(row?.holdByStaffId)).toBe(1);
    expect(row?.holdExpiresAt).toBeTruthy();

    const otherToken = await signStaffToken(2);
    const held409 = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${conflictTask}/accept`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({})
      .expect(409);
    expect(held409.body.data.errorCode).toBe('TASK_HELD');

    const confirmed = await request(app.getHttpServer())
      .post(`/api/store/tasks/${conflictTask}/hold/confirm`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    expect(confirmed.body.data.status).toBe('CONFIRMED');

    const after = await db.queryOne<Record<string, unknown>>(
      `SELECT status, staff_id AS staffId, conflict_hold AS conflictHold FROM task WHERE id = ?`,
      [conflictTask],
    );
    expect(after?.status).toBe('CONFIRMED');
    expect(Number(after?.staffId)).toBe(1);
    expect(after?.conflictHold).toBe('NONE');
  });

  it('P1-01 店长改派挂起任务：原任务 PENDING_REASSIGN，生成新的待接任务', async () => {
    const baseSlot = await createSlot(businessSlotAt(11, 9));
    const baseTask = await createTask(baseSlot, 'PENDING');
    await request(app.getHttpServer())
      .post(`/api/staff/tasks/${baseTask}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(200);

    const conflictSlot = await createSlot(businessSlotAt(11, 10));
    const conflictTask = await createTask(conflictSlot, 'PENDING');
    await request(app.getHttpServer())
      .post(`/api/staff/tasks/${conflictTask}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ confirmConflict: true })
      .expect(200);

    const reassigned = await request(app.getHttpServer())
      .post(`/api/store/tasks/${conflictTask}/hold/reassign`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(201);
    expect(reassigned.body.data.status).toBe('PENDING_REASSIGN');
    expect(reassigned.body.data.replacementTaskId).toBeTruthy();

    const original = await db.queryOne<Record<string, unknown>>(
      `SELECT status, conflict_hold AS conflictHold FROM task WHERE id = ?`,
      [conflictTask],
    );
    expect(original?.status).toBe('DECLINED');
    expect(original?.conflictHold).toBe('RELEASED');

    const replacement = await db.queryOne<Record<string, unknown>>(
      `SELECT status, substitute_for_task_id AS substituteFor FROM task WHERE id = ?`,
      [reassigned.body.data.replacementTaskId],
    );
    expect(replacement?.status).toBe('OPEN');
    expect(Number(replacement?.substituteFor)).toBe(conflictTask);

    const employeeView = await request(app.getHttpServer())
      .get(`/api/staff/tasks/${conflictTask}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(employeeView.body.data.status).toBe('PENDING_REASSIGN');
  });

  it('P1-01 挂起到期自动释放：RELEASED + 任务回 OPEN + SYSTEM 审计', async () => {
    const baseSlot = await createSlot(businessSlotAt(12, 9));
    const baseTask = await createTask(baseSlot, 'PENDING');
    await request(app.getHttpServer())
      .post(`/api/staff/tasks/${baseTask}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(200);

    const conflictSlot = await createSlot(businessSlotAt(12, 10));
    const conflictTask = await createTask(conflictSlot, 'PENDING');
    await request(app.getHttpServer())
      .post(`/api/staff/tasks/${conflictTask}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ confirmConflict: true })
      .expect(200);

    // 构造已过期挂起（确定性，不依赖等待）
    await adminExecute(`UPDATE task SET hold_expires_at = '2020-01-01 00:00:00' WHERE id = ?`, [
      conflictTask,
    ]);

    await request(app.getHttpServer())
      .get('/api/staff/tasks')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    const released = await db.queryOne<Record<string, unknown>>(
      `SELECT status, conflict_hold AS conflictHold, hold_by_staff_id AS holdByStaffId
         FROM task WHERE id = ?`,
      [conflictTask],
    );
    expect(['PENDING', 'OPEN']).toContain(String(released?.status));
    expect(released?.status).not.toBe('CONFIRMED');
    expect(released?.conflictHold).toBe('RELEASED');
    expect(released?.holdByStaffId).toBeNull();

    const audit = await db.queryOne<Record<string, unknown>>(
      `SELECT actor_id AS actorId, app_source AS appSource FROM audit_log
        WHERE action = 'STAFF_TASK_HOLD_EXPIRED' AND object_id = ?
        ORDER BY id DESC LIMIT 1`,
      [conflictTask],
    );
    expect(audit?.appSource).toBe('SYSTEM');
    expect(audit?.actorId).toBeNull();
  });

  it('P1-01 同一员工第二条挂起被拦；撤销后可重新发起', async () => {
    const baseSlot = await createSlot(businessSlotAt(13, 9));
    const baseTask = await createTask(baseSlot, 'PENDING');
    await request(app.getHttpServer())
      .post(`/api/staff/tasks/${baseTask}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(200);

    const slotA = await createSlot(businessSlotAt(13, 10));
    const slotB = await createSlot(businessSlotAt(13, 10, 30));
    const taskA = await createTask(slotA, 'PENDING');
    const taskB = await createTask(slotB, 'PENDING');

    await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskA}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ confirmConflict: true })
      .expect(200);

    const blocked = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskB}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ confirmConflict: true })
      .expect(409);
    expect(blocked.body.data.errorCode).toBe('TASK_HELD_EXISTS');

    const cancelled = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskA}/hold/cancel`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(200);
    expect(cancelled.body.data.conflictHold).toBe('RELEASED');

    await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskB}/accept`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ confirmConflict: true })
      .expect(200);

    const audit = await db.queryOne<Record<string, unknown>>(
      `SELECT action FROM audit_log WHERE action = 'STAFF_TASK_HOLD_CANCEL' AND object_id = ?
        ORDER BY id DESC LIMIT 1`,
      [taskA],
    );
    expect(audit?.action).toBe('STAFF_TASK_HOLD_CANCEL');
  });

  it('P1-02 门店端打卡码：店长可取当日码，员工 403', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/store/staff/attendance-code')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const today = localDate(0);
    expect(response.body.data.code).toBe(
      dailyAttendanceCode(1, today, process.env.JWT_SECRET as string),
    );
    expect(response.body.data.scene).toBe(
      `att:1:${today.replace(/-/g, '')}:${response.body.data.code}`,
    );

    await request(app.getHttpServer())
      .get('/api/store/staff/attendance-code')
      .query({ shopId: '1' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);
  });

  it('P1-03 唯一店长本人请假生成平台工单，可由受控脚本确认', async () => {
    const inserted = (await adminExecute(
      `INSERT INTO staff (user_id, home_shop_id, name, phone, status)
       VALUES (1, 1, 'b21-店长甲', '13800000000', 'ACTIVE')`,
    )) as { insertId: number };
    soleManagerStaffId = Number(inserted.insertId);
    const soleToken = await signStaffToken(soleManagerStaffId, [Role.SHOP_MANAGER]);

    const created = await request(app.getHttpServer())
      .post('/api/staff/leaves')
      .set('Authorization', `Bearer ${soleToken}`)
      .send({
        type: 'PERSONAL',
        startAt: `${localDate(2)} 09:00`,
        endAt: `${localDate(2)} 18:00`,
        reason: '店长本人请假，店内无他人可审批',
      })
      .expect(200);
    platformTicketNo = created.body.data.platformTicketNo;
    expect(platformTicketNo).toMatch(/^OPS-/);

    const ticket = await db.queryOne<Record<string, unknown>>(
      `SELECT id, type, status FROM ops_ticket WHERE ticket_no = ?`,
      [platformTicketNo],
    );
    expect(ticket?.type).toBe('LEAVE_PLATFORM_CONFIRM');
    expect(ticket?.status).toBe('PENDING_CONFIRM');

    const list = await request(app.getHttpServer())
      .get('/api/staff/leaves')
      .set('Authorization', `Bearer ${soleToken}`)
      .expect(200);
    expect(
      list.body.data.items.some(
        (item: { platformTicketNo?: string }) => item.platformTicketNo === platformTicketNo,
      ),
    ).toBe(true);

    // 与运维脚本同一入口
    const leaves = app.get(StaffLeaveService);
    const confirmed = await leaves.confirmPlatformTicket(platformTicketNo, '验收确认');
    expect(confirmed.status).toBe('APPROVED');

    const closed = await db.queryOne<Record<string, unknown>>(
      `SELECT status FROM ops_ticket WHERE ticket_no = ?`,
      [platformTicketNo],
    );
    expect(closed?.status).toBe('CLOSED');
    const action = await db.queryOne<Record<string, unknown>>(
      `SELECT action FROM ops_ticket_action WHERE ticket_id = ? ORDER BY id DESC LIMIT 1`,
      [ticket?.id],
    );
    expect(action?.action).toBe('CLOSE');
    const audit = await db.queryOne<Record<string, unknown>>(
      `SELECT app_source AS appSource FROM audit_log
        WHERE action = 'STAFF_LEAVE_PLATFORM_CONFIRM' ORDER BY id DESC LIMIT 1`,
    );
    expect(audit?.appSource).toBe('OPS');
  });

  it('P1-04 缺下班卡：判定 + 日结 MISSING_OUT + 补卡回填 VALID', async () => {
    const workDate = localDate(-3);
    const slotId = await createSlot(`${workDate} 10:00:00`);
    const taskId = await createTask(slotId, 'DONE');
    await adminExecute(
      `INSERT INTO staff_attendance
         (shop_id, staff_id, biz_date, attendance_type, punch_at, source, task_id, slot_id, status)
       VALUES (1, 1, ?, 'IN', ?, 'SHOP_CODE', ?, ?, 'VALID')`,
      [workDate, `${workDate} 09:55:00`, taskId, slotId],
    );

    const month = await request(app.getHttpServer())
      .get('/api/staff/attendance')
      .query({ month: workDate.slice(0, 7) })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(
      month.body.data.missingOuts.some((item: { date: string }) => item.date === workDate),
    ).toBe(true);

    const attendance = app.get(StaffAttendanceService);
    expect(await attendance.settleMissingOuts()).toBeGreaterThan(0);

    const out = await db.queryOne<Record<string, unknown>>(
      `SELECT id, status, source FROM staff_attendance
        WHERE staff_id = 1 AND biz_date = ? AND attendance_type = 'OUT' AND task_key = ?`,
      [workDate, taskId],
    );
    expect(out?.status).toBe('MISSING_OUT');
    expect(out?.source).toBe('SYSTEM');

    // 幂等：再跑一次不重复写入
    expect(await attendance.settleMissingOuts()).toBe(0);

    const appeal = await request(app.getHttpServer())
      .post('/api/staff/attendance/appeals')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        date: workDate,
        type: 'OUT',
        actualTime: `${workDate} 12:10`,
        reason: '下班忘记打卡，申请补卡',
      })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/staff/attendance/appeals/${appeal.body.data.appealId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '已核实' })
      .expect(200);

    const updated = await db.queryOne<Record<string, unknown>>(
      `SELECT status, source FROM staff_attendance WHERE id = ?`,
      [out?.id],
    );
    expect(updated?.status).toBe('VALID');
    expect(updated?.source).toBe('MAKEUP');
  });

  it('P2 下班打卡上界：场次结束 60 分钟后拒绝，引导补卡', async () => {
    // 用员工 2 隔离：员工 1 还有其它最近场次会干扰 findNearestTask
    const otherToken = await signStaffToken(2);
    const slotStart = localAt(-230);
    const slotId = await createSlot(slotStart);
    const taskId = await createTask(slotId, 'CHECKED_IN', 2);
    // 业务日跟随场次而非墙钟：00:xx 时 now-230 落到前一天，考勤记录必须写同一天，
    // 否则 check-out 查不到上班卡会误报「请先完成上班打卡」（不写死 today）。
    const bizDate = slotStart.slice(0, 10);
    await adminExecute(
      `INSERT INTO staff_attendance
         (shop_id, staff_id, biz_date, attendance_type, punch_at, source, task_id, slot_id, status)
       VALUES (1, 2, ?, 'IN', ?, 'SHOP_CODE', ?, ?, 'VALID')`,
      [bizDate, `${bizDate} 09:00:00`, taskId, slotId],
    );

    const response = await request(app.getHttpServer())
      .post('/api/staff/attendance/check-out')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ source: 'GPS', lat: 31.2304, lng: 121.4737, accuracy: 20 })
      .expect(422);
    expect(response.body.message).toContain('已过下班打卡时间');
  });

  it('P2 MISSING_OUT 已记录后再次下班打卡不假成功', async () => {
    const otherToken = await signStaffToken(2);
    const slotStart = localAt(-130);
    const slotId = await createSlot(slotStart);
    const taskId = await createTask(slotId, 'CHECKED_IN', 2);
    // 同上：业务日取场次开始日，避免 00:xx 负分钟跨日后与 today 错位
    const bizDate = slotStart.slice(0, 10);
    await adminExecute(
      `INSERT INTO staff_attendance
         (shop_id, staff_id, biz_date, attendance_type, punch_at, source, task_id, slot_id, status)
       VALUES (1, 2, ?, 'IN', ?, 'SHOP_CODE', ?, ?, 'VALID')`,
      [bizDate, `${bizDate} 09:00:00`, taskId, slotId],
    );
    await adminExecute(
      `INSERT INTO staff_attendance
         (shop_id, staff_id, biz_date, attendance_type, punch_at, source, task_id, slot_id,
          status, remark)
       VALUES (1, 2, ?, 'OUT', ?, 'SYSTEM', ?, ?, 'MISSING_OUT', '缺下班卡，日结自动记录')`,
      [bizDate, localAt(-10), taskId, slotId],
    );

    const response = await request(app.getHttpServer())
      .post('/api/staff/attendance/check-out')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ source: 'GPS', lat: 31.2304, lng: 121.4737, accuracy: 20 })
      .expect(422);
    expect(response.body.message).toContain('缺下班卡');
  });

  it('P1 请假支持调休（COMPENSATORY）类型', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/staff/leaves')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        type: 'COMPENSATORY',
        startAt: `${localDate(5)} 09:00`,
        endAt: `${localDate(5)} 18:00`,
        reason: '加班调休，提前报备店长',
      })
      .expect(200);
    expect(created.body.data.leaveId).toBeTruthy();

    const list = await request(app.getHttpServer())
      .get('/api/staff/leaves')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(
      list.body.data.items.some(
        (item: { id: string; type: string }) =>
          item.id === created.body.data.leaveId && item.type === 'COMPENSATORY',
      ),
    ).toBe(true);
  });

  it('AC-24 开关关闭时 /api/staff/* 全部 404', async () => {
    const previous = process.env.V1_STAFF_NAMESPACE_ENABLED;
    process.env.V1_STAFF_NAMESPACE_ENABLED = 'false';
    try {
      await request(app.getHttpServer())
        .get('/api/staff/me')
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(404);
    } finally {
      process.env.V1_STAFF_NAMESPACE_ENABLED = previous;
    }
  });
});
