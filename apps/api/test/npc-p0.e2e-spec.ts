import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuthService } from '../src/auth/auth.service';
import { Role } from '../src/common/enums/role.enum';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

const NOTE = 'npc-p0-e2e';
/** 独立测试厅：避开演示内容包在 A/B/C 三厅的整点排期（uk_slot_room_start） */
const E2E_ROOM_ID = 90;

function localAt(offsetMinutes: number): string {
  const date = new Date(Date.now() + offsetMinutes * 60_000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:00`;
}

function minusMinutes(value: string, minutes: number): string {
  const base = new Date(`${value.replace(' ', 'T')}+08:00`);
  const date = new Date(base.getTime() - minutes * 60_000);
  const pad = (item: number) => String(item).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:00`;
}

describe('NPC 工作台 P0 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let playerToken = '';
  let staffToken = '';
  let targetToken = '';
  let managerToken = '';
  let previousStaffFlag: string | undefined;
  let slotA = 0;
  let taskA = 0;
  let slotB = 0;
  let taskB = 0;
  let swappedTaskId = 0;
  let slotD = 0;
  let taskD = 0;
  let leaveId = 0;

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

  async function createSlot(startAt: string, note: string): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, sale_mode,
          min_players, max_players, package_price, seat_price, status, source, note, published_at)
       VALUES (1, 1, ?, ?, ?, 120, 30, 'MIXED', 4, 8, 128800, 16800, 'PUBLISHED', 'SELF', ?, ?)`,
      [E2E_ROOM_ID, startAt, minusMinutes(startAt, -120), note, startAt],
    )) as { insertId: number };
    return Number(result.insertId);
  }

  async function createTask(
    slotId: number,
    status: string,
    note: string,
    staffId = 1,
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

  async function cleanUp(): Promise<void> {
    if (!db) {
      return;
    }
    await adminExecute(
      `DELETE FROM task_time_log WHERE task_id IN (SELECT id FROM task WHERE note = ?)`,
      [NOTE],
    );
    await adminExecute(
      `DELETE FROM staff_shift_request WHERE task_id IN (SELECT id FROM task WHERE note = ?)`,
      [NOTE],
    );
    if (swappedTaskId) {
      await adminExecute(`DELETE FROM staff_shift_request WHERE new_task_id = ?`, [swappedTaskId]);
      await adminExecute(`DELETE FROM task WHERE id = ?`, [swappedTaskId]);
      swappedTaskId = 0;
    }
    if (leaveId) {
      await adminExecute(`DELETE FROM staff_leave WHERE id = ?`, [leaveId]);
      leaveId = 0;
    }
    await adminExecute(`DELETE FROM task WHERE note = ?`, ['换班审批通过']);
    await adminExecute(`DELETE FROM task WHERE note = ?`, [NOTE]);
    await adminExecute(`DELETE FROM slot WHERE note LIKE ?`, [`${NOTE}%`]);
    await adminExecute('DELETE FROM room_theme WHERE room_id = ?', [E2E_ROOM_ID]);
    await adminExecute('DELETE FROM room WHERE id = ?', [E2E_ROOM_ID]);
    await adminExecute(`DELETE FROM staff_wechat_bind WHERE staff_id = 1`);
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

    // 独立测试厅：与演示排期解耦，避免「now + N 小时」恰好撞上整点种子场次
    await adminExecute(
      `INSERT IGNORE INTO room (id, shop_id, name, capacity, buffer_min, status, checklist_template_id, note)
       VALUES (?, 1, 'E2E·NPC 测试厅', 8, 30, 'IDLE', 1, ?)`,
      [E2E_ROOM_ID, NOTE],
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

    targetToken = await signStaffToken(2, [Role.DM]);
    managerToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13800000000', code: '123456' })
        .expect(200)
    ).body.data.accessToken;
  });

  afterAll(async () => {
    await cleanUp();
    if (app) {
      await app.close();
    }
    if (previousStaffFlag === undefined) {
      delete process.env.V1_STAFF_NAMESPACE_ENABLED;
    } else {
      process.env.V1_STAFF_NAMESPACE_ENABLED = previousStaffFlag;
    }
  });

  it('NPC-00 玩家令牌不能访问员工场次/结算接口', async () => {
    await request(app.getHttpServer())
      .get('/api/staff/schedule')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/staff/settlement')
      .set('Authorization', `Bearer ${playerToken}`)
      .expect(403);
  });

  it('AC-NPC-06 未配置 call time 按开场前 30 分钟展示', async () => {
    const startAt = localAt(180);
    slotA = await createSlot(startAt, `${NOTE}-a`);
    taskA = await createTask(slotA, 'CONFIRMED', NOTE);

    const response = await request(app.getHttpServer())
      .get('/api/staff/schedule')
      .query({ from: startAt.slice(0, 10), to: startAt.slice(0, 10) })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    const item = response.body.data.days
      .flatMap((day: { items: Array<Record<string, unknown>> }) => day.items)
      .find((row: { taskId: string }) => row.taskId === String(taskA));
    expect(item).toBeDefined();
    expect(item.defaultCallTime).toBe(true);
    expect(item.makeupMin).toBe(30);
    expect(String(item.callTime)).toContain(minusMinutes(startAt, 30).replace(' ', 'T'));
    expect(String(item.showAt)).toContain(startAt.replace(' ', 'T'));
  });

  it('AC-NPC-06 门店配置的 call time / 妆造 / 服装提示优先', async () => {
    const startAt = localAt(180);
    const callTime = minusMinutes(startAt, 40);
    await adminExecute(
      `UPDATE task
          SET call_time = ?, makeup_min = 45, costume_note = ?, release_at = ?,
              fee_base = 30000, fee_makeup = 5000, fee_transport = 2000, fee_wait = 1500
        WHERE id = ?`,
      [callTime, '自带黑皮鞋', minusMinutes(startAt, -150), taskA],
    );

    const response = await request(app.getHttpServer())
      .get(`/api/staff/tasks/${taskA}/timeline`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    expect(response.body.data.task.defaultCallTime).toBe(false);
    expect(String(response.body.data.task.callTime)).toContain(callTime.replace(' ', 'T'));
    expect(response.body.data.task.makeupMin).toBe(45);
    expect(response.body.data.task.costumeNote).toBe('自带黑皮鞋');
    expect(String(response.body.data.task.makeupEndAt)).toContain(
      minusMinutes(startAt, -5).replace(' ', 'T'),
    );
  });

  it('AC-NPC-11/12 到场/妆造/等戏/收工事件：顺序校验 + 同分钟幂等', async () => {
    const before = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskA}/time-logs`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ event: 'MAKEUP_START' })
      .expect(422);
    expect(before.body.message).toContain('先记录到场');

    const arrived = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskA}/time-logs`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ event: 'ARRIVED' })
      .expect(200);
    expect(arrived.body.data.taskStatus).toBe('CHECKED_IN');

    const again = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskA}/time-logs`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ event: 'ARRIVED' })
      .expect(200);
    expect(again.body.data.idempotent).toBe(true);
    expect(again.body.data.recordId).toBe(arrived.body.data.recordId);

    for (const event of ['MAKEUP_START', 'READY', 'STANDBY_START', 'STANDBY_END', 'SHOW_START', 'SHOW_END']) {
      await request(app.getHttpServer())
        .post(`/api/staff/tasks/${taskA}/time-logs`)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ event })
        .expect(200);
    }

    const released = await request(app.getHttpServer())
      .post(`/api/staff/tasks/${taskA}/time-logs`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ event: 'RELEASED' })
      .expect(200);
    expect(released.body.data.taskStatus).toBe('DONE');

    const timeline = await request(app.getHttpServer())
      .get(`/api/staff/tasks/${taskA}/timeline`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(timeline.body.data.logs.length).toBeGreaterThanOrEqual(7);
    expect(timeline.body.data.standby.minutes).toBeGreaterThanOrEqual(0);
  });

  it('AC-NPC-16/17 换班：发起 → 替班人接受 → 店长审批 → 原子改派', async () => {
    const startAt = localAt(300);
    slotB = await createSlot(startAt, `${NOTE}-b`);
    taskB = await createTask(slotB, 'CONFIRMED', NOTE);
    await adminExecute(`UPDATE task SET call_time = ? WHERE id = ?`, [minusMinutes(startAt, 30), taskB]);

    const created = await request(app.getHttpServer())
      .post(`/api/staff/shifts/tasks/${taskB}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ reason: 'TEMPORARY', note: '临时出差', toStaffId: 2 })
      .expect(200);
    expect(created.body.data.status).toBe('PENDING');

    const responded = await request(app.getHttpServer())
      .post(`/api/staff/shifts/${created.body.data.requestId}/respond`)
      .set('Authorization', `Bearer ${targetToken}`)
      .send({ action: 'ACCEPT' })
      .expect(200);
    expect(responded.body.data.status).toBe('TARGET_ACCEPTED');

    const approved = await request(app.getHttpServer())
      .post(`/api/staff/shifts/${created.body.data.requestId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '同意换班，注意交接角色卡' })
      .expect(200);
    expect(approved.body.data.status).toBe('APPROVED');
    swappedTaskId = Number(approved.body.data.newTaskId);

    const original = await adminExecute(`SELECT status FROM task WHERE id = ?`, [taskB]);
    expect((original as Array<{ status: string }>)[0].status).toBe('REPLACED');

    const swapped = await adminExecute(
      `SELECT staff_id AS staffId, status, substitute_for_task_id AS substituteFor FROM task WHERE id = ?`,
      [swappedTaskId],
    );
    const row = (swapped as Array<{ staffId: number; status: string; substituteFor: number }>)[0];
    expect(Number(row.staffId)).toBe(2);
    expect(row.status).toBe('CONFIRMED');
    expect(Number(row.substituteFor)).toBe(taskB);
  });

  it('AC-NPC-17 已过换班截止（开场前 2 小时）不能自行发起', async () => {
    const startAt = localAt(60);
    const slotId = await createSlot(startAt, `${NOTE}-c`);
    const taskId = await createTask(slotId, 'CONFIRMED', NOTE);
    await adminExecute(`UPDATE task SET call_time = ? WHERE id = ?`, [minusMinutes(startAt, 30), taskId]);

    const response = await request(app.getHttpServer())
      .post(`/api/staff/shifts/tasks/${taskId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ reason: 'TEMPORARY' })
      .expect(422);
    expect(response.body.message).toContain('换班截止');

    await adminExecute(`DELETE FROM task WHERE id = ?`, [taskId]);
    await adminExecute(`DELETE FROM slot WHERE id = ?`, [slotId]);
  });

  it('AC-NPC-25 结算单：场费+妆造+交通计入合计，等戏只展示不计费', async () => {
    const month = localAt(0).slice(0, 7);
    const response = await request(app.getHttpServer())
      .get('/api/staff/settlement')
      .query({ month })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    const item = response.body.data.items.find(
      (row: { taskId: string }) => row.taskId === String(taskA),
    );
    expect(item).toBeDefined();
    expect(item.feeBase).toBe(30000);
    expect(item.feeMakeup).toBe(5000);
    expect(item.feeTransport).toBe(2000);
    expect(item.total).toBe(37000);
    expect(item.detailSum).toBe(37000);
    expect(item.waitCounted).toBe(false);
    expect(item.consistent).toBe(true);
    expect(response.body.data.consistent).toBe(true);
  });

  it('AC-NPC-25 结算明细含计算口径，越权查他人结算 403', async () => {
    const detail = await request(app.getHttpServer())
      .get(`/api/staff/settlement/${taskA}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    expect(detail.body.data.formula).toContain('37000');
    expect(detail.body.data.waitMinutes).toBeGreaterThanOrEqual(0);

    // 用本套件自建的他人任务（staffToken=员工 1）验证越权；不依赖 seed 任务的自增 ID
    await request(app.getHttpServer())
      .get(`/api/staff/settlement/${taskA}`)
      .set('Authorization', `Bearer ${targetToken}`)
      .expect(403);
  });

  it('AC-NPC-18 请假联动：受影响任务转待改派，批准后该时段禁止再派单', async () => {
    const startAt = localAt(600);
    slotD = await createSlot(startAt, `${NOTE}-d`);
    taskD = await createTask(slotD, 'PENDING', NOTE);

    const created = await request(app.getHttpServer())
      .post('/api/staff/leaves')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        type: 'PERSONAL',
        startAt: minusMinutes(startAt, 60),
        endAt: minusMinutes(startAt, -180),
        reason: '连续拍摄需要休息一天',
        conflictAck: true,
      })
      .expect(200);
    leaveId = Number(created.body.data.leaveId);

    const approved = await request(app.getHttpServer())
      .post(`/api/staff/leaves/${leaveId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: '同意，任务转店长改派' })
      .expect(200);
    expect(approved.body.data.affectedTaskIds).toContain(String(taskD));

    const task = await adminExecute(`SELECT status FROM task WHERE id = ?`, [taskD]);
    expect((task as Array<{ status: string }>)[0].status).toBe('DECLINED');

    const assign = await request(app.getHttpServer())
      .post(`/api/slots/${slotD}/assign`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ roleType: 'DM', staffId: '1' })
      .expect(422);
    expect(assign.body.message).toContain('请假');
  });
});
