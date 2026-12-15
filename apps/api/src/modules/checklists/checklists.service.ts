import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { nowLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type { CompleteChecklistDto, SaveChecklistDto } from './dto/checklist.dto';

type ChecklistType = 'OPEN' | 'RESET' | 'SAFETY';

@Injectable()
export class ChecklistsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async get(user: AuthUser, slotId: string, type: string = 'OPEN') {
    const checklistType = this.normalizeType(type);
    const slot = await this.loadSlotContext(Number(slotId));
    assertShopAccess(user, slot.shopId);

    const recordId = await this.ensureRecord(slot, checklistType);
    return this.buildResponse(recordId, checklistType, slot);
  }

  async save(user: AuthUser, slotId: string, dto: SaveChecklistDto) {
    const slot = await this.loadSlotContext(Number(slotId));
    assertShopAccess(user, slot.shopId);
    const recordId = await this.ensureRecord(slot, dto.type);

    const now = nowLocal();
    for (const item of dto.items) {
      await this.db.execute(
        `UPDATE checklist_record_item
            SET checked = ?, checked_by = ?, checked_at = ?, note = ?, photo_url = ?
          WHERE record_id = ? AND item_key = ?`,
        [
          item.checked ? 1 : 0,
          item.checked ? Number(user.userId) : null,
          item.checked ? now : null,
          item.note ?? null,
          item.photoUrl ?? null,
          recordId,
          item.itemKey,
        ],
      );
    }

    await this.db.execute(
      `UPDATE checklist_record SET operator_id = ?, status = IF(status = 'COMPLETED', 'REOPENED', status)
        WHERE id = ?`,
      [Number(user.userId), recordId],
    );

    return this.buildResponse(recordId, dto.type, slot);
  }

  async complete(user: AuthUser, slotId: string, dto: CompleteChecklistDto) {
    const slot = await this.loadSlotContext(Number(slotId));
    assertShopAccess(user, slot.shopId);
    const recordId = await this.ensureRecord(slot, dto.type);

    const missing = await this.db.query<{ label: string }>(
      `SELECT label FROM checklist_record_item WHERE record_id = ? AND required = 1 AND checked = 0`,
      [recordId],
    );
    if (missing.length) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `还有 ${missing.length} 项必检项未完成：${missing.map((item) => item.label).join('、')}`,
        data: { missing: missing.map((item) => item.label) },
      });
    }

    const now = nowLocal();
    await this.db.execute(
      `UPDATE checklist_record SET status = 'COMPLETED', operator_id = ?, completed_at = ? WHERE id = ?`,
      [Number(user.userId), now, recordId],
    );

    if (dto.type === 'RESET') {
      await this.db.transaction(async (runner) => {
        await runner.query(`UPDATE slot SET status = 'DONE', version = version + 1 WHERE id = ? AND status = 'RESETTING'`, [
          slot.slotId,
        ]);
        await runner.query(`UPDATE room SET status = 'IDLE' WHERE id = ?`, [slot.roomId]);
      });
    }

    await this.audit.write({
      shopId: slot.shopId,
      actor: user,
      action: 'CHECKLIST_COMPLETE',
      objectType: 'slot',
      objectId: slot.slotId,
      after: { type: dto.type, status: 'COMPLETED' },
    });

    return this.buildResponse(recordId, dto.type, slot);
  }

  // ---------------------------------------------------------------- 内部工具

  private normalizeType(type: string): ChecklistType {
    return (['OPEN', 'RESET', 'SAFETY'] as const).includes(type as ChecklistType)
      ? (type as ChecklistType)
      : 'OPEN';
  }

  private async loadSlotContext(slotId: number) {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT s.id AS slotId, s.shop_id AS shopId, s.room_id AS roomId, s.status,
              s.start_at AS startAt, t.name AS themeName, r.name AS roomName,
              r.checklist_template_id AS roomTemplateId
         FROM slot s JOIN theme t ON t.id = s.theme_id JOIN room r ON r.id = s.room_id
        WHERE s.id = ?`,
      [slotId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '场次不存在' });
    }
    return {
      slotId: Number(row.slotId),
      shopId: Number(row.shopId),
      roomId: Number(row.roomId),
      status: String(row.status),
      startAt: String(row.startAt),
      themeName: String(row.themeName),
      roomName: String(row.roomName),
      roomTemplateId: row.roomTemplateId === null ? null : Number(row.roomTemplateId),
    };
  }

  private async ensureRecord(
    slot: { slotId: number; roomId: number; shopId: number; roomTemplateId: number | null },
    type: ChecklistType,
  ): Promise<number> {
    const existing = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM checklist_record WHERE slot_id = ? AND type = ?`,
      [slot.slotId, type],
    );
    if (existing) {
      return Number(existing.id);
    }

    let templateId: number | null = null;
    if (type === 'OPEN' && slot.roomTemplateId) {
      templateId = slot.roomTemplateId;
    } else {
      const template = await this.db.queryOne<{ id: number }>(
        `SELECT id FROM checklist_template
          WHERE shop_id = ? AND type = ? AND status = 'ACTIVE' ORDER BY id LIMIT 1`,
        [slot.shopId, type],
      );
      templateId = template ? Number(template.id) : null;
    }

    if (!templateId) {
      throw new NotFoundException({
        code: 40400,
        message: '该场地未配置检查模板，请先在基础配置中维护检查清单',
      });
    }

    const result = await this.db.execute(
      `INSERT INTO checklist_record (slot_id, room_id, type, template_id, status)
       VALUES (?, ?, ?, ?, 'DRAFT')`,
      [slot.slotId, slot.roomId, type, templateId],
    );
    const recordId = Number(result.insertId);

    const items = await this.db.query<Record<string, unknown>>(
      `SELECT item_key AS itemKey, label, group_name AS groupName, required
         FROM checklist_template_item WHERE template_id = ? ORDER BY sort_no`,
      [templateId],
    );
    for (const item of items) {
      await this.db.execute(
        `INSERT INTO checklist_record_item (record_id, item_key, label, group_name, required)
         VALUES (?, ?, ?, ?, ?)`,
        [recordId, item.itemKey, item.label, item.groupName ?? null, Number(item.required)],
      );
    }

    return recordId;
  }

  private async buildResponse(
    recordId: number,
    type: ChecklistType,
    slot: { slotId: number; themeName: string; roomName: string; startAt: string; status: string },
  ) {
    const record = await this.db.queryOne<Record<string, unknown>>(
      `SELECT id, status, completed_at AS completedAt, operator_id AS operatorId
         FROM checklist_record WHERE id = ?`,
      [recordId],
    );
    const items = await this.db.query<Record<string, unknown>>(
      `SELECT item_key AS itemKey, label, group_name AS groupName, required, checked,
              checked_at AS checkedAt, note, photo_url AS photoUrl
         FROM checklist_record_item WHERE record_id = ? ORDER BY id`,
      [recordId],
    );

    const mapped = items.map((item) => ({
      itemKey: item.itemKey,
      label: item.label,
      groupName: item.groupName ?? '其他',
      required: Boolean(Number(item.required)),
      checked: Boolean(Number(item.checked)),
      checkedAt: toIso(item.checkedAt as string),
      note: item.note,
      photoUrl: item.photoUrl,
    }));

    const groups = [...new Set(mapped.map((item) => item.groupName))].map((name) => ({
      name,
      items: mapped.filter((item) => item.groupName === name),
    }));

    return {
      recordId: String(recordId),
      slotId: String(slot.slotId),
      type,
      status: record?.status ?? 'DRAFT',
      completedAt: toIso(record?.completedAt as string),
      themeName: slot.themeName,
      roomName: slot.roomName,
      slotStartAt: toIso(slot.startAt),
      slotStatus: slot.status,
      progress: {
        total: mapped.length,
        checked: mapped.filter((item) => item.checked).length,
        required: mapped.filter((item) => item.required).length,
        requiredChecked: mapped.filter((item) => item.required && item.checked).length,
      },
      groups,
      items: mapped,
    };
  }
}
