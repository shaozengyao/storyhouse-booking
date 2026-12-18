import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseService } from '../src/database/database.service';
import { adminExecute } from './support/admin-db';

/**
 * NPC 端 P0 只读口径回归：员工端只展示场次与角色，不返回玩家 PII。
 * 本用例不加接口、不改权限，只锁住「工作台/任务/时间轴」三个读取面的字段边界。
 */
const NOTE = 'npc-immersive-p0-e2e';
const E2E_ROOM_ID = 91;
const FORBIDDEN_KEYS = [
  'customerName',
  'playerName',
  'customerPhone',
  'playerPhone',
  'openid',
  'wxOpenId',
  'faceImage',
  'faceUrl',
  'idCard',
];

function todayAt(hour: number): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(hour)}:00:00`;
}

describe('NPC 端 P0 只读展示口径 (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let staffToken = '';
  let slotId = 0;
  let taskId = 0;
  let previousStaffFlag: string | undefined;

  async function cleanUp(): Promise<void> {
    if (!db) {
      return;
    }
    await adminExecute(
      `DELETE FROM task_time_log WHERE task_id IN (SELECT id FROM task WHERE note = ?)`,
      [NOTE],
    );
    await adminExecute(`DELETE FROM task WHERE note = ?`, [NOTE]);
    await adminExecute(`DELETE FROM slot WHERE note = ?`, [NOTE]);
    await adminExecute('DELETE FROM room_theme WHERE room_id = ?', [E2E_ROOM_ID]);
    await adminExecute('DELETE FROM room WHERE id = ?', [E2E_ROOM_ID]);
    await adminExecute('DELETE FROM staff_wechat_bind WHERE staff_id = 1');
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
      `INSERT IGNORE INTO room (id, shop_id, name, capacity, buffer_min, status, checklist_template_id, note)
       VALUES (?, 1, 'E2E·NPC 入戏版测试厅', 8, 30, 'IDLE', 1, ?)`,
      [E2E_ROOM_ID, NOTE],
    );

    const playerToken = (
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

    const slot = (await adminExecute(
      `INSERT INTO slot
         (shop_id, theme_id, room_id, start_at, end_at, duration_min, buffer_min, sale_mode,
          min_players, max_players, package_price, seat_price, status, source, note, published_at)
       VALUES (1, 1, ?, ?, ?, 120, 30, 'MIXED', 4, 8, 128800, 16800, 'PUBLISHED', 'SELF', ?, ?)`,
      [E2E_ROOM_ID, todayAt(14), todayAt(16), NOTE, todayAt(14)],
    )) as { insertId: number };
    slotId = Number(slot.insertId);

    const task = (await adminExecute(
      `INSERT INTO task
         (shop_id, slot_id, staff_id, role_type, character_name, difficulty, fee_type, fee_amount,
          status, assigned_by, assigned_at, note)
       VALUES (1, ?, 1, 'NPC', '码头苦力', 'B', 'PER_SHOW', 22000, 'CONFIRMED', 1, ?, ?)`,
      [slotId, todayAt(9), NOTE],
    )) as { insertId: number };
    taskId = Number(task.insertId);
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

  it('NPC-IA-01 工作台任务列表不返回玩家姓名/电话/人脸等字段', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/staff/tasks')
      .query({ scope: 'today' })
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    const item = response.body.data.items.find(
      (row: { id: string }) => row.id === String(taskId),
    );
    expect(item).toBeDefined();
    expect(item.characterName).toBe('码头苦力');
    expect(item.roleType).toBe('NPC');

    for (const key of FORBIDDEN_KEYS) {
      expect(item).not.toHaveProperty(key);
    }
    // 手机号只允许脱敏形态出现，响应体中不应出现完整 11 位号码
    expect(JSON.stringify(response.body.data)).not.toMatch(/1[3-9]\d{9}/);
  });

  it('NPC-IA-02 员工身份只返回脱敏手机号', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/staff/me')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    expect(response.body.data.phoneMasked).toMatch(/^1\d{2}\*{4}\d{4}$/);
    expect(response.body.data).not.toHaveProperty('phone');
    expect(JSON.stringify(response.body.data)).not.toMatch(/1[3-9]\d{9}/);
  });

  it('NPC-IA-03 任务详情与时间轴同样不含玩家信息', async () => {
    const detail = await request(app.getHttpServer())
      .get(`/api/staff/tasks/${taskId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    const timeline = await request(app.getHttpServer())
      .get(`/api/staff/tasks/${taskId}/timeline`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    for (const key of FORBIDDEN_KEYS) {
      expect(detail.body.data).not.toHaveProperty(key);
      expect(timeline.body.data.task).not.toHaveProperty(key);
    }
    expect(timeline.body.data.task.characterName).toBe('码头苦力');
    expect(JSON.stringify(timeline.body.data)).not.toMatch(/1[3-9]\d{9}/);
  });
});
