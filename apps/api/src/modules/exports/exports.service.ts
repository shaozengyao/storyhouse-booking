import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import {
  addDays,
  dateOnly,
  maskPhone,
  nowLocal,
  parseLocal,
  toIso,
  todayLocal,
} from '../../common/utils/datetime';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';
import type { CreateExportDto } from './exports.dto';
import {
  ADDON_SKU_TYPE_LABELS,
  ADDON_STATUS_LABELS,
  CHANNEL_LABELS,
  EXPORT_COLUMNS,
  EXPORT_TYPE_LABELS,
  FEE_TYPE_LABELS,
  labelOf,
  ORDER_STATUS_LABELS,
  REFUND_ITEM_STATUS_LABELS,
  REFUND_ITEM_TYPE_LABELS,
  REFUND_STATUS_LABELS,
  ROLE_TYPE_LABELS,
  SLOT_STATUS_LABELS,
  TASK_STATUS_LABELS,
  type ExportType,
} from './exports.constants';

interface ExportTaskRow {
  id: number;
  taskNo: string;
  shopId: number | null;
  exportType: ExportType;
  status: string;
  masked: number;
  filterJson: unknown;
  rowCount: number;
  fileName: string | null;
  fileUrl: string | null;
  fileSize: number;
  requestedBy: number | null;
  /** 操作人姓名（与 CSV 头部「操作人」一致；账号已删时为空） */
  requestedByName: string | null;
  idempotencyKey: string | null;
  errorMessage: string | null;
  startedAt: string | Date | null;
  finishedAt: string | Date | null;
  expiresAt: string | Date | null;
  createdAt: string | Date;
  updatedAt: string | Date;
}

interface ExportFilter {
  from: string;
  to: string;
  fromLocal: string;
  toExclusive: string;
  status?: string;
  keyword?: string;
}

interface Cursor {
  at: string;
  id: number;
}

interface BatchResult {
  rows: string[][];
  cursor: Cursor | null;
}

interface ExportContext {
  task: ExportTaskRow;
  filter: ExportFilter;
  shopName: string;
  operatorName: string;
  limit: number;
}

const TASK_SELECT = `SELECT id, task_no AS taskNo, shop_id AS shopId, export_type AS exportType,
       status, masked, filter_json AS filterJson, row_count AS rowCount,
       file_name AS fileName, file_url AS fileUrl, file_size AS fileSize,
       requested_by AS requestedBy, idempotency_key AS idempotencyKey,
       (SELECT COALESCE(u.nickname, u.phone) FROM user_account u WHERE u.id = export_task.requested_by)
         AS requestedByName,
       error_message AS errorMessage, started_at AS startedAt, finished_at AS finishedAt,
       expires_at AS expiresAt, created_at AS createdAt, updated_at AS updatedAt
  FROM export_task`;

/** CSV 字段转义：公式注入前缀 + 引号包裹（沿用报表导出约定） */
function csvField(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    text = `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** 分 → 元，固定两位小数；整数运算避免浮点四舍五入争议（AC-B32-01） */
export function fenToYuan(value: unknown): string {
  const fen = Number(value ?? 0);
  const negative = fen < 0;
  const abs = Math.abs(Math.trunc(fen));
  const yuan = Math.floor(abs / 100);
  const cent = abs % 100;
  return `${negative ? '-' : ''}${yuan}.${String(cent).padStart(2, '0')}`;
}

function localMinute(value: string | Date | null | undefined): string {
  if (!value) {
    return '';
  }
  const local = typeof value === 'string' ? value : parseLocal(value);
  return local.slice(0, 16).replace('T', ' ');
}

/** keyset 游标参数：Date 统一转库内本地时间字符串，避免驱动按浏览器时区解释 */
function cursorAt(value: unknown): string {
  if (!value) {
    return '';
  }
  if (typeof value === 'string') {
    return value.replace('T', ' ').slice(0, 19);
  }
  return parseLocal(value as Date);
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function num(value: unknown): number {
  return Number(value ?? 0);
}

function safeFilePart(value: string): string {
  return value.replace(/[\\/:*?"<>|,\r\n]/g, '').slice(0, 40) || '未命名';
}

@Injectable()
export class ExportsService implements OnModuleInit {
  private readonly logger = new Logger('ExportsService');
  /** 进程内去重：同一任务并发重试/轮询不重复生成文件（row_count 覆盖而非累加） */
  private readonly running = new Set<number>();

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<AppConfiguration, true>,
  ) {}

  /** 进程重启后续跑遗留的 PENDING 任务，避免异步导出永久停在排队中 */
  async onModuleInit(): Promise<void> {
    try {
      const pending = await this.db.query<{ id: number }>(
        `SELECT id FROM export_task WHERE status = 'PENDING' ORDER BY id ASC LIMIT 20`,
      );
      for (const task of pending) {
        void this.process(task.id);
      }
    } catch {
      // 数据库未启用或表尚未迁移时不阻断启动
    }
  }

  /** PS-21 生成导出任务；超过阈值转异步（PENDING → RUNNING → SUCCESS/FAILED） */
  async create(
    user: AuthUser,
    dto: CreateExportDto,
    ip?: string | null,
    headerKey?: string,
  ): Promise<Record<string, unknown>> {
    const shopId = this.requireShop(user, dto.shopId);
    const filter = this.normalizeFilter(dto.from, dto.to, dto.status, dto.keyword);
    const plain = dto.plain === true;
    if (plain && dto.confirmPlain !== true) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '明文导出需二次确认（confirmPlain=true），请确认后重试',
      });
    }
    const masked = plain ? 0 : 1;
    const idempotencyKey = (dto.idempotencyKey ?? headerKey ?? '').trim() || null;
    if (idempotencyKey) {
      const existing = await this.db.queryOne<ExportTaskRow>(
        `${TASK_SELECT} WHERE requested_by = ? AND idempotency_key = ? ORDER BY id DESC LIMIT 1`,
        [Number(user.userId), idempotencyKey],
      );
      if (existing) {
        return this.present(existing, { reused: true });
      }
    }

    const { dir, asyncThreshold, maxRows, ttlHours } = this.options();
    const total = await this.countRows(dto.exportType, shopId, filter);
    if (total > maxRows) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `导出行数 ${total} 超过单次上限 ${maxRows}，请缩小时间范围后重试`,
      });
    }

    const shop = await this.db.queryOne<{ name: string }>('SELECT name FROM shop WHERE id = ?', [
      shopId,
    ]);
    const shopName = shop?.name ? String(shop.name) : `门店${shopId}`;
    const taskNo = await this.nextTaskNo();
    const fileName = this.buildFileName(dto.exportType, shopName, filter, user);
    const async = total > asyncThreshold;
    const expiresAt = addDays(nowLocal(), Math.ceil(ttlHours / 24));
    const filterSnapshot = {
      exportType: dto.exportType,
      shopId: String(shopId),
      shopName,
      from: filter.from,
      to: filter.to,
      timezone: 'Asia/Shanghai',
      range: `[${filter.fromLocal}, ${filter.toExclusive})`,
      status: filter.status ?? null,
      keyword: filter.keyword ?? null,
      masked: masked === 1,
    };

    const inserted = await this.db.execute(
      `INSERT INTO export_task
         (task_no, shop_id, export_type, status, masked, filter_json, row_count,
          file_name, requested_by, idempotency_key, error_message, started_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, NULL, ?)`,
      [
        taskNo,
        shopId,
        dto.exportType,
        async ? 'PENDING' : 'RUNNING',
        masked,
        JSON.stringify(filterSnapshot),
        fileName,
        Number(user.userId),
        idempotencyKey,
        expiresAt,
      ],
    );

    const task = await this.getTask(inserted.insertId);
    if (!task) {
      throw new NotFoundException({ code: 40400, message: '导出任务创建失败，请重试' });
    }

    if (async) {
      await this.audit.writeStrict({
        shopId,
        actor: user,
        action: masked === 1 ? 'EXPORT_CREATE' : 'EXPORT_PLAIN',
        objectType: 'export',
        objectId: task.id,
        reason: `${EXPORT_TYPE_LABELS[dto.exportType]}导出（${masked === 1 ? '脱敏' : '明文'}）`,
        ip: ip ?? null,
        after: this.auditPayload(task, filterSnapshot, total, { result: 'PENDING', queued: true }),
      });
      void this.process(task.id);
      return this.present(task);
    }

    const finished = await this.generate(task, user);
    await this.audit.writeStrict({
      shopId,
      actor: user,
      action: masked === 1 ? 'EXPORT_CREATE' : 'EXPORT_PLAIN',
      objectType: 'export',
      objectId: finished.id,
      reason: `${EXPORT_TYPE_LABELS[dto.exportType]}导出（${masked === 1 ? '脱敏' : '明文'}）`,
      ip: ip ?? null,
      after: this.auditPayload(finished, filterSnapshot, finished.rowCount, {
        result: finished.status === 'SUCCESS' ? 'SUCCESS' : 'FAILED',
        error: finished.errorMessage,
      }),
    });
    return this.present(finished);
  }

  /** 导出中心列表（按门店/类型/状态/时间筛选，分页稳定） */
  async list(
    user: AuthUser,
    query: {
      shopId?: string;
      exportType?: string;
      status?: string;
      from?: string;
      to?: string;
      page?: string;
      pageSize?: string;
    },
  ): Promise<Record<string, unknown>> {
    const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? '20', 10) || 20));
    const filters: string[] = [];
    const params: unknown[] = [];

    if (query.shopId) {
      const shopId = Number(query.shopId);
      assertShopAccess(user, shopId);
      filters.push('shop_id = ?');
      params.push(shopId);
    } else {
      const scoped = user.shopIds.map(Number).filter(Number.isFinite);
      if (!scoped.length) {
        throw new ForbiddenException({ code: 40300, message: '当前账号未绑定门店，无法查看导出任务' });
      }
      filters.push(`shop_id IN (${scoped.map(() => '?').join(',')})`);
      params.push(...scoped);
    }
    if (query.exportType && query.exportType !== 'ALL') {
      filters.push('export_type = ?');
      params.push(query.exportType.toUpperCase());
    }
    if (query.status && query.status !== 'ALL') {
      const status = query.status.toUpperCase();
      if (status === 'EXPIRED') {
        filters.push("status = 'SUCCESS'", 'expires_at <= ?');
        params.push(nowLocal());
      } else {
        filters.push('status = ?');
        params.push(status);
      }
    }
    if (query.from) {
      filters.push('created_at >= ?');
      params.push(parseLocal(query.from.slice(0, 10)));
    }
    if (query.to) {
      filters.push('created_at < ?');
      params.push(addDays(parseLocal(query.to.slice(0, 10)), 1));
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const totalRow = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM export_task ${where}`,
      params,
    );
    const rows = await this.db.query<ExportTaskRow>(
      `${TASK_SELECT} ${where} ORDER BY created_at DESC, id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );

    return {
      total: Number(totalRow?.total ?? 0),
      page,
      pageSize,
      list: rows.map((row) => this.present(row)),
      types: Object.entries(EXPORT_TYPE_LABELS).map(([value, label]) => ({ value, label })),
    };
  }

  /** 导出任务详情：条件快照、文件信息、留痕时间线 */
  async detail(user: AuthUser, id: string): Promise<Record<string, unknown>> {
    const task = await this.getTask(Number(id));
    if (!task) {
      throw new NotFoundException({ code: 40400, message: '导出任务不存在' });
    }
    this.assertTaskAccess(user, task);
    const trail = await this.db.query<Record<string, unknown>>(
      `SELECT a.id, a.action, a.reason, a.actor_id AS actorId, a.actor_role AS actorRole,
              a.ip, a.after_data AS afterData, a.created_at AS createdAt,
              COALESCE(u.nickname, o.name, '') AS actorName
         FROM audit_log a
         LEFT JOIN user_account u ON u.id = a.actor_id AND a.app_source <> 'OPS'
         LEFT JOIN ops_user o ON o.id = a.actor_id AND a.app_source = 'OPS'
        WHERE a.object_type = 'export' AND a.object_id = ?
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT 20`,
      [task.id],
    );
    return {
      ...this.present(task),
      columns: EXPORT_COLUMNS[task.exportType] ?? [],
      auditTrail: trail.map((row) => ({
        id: String(row.id),
        action: String(row.action),
        actorId: row.actorId === null ? null : String(row.actorId),
        actorName: row.actorName ?? null,
        actorRole: row.actorRole ?? null,
        reason: row.reason ?? null,
        ip: row.ip ?? null,
        result: this.resultOf(row.afterData),
        createdAt: toIso(row.createdAt as string | Date | null),
      })),
    };
  }

  /** 下载 CSV：过期或未成功给出明确提示；每次下载写审计 */
  async download(
    user: AuthUser,
    id: string,
    ip?: string | null,
  ): Promise<{ fileName: string; content: string }> {
    const task = await this.getTask(Number(id));
    if (!task) {
      throw new NotFoundException({ code: 40400, message: '导出任务不存在' });
    }
    this.assertTaskAccess(user, task);
    if (task.status !== 'SUCCESS' && task.status !== 'PARTIAL') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: task.status === 'EXPIRED' ? '导出文件已过期，请重新生成' : '导出尚未完成，请稍后重试',
      });
    }
    if (this.isExpired(task)) {
      throw new NotFoundException({ code: 40400, message: '导出文件已过期，请重新生成' });
    }
    const filePath = this.filePath(task);
    let content: string;
    try {
      content = await fs.readFile(filePath, 'utf8');
    } catch {
      throw new NotFoundException({ code: 40400, message: '导出文件不存在，请重新生成' });
    }

    await this.audit.writeStrict({
      shopId: task.shopId,
      actor: user,
      action: 'EXPORT_DOWNLOAD',
      objectType: 'export',
      objectId: task.id,
      reason: `下载${EXPORT_TYPE_LABELS[task.exportType]}导出文件`,
      ip: ip ?? null,
      after: {
        taskNo: task.taskNo,
        fileName: task.fileName,
        rowCount: task.rowCount,
        fileSize: task.fileSize,
        masked: task.masked === 1,
        result: 'SUCCESS',
        at: nowLocal(),
      },
    });

    return { fileName: task.fileName ?? `${task.taskNo}.csv`, content };
  }

  /** 失败重试：只允许 FAILED/PARTIAL；row_count 覆盖不累加，不产生重复任务 */
  async retry(user: AuthUser, id: string, ip?: string | null): Promise<Record<string, unknown>> {
    const task = await this.getTask(Number(id));
    if (!task) {
      throw new NotFoundException({ code: 40400, message: '导出任务不存在' });
    }
    this.assertTaskAccess(user, task);
    if (task.status !== 'FAILED' && task.status !== 'PARTIAL') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '仅失败或部分失败的任务可以重试',
      });
    }

    const result = await this.db.execute(
      `UPDATE export_task
          SET status = 'PENDING', row_count = 0, file_size = 0, error_message = NULL,
              started_at = NULL, finished_at = NULL, expires_at = ?
        WHERE id = ? AND status IN ('FAILED', 'PARTIAL')`,
      [addDays(nowLocal(), Math.ceil(this.options().ttlHours / 24)), task.id],
    );
    if (result.affectedRows !== 1) {
      const current = await this.getTask(task.id);
      return this.present(current ?? task);
    }

    await this.audit.write({
      shopId: task.shopId,
      actor: user,
      action: 'EXPORT_RETRY',
      objectType: 'export',
      objectId: task.id,
      reason: `重试${EXPORT_TYPE_LABELS[task.exportType]}导出`,
      ip: ip ?? null,
      after: {
        taskNo: task.taskNo,
        fileName: task.fileName,
        retryFromStatus: task.status,
        result: 'PENDING',
        at: nowLocal(),
      },
    });

    void this.process(task.id);
    const current = await this.getTask(task.id);
    return this.present(current ?? task);
  }

  /** 后台执行：PENDING → RUNNING → SUCCESS / FAILED */
  private async process(id: number): Promise<void> {
    if (this.running.has(id)) {
      return;
    }
    this.running.add(id);
    try {
      const task = await this.getTask(id);
      if (!task || task.status !== 'PENDING') {
        return;
      }
      const filter = this.filterFromSnapshot(task);
      const user = await this.actorOf(task);
      const finished = await this.generate(task, user);
      await this.audit.write({
        shopId: finished.shopId,
        actor: user,
        action: 'EXPORT_COMPLETE',
        objectType: 'export',
        objectId: finished.id,
        reason: `${EXPORT_TYPE_LABELS[finished.exportType]}导出完成`,
        after: {
          taskNo: finished.taskNo,
          rowCount: finished.rowCount,
          fileName: finished.fileName,
          fileSize: finished.fileSize,
          masked: finished.masked === 1,
          status: finished.status,
          result: finished.status === 'SUCCESS' ? 'SUCCESS' : 'FAILED',
          at: nowLocal(),
          filter,
        },
      });
    } catch (error) {
      this.logger.error(`导出任务 ${id} 执行失败：${(error as Error).message}`);
    } finally {
      this.running.delete(id);
    }
  }

  /** 生成 CSV 并落盘；失败置 FAILED（可重试），成功后回写行数/文件信息 */
  private async generate(task: ExportTaskRow, user: AuthUser): Promise<ExportTaskRow> {
    const startedAt = nowLocal();
    await this.db.execute(
      `UPDATE export_task SET status = 'RUNNING', started_at = COALESCE(started_at, ?) WHERE id = ?`,
      [startedAt, task.id],
    );
    try {
      const filter = this.filterFromSnapshot(task);
      const shop = task.shopId
        ? await this.db.queryOne<{ name: string }>('SELECT name FROM shop WHERE id = ?', [task.shopId])
        : null;
      const ctx: ExportContext = {
        task: { ...task, status: 'RUNNING', startedAt },
        filter,
        shopName: shop?.name ? String(shop.name) : '跨店',
        operatorName: user.name || `用户${user.userId}`,
        limit: 500,
      };
      const lines: string[][] = [];
      lines.push(['门店', ctx.shopName]);
      lines.push(['导出类型', EXPORT_TYPE_LABELS[task.exportType]]);
      lines.push(['时间范围', `${filter.from} 至 ${filter.to}（Asia/Shanghai）`]);
      lines.push(['生成时间', `${nowLocal()}（Asia/Shanghai）`]);
      lines.push(['操作人', ctx.operatorName]);
      lines.push(['脱敏', task.masked === 1 ? '手机号中间 4 位脱敏；不含 openid 与地址' : '否（明文导出，已二次确认并单独审计）']);
      lines.push(['任务号', task.taskNo]);
      lines.push([]);
      lines.push(EXPORT_COLUMNS[task.exportType]);

      let cursor: Cursor | null = null;
      let rowCount = 0;
      const { maxRows, timeoutMs } = this.options();
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const batch = await this.fetchBatch(task.exportType, task.shopId, filter, cursor, ctx);
        lines.push(...batch.rows);
        rowCount += batch.rows.length;
        if (!batch.cursor || batch.rows.length === 0) {
          break;
        }
        cursor = batch.cursor;
        if (rowCount >= maxRows) {
          throw new Error(`导出行数超过上限 ${maxRows}，请缩小时间范围后重试`);
        }
        if (Date.now() > deadline) {
          throw new Error(`导出超时（>${Math.round(timeoutMs / 1000)}s），请缩小时间范围后重试`);
        }
      }
      lines.splice(7, 0, ['行数', String(rowCount)]);

      const content = `\uFEFF${lines.map((line) => line.map(csvField).join(',')).join('\r\n')}\r\n`;
      const target = this.filePath(task);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, 'utf8');
      const stat = await fs.stat(target);

      await this.db.execute(
        `UPDATE export_task
            SET status = 'SUCCESS', row_count = ?, file_size = ?, file_url = ?,
                error_message = NULL, finished_at = ?
          WHERE id = ?`,
        [rowCount, stat.size, `/store/exports/${task.id}/download`, nowLocal(), task.id],
      );
      const updated = await this.getTask(task.id);
      return updated ?? task;
    } catch (error) {
      const message = (error as Error).message.slice(0, 500);
      await this.db.execute(
        `UPDATE export_task SET status = 'FAILED', error_message = ?, finished_at = ? WHERE id = ?`,
        [message, nowLocal(), task.id],
      );
      await this.audit.write({
        shopId: task.shopId,
        actor: user,
        action: 'EXPORT_FAILED',
        objectType: 'export',
        objectId: task.id,
        reason: '导出执行失败',
        after: {
          taskNo: task.taskNo,
          error: message,
          result: 'FAILED',
          at: nowLocal(),
        },
      });
      const updated = await this.getTask(task.id);
      return updated ?? { ...task, status: 'FAILED', errorMessage: message };
    }
  }

  private async countRows(type: ExportType, shopId: number, filter: ExportFilter): Promise<number> {
    const { where, params } = this.whereOf(type, shopId, filter);
    const joins = this.joinsOf(type);
    const extra = type === 'REFUND' ? ' LEFT JOIN refund_item ri ON ri.refund_id = rr.id' : '';
    const row = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total ${joins}${extra} ${where}`,
      params,
    );
    return Number(row?.total ?? 0);
  }

  private async fetchBatch(
    type: ExportType,
    shopId: number | null,
    filter: ExportFilter,
    cursor: Cursor | null,
    ctx: ExportContext,
  ): Promise<BatchResult> {
    if (shopId === null) {
      return { rows: [], cursor: null };
    }
    if (type === 'ORDER') {
      return this.fetchOrders(shopId, filter, cursor, ctx);
    }
    if (type === 'REFUND') {
      return this.fetchRefunds(shopId, filter, cursor, ctx);
    }
    if (type === 'ADDON') {
      return this.fetchAddons(shopId, filter, cursor, ctx);
    }
    return this.fetchStaffTasks(shopId, filter, cursor, ctx);
  }

  private async fetchOrders(
    shopId: number,
    filter: ExportFilter,
    cursor: Cursor | null,
    ctx: ExportContext,
  ): Promise<BatchResult> {
    const { where, params } = this.whereOf('ORDER', shopId, filter);
    const cursorSql = cursor ? ` AND (o.paid_at > ? OR (o.paid_at = ? AND o.id > ?))` : '';
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT o.id, o.order_no AS orderNo, s.name AS shopName, t.name AS themeName, r.name AS roomName,
              sl.start_at AS startAt, sl.status AS slotStatus, o.status, o.seats, o.channel,
              o.contact_name AS contactName, o.contact_phone AS contactPhone,
              o.total_amount AS totalAmount, o.deposit_amount AS depositAmount,
              o.paid_amount AS paidAmount, o.refunded_amount AS refundedAmount,
              o.extra_fee AS extraFee, o.paid_at AS paidAt, o.created_at AS createdAt
         FROM booking_order o
         JOIN shop s ON s.id = o.shop_id
         JOIN slot sl ON sl.id = o.slot_id
         JOIN theme t ON t.id = sl.theme_id
         JOIN room r ON r.id = sl.room_id
        ${where}${cursorSql}
        ORDER BY o.paid_at ASC, o.id ASC
        LIMIT ?`,
      [...params, ...(cursor ? [cursor.at, cursor.at, cursor.id] : []), ctx.limit],
    );
    const last = rows[rows.length - 1];
    return {
      rows: rows.map((row) => [
        text(row.orderNo),
        text(row.shopName),
        text(row.themeName),
        text(row.roomName),
        localMinute(row.startAt as string | Date),
        labelOf(SLOT_STATUS_LABELS, row.slotStatus),
        labelOf(ORDER_STATUS_LABELS, row.status),
        text(row.seats),
        labelOf(CHANNEL_LABELS, row.channel),
        text(row.contactName),
        this.phone(row.contactPhone, ctx.task.masked),
        fenToYuan(row.totalAmount),
        fenToYuan(row.depositAmount),
        fenToYuan(row.paidAmount),
        fenToYuan(row.refundedAmount),
        fenToYuan(row.extraFee),
        localMinute(row.paidAt as string | Date),
        localMinute(row.createdAt as string | Date),
      ]),
      cursor: last ? { at: cursorAt(last.paidAt), id: num(last.id) } : null,
    };
  }

  private async fetchRefunds(
    shopId: number,
    filter: ExportFilter,
    cursor: Cursor | null,
    ctx: ExportContext,
  ): Promise<BatchResult> {
    const { where, params } = this.whereOf('REFUND', shopId, filter);
    const cursorSql = cursor ? ` AND (rr.finished_at > ? OR (rr.finished_at = ? AND rr.id > ?))` : '';
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT rr.id, rr.refund_no AS refundNo, rr.amount, rr.status, rr.reason, rr.fail_reason AS failReason,
              rr.requested_at AS requestedAt, rr.finished_at AS finishedAt,
              o.order_no AS orderNo, o.contact_name AS contactName, o.contact_phone AS contactPhone,
              s.name AS shopName
         FROM refund_record rr
         JOIN booking_order o ON o.id = rr.order_id
         JOIN shop s ON s.id = rr.shop_id
        ${where}${cursorSql}
        ORDER BY rr.finished_at ASC, rr.id ASC
        LIMIT ?`,
      [...params, ...(cursor ? [cursor.at, cursor.at, cursor.id] : []), ctx.limit],
    );

    const ids = rows.map((row) => num(row.id));
    const itemMap = new Map<number, Record<string, unknown>[]>();
    if (ids.length) {
      const items = await this.db.query<Record<string, unknown>>(
        `SELECT id, refund_id AS refundId, item_type AS itemType, item_name AS itemName,
                status, amount, rule_code AS ruleCode, rule_text AS ruleText,
                reject_reason AS rejectReason, fail_reason AS failReason
           FROM refund_item
          WHERE refund_id IN (${ids.map(() => '?').join(',')})
          ORDER BY refund_id ASC, id ASC`,
        ids,
      );
      for (const item of items) {
        const key = num(item.refundId);
        const list = itemMap.get(key) ?? [];
        list.push(item);
        itemMap.set(key, list);
      }
    }

    const csv: string[][] = [];
    for (const row of rows) {
      const items = itemMap.get(num(row.id)) ?? [null];
      for (const item of items) {
        csv.push([
          text(row.refundNo),
          text(row.orderNo),
          text(row.shopName),
          labelOf(REFUND_STATUS_LABELS, row.status),
          fenToYuan(row.amount),
          localMinute(row.requestedAt as string | Date),
          localMinute(row.finishedAt as string | Date),
          item ? labelOf(REFUND_ITEM_TYPE_LABELS, item.itemType) : '',
          item ? text(item.itemName) : '（历史退款无分项）',
          item ? labelOf(REFUND_ITEM_STATUS_LABELS, item.status) : '',
          item ? fenToYuan(item.amount) : '',
          item ? text(item.ruleCode) : '',
          item ? text(item.ruleText) : '',
          item ? text(item.rejectReason ?? item.failReason) : text(row.failReason),
          item && item.itemType === 'DEPOSIT' ? '押金（仅展示，不计营收）' : '',
          text(row.contactName),
          this.phone(row.contactPhone, ctx.task.masked),
        ]);
      }
    }
    const last = rows[rows.length - 1];
    return {
      rows: csv,
      cursor: last ? { at: cursorAt(last.finishedAt), id: num(last.id) } : null,
    };
  }

  private async fetchAddons(
    shopId: number,
    filter: ExportFilter,
    cursor: Cursor | null,
    ctx: ExportContext,
  ): Promise<BatchResult> {
    const { where, params } = this.whereOf('ADDON', shopId, filter);
    const cursorSql = cursor ? ` AND (a.created_at > ? OR (a.created_at = ? AND a.id > ?))` : '';
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT a.id, a.order_id AS orderId, o.order_no AS orderNo, s.name AS shopName,
              t.name AS themeName, sl.start_at AS startAt, a.sku_type AS skuType, a.sku_name AS skuName,
              a.qty, a.unit_price AS unitPrice, a.amount, a.paid_amount AS paidAmount,
              a.refunded_amount AS refundedAmount, a.deposit_amount AS depositAmount, a.status,
              a.service_start_at AS serviceStartAt, a.service_end_at AS serviceEndAt,
              a.created_at AS createdAt
         FROM order_addon a
         JOIN booking_order o ON o.id = a.order_id
         JOIN shop s ON s.id = a.shop_id
         JOIN slot sl ON sl.id = a.slot_id
         JOIN theme t ON t.id = sl.theme_id
        ${where}${cursorSql}
        ORDER BY a.created_at ASC, a.id ASC
        LIMIT ?`,
      [...params, ...(cursor ? [cursor.at, cursor.at, cursor.id] : []), ctx.limit],
    );
    const last = rows[rows.length - 1];
    return {
      rows: rows.map((row) => [
        text(row.id),
        text(row.orderNo),
        text(row.shopName),
        text(row.themeName),
        localMinute(row.startAt as string | Date),
        labelOf(ADDON_SKU_TYPE_LABELS, row.skuType),
        text(row.skuName),
        text(row.qty),
        fenToYuan(row.unitPrice),
        fenToYuan(row.amount),
        fenToYuan(row.paidAmount),
        fenToYuan(row.refundedAmount),
        fenToYuan(row.depositAmount),
        labelOf(ADDON_STATUS_LABELS, row.status),
        localMinute(row.serviceStartAt as string | Date),
        localMinute(row.serviceEndAt as string | Date),
        localMinute(row.createdAt as string | Date),
      ]),
      cursor: last ? { at: cursorAt(last.createdAt), id: num(last.id) } : null,
    };
  }

  private async fetchStaffTasks(
    shopId: number,
    filter: ExportFilter,
    cursor: Cursor | null,
    ctx: ExportContext,
  ): Promise<BatchResult> {
    const { where, params } = this.whereOf('STAFF_TASK', shopId, filter);
    const cursorSql = cursor ? ` AND (sl.start_at > ? OR (sl.start_at = ? AND tk.id > ?))` : '';
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT tk.id, s.name AS shopName, t.name AS themeName, r.name AS roomName,
              sl.start_at AS startAt, st.name AS staffName, st.phone AS staffPhone,
              tk.role_type AS roleType, tk.character_name AS characterName, tk.difficulty,
              tk.fee_type AS feeType, tk.fee_amount AS feeAmount, tk.status,
              tk.assigned_at AS assignedAt, tk.confirm_at AS confirmAt,
              tk.checkin_at AS checkinAt, tk.checkout_at AS checkoutAt,
              tk.substitute_for_task_id AS substituteForTaskId
         FROM task tk
         JOIN shop s ON s.id = tk.shop_id
         JOIN slot sl ON sl.id = tk.slot_id
         JOIN theme t ON t.id = sl.theme_id
         JOIN room r ON r.id = sl.room_id
         JOIN staff st ON st.id = tk.staff_id
        ${where}${cursorSql}
        ORDER BY sl.start_at ASC, tk.id ASC
        LIMIT ?`,
      [...params, ...(cursor ? [cursor.at, cursor.at, cursor.id] : []), ctx.limit],
    );
    const last = rows[rows.length - 1];
    return {
      rows: rows.map((row) => [
        text(row.id),
        text(row.shopName),
        text(row.themeName),
        text(row.roomName),
        localMinute(row.startAt as string | Date),
        text(row.staffName),
        this.phone(row.staffPhone, ctx.task.masked),
        labelOf(ROLE_TYPE_LABELS, row.roleType),
        text(row.characterName),
        text(row.difficulty),
        labelOf(FEE_TYPE_LABELS, row.feeType),
        fenToYuan(row.feeAmount),
        labelOf(TASK_STATUS_LABELS, row.status),
        localMinute(row.assignedAt as string | Date),
        localMinute(row.confirmAt as string | Date),
        localMinute(row.checkinAt as string | Date),
        localMinute(row.checkoutAt as string | Date),
        row.substituteForTaskId ? text(row.substituteForTaskId) : '',
      ]),
      cursor: last ? { at: cursorAt(last.startAt), id: num(last.id) } : null,
    };
  }

  private joinsOf(type: ExportType): string {
    switch (type) {
      case 'ORDER':
        return 'FROM booking_order o';
      case 'REFUND':
        return 'FROM refund_record rr JOIN booking_order o ON o.id = rr.order_id';
      case 'ADDON':
        return 'FROM order_addon a JOIN booking_order o ON o.id = a.order_id';
      case 'STAFF_TASK':
        return 'FROM task tk JOIN slot sl ON sl.id = tk.slot_id JOIN staff st ON st.id = tk.staff_id';
      default:
        return '';
    }
  }

  private whereOf(
    type: ExportType,
    shopId: number,
    filter: ExportFilter,
  ): { where: string; params: unknown[] } {
    const keyword = filter.keyword ? `%${filter.keyword}%` : '';
    switch (type) {
      case 'ORDER': {
        const conditions = ['o.shop_id = ?', 'o.paid_at >= ?', 'o.paid_at < ?'];
        const params: unknown[] = [shopId, filter.fromLocal, filter.toExclusive];
        if (filter.status) {
          conditions.push('o.status = ?');
          params.push(filter.status);
        }
        if (keyword) {
          conditions.push('(o.order_no LIKE ? OR o.contact_name LIKE ? OR o.contact_phone LIKE ?)');
          params.push(keyword, keyword, keyword);
        }
        return { where: `WHERE ${conditions.join(' AND ')}`, params };
      }
      case 'REFUND': {
        const conditions = ['rr.shop_id = ?', 'rr.finished_at >= ?', 'rr.finished_at < ?'];
        const params: unknown[] = [shopId, filter.fromLocal, filter.toExclusive];
        if (filter.status) {
          conditions.push('rr.status = ?');
          params.push(filter.status);
        }
        if (keyword) {
          conditions.push('(rr.refund_no LIKE ? OR o.order_no LIKE ? OR o.contact_name LIKE ?)');
          params.push(keyword, keyword, keyword);
        }
        return { where: `WHERE ${conditions.join(' AND ')}`, params };
      }
      case 'ADDON': {
        const conditions = ['a.shop_id = ?', 'a.created_at >= ?', 'a.created_at < ?'];
        const params: unknown[] = [shopId, filter.fromLocal, filter.toExclusive];
        if (filter.status) {
          conditions.push('a.status = ?');
          params.push(filter.status);
        }
        if (keyword) {
          conditions.push('(o.order_no LIKE ? OR a.sku_name LIKE ?)');
          params.push(keyword, keyword);
        }
        return { where: `WHERE ${conditions.join(' AND ')}`, params };
      }
      case 'STAFF_TASK': {
        const conditions = ['tk.shop_id = ?', 'sl.start_at >= ?', 'sl.start_at < ?'];
        const params: unknown[] = [shopId, filter.fromLocal, filter.toExclusive];
        if (filter.status) {
          conditions.push('tk.status = ?');
          params.push(filter.status);
        }
        if (keyword) {
          conditions.push('(st.name LIKE ? OR st.phone LIKE ?)');
          params.push(keyword, keyword);
        }
        return { where: `WHERE ${conditions.join(' AND ')}`, params };
      }
      default:
        return { where: '', params: [] };
    }
  }

  private normalizeFilter(
    fromValue?: string,
    toValue?: string,
    status?: string,
    keyword?: string,
  ): ExportFilter {
    // from/to 均可省略：缺省范围固定为「昨天」单日（Asia/Shanghai），与页面默认一致。
    // 注意日期必须是 YYYY-MM-DD，addDays 返回的是本地时间串，需要先截日期。
    const yesterday = dateOnly(addDays(todayLocal(), -1));
    const from = this.normalizeDate(fromValue || yesterday, '开始日期');
    const to = this.normalizeDate(toValue || from, '结束日期');
    if (from > to) {
      throw new UnprocessableEntityException({ code: 42200, message: '开始日期不能晚于结束日期' });
    }
    const days = Math.round(
      (new Date(`${to}T00:00:00+08:00`).getTime() - new Date(`${from}T00:00:00+08:00`).getTime()) /
        86400000,
    );
    if (days > 366) {
      throw new UnprocessableEntityException({ code: 42200, message: '单次导出时间跨度不能超过 366 天' });
    }
    return {
      from,
      to,
      fromLocal: parseLocal(from),
      toExclusive: addDays(parseLocal(to), 1),
      status: status?.trim().toUpperCase() || undefined,
      keyword: keyword?.trim() || undefined,
    };
  }

  private normalizeDate(value: string, label: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new UnprocessableEntityException({ code: 42200, message: `${label}格式应为 YYYY-MM-DD` });
    }
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      throw new UnprocessableEntityException({ code: 42200, message: `${label}不是有效日期` });
    }
    return value;
  }

  private requireShop(user: AuthUser, input?: string): number {
    const shopId = Number(input ?? user.shopIds[0]);
    if (!Number.isFinite(shopId)) {
      throw new UnprocessableEntityException({ code: 42200, message: '请选择门店' });
    }
    assertShopAccess(user, shopId);
    return shopId;
  }

  private assertTaskAccess(user: AuthUser, task: ExportTaskRow): void {
    if (task.shopId === null) {
      throw new ForbiddenException({ code: 40300, message: '当前账号无权访问跨店导出任务' });
    }
    assertShopAccess(user, task.shopId);
  }

  private async getTask(id: number): Promise<ExportTaskRow | null> {
    return this.db.queryOne<ExportTaskRow>(`${TASK_SELECT} WHERE id = ?`, [id]);
  }

  private async actorOf(task: ExportTaskRow): Promise<AuthUser> {
    if (!task.requestedBy) {
      return {
        userId: '0',
        name: '系统任务',
        phone: '',
        roles: [],
        shopIds: task.shopId ? [String(task.shopId)] : [],
        scope: 'staff',
      };
    }
    const row = await this.db.queryOne<{ id: number; nickname: string | null; phone: string | null }>(
      'SELECT id, nickname, phone FROM user_account WHERE id = ?',
      [task.requestedBy],
    );
    return {
      userId: String(task.requestedBy),
      name: row?.nickname || row?.phone || `用户${task.requestedBy}`,
      phone: row?.phone ?? '',
      roles: [],
      shopIds: task.shopId ? [String(task.shopId)] : [],
      scope: 'staff',
    };
  }

  private filterFromSnapshot(task: ExportTaskRow): ExportFilter {
    const snapshot = (task.filterJson ?? {}) as Record<string, unknown>;
    const from = String(snapshot.from ?? todayLocal());
    const to = String(snapshot.to ?? from);
    return {
      from,
      to,
      fromLocal: parseLocal(from),
      toExclusive: addDays(parseLocal(to), 1),
      status: snapshot.status ? String(snapshot.status) : undefined,
      keyword: snapshot.keyword ? String(snapshot.keyword) : undefined,
    };
  }

  private async nextTaskNo(): Promise<string> {
    const stamp = todayLocal().replace(/-/g, '');
    const base = Number(String(Date.now()).slice(-6));
    for (let index = 0; index < 20; index += 1) {
      const suffix = String((base + index) % 1000000).padStart(6, '0');
      const taskNo = `EX${stamp}${suffix}`;
      const exists = await this.db.queryOne<{ id: number }>('SELECT id FROM export_task WHERE task_no = ?', [
        taskNo,
      ]);
      if (!exists) {
        return taskNo;
      }
    }
    throw new UnprocessableEntityException({ code: 42200, message: '导出任务号生成失败，请稍后重试' });
  }

  private buildFileName(
    type: ExportType,
    shopName: string,
    filter: ExportFilter,
    user: AuthUser,
  ): string {
    const stamp = nowLocal().replace(/[-: ]/g, '').slice(0, 12);
    return `${EXPORT_TYPE_LABELS[type]}_${safeFilePart(shopName)}_${filter.from.replace(/-/g, '')}-${filter.to.replace(/-/g, '')}_${stamp}_${safeFilePart(user.name || `用户${user.userId}`)}.csv`;
  }

  private filePath(task: ExportTaskRow): string {
    const dir = path.resolve(process.cwd(), this.options().dir);
    return path.join(dir, `${task.taskNo}.csv`);
  }

  private options(): {
    dir: string;
    asyncThreshold: number;
    maxRows: number;
    ttlHours: number;
    auditMaxRows: number;
    timeoutMs: number;
  } {
    return this.config.get('exportTask', { infer: true });
  }

  private isExpired(task: ExportTaskRow): boolean {
    if (!task.expiresAt) {
      return false;
    }
    return parseLocal(task.expiresAt) <= nowLocal();
  }

  private phone(value: unknown, masked: number): string {
    const phone = value === null || value === undefined ? '' : String(value);
    return masked === 1 ? maskPhone(phone) : phone;
  }

  private resultOf(afterData: unknown): string {
    if (afterData && typeof afterData === 'object' && 'result' in afterData) {
      const result = (afterData as Record<string, unknown>).result;
      if (result) {
        return String(result);
      }
    }
    return 'SUCCESS';
  }

  private auditPayload(
    task: ExportTaskRow,
    filter: Record<string, unknown>,
    rowCount: number,
    extra: { result: string; error?: string | null; queued?: boolean },
  ): Record<string, unknown> {
    return {
      taskNo: task.taskNo,
      exportType: task.exportType,
      shopId: task.shopId ? String(task.shopId) : null,
      from: filter.from,
      to: filter.to,
      timezone: 'Asia/Shanghai',
      masked: task.masked === 1,
      rowCount,
      fileName: task.fileName,
      fileUrl: task.fileUrl,
      fileSize: task.fileSize,
      status: task.status,
      result: extra.result,
      queued: extra.queued ?? false,
      error: extra.error ?? null,
      generatedAt: nowLocal(),
      filter,
    };
  }

  private present(task: ExportTaskRow, extra: Record<string, unknown> = {}): Record<string, unknown> {
    const expired = task.status === 'SUCCESS' && this.isExpired(task);
    const status = expired ? 'EXPIRED' : task.status;
    return {
      id: String(task.id),
      taskNo: task.taskNo,
      shopId: task.shopId === null ? null : String(task.shopId),
      exportType: task.exportType,
      exportTypeLabel: EXPORT_TYPE_LABELS[task.exportType],
      status,
      masked: task.masked === 1,
      rowCount: Number(task.rowCount ?? 0),
      fileName: task.fileName,
      fileUrl: status === 'SUCCESS' || status === 'PARTIAL' ? task.fileUrl : null,
      fileSize: Number(task.fileSize ?? 0),
      requestedBy: task.requestedBy === null ? null : String(task.requestedBy),
      // 与 CSV「操作人」一致：优先姓名，取不到姓名时回退手机号，再回退“用户{id}”
      requestedByName:
        task.requestedBy === null
          ? null
          : task.requestedByName || `用户${task.requestedBy}`,
      errorMessage: task.errorMessage,
      filter: task.filterJson ?? null,
      columns: EXPORT_COLUMNS[task.exportType] ?? [],
      startedAt: toIso(task.startedAt),
      finishedAt: toIso(task.finishedAt),
      expiresAt: toIso(task.expiresAt),
      createdAt: toIso(task.createdAt),
      updatedAt: toIso(task.updatedAt),
      expired,
      ...extra,
    };
  }
}
