import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { dailyAttendanceCode } from '../src/modules/staff/attendance-code';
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

describe('B2-1 员工自助 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let playerToken = '';
  let staffToken = '';
  let managerToken = '';
  let taskTodayId = 0;
  let slotTodayId = 0;
  let previousStaffFlag: string | undefined;

  async function createSlot(startAt: string, note = NOTE): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, sale_mode,
          min_players, max_players, package_price, seat_price, status, source, note, published_at)
       VALUES (1, 1, 1, ?, ?, 120, 30, 'MIXED', 4, 8, 128800, 16800, 'PUBLISHED', 'SELF', ?, ?)`,
      [startAt, localAtFrom(startAt, 120), note, startAt],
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

  beforeAll(async () => {
    previousStaffFlag = process.env.V1_STAFF_NAMESPACE_ENABLED;
    process.env.V1_STAFF_NAMESPACE_ENABLED = 'true';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);

    await cleanUp();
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
    await cleanUp();
    await app.close();
    if (previousStaffFlag === undefined) {
      delete process.env.V1_STAFF_NAMESPACE_ENABLED;
    } else {
      process.env.V1_STAFF_NAMESPACE_ENABLED = previousStaffFlag;
    }
  });

  async function cleanUp(): Promise<void> {
    await adminExecute(`DELETE FROM staff_wechat_bind WHERE staff_id = 1`);
    await adminExecute(`DELETE FROM staff_makeup_request WHERE staff_id = 1`);
    await adminExecute(`DELETE FROM staff_attendance WHERE staff_id = 1`);
    await adminExecute(`DELETE FROM staff_leave WHERE staff_id = 1`);
    await adminExecute(
      `DELETE FROM task
        WHERE note = ?
           OR (staff_id = 1 AND note IN ('员工拒单，等待店长改派','请假获批，待店长改派'))`,
      [NOTE],
    );
    await adminExecute(`DELETE FROM slot WHERE note = ?`, [NOTE]);
    await adminExecute(`DELETE FROM shop_attendance_site WHERE name = ?`, [SITE_NAME]);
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
    slotTodayId = await createSlot(localAt(90));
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
