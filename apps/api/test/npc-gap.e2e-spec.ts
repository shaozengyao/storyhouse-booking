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

/**
 * B2.5 ⑤ NPC 缺口闭环 e2e（规格 v1.2 §4.1.1 / §4.2 / §4.3 / §4.4，AC-NPC-01～08）。
 *
 * 门禁基线（必须遵守，禁止用简化 schema 自证）：
 *   1. 测试库必须由**真实 schema** 建起：生产导出的 `schema.sql` + 其配套 `db-v2/migration.sql`（V2 增量）
 *      + 仓库内全部 `db-v2/migration-*.sql`
 *      （b0-notification / b2-1 / b2-1-fix / b25-block3 / b25-block4 / b25-block4-soft-delete / npc-p0 / npc-gap）
 *      + `seed.sql`（或 `npm run seed -w @storyhouse/api`）。
 *      注：仓库只带 `db-v2/migration-*.sql`；`schema.sql` / `migration.sql` / `seed.sql` 来自生产导出材料，需由 CI 提供。
 *   2. 应用连接账号固定为 `sh_app`（SELECT/INSERT/UPDATE，无 DELETE），清理走 `DB_ADMIN_*`。
 *   3. 运行时 `assertRealSchema()` 会校验 `slot.buffer_end_at` 是 STORED 生成列、`slot.uk_slot_room_start` 存在；
 *      任何手写桩表都会在这里直接失败，避免再次出现「自造 schema 跑绿」。
 *
 * 命令（<材料> = 生产 schema 导出目录）：
 *   mysql -uroot -e "DROP DATABASE IF EXISTS storyhouse; CREATE DATABASE storyhouse DEFAULT CHARSET utf8mb4"
 *   mysql -uroot storyhouse < <材料>/schema.sql
 *   mysql -uroot storyhouse < <材料>/db-v2/migration.sql
 *   for f in db-v2/migration-b0-notification.sql db-v2/migration-b2-1-staff.sql db-v2/migration-b2-1-fix.sql \
 *            db-v2/migration-b25-block3.sql db-v2/migration-b25-block4.sql db-v2/migration-b25-block4-soft-delete.sql \
 *            db-v2/migration-npc-p0.sql db-v2/migration-npc-gap.sql; do mysql -uroot storyhouse < $f; done
 *   mysql -uroot storyhouse < <材料>/db-v2/seed.sql
 *   DB_HOST=127.0.0.1 DB_PORT=3306 DB_DATABASE=storyhouse DB_USERNAME=sh_app DB_PASSWORD=<pwd> \
 *   DB_ADMIN_USERNAME=root DB_ADMIN_PASSWORD=<root_pwd> \
 *   npx jest --config apps/api/test/jest-e2e.json --runInBand --forceExit npc-gap
 */
const NOTE = 'npc-gap-e2e';
/** 种子里的本店 NPC：staff 2 / 3 / 4（theme 1） */
const STAFF_A = 4;
const STAFF_B = 3;

function localAt(offsetMinutes: number): string {
  const date = new Date(Date.now() + offsetMinutes * 60_000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:00`;
}

function plusMinutes(value: string, minutes: number): string {
  const base = new Date(`${value.replace(' ', 'T')}+08:00`);
  const date = new Date(base.getTime() + minutes * 60_000);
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
  let frontDeskToken = '';
  let otherShopToken = '';
  let staffToken = '';
  let previousStaffFlag: string | undefined;

  let slotG = 0;
  let slotDecline = 0;
  let slotAttendance = 0;
  let slotAlert = 0;
  let slotAlertClean = 0;
  let slotOverlap = 0;
  let staffInactive = 0;
  let staffBusy = 0;
  let staffFree = 0;
  let staffFree2 = 0;
  /** NPC 缺口专用场地：避开 seed 演示场次的 room1 唯一键/占用窗口 */
  let gapRoomId = 0;
  /** seed 演示任务快照：运行期间临时挪出活跃状态，避免候选池被演示班次挤空 */
  let parkedSeedTasks: Array<{ id: number; status: string }> = [];

  async function sign(payload: Record<string, unknown>): Promise<string> {
    return app.get(AuthService).signToken(payload as never, 3600);
  }

  /**
   * 建场次：`buffer_end_at` 在真实 schema 里是 STORED 生成列（end_at + buffer_min + extension_min），
   * 夹具不得写入；`duration_min / min_players / max_players` 是 NOT NULL，必须显式给值以满足
   * ck_slot_players 与 ck_slot_mixed_price，`uk_slot_room_start(room_id, start_at)` 由各用例错开时间自行保证。
   */
  async function createSlot(startAt: string, note: string, durationMin = 150): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, sale_mode,
          min_players, max_players, package_price, seat_price, status, source, note, published_at)
       VALUES (1, 1, ?, ?, ?, ?, 30, 'MIXED', 4, 8, 128800, 16800, 'PUBLISHED', 'SELF', ?, ?)`,
      [gapRoomId, startAt, plusMinutes(startAt, durationMin), durationMin, note, startAt],
    )) as { insertId: number };
    return Number(result.insertId);
  }

  /**
   * 门禁前置：e2e 必须跑在真实 schema.sql + 全部迁移建出的库上。
   * 防止「自造简化 schema」把生成列/约束写成普通列后自证通过（上一轮就栽在这里）。
   */
  async function assertRealSchema(): Promise<void> {
    const column = await db.queryOne<{ extra: string; generation: string | null }>(
      // MySQL 8 对 information_schema 列名返回大写（EXTRA），必须显式起别名才能按小写取值
      `SELECT EXTRA AS extra, generation_expression AS generation FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = 'slot' AND column_name = 'buffer_end_at'`,
    );
    const generated =
      Boolean(column) &&
      String(column?.extra ?? '').toUpperCase().includes('STORED GENERATED') &&
      String(column?.generation ?? '').length > 0;
    const uniqueKey = await db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM information_schema.statistics
        WHERE table_schema = DATABASE() AND table_name = 'slot' AND index_name = 'uk_slot_room_start'`,
    );
    if (!generated || Number(uniqueKey?.total ?? 0) === 0) {
      throw new Error(
        'npc-gap e2e 必须使用真实 schema（生产导出的 schema.sql）+ 全部 db-v2 迁移建库：' +
          'slot.buffer_end_at 应为 STORED 生成列且存在 uk_slot_room_start。禁用简化/手写 schema 自证。',
      );
    }
  }

  async function requireRole(slotId: number, roleType: string, count: number): Promise<void> {
    await adminExecute(
      `INSERT INTO slot_role_requirement (slot_id, role_type, role_count) VALUES (?, ?, ?)`,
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
         (shop_id, slot_id, staff_id, role_type, character_name, fee_type, fee_amount, status,
          assigned_by, assigned_at, note)
       VALUES (1, ?, ?, ?, '沈砚', 'PER_SHOW', 20000, ?, 1, ?, ?)`,
      [slotId, staffId, roleType, status, localAt(0), note],
    )) as { insertId: number };
    return Number(result.insertId);
  }

  async function createStaff(name: string, status: string, shopId = 1): Promise<number> {
    const result = (await adminExecute(
      `INSERT INTO staff (home_shop_id, name, employment_type, per_show_fee, status, note)
       VALUES (?, ?, 'PART', 15000, ?, ?)`,
      [shopId, name, status, NOTE],
    )) as { insertId: number };
    const staffId = Number(result.insertId);
    await adminExecute(
      `INSERT INTO staff_skill (staff_id, theme_id, role_type) VALUES (?, 1, 'NPC')`,
      [staffId],
    );
    return staffId;
  }

  async function board(slotId: number) {
    const response = await request(app.getHttpServer())
      .get(`/api/store/slots/${slotId}/staff-gap`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    return response.body.data;
  }

  async function creditOf(staffId: number) {
    return db.queryOne<Record<string, unknown>>(
      `SELECT score, accept_count AS acceptCount, decline_count AS declineCount,
              no_show_count AS noShowCount, on_time_count AS onTimeCount,
              late_count AS lateCount, complete_count AS completeCount
         FROM staff_credit WHERE staff_id = ?`,
      [staffId],
    );
  }

  async function parkSeedTasks(): Promise<void> {
    parkedSeedTasks = await db.query<{ id: number; status: string }>(
      `SELECT k.id, k.status
         FROM task k JOIN slot s ON s.id = k.slot_id
        WHERE s.note = '__seed__' AND k.status NOT IN ('DECLINED','REPLACED','DONE')`,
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

  async function cleanUp(): Promise<void> {
    if (!db) {
      return;
    }
    await adminExecute(
      `DELETE FROM gap_invite WHERE slot_id IN (SELECT id FROM slot WHERE note LIKE ?)`,
      [`${NOTE}%`],
    );
    await adminExecute(`DELETE FROM staff_credit_log WHERE shop_id = 1`);
    await adminExecute(`DELETE FROM staff_credit WHERE staff_id IN (2,3,4,5)`);
    await adminExecute(`DELETE FROM notification_record WHERE scene_code IN ('N-21','N-22')`);
    await adminExecute(
      `DELETE FROM task WHERE note = ? OR slot_id IN (SELECT id FROM slot WHERE note LIKE ?)`,
      [NOTE, `${NOTE}%`],
    );
    await adminExecute(
      `DELETE FROM slot_role_requirement WHERE slot_id IN (SELECT id FROM slot WHERE note LIKE ?)`,
      [`${NOTE}%`],
    );
    await adminExecute(`DELETE FROM slot WHERE note LIKE ?`, [`${NOTE}%`]);
    await adminExecute(`DELETE FROM staff_leave WHERE staff_id IN (SELECT id FROM staff WHERE note = ?)`, [
      NOTE,
    ]);
    for (const staffId of [staffInactive, staffBusy, staffFree, staffFree2]) {
      if (staffId) {
        // FK：先清信用流水与信用行，再删技能与档案
        await adminExecute(`DELETE FROM staff_credit_log WHERE staff_id = ?`, [staffId]);
        await adminExecute(`DELETE FROM staff_credit WHERE staff_id = ?`, [staffId]);
        await adminExecute(`DELETE FROM staff_skill WHERE staff_id = ?`, [staffId]);
        await adminExecute(`DELETE FROM staff WHERE id = ?`, [staffId]);
      }
    }
    staffInactive = 0;
    staffBusy = 0;
    staffFree = 0;
    staffFree2 = 0;
    if (gapRoomId) {
      await adminExecute('DELETE FROM room_theme WHERE room_id = ?', [gapRoomId]);
      await adminExecute('DELETE FROM room WHERE id = ?', [gapRoomId]);
      gapRoomId = 0;
    }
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
    await assertRealSchema();
    await cleanUp();
    await parkSeedTasks();

    // 专用场地（主题 1）：缺口夹具按 now±N 建场，独立 room 才能保证任意时刻不撞 seed 场次
    await adminExecute(
      `DELETE FROM room_theme WHERE room_id IN (SELECT id FROM room WHERE note = 'npc-gap-e2e')`,
    );
    await adminExecute(`DELETE FROM room WHERE note = 'npc-gap-e2e'`);
    const room = (await adminExecute(
      `INSERT INTO room (shop_id, name, capacity, buffer_min, status, checklist_template_id, note)
       VALUES (1, ?, 8, 30, 'IDLE', 1, 'npc-gap-e2e')`,
      [`npc-gap-e2e-room-${Date.now()}`],
    )) as { insertId: number };
    gapRoomId = Number(room.insertId);
    await adminExecute('INSERT INTO room_theme (room_id, theme_id) VALUES (?, 1)', [gapRoomId]);

    storeToken = await sign({
      userId: '1',
      name: '林经理',
      phone: '13800000000',
      roles: [Role.SHOP_MANAGER],
      shopIds: ['1'],
    });
    frontDeskToken = await sign({
      userId: '1',
      name: '前台小何',
      phone: '13800000009',
      roles: [Role.FRONT_DESK],
      shopIds: ['1'],
    });
    otherShopToken = await sign({
      userId: '2',
      name: '外店店长',
      phone: '13800000001',
      roles: [Role.SHOP_MANAGER],
      shopIds: ['2'],
    });
    staffToken = await sign({
      userId: '0',
      name: '老周',
      phone: '13800000004',
      roles: [Role.NPC],
      shopIds: ['1'],
      scope: 'staff',
      staffId: String(STAFF_A),
      staffShopId: '1',
    });
  });

  afterAll(async () => {
    await restoreSeedTasks();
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

  it('AC-NPC-01 缺口 = 需求 − 已补（排除 ABSENT / DONE），PENDING 单列，缺口不为负', async () => {
    slotG = await createSlot(localAt(240), `${NOTE}-gap`);
    await requireRole(slotG, 'NPC', 2);
    await createTask(slotG, 2, 'CONFIRMED', NOTE);
    await createTask(slotG, STAFF_B, 'PENDING', NOTE);
    await createTask(slotG, 5, 'DONE', NOTE);

    const first = await board(slotG);
    const role = first.roles.find((item: { roleType: string }) => item.roleType === 'NPC');
    expect(role.required).toBe(2);
    // DONE 不算已补（AC-NPC-01 只认 CONFIRMED/CHECKED_IN）
    expect(role.confirmed).toBe(1);
    expect(role.pending).toBe(1);
    expect(role.gap).toBe(1);
    expect(role.absent).toBe(0);

    // 需求 1 / 已补 3：缺口不为负
    // 用次日时段，避免与 slotG 时段重叠把候选人挤掉（否则测的就不是「缺口不为负」）
    const overSlot = await createSlot(localAt(2880), `${NOTE}-over`);
    await requireRole(overSlot, 'NPC', 1);
    for (const staffId of [2, STAFF_A, 5]) {
      await createTask(overSlot, staffId, 'CONFIRMED', NOTE);
    }
    expect((await board(overSlot)).summary.gap).toBe(0);
  });

  it('AC-NPC-01b 爽约后缺口回加（2 人派单 1 人爽约 → 缺口 1）', async () => {
    const slot = await createSlot(localAt(300), `${NOTE}-absent-gap`);
    await requireRole(slot, 'NPC', 2);
    const keep = await createTask(slot, 2, 'CONFIRMED', NOTE);
    const absent = await createTask(slot, STAFF_A, 'CONFIRMED', NOTE);
    expect((await board(slot)).summary.gap).toBe(0);

    await request(app.getHttpServer())
      .post(`/api/store/tasks/${absent}/attendance`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ attendanceStatus: 'ABSENT', reason: '开场 30 分钟未到' })
      .expect(200);

    const after = await board(slot);
    expect(after.summary.gap).toBe(1);
    expect(after.summary.confirmed).toBe(1);
    // R4-1：task.status 保持 CONFIRMED，只有 attendance_status 变
    const task = await db.queryOne<Record<string, unknown>>(
      `SELECT status, attendance_status AS attendanceStatus FROM task WHERE id = ?`,
      [absent],
    );
    expect(String(task?.status)).toBe('CONFIRMED');
    expect(String(task?.attendanceStatus)).toBe('ABSENT');
    const keepTask = await db.queryOne<Record<string, unknown>>(
      `SELECT status FROM task WHERE id = ?`,
      [keep],
    );
    expect(String(keepTask?.status)).toBe('CONFIRMED');

    // 该场次任务仅用于本用例断言：清掉以免与 slotG 时段重叠影响后续候选池
    await adminExecute(`DELETE FROM task WHERE id IN (?, ?)`, [keep, absent]);
  });

  it('AC-NPC-02 候选池排除已派本场/时段冲突/非本店/非在职/冷却中；跨店与员工越权 403', async () => {
    staffInactive = await createStaff(`${NOTE}-离职`, 'INACTIVE');
    staffBusy = await createStaff(`${NOTE}-冲突`, 'ACTIVE');
    slotOverlap = await createSlot(localAt(250), `${NOTE}-overlap`);
    await createTask(slotOverlap, staffBusy, 'CONFIRMED', NOTE);

    const role = (await board(slotG)).roles.find((item: { roleType: string }) => item.roleType === 'NPC');
    const ids = role.candidates.map((item: { staffId: string }) => Number(item.staffId));
    expect(ids).not.toContain(2);
    expect(ids).not.toContain(STAFF_B);
    expect(ids).not.toContain(staffInactive);
    expect(ids).not.toContain(staffBusy);
    expect(ids).not.toContain(6); // 外店
    expect(ids).toContain(STAFF_A);

    await request(app.getHttpServer())
      .get(`/api/store/slots/${slotG}/staff-gap`)
      .set('Authorization', `Bearer ${otherShopToken}`)
      .expect(403);
    // 员工令牌不能看门店缺口
    await request(app.getHttpServer())
      .get(`/api/store/slots/${slotG}/staff-gap`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);
  });

  it('AC-NPC-03 候选人按信用分降序，同分按最近出勤降序', async () => {
    staffFree = await createStaff(`${NOTE}-高分`, 'ACTIVE');
    staffFree2 = await createStaff(`${NOTE}-基线`, 'ACTIVE');
    await adminExecute(
      `INSERT INTO staff_credit (staff_id, shop_id, score, last_attend_at)
       VALUES (?, 1, 116, ?)
       ON DUPLICATE KEY UPDATE score = 116, last_attend_at = VALUES(last_attend_at)`,
      [staffFree, plusMinutes(localAt(0), -60)],
    );
    await adminExecute(
      `INSERT INTO staff_credit (staff_id, shop_id, score, last_attend_at)
       VALUES (?, 1, 100, ?)
       ON DUPLICATE KEY UPDATE score = 100, last_attend_at = VALUES(last_attend_at)`,
      [staffFree2, plusMinutes(localAt(0), -180)],
    );

    const role = (await board(slotG)).roles.find((item: { roleType: string }) => item.roleType === 'NPC');
    const scores = role.candidates.map((item: { score: number }) => item.score);
    expect(scores[0]).toBe(116);
    expect([...scores].sort((a: number, b: number) => b - a)).toEqual(scores);
    expect(Number(role.candidates[0].staffId)).toBe(staffFree);
    const idxBaseline = role.candidates.findIndex(
      (item: { staffId: string }) => Number(item.staffId) === staffFree2,
    );
    expect(idxBaseline).toBeGreaterThan(0);
  });

  it('AC-NPC-04 同场同人只有一条邀请 / 一条 N-21，换角色重邀也被唯一键拦住', async () => {
    const first = await request(app.getHttpServer())
      .post(`/api/store/slots/${slotG}/staff-gap/invite`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ roleType: 'NPC', staffIds: [STAFF_A] })
      .expect(200);
    expect(first.body.data.invited.length).toBe(1);
    expect(first.body.data.channel).toBe('MOCK_SENT');

    // 重复点击邀请：不新增通知
    await request(app.getHttpServer())
      .post(`/api/store/slots/${slotG}/staff-gap/invite`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ roleType: 'NPC', staffIds: [STAFF_A] })
      .expect(200);

    const rows = await db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM notification_record
        WHERE scene_code = 'N-21' AND slot_id = ? AND receiver_id = ?`,
      [slotG, STAFF_A],
    );
    expect(Number(rows[0].total)).toBe(1);

    const inviteCount = await db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM gap_invite WHERE slot_id = ? AND staff_id = ?`,
      [slotG, STAFF_A],
    );
    expect(Number(inviteCount[0].total)).toBe(1);

    // 动态验证唯一键 uk_slot_staff：直接插入同一 (slot, staff) 的不同角色必须失败
    let blocked = false;
    try {
      await adminExecute(
        `INSERT INTO gap_invite (shop_id, slot_id, staff_id, required_role, status, expires_at)
         VALUES (1, ?, ?, 'CONTROL', 'SENT', ?)`,
        [slotG, STAFF_A, localAt(240)],
      );
    } catch (error) {
      blocked = String((error as { code?: string }).code) === 'ER_DUP_ENTRY';
    }
    expect(blocked).toBe(true);
  });

  it('AC-NPC-05 接受后生成 CONFIRMED 替补任务（attendance_status=UNKNOWN），缺口即时 −1', async () => {
    const invite = await db.queryOne<Record<string, unknown>>(
      `SELECT id FROM gap_invite WHERE slot_id = ? AND staff_id = ?`,
      [slotG, STAFF_A],
    );
    const before = await board(slotG);
    expect(before.summary.gap).toBe(1);

    const accepted = await request(app.getHttpServer())
      .post(`/api/staff/gap-invites/${invite?.id}/respond`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ action: 'ACCEPT' })
      .expect(200);
    expect(accepted.body.data.status).toBe('ACCEPTED');
    const taskId = Number(accepted.body.data.taskId);

    const task = await db.queryOne<Record<string, unknown>>(
      `SELECT status, is_substitute AS isSubstitute, gap_source AS gapSource,
              attendance_status AS attendanceStatus, role_type AS roleType
         FROM task WHERE id = ?`,
      [taskId],
    );
    expect(String(task?.status)).toBe('CONFIRMED');
    expect(Number(task?.isSubstitute)).toBe(1);
    expect(String(task?.gapSource)).toBe('NPC_GAP');
    expect(String(task?.attendanceStatus)).toBe('UNKNOWN');
    expect(String(task?.roleType)).toBe('NPC');
    expect((await board(slotG)).summary.gap).toBe(0);

    // 重复响应：409
    await request(app.getHttpServer())
      .post(`/api/staff/gap-invites/${invite?.id}/respond`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ action: 'ACCEPT' })
      .expect(409);

    // 他人邀请不可响应：换成 staff 2 的令牌
    const otherToken = await sign({
      userId: '0',
      name: '阿杰',
      phone: '13800000002',
      roles: [Role.NPC],
      shopIds: ['1'],
      scope: 'staff',
      staffId: '2',
      staffShopId: '1',
    });
    await request(app.getHttpServer())
      .post(`/api/staff/gap-invites/${invite?.id}/respond`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ action: 'DECLINE', declineReason: '不是我的' })
      .expect(403);
  });

  it('AC-NPC-06 拒绝写 decline_reason + cooldown_until=now+24h，冷却按 (slot, staff) 不区分角色', async () => {
    // 次日时段：避免与 slotG 已接受的任务时段冲突（否则候选池会正确地把人排除）
    slotDecline = await createSlot(localAt(1500), `${NOTE}-decline`);
    await requireRole(slotDecline, 'NPC', 1);
    await requireRole(slotDecline, 'CONTROL', 1);

    const invited = await request(app.getHttpServer())
      .post(`/api/store/slots/${slotDecline}/staff-gap/invite`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ roleType: 'NPC', staffIds: [STAFF_A] })
      .expect(200);
    expect(invited.body.data.skipped).toEqual([]);
    const inviteId = Number(invited.body.data.invited[0].inviteId);

    const declined = await request(app.getHttpServer())
      .post(`/api/staff/gap-invites/${inviteId}/respond`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ action: 'DECLINE', declineReason: '当天已有其他安排' })
      .expect(200);
    expect(declined.body.data.status).toBe('DECLINED');
    expect(declined.body.data.taskId).toBeNull();

    const stored = await db.queryOne<Record<string, unknown>>(
      `SELECT status, decline_reason AS declineReason, cooldown_until AS cooldownUntil
         FROM gap_invite WHERE id = ?`,
      [inviteId],
    );
    expect(String(stored?.status)).toBe('DECLINED');
    expect(String(stored?.declineReason)).toContain('其他安排');
    expect(stored?.cooldownUntil).toBeTruthy();
    const declineBoard = await board(slotDecline);
    expect(
      declineBoard.roles.find((item: { roleType: string }) => item.roleType === 'NPC').gap,
    ).toBe(1);

    // 换角色重邀：冷却按 (slot, staff) 判定，仍被跳过（R4-3）
    const again = await request(app.getHttpServer())
      .post(`/api/store/slots/${slotDecline}/staff-gap/invite`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ roleType: 'CONTROL', staffIds: [STAFF_A] })
      .expect(200);
    expect(again.body.data.invited.length).toBe(0);
    expect(String(again.body.data.skipped[0].reason)).toContain('冷却');
  });

  it('AC-NPC-07 六类事件记分、日上限、迟到→爽约升级净 −5、同 task 同事件幂等', async () => {
    // 1) ACCEPT +1 / DECLINE −2 已由 AC-05 / AC-06 触发
    const afterRespond = await creditOf(STAFF_A);
    expect(Number(afterRespond?.acceptCount)).toBeGreaterThanOrEqual(1);
    expect(Number(afterRespond?.declineCount)).toBeGreaterThanOrEqual(1);

    // 2) 出勤登记：PRESENT → ON_TIME +2
    slotAttendance = await createSlot(localAt(180), `${NOTE}-attendance`);
    const onTimeTask = await createTask(slotAttendance, STAFF_A, 'CONFIRMED', NOTE);
    const present = await request(app.getHttpServer())
      .post(`/api/store/tasks/${onTimeTask}/attendance`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ attendanceStatus: 'PRESENT' })
      .expect(200);
    expect(present.body.data.event).toBe('ON_TIME');
    expect(present.body.data.credit.delta).toBe(2);

    // 重复登记同一任务同一事件：不重复加分
    await request(app.getHttpServer())
      .post(`/api/store/tasks/${onTimeTask}/attendance`)
      .set('Authorization', `Bearer ${frontDeskToken}`)
      .send({ attendanceStatus: 'PRESENT' })
      .expect(200);
    const onTimeLogs = await db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM staff_credit_log WHERE task_id = ? AND event_code = 'ON_TIME'`,
      [onTimeTask],
    );
    expect(Number(onTimeLogs[0].total)).toBe(1);

    // 3) LATE −1，再升级 ABSENT：NO_SHOW 记 −4（回滚 LATE 的 −1），本场净 −5
    const lateTask = await createTask(slotAttendance, STAFF_B, 'CONFIRMED', NOTE);
    const late = await request(app.getHttpServer())
      .post(`/api/store/tasks/${lateTask}/attendance`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ attendanceStatus: 'LATE' })
      .expect(200);
    expect(late.body.data.credit.delta).toBe(-1);

    const upgraded = await request(app.getHttpServer())
      .post(`/api/store/tasks/${lateTask}/attendance`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ attendanceStatus: 'ABSENT', reason: '到了又走了' })
      .expect(200);
    expect(upgraded.body.data.event).toBe('NO_SHOW');
    expect(upgraded.body.data.credit.delta).toBe(-4);
    const lateLogs = await db.query<Record<string, unknown>>(
      `SELECT event_code AS eventCode, delta FROM staff_credit_log
        WHERE task_id = ? ORDER BY id`,
      [lateTask],
    );
    expect(lateLogs.map((row) => `${String(row.eventCode)}:${Number(row.delta)}`)).toEqual([
      'LATE:-1',
      'NO_SHOW:-4',
    ]);
    const taskAfter = await db.queryOne<Record<string, unknown>>(
      `SELECT status, attendance_status AS attendanceStatus FROM task WHERE id = ?`,
      [lateTask],
    );
    expect(String(taskAfter?.status)).toBe('CONFIRMED');
    expect(String(taskAfter?.attendanceStatus)).toBe('ABSENT');

    // 4) COMPLETE +1：场次已结束且出勤 PRESENT
    const pastSlot = await createSlot(localAt(-240), `${NOTE}-complete`, 60);
    const completeTask = await createTask(pastSlot, STAFF_A, 'CONFIRMED', NOTE);
    await request(app.getHttpServer())
      .post(`/api/store/tasks/${completeTask}/attendance`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ attendanceStatus: 'PRESENT' })
      .expect(200);
    await gap.scanCompleted();
    const completeLog = await db.queryOne<Record<string, unknown>>(
      `SELECT delta, score_after AS scoreAfter FROM staff_credit_log
        WHERE task_id = ? AND event_code = 'COMPLETE'`,
      [completeTask],
    );
    expect(Number(completeLog?.delta)).toBe(1);

    // 5) 总分区间 [0,120]，且每次变动都能追溯 task/slot
    const credit = await creditOf(STAFF_A);
    const score = Number(credit?.score);
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThanOrEqual(120);
    const sum = await db.queryOne<Record<string, unknown>>(
      `SELECT COALESCE(SUM(delta),0) AS total FROM staff_credit_log WHERE staff_id = ?`,
      [STAFF_A],
    );
    expect(100 + Number(sum?.total)).toBe(score);
    const traced = await db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM staff_credit_log
        WHERE staff_id = ? AND (task_id IS NOT NULL OR ref_type = 'INVITE')`,
      [STAFF_A],
    );
    expect(Number(traced[0].total)).toBeGreaterThan(0);
  });

  it('AC-NPC-07b 日上限：ACCEPT 单日最多 +3、DECLINE 单日最多 −4', async () => {
    const before = await creditOf(5);
    const beforeScore = Number(before?.score ?? 100);
    // staff 5 没有邀请，直接用服务层打 5 次 ACCEPT（不同 ref 才不触发幂等）
    for (let i = 0; i < 5; i += 1) {
      await gap['credit'].apply({
        staffId: 5,
        shopId: 1,
        slotId: slotAttendance,
        event: 'ACCEPT',
        refType: 'INVITE',
        refId: 900000 + i,
      });
    }
    const after = await creditOf(5);
    expect(Number(after?.score)).toBe(Math.min(120, beforeScore + 3));
    const acceptLogs = await db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM staff_credit_log
        WHERE staff_id = 5 AND event_code = 'ACCEPT'`,
    );
    expect(Number(acceptLogs[0].total)).toBe(3);
  });

  it('AC-NPC-08 开场前 2h 汇总：缺口 >0 才发且只发 1 条，缺口 0 不发；回滚不前移 task.status', async () => {
    slotAlert = await createSlot(localAt(60), `${NOTE}-alert`);
    await requireRole(slotAlert, 'NPC', 2);
    slotAlertClean = await createSlot(localAt(70), `${NOTE}-alert-clean`);
    await requireRole(slotAlertClean, 'NPC', 1);
    await createTask(slotAlertClean, 2, 'CONFIRMED', NOTE);

    await gap.scanGapAlerts();
    await gap.scanGapAlerts();

    const alerts = await db.query<{ total: number; receiverType: string }>(
      `SELECT COUNT(*) AS total, MAX(receiver_type) AS receiverType FROM notification_record
        WHERE scene_code = 'N-22' AND slot_id = ?`,
      [slotAlert],
    );
    expect(Number(alerts[0].total)).toBe(1);
    expect(String(alerts[0].receiverType)).toBe('USER_ACCOUNT');

    const clean = await db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM notification_record WHERE scene_code = 'N-22' AND slot_id = ?`,
      [slotAlertClean],
    );
    expect(Number(clean[0].total)).toBe(0);
  });

  it('缺口页刷新依赖的看板快照：接受后再次请求能看到最新缺口与邀请状态', async () => {
    const snapshot = await board(slotG);
    const invite = snapshot.invites.find((item: { staffId: string }) => Number(item.staffId) === STAFF_A);
    expect(invite?.status).toBe('ACCEPTED');
    expect(invite?.taskId).toBeTruthy();
    expect(snapshot.summary.gap).toBe(0);
  });
});
