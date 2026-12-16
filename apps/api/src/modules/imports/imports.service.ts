import { createHash, randomInt } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { QueryRunner } from 'typeorm';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { nowLocal } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type { ValidateImportDto } from './dto/import.dto';
import {
  IMPORT_SPECS,
  IMPORT_TYPE_LABELS,
  buildTemplateCsv,
  parseSheet,
  splitList,
  validateRows,
  type ImportType,
  type ImportValidation,
} from './import-spec';

const MAX_CONTENT_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 500;

interface BatchRow {
  id: number;
  batchNo: string;
  shopId: number;
  importType: ImportType;
  fileName: string;
  fileHash: string;
  totalRows: number;
  successRows: number;
  warningRows: number;
  errorRows: number;
  status: string;
  resultSummary: string | null;
}

interface StoredRow {
  rowNo: number;
  raw: string | Record<string, unknown> | null;
  status: string;
  message: string | null;
  targetType: string | null;
  targetId: number | null;
}

/**
 * B2-1 Excel 导入向导（PS-32）：
 * - 模板与 B1-5 开店代录同源，文件为 UTF-8 CSV（Excel 可直接编辑保存）；
 * - 预检（dry-run）只写 import_batch/import_row，不写业务表；
 * - 确认导入单事务写入，任一行失败整体回滚；
 * - 同门店 + 同类型 + 同文件哈希幂等拦截；仅店长可导入并留审计。
 */
@Injectable()
export class ImportsService {
  constructor(private readonly db: DatabaseService) {}

  template(type: string) {
    const importType = this.assertType(type);
    const spec = IMPORT_SPECS[importType];
    return {
      importType,
      title: spec.title,
      columns: spec.columns,
      sample: spec.sample,
      csv: buildTemplateCsv(importType),
      fileName: `${IMPORT_TYPE_LABELS[importType]}导入模板.csv`,
    };
  }

  async validate(user: AuthUser, dto: ValidateImportDto) {
    const importType = this.assertType(dto.importType);
    assertShopAccess(user, dto.shopId);
    const shopId = Number(dto.shopId);

    if (Buffer.byteLength(dto.content, 'utf8') > MAX_CONTENT_BYTES) {
      throw new BadRequestException({ code: 40000, message: '文件超过 2MB，请拆分后导入' });
    }
    const parsed = parseSheet(importType, dto.content);
    if (parsed.headerErrors.length) {
      throw new BadRequestException({
        code: 40000,
        message: `${IMPORT_SPECS[importType].title}${parsed.headerErrors.join('；')}`,
      });
    }
    if (parsed.rows.length > MAX_ROWS) {
      throw new BadRequestException({ code: 40000, message: `单次最多导入 ${MAX_ROWS} 行` });
    }

    const existing = await this.loadShopState(shopId);
    const validation: ImportValidation = validateRows(importType, parsed.rows, existing);
    const summary = this.buildSummary(validation);
    const fileHash = createHash('sha256').update(dto.content).digest('hex');

    const duplicated = await this.db.queryOne<BatchRow>(
      `SELECT id, batch_no AS batchNo, shop_id AS shopId, import_type AS importType,
              file_name AS fileName, file_hash AS fileHash, total_rows AS totalRows,
              success_rows AS successRows, warning_rows AS warningRows, error_rows AS errorRows,
              status, result_summary AS resultSummary
         FROM import_batch WHERE shop_id = ? AND import_type = ? AND file_hash = ?`,
      [shopId, importType, fileHash],
    );
    if (duplicated && duplicated.status === 'CONFIRMED') {
      throw new ConflictException({
        code: 40900,
        message: `该文件已导入完成（批次 ${duplicated.batchNo}），无需重复导入`,
        batchNo: duplicated.batchNo,
      });
    }

    const batchNo = duplicated?.batchNo ?? this.createBatchNo(importType);
    const totalRows = validation.rows.length;
    const successRows = validation.rows.filter((row) => row.status === 'OK').length;
    const warningRows = validation.rows.filter((row) => row.status === 'WARN').length;
    const errorRows = validation.rows.filter((row) => row.status === 'ERROR').length;
    const resultSummary = JSON.stringify({
      ...summary,
      source: 'CSV',
      generatedAt: nowLocal(),
    });

    await this.db.transaction(async (runner) => {
      let batchId: number;
      if (duplicated) {
        batchId = duplicated.id;
        await runner.query(
          `UPDATE import_batch
              SET file_name = ?, total_rows = ?, success_rows = ?, warning_rows = ?, error_rows = ?,
                  status = 'VALIDATED', result_summary = ?, confirmed_by = NULL, confirmed_at = NULL
            WHERE id = ?`,
          [dto.fileName, totalRows, successRows, warningRows, errorRows, resultSummary, batchId],
        );
      } else {
        const inserted = (await runner.query(
          `INSERT INTO import_batch
             (batch_no, shop_id, import_type, file_name, file_hash, total_rows, success_rows,
              warning_rows, error_rows, status, result_summary, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'VALIDATED', ?, ?)`,
          [
            batchNo,
            shopId,
            importType,
            dto.fileName,
            fileHash,
            totalRows,
            successRows,
            warningRows,
            errorRows,
            resultSummary,
            Number(user.userId),
          ],
        )) as { insertId?: number };
        batchId = Number(inserted.insertId);
      }

      for (const row of validation.rows) {
        // 应用账号无 DELETE：同文件重复预检按 (batch_id,row_no) 幂等覆盖，不物理删除
        await runner.query(
          `INSERT INTO import_row (batch_id, row_no, raw, status, message, target_type, target_id)
           VALUES (?, ?, ?, ?, ?, NULL, NULL)
           ON DUPLICATE KEY UPDATE raw = VALUES(raw), status = VALUES(status),
             message = VALUES(message), target_type = NULL, target_id = NULL`,
          [batchId, row.rowNo, JSON.stringify(row.values), row.status, row.message],
        );
      }
    });

    return {
      batchNo,
      importType,
      status: 'VALIDATED',
      fileName: dto.fileName,
      totalRows,
      successRows,
      warningRows,
      errorRows,
      canConfirm: errorRows === 0 && totalRows > 0,
      issues: summary.issues,
      rows: validation.rows.map((row) => ({
        rowNo: row.rowNo,
        status: row.status,
        message: row.message,
        values: this.maskValues(importType, row.values),
      })),
    };
  }

  async detail(user: AuthUser, batchNo: string) {
    const batch = await this.loadBatch(batchNo);
    assertShopAccess(user, String(batch.shopId));
    const rows = await this.db.query<StoredRow>(
      `SELECT row_no AS rowNo, raw, status, message, target_type AS targetType, target_id AS targetId
         FROM import_row WHERE batch_id = ? ORDER BY row_no`,
      [batch.id],
    );
    return this.toBatchView(batch, rows);
  }

  /** 错误行导出：错误/提醒行 + 行号 + 原因 + 脱敏后的原始字段（BOM，Excel 可直接打开） */
  async errorCsv(user: AuthUser, batchNo: string) {
    const batch = await this.loadBatch(batchNo);
    assertShopAccess(user, String(batch.shopId));
    const rows = await this.db.query<StoredRow>(
      `SELECT row_no AS rowNo, raw, status, message, target_type AS targetType, target_id AS targetId
         FROM import_row WHERE batch_id = ? AND status IN ('ERROR','WARN') ORDER BY row_no`,
      [batch.id],
    );
    const lines = ['行号,状态,原因,内容'];
    for (const row of rows) {
      const values = this.maskValues(batch.importType, this.rawValues(row.raw));
      lines.push(
        [
          row.rowNo,
          row.status === 'ERROR' ? '错误' : '提醒',
          row.message ?? '',
          Object.entries(values)
            .map(([key, value]) => `${key}=${value}`)
            .join('; '),
        ]
          .map((cell) => this.csvField(cell))
          .join(','),
      );
    }
    return {
      filename: `导入错误_${batch.batchNo}.csv`,
      content: `\uFEFF${lines.join('\n')}\n`,
    };
  }

  async confirm(user: AuthUser, batchNo: string) {
    const batch = await this.loadBatch(batchNo);
    assertShopAccess(user, String(batch.shopId));
    if (batch.status === 'CONFIRMED') {
      return {
        ...this.summaryOf(batch),
        batchNo: batch.batchNo,
        status: 'CONFIRMED',
        duplicated: true,
      };
    }
    if (Number(batch.errorRows) > 0) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `有 ${batch.errorRows} 行错误，修正后重新预检再导入`,
        batchNo: batch.batchNo,
      });
    }
    if (!Number(batch.totalRows)) {
      throw new UnprocessableEntityException({ code: 42200, message: '没有可导入的数据行' });
    }

    const rows = await this.db.query<StoredRow>(
      `SELECT row_no AS rowNo, raw, status, message, target_type AS targetType, target_id AS targetId
         FROM import_row WHERE batch_id = ? AND status <> 'ERROR' ORDER BY row_no`,
      [batch.id],
    );
    if (!rows.length) {
      throw new UnprocessableEntityException({ code: 42200, message: '没有可导入的数据行' });
    }

    try {
      const summary = this.summaryOf(batch);
      const created = await this.db.transaction(async (runner) => {
        const written = await this.writeRows(runner, batch, rows, user);
        await runner.query(
          `UPDATE import_batch
              SET status = 'CONFIRMED', confirmed_by = ?, confirmed_at = ?, result_summary = ?
            WHERE id = ?`,
          [
            Number(user.userId),
            nowLocal(),
            JSON.stringify({ ...summary, created: written, source: 'CSV', confirmedAt: nowLocal() }),
            batch.id,
          ],
        );
        return written;
      });
      return {
        ...summary,
        batchNo: batch.batchNo,
        status: 'CONFIRMED',
        duplicated: false,
        created,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : '导入失败';
      await this.db
        .execute(
          `UPDATE import_batch SET status = 'FAILED', result_summary = ? WHERE id = ?`,
          [JSON.stringify({ failed: true, message, at: nowLocal() }), batch.id],
        )
        .catch(() => undefined);
      throw new UnprocessableEntityException({
        code: 42200,
        message: `导入失败，已整体回滚：${message}`,
        batchNo: batch.batchNo,
      });
    }
  }

  /** 单事务写入业务表 + 审计；返回创建数量，任一步失败由外层回滚 */
  private async writeRows(
    runner: QueryRunner,
    batch: BatchRow,
    rows: StoredRow[],
    actor: AuthUser,
  ): Promise<Record<string, number>> {
    const shopId = batch.shopId;
    const importType = batch.importType;
    const themeIdByName = new Map<string, number>();
    const existingThemes = (await runner.query(
      'SELECT id, name FROM theme WHERE shop_id = ?',
      [shopId],
    )) as Array<{ id: number; name: string }>;
    existingThemes.forEach((theme) => themeIdByName.set(String(theme.name), Number(theme.id)));

    const created: Record<string, number> = { theme: 0, room: 0, staff: 0 };

    for (const row of rows) {
      const values = this.rawValues(row.raw);
      if (importType === 'THEME') {
        const result = (await runner.query(
          `INSERT INTO theme
             (shop_id, name, type, duration_min, buffer_min, min_players, max_players,
              price_package, price_seat, deposit_type, deposit_value, selling_points, description,
              review_status, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'RATE', ?, ?, ?, 'DRAFT', 'ACTIVE')`,
          [
            shopId,
            values.name,
            values.type,
            Number(values.duration_min),
            Number(values.buffer_min || 30),
            Number(values.min_players),
            Number(values.max_players),
            Math.round(Number(values.price_package_yuan) * 100),
            Math.round(Number(values.price_seat_yuan) * 100),
            Number(values.deposit_value || 0.3),
            values.selling_points || null,
            values.selling_points || values.name,
          ],
        )) as { insertId?: number };
        const id = Number(result.insertId);
        themeIdByName.set(String(values.name), id);
        created.theme += 1;
        await this.markRow(runner, batch.id, row.rowNo, 'theme', id);
        continue;
      }

      if (importType === 'ROOM') {
        const result = (await runner.query(
          `INSERT INTO room (shop_id, name, capacity, status, note) VALUES (?, ?, ?, ?, ?)`,
          [
            shopId,
            values.name,
            Number(values.capacity),
            values.status || 'IDLE',
            `导入 ${batch.batchNo}`,
          ],
        )) as { insertId?: number };
        const roomId = Number(result.insertId);
        for (const themeName of splitList(values.theme_names)) {
          const themeId = themeIdByName.get(themeName);
          if (themeId) {
            await runner.query(
              `INSERT INTO room_theme (room_id, theme_id, deleted_at) VALUES (?, ?, NULL)
               ON DUPLICATE KEY UPDATE deleted_at = NULL`,
              [roomId, themeId],
            );
          }
        }
        created.room += 1;
        await this.markRow(runner, batch.id, row.rowNo, 'room', roomId);
        continue;
      }

      const result = (await runner.query(
        `INSERT INTO staff (home_shop_id, name, phone, employment_type, status)
         VALUES (?, ?, ?, ?, 'ACTIVE')`,
        [shopId, values.name, values.phone, values.employment_type],
      )) as { insertId?: number };
      const staffId = Number(result.insertId);
      await runner.query('INSERT IGNORE INTO staff_shop (staff_id, shop_id) VALUES (?, ?)', [
        staffId,
        shopId,
      ]);
      const themeList = splitList(values.theme_names);
      for (const skill of splitList(values.skills)) {
        if (!themeList.length) {
          await runner.query(
            'INSERT INTO staff_skill (staff_id, theme_id, role_type) VALUES (?, NULL, ?)',
            [staffId, skill],
          );
        }
        for (const themeName of themeList) {
          const themeId = themeIdByName.get(themeName);
          if (themeId) {
            await runner.query(
              'INSERT INTO staff_skill (staff_id, theme_id, role_type) VALUES (?, ?, ?)',
              [staffId, themeId, skill],
            );
          }
        }
      }
      created.staff += 1;
      await this.markRow(runner, batch.id, row.rowNo, 'staff', staffId);
    }

    // 审计与业务写入同事务：回滚时不留审计，提交时一次留全
    await runner.query(
      `INSERT INTO audit_log
         (shop_id, actor_id, actor_role, app_source, action, object_type, object_id, reason, after_data)
       VALUES (?, ?, ?, 'STORE', 'IMPORT_CONFIRM', 'import_batch', ?, ?, ?)`,
      [
        shopId,
        Number(actor.userId),
        actor.roles?.[0] ?? 'SHOP_MANAGER',
        batch.id,
        `${IMPORT_TYPE_LABELS[importType]}导入 ${batch.batchNo}`,
        JSON.stringify({
          batchNo: batch.batchNo,
          importType,
          fileName: batch.fileName,
          rows: rows.length,
          created,
        }),
      ],
    );

    return created;
  }

  private async markRow(
    runner: QueryRunner,
    batchId: number,
    rowNo: number,
    targetType: string,
    targetId: number,
  ): Promise<void> {
    await runner.query(
      'UPDATE import_row SET target_type = ?, target_id = ? WHERE batch_id = ? AND row_no = ?',
      [targetType, targetId, batchId, rowNo],
    );
  }

  private async loadShopState(shopId: number) {
    const [themes, rooms, staff] = await Promise.all([
      this.db.query<{ name: string }>('SELECT name FROM theme WHERE shop_id = ?', [shopId]),
      this.db.query<{ name: string }>('SELECT name FROM room WHERE shop_id = ?', [shopId]),
      this.db.query<{ phone: string | null }>('SELECT phone FROM staff WHERE home_shop_id = ?', [
        shopId,
      ]),
    ]);
    return {
      themeNames: new Set(themes.map((row) => String(row.name))),
      roomNames: new Set(rooms.map((row) => String(row.name))),
      staffPhones: new Set(
        staff.map((row) => (row.phone ? String(row.phone) : '')).filter(Boolean),
      ),
    };
  }

  private async loadBatch(batchNo: string): Promise<BatchRow> {
    const batch = await this.db.queryOne<BatchRow>(
      `SELECT id, batch_no AS batchNo, shop_id AS shopId, import_type AS importType,
              file_name AS fileName, file_hash AS fileHash, total_rows AS totalRows,
              success_rows AS successRows, warning_rows AS warningRows, error_rows AS errorRows,
              status, result_summary AS resultSummary
         FROM import_batch WHERE batch_no = ?`,
      [batchNo],
    );
    if (!batch) {
      throw new NotFoundException({ code: 40400, message: '导入批次不存在' });
    }
    return {
      ...batch,
      totalRows: Number(batch.totalRows),
      successRows: Number(batch.successRows),
      warningRows: Number(batch.warningRows),
      errorRows: Number(batch.errorRows),
    };
  }

  private toBatchView(batch: BatchRow, rows: StoredRow[]) {
    return {
      ...this.summaryOf(batch),
      batchNo: batch.batchNo,
      importType: batch.importType,
      status: batch.status,
      fileName: batch.fileName,
      canConfirm: batch.status !== 'CONFIRMED' && Number(batch.errorRows) === 0,
      rows: rows.map((row) => ({
        rowNo: Number(row.rowNo),
        status: row.status,
        message: row.message,
        targetType: row.targetType,
        targetId: row.targetId ? String(row.targetId) : null,
        values: this.maskValues(batch.importType, this.rawValues(row.raw)),
      })),
    };
  }

  private summaryOf(batch: BatchRow) {
    const summary = this.parseSummary(batch.resultSummary);
    return {
      importType: batch.importType,
      totalRows: Number(batch.totalRows),
      successRows: Number(batch.successRows),
      warningRows: Number(batch.warningRows),
      errorRows: Number(batch.errorRows),
      issues: (summary.issues as unknown[]) ?? [],
    };
  }

  private buildSummary(validation: ImportValidation) {
    const issues = [...validation.errors, ...validation.warnings].slice(0, 200);
    return {
      totalRows: validation.rows.length,
      successRows: validation.rows.filter((row) => row.status === 'OK').length,
      warningRows: validation.rows.filter((row) => row.status === 'WARN').length,
      errorRows: validation.rows.filter((row) => row.status === 'ERROR').length,
      issues,
    };
  }

  private rawValues(raw: StoredRow['raw']): Record<string, string> {
    if (!raw) {
      return {};
    }
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const values: Record<string, string> = {};
      Object.entries(parsed as Record<string, unknown>).forEach(([key, value]) => {
        values[key] = value === null || value === undefined ? '' : String(value);
      });
      return values;
    } catch {
      return {};
    }
  }

  private parseSummary(raw: string | null): Record<string, unknown> {
    if (!raw) {
      return {};
    }
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  /** 响应中的人员手机号一律脱敏（库内原始值仅用于写入 staff） */
  private maskValues(importType: ImportType, values: Record<string, string>) {
    if (importType !== 'STAFF' || !values.phone) {
      return values;
    }
    const phone = values.phone;
    return {
      ...values,
      phone: phone.length >= 7 ? `${phone.slice(0, 3)}****${phone.slice(-4)}` : '****',
    };
  }

  /** CSV 转义：公式注入前缀 + 引号包裹 */
  private csvField(value: unknown): string {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@]/.test(text)) {
      text = `'${text}`;
    }
    if (/[",\r\n]/.test(text)) {
      text = `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  }

  private assertType(type: string): ImportType {
    if (!IMPORT_SPECS[type as ImportType]) {
      throw new BadRequestException({ code: 40000, message: '导入类型仅支持 THEME/ROOM/STAFF' });
    }
    return type as ImportType;
  }

  private createBatchNo(importType: ImportType): string {    const now = new Date(Date.now() + 8 * 3600 * 1000);
    const stamp = now.toISOString().slice(0, 10).replace(/-/g, '');
    return `IMP${stamp}${importType.slice(0, 3)}${randomInt(1000, 9999)}`;
  }
}
