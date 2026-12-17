import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { ErrorCode } from '../../common/enums/error-code.enum';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { addMinutes, diffMinutes, nowLocal, parseLocal, toIso } from '../../common/utils/datetime';
import { DatabaseService } from '../../database/database.service';
import type { AssignTicketDto, CloseTicketDto, CreateTicketDto } from './dto/ops-ticket.dto';

/** SLA 首响/关闭时限（brief §3 第 11~15 条；P0 4h / P1 24h / P2 72h） */
const SLA_MINUTES: Record<string, number> = { P0: 4 * 60, P1: 24 * 60, P2: 72 * 60 };

const CLOSED_STATUSES = ['CLOSED', 'CANCELLED'];

interface TicketRow {
  ticketId: number;
  ticketNo: string;
  type: string;
  shopId: number | null;
  shopName: string | null;
  orderId: number | null;
  refundId: number | null;
  subject: string;
  description: string | null;
  playerPhoneMasked: string | null;
  amountFen: number | null;
  priority: string;
  status: string;
  assigneeOpsUserId: number | null;
  assigneeName: string | null;
  slaDueAt: string | Date | null;
  firstResponseAt: string | Date | null;
  closedAt: string | Date | null;
  closeNote: string | null;
  source: string;
  createdAt: string | Date;
}

const TICKET_SELECT = `SELECT t.id AS ticketId, t.ticket_no AS ticketNo, t.type, t.shop_id AS shopId,
  s.name AS shopName, t.order_id AS orderId, t.refund_id AS refundId, t.subject, t.description,
  t.player_phone_masked AS playerPhoneMasked, t.amount_fen AS amountFen, t.priority, t.status,
  t.assignee_ops_user_id AS assigneeOpsUserId, ou.name AS assigneeName, t.sla_due_at AS slaDueAt,
  t.first_response_at AS firstResponseAt, t.closed_at AS closedAt, t.close_note AS closeNote,
  t.source, t.created_at AS createdAt
  FROM ops_ticket t
  LEFT JOIN shop s ON s.id = t.shop_id
  LEFT JOIN ops_user ou ON ou.id = t.assignee_ops_user_id`;

/** 工单中心（OPS-03 / OPS-03b，brief §3 第 11~15 条）：指派 → 结论 → 关闭，全程时间线留痕 */
@Injectable()
export class OpsTicketService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async list(
    user: AuthUser,
    query: {
      type?: string;
      status?: string;
      shopId?: string;
      slaBreached?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    const page = Math.max(1, Number(query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20));
    const now = nowLocal();
    const filters: string[] = [];
    const params: unknown[] = [];

    if (query.shopId?.trim()) {
      assertShopAccess(user, query.shopId);
      filters.push('t.shop_id = ?');
      params.push(Number(query.shopId));
    }
    if (query.type?.trim()) {
      filters.push('t.type = ?');
      params.push(query.type.trim().toUpperCase());
    }
    if (query.status?.trim()) {
      const status = query.status.trim().toUpperCase();
      if (status === 'OPEN_ONLY') {
        filters.push("t.status NOT IN ('CLOSED','CANCELLED')");
      } else if (status !== 'ALL') {
        if (!['OPEN', 'PROCESSING', 'PENDING_CONFIRM', 'CLOSED', 'CANCELLED'].includes(status)) {
          throw new UnprocessableEntityException({ code: 42200, message: '工单状态不合法' });
        }
        filters.push('t.status = ?');
        params.push(status);
      }
    }
    if (query.slaBreached === 'true' || query.slaBreached === '1') {
      filters.push(
        "t.sla_due_at IS NOT NULL AND t.sla_due_at < ? AND t.status NOT IN ('CLOSED','CANCELLED')",
      );
      params.push(now);
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = await this.db.query<TicketRow>(
      `${TICKET_SELECT} ${where}
        ORDER BY (t.sla_due_at IS NOT NULL AND t.sla_due_at < ?
                  AND t.status NOT IN ('CLOSED','CANCELLED')) DESC,
                 FIELD(t.priority, 'P0', 'P1', 'P2'), t.created_at DESC, t.id DESC
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      [...params, now],
    );
    const countRows = await this.db.query<{ total: number }>(
      `SELECT COUNT(*) AS total FROM ops_ticket t ${where}`,
      params,
    );

    return {
      list: rows.map((row) => this.toListItem(row, now)),
      total: Number(countRows[0]?.total ?? 0),
      page,
      pageSize,
    };
  }

  async getDetail(user: AuthUser, ticketId: string) {
    const row = await this.db.queryOne<TicketRow>(`${TICKET_SELECT} WHERE t.id = ?`, [
      Number(ticketId),
    ]);
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '工单不存在' });
    }
    if (row.shopId) {
      assertShopAccess(user, row.shopId);
    }

    const actions = await this.db.query<{
      id: number;
      action: string;
      operatorType: string;
      operatorId: number | null;
      operatorName: string | null;
      content: string | null;
      beforeStatus: string | null;
      afterStatus: string | null;
      createdAt: string | Date;
    }>(
      `SELECT a.id, a.action, a.operator_type AS operatorType, a.operator_id AS operatorId,
              COALESCE(ou.name, ua.nickname) AS operatorName, a.content,
              a.before_status AS beforeStatus, a.after_status AS afterStatus, a.created_at AS createdAt
         FROM ops_ticket_action a
         LEFT JOIN ops_user ou ON a.operator_type = 'OPS_USER' AND ou.id = a.operator_id
         LEFT JOIN user_account ua ON a.operator_type = 'SHOP' AND ua.id = a.operator_id
        WHERE a.ticket_id = ?
        ORDER BY a.created_at ASC, a.id ASC`,
      [Number(ticketId)],
    );

    return {
      ...this.toListItem(row, nowLocal()),
      description: row.description,
      amountFen: row.amountFen === null ? null : Number(row.amountFen),
      playerPhoneMasked: row.playerPhoneMasked,
      orderId: row.orderId ? String(row.orderId) : null,
      refundId: row.refundId ? String(row.refundId) : null,
      firstResponseAt: toIso(row.firstResponseAt),
      closeNote: row.closeNote,
      source: row.source,
      canOperate: !CLOSED_STATUSES.includes(row.status),
      actions: actions.map((action) => ({
        id: String(action.id),
        action: action.action,
        operatorType: action.operatorType,
        operatorName: action.operatorName,
        content: action.content,
        beforeStatus: action.beforeStatus,
        afterStatus: action.afterStatus,
        createdAt: toIso(action.createdAt),
      })),
    };
  }

  async create(user: AuthUser, dto: CreateTicketDto, idempotencyKey?: string) {
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '缺少 Idempotency-Key，请刷新页面后重试',
      });
    }
    if (dto.shopId) {
      assertShopAccess(user, dto.shopId, { write: true, permissionCode: 'ops.ticket.handle' });
    }

    return this.idempotency.run(
      'POST:/api/ops/tickets',
      key,
      {
        operatorId: String(user.opsUserId ?? user.userId),
        type: dto.type,
        shopId: dto.shopId ?? null,
        orderId: dto.orderId ?? null,
        refundId: dto.refundId ?? null,
        themeId: dto.themeId ?? null,
        subject: dto.subject.trim(),
        description: dto.description ?? null,
        priority: dto.priority ?? 'P1',
      },
      () => this.insertTicket(user, dto),
      undefined,
      { resourceType: 'ops_ticket' },
    );
  }

  private async insertTicket(user: AuthUser, dto: CreateTicketDto) {
    const now = nowLocal();
    const priority = dto.priority ?? 'P1';
    let description = dto.description?.trim() ?? null;
    if (dto.themeId) {
      description = `[主题#${dto.themeId}] ${description ?? ''}`.trim();
    }
    const shopId = dto.shopId ? Number(dto.shopId) : null;
    let tenantId: number | null = null;
    if (shopId) {
      const shop = await this.db.queryOne<{ tenantId: number }>(
        'SELECT tenant_id AS tenantId FROM shop WHERE id = ? LIMIT 1',
        [shopId],
      );
      if (!shop) {
        throw new NotFoundException({ code: 40400, message: '门店不存在' });
      }
      tenantId = shop.tenantId;
    }

    const ticketNo = await this.generateTicketNo();
    const slaDueAt = addMinutes(now, SLA_MINUTES[priority] ?? SLA_MINUTES.P1);
    const ticketId = await this.db.transaction(async (runner) => {
      const inserted = (await runner.query(
        `INSERT INTO ops_ticket
           (ticket_no, type, tenant_id, shop_id, order_id, refund_id, subject, description,
            priority, status, sla_due_at, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, 'OPS')`,
        [
          ticketNo,
          dto.type,
          tenantId,
          shopId,
          dto.orderId ? Number(dto.orderId) : null,
          dto.refundId ? Number(dto.refundId) : null,
          dto.subject.trim(),
          description,
          priority,
          slaDueAt,
        ],
      )) as { insertId?: number };
      const id = Number(inserted.insertId ?? 0);
      await runner.query(
        `INSERT INTO ops_ticket_action
           (ticket_id, action, operator_type, operator_id, content, after_status)
         VALUES (?, 'NOTE', 'OPS_USER', ?, ?, 'OPEN')`,
        [id, Number(user.opsUserId ?? user.userId) || null, '平台建单'],
      );
      return id;
    });

    await this.audit.write({
      shopId,
      actor: user,
      action: 'OPS_TICKET_CREATE',
      objectType: 'ops.ticket',
      objectId: ticketId,
      after: { ticketNo, type: dto.type, priority, shopId, subject: dto.subject.trim(), slaDueAt },
    });

    return {
      ticketId: String(ticketId),
      ticketNo,
      status: 'OPEN',
      priority,
      slaDueAt: toIso(slaDueAt),
    };
  }

  async assign(user: AuthUser, ticketId: string, dto: AssignTicketDto) {
    const id = Number(ticketId);
    const assigneeId = Number(dto.assigneeOpsUserId);
    const assignee = await this.db.queryOne<{ id: number; name: string; status: string }>(
      'SELECT id, name, status FROM ops_user WHERE id = ? LIMIT 1',
      [assigneeId],
    );
    if (!assignee || assignee.status !== 'ACTIVE') {
      throw new UnprocessableEntityException({ code: 42200, message: '负责人不存在或已停用' });
    }

    const now = nowLocal();
    const result = await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        'SELECT id, shop_id AS shopId, status, assignee_ops_user_id AS assigneeId FROM ops_ticket WHERE id = ? FOR UPDATE',
        [id],
      )) as Array<{ id: number; shopId: number | null; status: string; assigneeId: number | null }>;
      const ticket = rows[0];
      if (!ticket) {
        throw new NotFoundException({ code: 40400, message: '工单不存在' });
      }
      if (ticket.shopId) {
        assertShopAccess(user, ticket.shopId, { write: true, permissionCode: 'ops.ticket.handle' });
      }
      if (CLOSED_STATUSES.includes(ticket.status)) {
        throw new ConflictException({ code: 40900, message: '工单已关闭，不能再改派' });
      }

      const nextStatus = ticket.status === 'OPEN' ? 'PROCESSING' : ticket.status;
      await runner.query(
        `UPDATE ops_ticket
            SET assignee_ops_user_id = ?, status = ?, first_response_at = COALESCE(first_response_at, ?)
          WHERE id = ?`,
        [assigneeId, nextStatus, now, id],
      );
      await runner.query(
        `INSERT INTO ops_ticket_action
           (ticket_id, action, operator_type, operator_id, content, before_status, after_status)
         VALUES (?, 'ASSIGN', 'OPS_USER', ?, ?, ?, ?)`,
        [
          id,
          Number(user.opsUserId ?? user.userId) || null,
          `指派给 ${assignee.name}${dto.note?.trim() ? `：${dto.note.trim()}` : ''}`,
          ticket.status,
          nextStatus,
        ],
      );
      return { shopId: ticket.shopId, before: ticket.status, after: nextStatus, assigneeName: assignee.name };
    });

    await this.audit.write({
      shopId: result.shopId,
      actor: user,
      action: 'OPS_TICKET_ASSIGN',
      objectType: 'ops.ticket',
      objectId: id,
      before: { status: result.before },
      after: { status: result.after, assigneeOpsUserId: assigneeId, assigneeName: result.assigneeName },
    });

    return {
      ticketId: String(id),
      status: result.after,
      assigneeOpsUserId: String(assigneeId),
      assigneeName: result.assigneeName,
    };
  }

  async close(user: AuthUser, ticketId: string, dto: CloseTicketDto, idempotencyKey?: string) {
    const key = (idempotencyKey ?? '').trim();
    if (!key) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '缺少 Idempotency-Key，请刷新页面后重试',
      });
    }
    const closeNote = dto.closeNote.trim();
    if (closeNote.length < 5 || closeNote.length > 300) {
      throw new UnprocessableEntityException({
        code: ErrorCode.UNPROCESSABLE_ENTITY,
        message: '关闭结论需为 5-300 字',
      });
    }

    const id = Number(ticketId);
    return this.idempotency.run(
      `POST:/api/ops/tickets/${id}/close`,
      key,
      { operatorId: String(user.opsUserId ?? user.userId), closeNote },
      () => this.applyClose(user, id, closeNote),
      undefined,
      { resourceType: 'ops_ticket' },
    );
  }

  private async applyClose(user: AuthUser, ticketId: number, closeNote: string) {
    const now = nowLocal();
    const result = await this.db.transaction(async (runner) => {
      const rows = (await runner.query(
        'SELECT id, shop_id AS shopId, status FROM ops_ticket WHERE id = ? FOR UPDATE',
        [ticketId],
      )) as Array<{ id: number; shopId: number | null; status: string }>;
      const ticket = rows[0];
      if (!ticket) {
        throw new NotFoundException({ code: 40400, message: '工单不存在' });
      }
      if (ticket.shopId) {
        assertShopAccess(user, ticket.shopId, { write: true, permissionCode: 'ops.ticket.handle' });
      }
      if (CLOSED_STATUSES.includes(ticket.status)) {
        throw new ConflictException({ code: 40900, message: '工单已关闭，不能再操作' });
      }

      await runner.query(
        `UPDATE ops_ticket
            SET status = 'CLOSED', closed_at = ?, close_note = ?,
                assignee_ops_user_id = COALESCE(assignee_ops_user_id, ?),
                first_response_at = COALESCE(first_response_at, ?)
          WHERE id = ?`,
        [now, closeNote, Number(user.opsUserId ?? user.userId) || null, now, ticketId],
      );
      await runner.query(
        `INSERT INTO ops_ticket_action
           (ticket_id, action, operator_type, operator_id, content, before_status, after_status)
         VALUES (?, 'CLOSE', 'OPS_USER', ?, ?, ?, 'CLOSED')`,
        [ticketId, Number(user.opsUserId ?? user.userId) || null, closeNote, ticket.status],
      );
      return { shopId: ticket.shopId, before: ticket.status };
    });

    await this.audit.write({
      shopId: result.shopId,
      actor: user,
      action: 'OPS_TICKET_CLOSE',
      objectType: 'ops.ticket',
      objectId: ticketId,
      reason: closeNote,
      before: { status: result.before },
      after: { status: 'CLOSED', closedAt: toIso(now) },
    });

    return {
      ticketId: String(ticketId),
      status: 'CLOSED',
      closedAt: toIso(now),
      closeNote,
    };
  }

  private toListItem(row: TicketRow, now: string) {
    const slaDueAt = toIso(row.slaDueAt);
    const breached = Boolean(
      row.slaDueAt &&
        !CLOSED_STATUSES.includes(row.status) &&
        diffMinutes(parseLocal(row.slaDueAt), now) > 0,
    );
    return {
      ticketId: String(row.ticketId),
      ticketNo: row.ticketNo,
      type: row.type,
      shopId: row.shopId ? String(row.shopId) : null,
      shopName: row.shopName,
      subject: row.subject,
      priority: row.priority,
      status: row.status,
      assigneeOpsUserId: row.assigneeOpsUserId ? String(row.assigneeOpsUserId) : null,
      assigneeName: row.assigneeName,
      slaDueAt,
      slaBreached: breached,
      waitingHours: Math.max(
        0,
        Math.round((diffMinutes(parseLocal(row.createdAt), now) / 60) * 10) / 10,
      ),
      createdAt: toIso(row.createdAt),
      closedAt: toIso(row.closedAt),
    };
  }

  private async generateTicketNo(): Promise<string> {
    const stamp = nowLocal().replace(/[-: ]/g, '').slice(0, 14);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const suffix = String(Math.floor(Math.random() * 900) + 100);
      const ticketNo = `OPS-${stamp}-${suffix}`;
      const exists = await this.db.queryOne<{ id: number }>(
        'SELECT id FROM ops_ticket WHERE ticket_no = ? LIMIT 1',
        [ticketNo],
      );
      if (!exists) {
        return ticketNo;
      }
    }
    throw new ConflictException({ code: 40900, message: '工单号生成失败，请重试' });
  }
}
