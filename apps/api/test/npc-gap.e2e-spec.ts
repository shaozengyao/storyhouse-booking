import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuthService } from '../src/auth/auth.service';
import { Role } from '../src/common/enums/role.enum';
import { DatabaseService } from '../src/database/database.service';
import { StaffGapService } from '../src/modules/staff/staff-gap.service';
import { adminExecute } from './support/admin-db';

const NOTE = 'npc-gap-e2e';
/** 种子里的 NPC 人选（theme 1）：staff 2 / 3 / 4，均有 NPC 技能且本店在职 */
const NPC_STAFF_A = 4;
const NPC_STAFF_B = 3;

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

describe('门店 NPC 缺口最小闭环 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let gap: StaffGapService;
  let storeToken = '';
  let otherShopToken = '';
  let staffToken = '';
  let previousStaffFlag: string | undefined;

  let slotG = 0;
  let slotH = 0;
  let slotAlert = 0;
  let slotOverlap = 0;
  let staffAExtra = 0;
  let staffOverlap = 0;
  let staffInactive = 0;
  let staffOtherShop = 0;
  let inviteA = 0;

  async function signStaffToken(staffId: number, roles: Role[] = [Role.NPC]): Promise<string> {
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
       VALUES (1, 1, 1, ?, ?, 120, 30, 'MIXED', 4, 8, 128800, 16800, 'PUBLISHED', 'SELF', ?, ?)`,
      [startAt, minusMinutes(startAt, -120), note, startAt],
    )) as { insertId: number };
    return Number(result.insertId);
  }

  async function requireRole(slotId: number, roleType: string, count: number): Promise<void> {
    await adminExecute(
      `INSERT INTO slot_role_requirement (slot_id, role_type, role_count, difficulty)
       VALUES (?, ?, ?, 'B')`,
      [slotId, roleType, count],
    );
  }

  async function createTask(
    slotId: number,
    staffId: number,
    status: string,
    note: string,
    roleType = 'NPC',
  ): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO task
         (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
          status, assigned_by, assigned_at, note)
       VALUES (1, ?, ?, ?, '沈砚', 'B', 'PER_SHOW', 20000, ?, 1, ?, ?)`,
      [slotId, staffId, roleType, status, localAt(0), note],
    )) as { insertId: number };
    return Number(result.insertId);
  }

  async function createStaff(name: string, status: string, homeShopId = 1): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO staff (home_shop_id, name, phone, employment_type, per_show_fee, status, note)
       VALUES (?, ?, NULL, 'PART', 15000, ?, ?)`,
      [homeShopId, name, status, NOTE],
    )) as { insertId: number };
    const staffId = Number(result.insertId);
    await adminExecute(
      `INSERT INTO staff_skill (staff_id, theme_id, role_type, difficulty) VALUES (?, 1, 'NPC', 'C')`,
      [staffId],
    );
    return staffId;
  }

  async function cleanUp(): Promise<void> {
    if (!db) {
      return;
    }
    await adminExecute(`DELETE FROM npc_gap_invite WHERE shop_id = 1 AND slot_id IN (
      SELECT id FROM slot WHERE note LIKE ?)`, [`${NOTE}%`]);
    await adminExecute(`DELETE FROM staff_credit_log WHERE shop_id = 1 AND (
      task_id IN (SELECT id FROM task WHERE note = ?)
      OR ref_type = 'INVITE')`, [NOTE]);
    await adminExecute(`DELETE FROM task WHERE note = ?`, [NOTE]);
    await adminExecute(`DELETE FROM slot_role_requirement WHERE slot_id IN (
      SELECT id FROM slot WHERE note LIKE ?)`, [`${NOTE}%`]);
    await adminExecute(`DELETE FROM slot WHERE note LIKE ?`, [`${NOTE}%`]);
    for (const staffId of [staffAExtra, staffOverlap, staffInactive, staffOtherShop]) {
      if (staffId) {
        await adminExecute(`DELETE FROM staff_skill WHERE staff_id = ?`, [staffId]);
        await adminExecute(`DELETE FROM staff WHERE id = ?`, [staffId]);
      }
    }
    staffAExtra = 0;
    staffOverlap = 0;
    staffInactive = 0;
    staffOtherShop = 0;
    // 信用分回到基线，避免影响其他用例
    await adminExecute(`DELETE FROM staff_credit WHERE staff_id IN (2,3,4)`);
  }

  beforeAll(async () => {
    previousStaffFlag = process.env.V1_STAFF_NAMESPACE_ENABLED;
    process.env.V1_STAFF_NAMESPACE_ENABLED = 'true';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);
    gap = app.get(StaffGapService);

    await cleanUp();

    storeToken = (
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ phone: '13800000000', code: '123456' })
        .expect(200)
    ).body.data.accessToken;
    staffToken = await signStaffToken(NPC_STAFF_A);
    otherShopToken = await app.get(AuthService).signToken(
      {
        userId: '0',
        name: '跨店店长',
        phone: '',
        roles: [Role.SHOP_MANAGER],
        shopIds: ['2'],
      },
      3600,
    );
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

  it('AC-NPC-01 缺口 = 需求 − 已确认，PENDING 单列待确认且缺口不为负', async () => {
    const startAt = localAt(240);
    slotG = await createSlot(startAt, `${NOTE}-gap`);
    await requireRole(slotG, 'NPC', 2);
    await createTask(slotG, 2, 'CONFIRMED', NOTE);
    await createTask(slotG, NPC_STAFF_B, 'PENDING', NOTE);

    const response = await request(app.getHttpServer())
      .get(`/api/store/slots/${slotG}/staff-gap`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);

    const role = response.body.data.roles.find((item: { roleType: string }) => item.roleType === 'NPC');
    expect(role.required).toBe(2);
    expect(role.confirmed).toBe(1);
    expect(role.pending).toBe(1);
    expect(role.gap).toBe(1);
    expect(response.body.data.summary.gap).toBe(1);

    // 需求 1 / 已补 3：缺口不为负
    const overSlot = await createSlot(startAt, `${NOTE}-over`);
    await requireRole(overSlot, 'NPC', 1);
    await createTask(overSlot, 2, 'CONFIRMED', NOTE);
    await createTask(overSlot, NPC_STAFF_A, 'CHECKED_IN', NOTE);
    await createTask(overSlot, 5, 'DONE', NOTE);
    const over = await request(app.getHttpServer())
      .get(`/api/store/slots/${overSlot}/staff-gap`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    expect(over.body.data.summary.gap).toBe(0);
  });

  it('AC-NPC-02 候选池排除已派本场/时段冲突/非本店/非在职；跨店 403', async () => {
    staffInactive = await createStaff(`${NOTE}-离职`, 'INACTIVE');
    staffOtherShop = await createStaff(`${NOTE}-外店`, 'ACTIVE', 2);
    staffOverlap = await createStaff(`${NOTE}-冲突`, 'ACTIVE');
    slotOverlap = await createSlot(localAt(250), `${NOTE}-overlap`);
    await createTask(slotOverlap, staffOverlap, 'CONFIRMED', NOTE);

    const response = await request(app.getHttpServer())
      .get(`/api/store/slots/${slotG}/staff-gap`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    const role = response.body.data.roles.find((item: { roleType: string }) => item.roleType === 'NPC');
    const ids = role.candidates.map((item: { staffId: string }) => Number(item.staffId));

    expect(ids).not.toContain(2); // 已派本场
    expect(ids).not.toContain(NPC_STAFF_B); // 已派本场（PENDING）
    expect(ids).not.toContain(staffInactive);
    expect(ids).not.toContain(staffOtherShop);
    expect(ids).not.toContain(staffOverlap);
    expect(ids).toContain(NPC_STAFF_A);

    await request(app.getHttpServer())
      .get(`/api/store/slots/${slotG}/staff-gap`)
      .set('Authorization', `Bearer ${otherShopToken}`)
      .expect(403);
  });

  it('AC-NPC-03 候选人按信用分降序，同分按最近出勤降序', async () => {
    staffAExtra = await createStaff(`${NOTE}-高分`, 'ACTIVE');
    await adminExecute(
      `INSERT INTO staff_credit (staff_id, shop_id, score, last_attend_at)
       VALUES (?, 1, 118, ?)
       ON DUPLICATE KEY UPDATE score = 118, last_attend_at = VALUES(last_attend_at)`,
      [staffAExtra, minusMinutes(localAt(0), 60)],
    );

    const response = await request(app.getHttpServer())
      .get(`/api/store/slots/${slotG}/staff-gap`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    const role = response.body.data.roles.find((item: { roleType: string }) => item.roleType === 'NPC');
    const scores = role.candidates.map((item: { score: number }) => item.score);
    expect(scores[0]).toBe(118);
    expect([...scores].sort((a: number, b: number) => b - a)).toEqual(scores);
    expect(Number(role.candidates[0].staffId)).toBe(staffAExtra);
  });

  it('AC-NPC-04 同场同人只落 1 条 N-21，重复邀请不重复发送', async () => {
    const first = await request(app.getHttpServer())
      .post(`/api/store/slots/${slotG}/staff-gap/invite`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ roleType: 'NPC', staffIds: [NPC_STAFF_A] })
      .expect(200);
    expect(first.body.data.invited.length).toBe(1);
    expect(first.body.data.channel).toBe('MOCK_SENT');
    inviteA = Number(first.body.data.invited[0].inviteId);

    await request(app.getHttpServer())
      .post(`/api/store/slots/${slotG}/staff-gap/invite`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ roleType: 'NPC', staffIds: [NPC_STAFF_A] })
      .expect(200);

    const records = await db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM notification_record
        WHERE scene_code = 'N-21' AND slot_id = ? AND receiver_id = ?`,
      [slotG, NPC_STAFF_A],
    );
    expect(Number(records[0].total)).toBe(1);
  });

  it('AC-NPC-05 员工接受邀请后生成 CONFIRMED 替补任务，缺口即时 −1', async () => {
    const before = await request(app.getHttpServer())
      .get(`/api/store/slots/${slotG}/staff-gap`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    expect(before.body.data.summary.gap).toBe(1);

    const accepted = await request(app.getHttpServer())
      .post(`/api/staff/gap-invites/${inviteA}/respond`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ action: 'ACCEPT' })
      .expect(200);
    expect(accepted.body.data.status).toBe('ACCEPTED');
    const taskId = Number(accepted.body.data.taskId);

    const task = await db.queryOne<Record<string, unknown>>(
      `SELECT status, is_substitute AS isSubstitute, gap_source AS gapSource, role_type AS roleType
         FROM task WHERE id = ?`,
      [taskId],
    );
    expect(String(task?.status)).toBe('CONFIRMED');
    expect(Number(task?.isSubstitute)).toBe(1);
    expect(String(task?.gapSource)).toBe('NPC_GAP');
    expect(String(task?.roleType)).toBe('NPC');

    const after = await request(app.getHttpServer())
      .get(`/api/store/slots/${slotG}/staff-gap`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    expect(after.body.data.summary.gap).toBe(0);
  });

  it('AC-NPC-06 拒绝记录原因、缺口不变，24h 内不再邀请同场', async () => {
    const startAt = localAt(300);
    slotH = await createSlot(startAt, `${NOTE}-decline`);
    await requireRole(slotH, 'NPC', 1);

    const invited = await request(app.getHttpServer())
      .post(`/api/store/slots/${slotH}/staff-gap/invite`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ roleType: 'NPC', staffIds: [NPC_STAFF_A] })
      .expect(200);
    const inviteId = Number(invited.body.data.invited[0].inviteId);

    const declined = await request(app.getHttpServer())
      .post(`/api/staff/gap-invites/${inviteId}/respond`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ action: 'DECLINE', reason: '当天已有其他安排' })
      .expect(200);
    expect(declined.body.data.status).toBe('DECLINED');
    expect(declined.body.data.taskId).toBeNull();

    const stored = await db.queryOne<Record<string, unknown>>(
      `SELECT status, decline_reason AS declineReason FROM npc_gap_invite WHERE id = ?`,
      [inviteId],
    );
    expect(String(stored?.status)).toBe('DECLINED');
    expect(String(stored?.declineReason)).toContain('其他安排');

    const boardAfter = await request(app.getHttpServer())
      .get(`/api/store/slots/${slotH}/staff-gap`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    expect(boardAfter.body.data.summary.gap).toBe(1);

    const again = await request(app.getHttpServer())
      .post(`/api/store/slots/${slotH}/staff-gap/invite`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ roleType: 'NPC', staffIds: [NPC_STAFF_A] })
      .expect(200);
    expect(again.body.data.invited.length).toBe(0);
    expect(String(again.body.data.skipped[0].reason)).toContain('24');
  });

  it('AC-NPC-07 信用分只在四类事件变动，且每次写审计并可追溯到任务', async () => {
    const credit = await db.queryOne<Record<string, unknown>>(
      `SELECT score, accept_count AS acceptCount, decline_count AS declineCount
         FROM staff_credit WHERE staff_id = ?`,
      [NPC_STAFF_A],
    );
    // 接受 +1（N-21 邀请接受）、拒绝 −2（N-21 邀请拒绝）
    expect(Number(credit?.acceptCount)).toBe(1);
    expect(Number(credit?.declineCount)).toBe(1);

    const logs = await db.query<Record<string, unknown>>(
      `SELECT event, delta, ref_type AS refType, task_id AS taskId FROM staff_credit_log
        WHERE staff_id = ? ORDER BY id`,
      [NPC_STAFF_A],
    );
    expect(logs.map((row) => String(row.event))).toEqual(['ACCEPT', 'DECLINE']);
    expect(String(logs[0].refType)).toBe('INVITE');
    expect(logs[0].taskId).toBeTruthy();

    // 分数 = 基线 100 + 全部事件 delta（爽约等其它事件由扫描产生，按实际流水核算）
    const sum = logs.reduce((acc, row) => acc + Number(row.delta), 0);
    expect(Number(credit?.score)).toBe(100 + sum);

    const audits = await db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log
        WHERE action = 'STAFF_CREDIT_CHANGE' AND object_id = ?`,
      [NPC_STAFF_A],
    );
    expect(Number(audits[0].total)).toBeGreaterThanOrEqual(2);
  });

  it('AC-NPC-08 开场前 2h 缺口汇总只给店长发 1 条 N-22，缺口 0 不发', async () => {
    slotAlert = await createSlot(localAt(60), `${NOTE}-alert`);
    await requireRole(slotAlert, 'NPC', 2);

    const first = await gap.scanGapAlerts();
    expect(first).toBeGreaterThan(0);
    await gap.scanGapAlerts();

    const records = await db.query<{ total: number; receiverType: string }>(
      `SELECT COUNT(*) AS total, MAX(receiver_type) AS receiverType FROM notification_record
        WHERE scene_code = 'N-22' AND slot_id = ?`,
      [slotAlert],
    );
    expect(Number(records[0].total)).toBe(1);
    expect(String(records[0].receiverType)).toBe('USER_ACCOUNT');

    // 补齐后不再提醒：同场次已有 N-22 记录时扫描不再新增
    await createTask(slotAlert, 2, 'CONFIRMED', NOTE);
    await createTask(slotAlert, NPC_STAFF_B, 'CONFIRMED', NOTE);
    await gap.scanGapAlerts();
    const again = await db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM notification_record WHERE scene_code = 'N-22' AND slot_id = ?`,
      [slotAlert],
    );
    expect(Number(again[0].total)).toBe(1);
  });
});
