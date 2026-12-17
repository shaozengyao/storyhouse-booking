import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { addDays, nowLocal, parseLocal, toIso } from '../../common/utils/datetime';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';

/** result 优先取 after_data.result（403 留痕/失败/异步任务会显式写），历史行按成功处理 */
const RESULT_EXPR =
  "COALESCE(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(a.after_data, '$.result')), ''), 'SUCCESS')";

interface AuditRow {
  id: number;
  shopId: number | null;
  actorId: number | null;
  actorRole: string | null;
  action: string;
  objectType: string;
  objectId: number;
  reason: string | null;
  beforeData: unknown;
  afterData: unknown;
  appSource: string | null;
  ip: string | null;
  traceId: string | null;
  createdAt: string | Date;
  actorName: string | null;
  result: string;
}

interface AuditQuery {
  shopId?: string;
  actor?: string;
  objectType?: string;
  objectId?: string;
  action?: string;
  result?: string;
  from?: string;
  to?: string;
  page?: string;
  pageSize?: string;
}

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

function parseJsonObject(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

/**
 * B3-2 PS-28 审计查询（只读）：
 * - 按时间/门店/人/对象类型/动作/结果筛选，分页稳定（created_at, id 倒序）；
 * - 可导出 CSV（导出本身也写审计）；
 * - 数据范围沿用门店体系，跨店 403 并留痕（全局异常过滤器记录）。
 */
@Injectable()
export class StoreAuditService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<AppConfiguration, true>,
  ) {}

  async list(user: AuthUser, query: AuditQuery): Promise<Record<string, unknown>> {
    const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? '20', 10) || 20));
    const { where, params } = await this.buildWhere(user, query);

    const totalRow = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log a ${this.actorJoins()} ${where}`,
      params,
    );
    const rows = await this.db.query<AuditRow>(
      `${this.selectSql()} ${where}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );

    return {
      total: Number(totalRow?.total ?? 0),
      page,
      pageSize,
      list: rows.map((row) => this.present(row)),
      results: ['SUCCESS', 'DENIED', 'FAILED', 'PENDING'],
    };
  }

  async detail(user: AuthUser, id: string): Promise<Record<string, unknown>> {
    const row = await this.db.queryOne<AuditRow>(
      `${this.selectSql()} WHERE a.id = ?`,
      [Number(id)],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '审计记录不存在' });
    }
    if (row.shopId === null) {
      throw new ForbiddenException({ code: 40300, message: '当前账号无权查看该审计记录' });
    }
    assertShopAccess(user, row.shopId);
    return {
      ...this.present(row),
      before: parseJsonObject(row.beforeData),
      after: parseJsonObject(row.afterData),
    };
  }

  /** 审计查询导出（只读查询 + 严格审计；超过上限时截断并在文件头部标注） */
  async exportCsv(
    user: AuthUser,
    query: AuditQuery,
    ip?: string | null,
  ): Promise<{ fileName: string; content: string; rowCount: number }> {
    const { where, params } = await this.buildWhere(user, query);
    const maxRows = this.config.get('exportTask.auditMaxRows', { infer: true });
    const totalRow = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log a ${this.actorJoins()} ${where}`,
      params,
    );
    const total = Number(totalRow?.total ?? 0);
    const rows = await this.db.query<AuditRow>(
      `${this.selectSql()} ${where}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT ${Math.min(total, maxRows)}`,
      params,
    );

    const stamp = nowLocal().replace(/[-: ]/g, '').slice(0, 12);
    const fileName = `审计日志_${stamp}_${(user.name || `用户${user.userId}`).replace(/[\\/:*?"<>|,\r\n]/g, '').slice(0, 30)}.csv`;
    const lines: string[][] = [
      ['导出类型', '审计查询'],
      ['筛选条件', JSON.stringify(this.snapshot(query))],
      ['生成时间', `${nowLocal()}（Asia/Shanghai）`],
      ['操作人', user.name || `用户${user.userId}`],
      ['行数', String(rows.length)],
      ['说明', total > maxRows ? `结果共 ${total} 行，已按上限 ${maxRows} 行导出，请缩小时间范围` : '完整结果'],
      [],
      ['时间', '门店', '操作人', '角色', '来源端', '动作', '对象类型', '对象ID', '结果', 'IP', '原因', '变更摘要'],
    ];
    for (const row of rows) {
      const before = parseJsonObject(row.beforeData);
      const after = parseJsonObject(row.afterData);
      const summary = JSON.stringify({ before, after }).slice(0, 800);
      lines.push([
        toIso(row.createdAt) ?? '',
        row.shopId === null ? '' : String(row.shopId),
        row.actorName ?? (row.actorId === null ? '' : String(row.actorId)),
        row.actorRole ?? '',
        row.appSource ?? '',
        row.action,
        row.objectType,
        String(row.objectId),
        row.result,
        row.ip ?? '',
        row.reason ?? '',
        summary,
      ]);
    }

    const content = `\uFEFF${lines.map((line) => line.map(csvField).join(',')).join('\r\n')}\r\n`;
    await this.audit.writeStrict({
      shopId: query.shopId ? Number(query.shopId) : null,
      actor: user,
      action: 'AUDIT_LOG_EXPORT',
      objectType: 'audit_log',
      objectId: 0,
      reason: '审计日志查询导出',
      ip: ip ?? null,
      after: {
        filter: this.snapshot(query),
        rowCount: rows.length,
        total,
        truncated: total > maxRows,
        fileName,
        result: 'SUCCESS',
        at: nowLocal(),
      },
    });
    return { fileName, content, rowCount: rows.length };
  }

  private selectSql(): string {
    return `SELECT a.id, a.shop_id AS shopId, a.actor_id AS actorId, a.actor_role AS actorRole,
                   a.action, a.object_type AS objectType, a.object_id AS objectId, a.reason,
                   a.before_data AS beforeData, a.after_data AS afterData, a.app_source AS appSource,
                   a.ip, a.trace_id AS traceId, a.created_at AS createdAt,
                   COALESCE(u.nickname, u.phone, o.name, '') AS actorName,
                   ${RESULT_EXPR} AS result
              FROM audit_log a
              ${this.actorJoins()}`;
  }

  private actorJoins(): string {
    return `LEFT JOIN user_account u ON u.id = a.actor_id AND (a.app_source IS NULL OR a.app_source <> 'OPS')
            LEFT JOIN ops_user o ON o.id = a.actor_id AND a.app_source = 'OPS'`;
  }

  private async buildWhere(
    user: AuthUser,
    query: AuditQuery,
  ): Promise<{ where: string; params: unknown[] }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.shopId) {
      const shopId = Number(query.shopId);
      assertShopAccess(user, shopId);
      conditions.push('a.shop_id = ?');
      params.push(shopId);
    } else {
      const scoped = user.shopIds.map(Number).filter(Number.isFinite);
      if (!scoped.length) {
        throw new ForbiddenException({ code: 40300, message: '当前账号未绑定门店，无法查看审计日志' });
      }
      conditions.push(`a.shop_id IN (${scoped.map(() => '?').join(',')})`);
      params.push(...scoped);
    }

    if (query.from) {
      conditions.push('a.created_at >= ?');
      params.push(parseLocal(query.from.slice(0, 10)));
    }
    if (query.to) {
      conditions.push('a.created_at < ?');
      params.push(addDays(parseLocal(query.to.slice(0, 10)), 1));
    }
    if (query.actor?.trim()) {
      const actor = query.actor.trim();
      // 手机号也是纯数字：先按 actor_id 命中，未命中再回退手机号/姓名模糊匹配，
      // 避免把「查 13800000000」当成 actor_id=13800000000 而查不到记录。
      if (/^\d+$/.test(actor) && (await this.existsActorId(actor, conditions, params))) {
        conditions.push('a.actor_id = ?');
        params.push(Number(actor));
      } else {
        const like = `%${actor}%`;
        conditions.push('(u.nickname LIKE ? OR u.phone LIKE ? OR o.name LIKE ?)');
        params.push(like, like, like);
      }
    }
    if (query.objectType?.trim()) {
      conditions.push('a.object_type = ?');
      params.push(query.objectType.trim());
    }
    if (query.objectId?.trim()) {
      if (!/^\d+$/.test(query.objectId.trim())) {
        throw new UnprocessableEntityException({ code: 42200, message: '对象 ID 不合法' });
      }
      conditions.push('a.object_id = ?');
      params.push(Number(query.objectId));
    }
    if (query.action?.trim()) {
      conditions.push('a.action = ?');
      params.push(query.action.trim().toUpperCase());
    }
    if (query.result?.trim()) {
      conditions.push(`${RESULT_EXPR} = ?`);
      params.push(query.result.trim().toUpperCase());
    }

    return {
      where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '',
      params,
    };
  }

  /**
   * 判断数字输入能否按 actor_id 命中（门店/时间等前置条件一并生效），
   * 命中走精确 ID，未命中再回退手机号/姓名，保证 total 与列表口径一致。
   */
  private async existsActorId(
    actor: string,
    conditions: string[],
    params: unknown[],
  ): Promise<boolean> {
    const scoped = conditions.length ? `WHERE ${conditions.join(' AND ')} AND` : 'WHERE';
    const row = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM audit_log a ${scoped} a.actor_id = ?`,
      [...params, Number(actor)],
    );
    return Number(row?.total ?? 0) > 0;
  }

  private snapshot(query: AuditQuery): Record<string, unknown> {
    return {
      shopId: query.shopId ?? null,
      from: query.from ?? null,
      to: query.to ?? null,
      actor: query.actor ?? null,
      objectType: query.objectType ?? null,
      objectId: query.objectId ?? null,
      action: query.action ?? null,
      result: query.result ?? null,
      timezone: 'Asia/Shanghai',
    };
  }

  private present(row: AuditRow): Record<string, unknown> {
    return {
      id: String(row.id),
      shopId: row.shopId === null ? null : String(row.shopId),
      actorId: row.actorId === null ? null : String(row.actorId),
      actorName: row.actorName || null,
      actorRole: row.actorRole,
      action: row.action,
      objectType: row.objectType,
      objectId: String(row.objectId),
      reason: row.reason,
      result: row.result,
      appSource: row.appSource,
      ip: row.ip,
      traceId: row.traceId,
      createdAt: toIso(row.createdAt),
    };
  }
}
