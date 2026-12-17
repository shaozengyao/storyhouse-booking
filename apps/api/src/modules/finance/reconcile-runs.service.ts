import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { assertShopAccess } from '../../common/access/shop-access';
import { AuditService } from '../../common/audit/audit.service';
import { addDays, dateOnly, nowLocal, toIso, todayLocal } from '../../common/utils/datetime';
import type { AppConfiguration } from '../../config/configuration';
import { DatabaseService } from '../../database/database.service';
import type {
  CreateReconcileRunDto,
  ResolutionCode,
  ResolveReconcileDiffDto,
} from './reconcile-runs.dto';

const TIMEZONE = 'Asia/Shanghai';
/** 单次扫描的差异明细上限：超出时用汇总行兜底，避免一次对账写爆差异队列 */
const MAX_DIFF_ROWS_PER_TYPE = 500;

export const RECONCILE_BIZ_TYPE_LABELS: Record<string, string> = {
  PAYMENT: '票款',
  ADDON: '加购',
  REFUND: '退款',
};

export const RECONCILE_DIFF_TYPE_LABELS: Record<string, string> = {
  MISSING_LOCAL: '台账有、业务无',
  MISSING_PROVIDER: '业务有、台账无',
  AMOUNT_MISMATCH: '金额不一致',
  STATUS_MISMATCH: '状态不一致',
};

export const RECONCILE_RESOLUTION_LABELS: Record<string, string> = {
  SUPPLEMENT: '补录',
  SUSPEND: '挂账',
  IGNORE: '忽略',
};

const DEPOSIT_NOTICE =
  '押金（refund_item DEPOSIT/EXCLUDED 与加购押金）仅展示，不计入实收与对账金额';
const OFFLINE_NOTE =
  '线下登记口径：票款 + 加购实收 − 退款成功，与 v_revenue_ledger 对拍；押金仅展示';
/**
 * 线下登记口径（AC-B32-11）：
 * - 非微信渠道（现金/线下转账/团购/其他）一律算线下登记；
 * - 微信渠道只有收银台/加购的线下登记（collected_by 非空）才计入；
 * - PAYMENT_PROVIDER=mock 时，线上模拟支付没有登记人，因此不会计入支付成功数。
 */
const OFFLINE_PAYMENT_SCOPE = " AND (p.provider <> 'WECHAT' OR p.collected_by IS NOT NULL)";

type ShopRef = { id: number; name: string; status: string | null };
type DiffType = 'MISSING_LOCAL' | 'MISSING_PROVIDER' | 'AMOUNT_MISMATCH' | 'STATUS_MISMATCH';
type BizType = 'PAYMENT' | 'ADDON' | 'REFUND';
type TriggerType = 'MANUAL' | 'CRON';

interface PaymentTotals {
  ticketCount: number;
  ticketFen: number;
  addonCount: number;
  addonFen: number;
}

interface RefundTotals {
  refundCount: number;
  refundFen: number;
}

interface LedgerTotals {
  ledgerCount: number;
  ledgerFen: number;
}

export interface ReconcileCounts extends PaymentTotals, RefundTotals, LedgerTotals {}

export interface ReconcileVerdict {
  status: 'MATCHED' | 'DIFF';
  businessCount: number;
  businessFen: number;
  countDelta: number;
  netDelta: number;
}

export interface BucketRow {
  bizKey: string;
  amountFen: number;
  orderId: number | null;
}

export interface DiffCandidate {
  bizType: BizType;
  bizKey: string;
  diffType: DiffType;
  bizFen: number;
  ledgerFen: number;
  deltaFen: number;
  amountFen: number;
  orderId: number | null;
}

interface ReconcileRunRow {
  id: number;
  reconcileDate: string;
  shopId: number;
  shopName?: string | null;
  provider: string;
  timezone: string;
  triggerType: TriggerType;
  operatorId: number | null;
  operatorName?: string | null;
  status: string;
  ticketCount: number;
  ticketFen: number;
  addonCount: number;
  addonFen: number;
  refundCount: number;
  refundFen: number;
  ledgerCount: number;
  ledgerFen: number;
  diffFen: number;
  diffCount: number;
  note: string | null;
  failReason: string | null;
  startedAt: string | Date | null;
  finishedAt: string | Date | null;
  updatedAt: string | Date | null;
}

interface DiffRow {
  id: number;
  reconcileId: number;
  bizType: BizType | null;
  bizKey: string;
  diffType: DiffType;
  bizFen: number | null;
  ledgerFen: number | null;
  deltaFen: number | null;
  amountFen: number;
  orderId: number | null;
  outTradeNo: string | null;
  status: string;
  resolutionCode: ResolutionCode | null;
  resolvedBy: number | null;
  resolvedByName?: string | null;
  resolvedAt: string | Date | null;
  note: string | null;
  createdAt: string | Date | null;
  updatedAt: string | Date | null;
}

export interface FailedShop {
  shopId: string;
  shopName: string;
  reason: string;
}

export interface RunSummary {
  date: string;
  timezone: string;
  triggerType: TriggerType;
  status: 'MATCHED' | 'RESOLVED' | 'DIFF' | 'PARTIAL' | 'FAILED';
  results: Record<string, unknown>[];
  failedShops: FailedShop[];
  onlineChannel: Record<string, unknown>;
}

const RUN_SELECT = `SELECT r.id, r.reconcile_date AS reconcileDate, r.shop_id AS shopId, s.name AS shopName,
       r.provider, r.timezone, r.trigger_type AS triggerType, r.operator_id AS operatorId,
       COALESCE(u.nickname, u.phone) AS operatorName, r.status,
       r.ticket_count AS ticketCount, r.ticket_fen AS ticketFen,
       r.addon_count AS addonCount, r.addon_fen AS addonFen,
       r.refund_count AS refundCount, r.refund_fen AS refundFen,
       r.ledger_count AS ledgerCount, r.ledger_fen AS ledgerFen,
       r.diff_fen AS diffFen, r.diff_count AS diffCount,
       r.note, r.fail_reason AS failReason,
       r.started_at AS startedAt, r.finished_at AS finishedAt, r.updated_at AS updatedAt
  FROM payment_reconcile r
  JOIN shop s ON s.id = r.shop_id
  LEFT JOIN user_account u ON u.id = r.operator_id`;

/** 对账结论：业务笔数/净额与台账全等才 MATCHED（AC-B32-05） */
export function reconcileVerdict(counts: ReconcileCounts): ReconcileVerdict {
  const businessCount = counts.ticketCount + counts.addonCount + counts.refundCount;
  const businessFen = counts.ticketFen + counts.addonFen - counts.refundFen;
  const countDelta = businessCount - counts.ledgerCount;
  const netDelta = businessFen - counts.ledgerFen;
  return {
    status: countDelta === 0 && netDelta === 0 ? 'MATCHED' : 'DIFF',
    businessCount,
    businessFen,
    countDelta,
    netDelta,
  };
}

/** 结案结论 → 差异状态：忽略与补录/挂账分开留痕 */
export function resolutionStateOf(code: ResolutionCode): 'RESOLVED' | 'IGNORED' {
  return code === 'IGNORE' ? 'IGNORED' : 'RESOLVED';
}

/** 按业务键比对两侧金额，差集落差异明细（业务 − 台账） */
export function bucketDiffs(
  bizType: BizType,
  bizRows: BucketRow[],
  ledgerRows: BucketRow[],
): DiffCandidate[] {
  const bizMap = new Map<string, BucketRow>();
  for (const row of bizRows) {
    const current = bizMap.get(row.bizKey);
    if (current) {
      current.amountFen += row.amountFen;
      current.orderId = current.orderId ?? row.orderId;
    } else {
      bizMap.set(row.bizKey, { ...row });
    }
  }
  const ledgerMap = new Map<string, BucketRow>();
  for (const row of ledgerRows) {
    const current = ledgerMap.get(row.bizKey);
    if (current) {
      current.amountFen += row.amountFen;
      current.orderId = current.orderId ?? row.orderId;
    } else {
      ledgerMap.set(row.bizKey, { ...row });
    }
  }

  const keys = [...new Set([...bizMap.keys(), ...ledgerMap.keys()])].sort();
  const diffs: DiffCandidate[] = [];
  for (const key of keys) {
    const biz = bizMap.get(key);
    const ledger = ledgerMap.get(key);
    const bizFen = biz?.amountFen ?? 0;
    const ledgerFen = ledger?.amountFen ?? 0;
    if (bizFen === ledgerFen) {
      continue;
    }
    const diffType: DiffType = !biz
      ? 'MISSING_LOCAL'
      : !ledger
        ? 'MISSING_PROVIDER'
        : 'AMOUNT_MISMATCH';
    diffs.push({
      bizType,
      bizKey: key,
      diffType,
      bizFen,
      ledgerFen,
      deltaFen: bizFen - ledgerFen,
      amountFen: Math.abs(bizFen - ledgerFen),
      orderId: biz?.orderId ?? ledger?.orderId ?? null,
    });
  }
  return diffs;
}

/**
 * B3-2b 日终对账（AC-B32-05/06/07/08/11）：
 * - 按门店 × 日（Asia/Shanghai 半开区间）生成一条 payment_reconcile（provider=OFFLINE）；
 * - 业务侧：payment_record 票款/加购 + refund_record 退款成功；台账侧：v_revenue_ledger；
 * - 全等 MATCHED，否则 DIFF 并把差异落 payment_reconcile_diff；
 * - 同店同日重复执行幂等（批次唯一键 + 差异唯一键），单店失败不影响其他店；
 * - mock 通道下只对账线下登记口径，mock（WECHAT）支付不计入支付成功数。
 */
@Injectable()
export class ReconcileRunsService {
  private readonly logger = new Logger('ReconcileRuns');
  /** 同店同日单飞：并发重复提交共用一次执行，避免差异并发重复入队 */
  private readonly inflight = new Map<string, Promise<Record<string, unknown>>>();

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<AppConfiguration, true>,
  ) {}

  /** POST /store/finance/reconcile-runs：手工执行（可按门店集合批量，失败门店单独重跑） */
  async createRun(user: AuthUser, dto: CreateReconcileRunDto): Promise<Record<string, unknown>> {
    const date = this.normalizeDate(dto.date ?? this.yesterday());
    if (date > todayLocal()) {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '不能对账未来日期',
      });
    }
    const shops = await this.resolveShops(user, dto);
    const summary = await this.runShops(shops, date, 'MANUAL', user);

    await this.audit.write({
      shopId: shops.length === 1 ? shops[0].id : null,
      actor: user,
      action: 'FINANCE_RECONCILE_RUN',
      objectType: 'payment_reconcile',
      objectId: summary.results[0]?.id ? Number(summary.results[0].id) : 0,
      reason: `门店 × 日对账 ${date}`,
      after: {
        date,
        timezone: TIMEZONE,
        status: summary.status,
        shopIds: shops.map((shop) => String(shop.id)),
        failedShops: summary.failedShops,
        result: summary.status === 'FAILED' ? 'FAILED' : summary.status,
        generatedAt: nowLocal(),
      },
    });

    return this.presentSummary(summary);
  }

  /** 日终任务入口：对全部营业门店跑昨日对账；失败写告警（心跳由批次推导） */
  async runDaily(date = this.yesterday()): Promise<RunSummary> {
    const normalized = this.normalizeDate(date);
    const shops = await this.db.query<ShopRef>(
      `SELECT id, name, status FROM shop WHERE status = 'ACTIVE' ORDER BY id ASC`,
    );
    const summary = await this.runShops(shops, normalized, 'CRON', null);
    if (summary.failedShops.length > 0) {
      await this.raiseDailyAlert(summary);
    }
    return summary;
  }

  /** GET /store/finance/reconcile-runs：批次列表 + 日终心跳 + 线上通道说明 */
  async list(
    user: AuthUser,
    query: {
      shopId?: string;
      date?: string;
      from?: string;
      to?: string;
      status?: string;
      page?: string;
      pageSize?: string;
    },
  ): Promise<Record<string, unknown>> {
    const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? '20', 10) || 20));
    const filters: string[] = ["r.provider = 'OFFLINE'"];
    const params: unknown[] = [];

    const scopedShopIds = this.scopedShopIds(user, query.shopId);
    filters.push(`r.shop_id IN (${scopedShopIds.map(() => '?').join(',')})`);
    params.push(...scopedShopIds);

    if (query.date) {
      filters.push('r.reconcile_date = ?');
      params.push(this.normalizeDate(query.date));
    } else {
      if (query.from) {
        filters.push('r.reconcile_date >= ?');
        params.push(this.normalizeDate(query.from));
      }
      if (query.to) {
        filters.push('r.reconcile_date <= ?');
        params.push(this.normalizeDate(query.to));
      }
    }
    if (query.status && query.status !== 'ALL') {
      filters.push('r.status = ?');
      params.push(this.normalizeRunStatus(query.status));
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const totalRow = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM payment_reconcile r ${where}`,
      params,
    );
    const rows = await this.db.query<ReconcileRunRow>(
      `${RUN_SELECT} ${where} ORDER BY r.reconcile_date DESC, r.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const diffStats = await this.diffStatsOf(rows.map((row) => Number(row.id)));
    const heartbeat = await this.heartbeat(scopedShopIds);

    return {
      total: Number(totalRow?.total ?? 0),
      page,
      pageSize,
      list: rows.map((row) => this.presentRun(row, diffStats.get(Number(row.id)))),
      heartbeat,
      onlineChannel: this.onlineChannel(),
      depositNotice: DEPOSIT_NOTICE,
      note: OFFLINE_NOTE,
      timezone: TIMEZONE,
      updatedAt: toIso(nowLocal()),
    };
  }

  /** GET /store/finance/reconcile-runs/diffs：差异队列（按批次优先，其次门店 + 日期/最近批次） */
  async listDiffs(
    user: AuthUser,
    query: {
      reconcileId?: string;
      shopId?: string;
      date?: string;
      status?: string;
      bizType?: string;
      page?: string;
      pageSize?: string;
    },
  ): Promise<Record<string, unknown>> {
    const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? '20', 10) || 20));
    const run = await this.resolveRunForDiffs(user, query);

    const filters: string[] = ['d.reconcile_id = ?'];
    const params: unknown[] = [run.id];
    if (query.status && query.status !== 'ALL') {
      const status = query.status.toUpperCase();
      if (!['OPEN', 'RESOLVED', 'IGNORED'].includes(status)) {
        throw new UnprocessableEntityException({ code: 42200, message: '差异状态筛选不合法' });
      }
      filters.push('d.status = ?');
      params.push(status);
    }
    if (query.bizType && query.bizType !== 'ALL') {
      const bizType = query.bizType.toUpperCase();
      if (!['PAYMENT', 'ADDON', 'REFUND'].includes(bizType)) {
        throw new UnprocessableEntityException({ code: 42200, message: '业务流筛选不合法' });
      }
      filters.push('d.biz_type = ?');
      params.push(bizType);
    }
    const where = `WHERE ${filters.join(' AND ')}`;
    const totalRow = await this.db.queryOne<{ total: number }>(
      `SELECT COUNT(*) AS total FROM payment_reconcile_diff d ${where}`,
      params,
    );
    const rows = await this.db.query<DiffRow>(
      `SELECT d.id, d.reconcile_id AS reconcileId, d.biz_type AS bizType, d.biz_key AS bizKey,
              d.diff_type AS diffType, d.biz_fen AS bizFen, d.ledger_fen AS ledgerFen,
              d.delta_fen AS deltaFen, d.amount_fen AS amountFen, d.order_id AS orderId,
              d.out_trade_no AS outTradeNo, d.status, d.resolution_code AS resolutionCode,
              d.resolved_by AS resolvedBy, COALESCE(u.nickname, u.phone) AS resolvedByName,
              d.resolved_at AS resolvedAt, d.note, d.created_at AS createdAt, d.updated_at AS updatedAt
         FROM payment_reconcile_diff d
         LEFT JOIN user_account u ON u.id = d.resolved_by
         ${where}
        ORDER BY d.created_at ASC, d.id ASC
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    );
    const stats = await this.diffStatsOf([Number(run.id)]);

    return {
      reconcile: this.presentRun(run, stats.get(Number(run.id))),
      total: Number(totalRow?.total ?? 0),
      page,
      pageSize,
      list: rows.map((row) => this.presentDiff(row)),
      onlineChannel: this.onlineChannel(),
      depositNotice: DEPOSIT_NOTICE,
      timezone: TIMEZONE,
    };
  }

  /** POST /store/finance/reconcile-runs/diffs/:id/resolve：结案必须给结论 + 原因 */
  async resolveDiff(
    user: AuthUser,
    id: string,
    dto: ResolveReconcileDiffDto,
  ): Promise<Record<string, unknown>> {
    const diffId = Number(id);
    if (!Number.isFinite(diffId)) {
      throw new UnprocessableEntityException({ code: 42200, message: '差异 ID 不合法' });
    }
    const row = await this.db.queryOne<
      DiffRow & { shopId: number; provider: string; runStatus: string }
    >(
      `SELECT d.id, d.reconcile_id AS reconcileId, d.biz_type AS bizType, d.biz_key AS bizKey,
              d.diff_type AS diffType, d.biz_fen AS bizFen, d.ledger_fen AS ledgerFen,
              d.delta_fen AS deltaFen, d.amount_fen AS amountFen, d.order_id AS orderId,
              d.out_trade_no AS outTradeNo, d.status, d.resolution_code AS resolutionCode,
              d.resolved_by AS resolvedBy, COALESCE(u.nickname, u.phone) AS resolvedByName,
              d.resolved_at AS resolvedAt, d.note, d.created_at AS createdAt, d.updated_at AS updatedAt,
              r.shop_id AS shopId, r.provider, r.status AS runStatus
         FROM payment_reconcile_diff d
         JOIN payment_reconcile r ON r.id = d.reconcile_id
         LEFT JOIN user_account u ON u.id = d.resolved_by
        WHERE d.id = ?`,
      [diffId],
    );
    if (!row) {
      throw new NotFoundException({ code: 40400, message: '差异记录不存在' });
    }
    assertShopAccess(user, row.shopId);
    if (row.provider !== 'OFFLINE') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该差异属于线上渠道对账批次，暂不支持在门店端结案',
      });
    }

    const reason = dto.reason.trim();
    if (reason.length < 2) {
      throw new UnprocessableEntityException({ code: 42200, message: '结案原因至少 2 个字符' });
    }
    const nextStatus = resolutionStateOf(dto.resolution);

    if (row.status !== 'OPEN') {
      if (row.status === nextStatus && row.resolutionCode === dto.resolution) {
        return this.presentResolveResult(row, { alreadyResolved: true });
      }
      throw new UnprocessableEntityException({
        code: 42200,
        message: '该差异已结案，如需变更请重新执行日终对账后再处理',
      });
    }

    const updated = await this.db.execute(
      `UPDATE payment_reconcile_diff
          SET status = ?, resolution_code = ?, resolved_by = ?, resolved_at = ?, note = ?
        WHERE id = ? AND status = 'OPEN'`,
      [nextStatus, dto.resolution, Number(user.userId), nowLocal(), reason, diffId],
    );
    if (updated.affectedRows !== 1) {
      const current = await this.diffById(diffId);
      if (current && current.status === nextStatus && current.resolutionCode === dto.resolution) {
        return this.presentResolveResult(current, { alreadyResolved: true });
      }
      throw new UnprocessableEntityException({
        code: 42200,
        message: '差异状态已变化，请刷新后重试',
      });
    }

    // 该批次已无 OPEN 差异时，批次状态从 DIFF 收敛为 RESOLVED（已结案）
    await this.db.execute(
      `UPDATE payment_reconcile r
          SET r.status = 'RESOLVED'
        WHERE r.id = ? AND r.status = 'DIFF'
          AND NOT EXISTS (
            SELECT 1 FROM payment_reconcile_diff d
             WHERE d.reconcile_id = r.id AND d.status = 'OPEN'
          )`,
      [row.reconcileId],
    );

    const current = await this.diffById(diffId);
    const stats = await this.diffStatsOf([Number(row.reconcileId)]);
    const runRow = await this.getRun(Number(row.reconcileId));

    await this.audit.write({
      shopId: row.shopId,
      actor: user,
      action: 'FINANCE_RECONCILE_RESOLVE',
      objectType: 'payment_reconcile_diff',
      objectId: diffId,
      reason: `差异结案：${RECONCILE_RESOLUTION_LABELS[dto.resolution] ?? dto.resolution}`,
      before: {
        status: row.status,
        resolutionCode: row.resolutionCode,
        note: row.note,
      },
      after: {
        status: nextStatus,
        resolutionCode: dto.resolution,
        note: reason,
        reconcileId: String(row.reconcileId),
        runStatus: runRow?.status ?? null,
        openDiffCount: stats.get(Number(row.reconcileId))?.openCount ?? 0,
        resolvedAt: nowLocal(),
        result: 'SUCCESS',
      },
    });

    return this.presentResolveResult(current ?? row, {
      alreadyResolved: false,
      run: runRow ? this.presentRun(runRow, stats.get(Number(row.reconcileId))) : null,
    });
  }

  /** 日终失败告警：写审计 + 控制台告警，沿用退款 worker 的滞留告警方式 */
  async raiseDailyAlert(summary: RunSummary): Promise<void> {
    const detail = summary.failedShops
      .map((shop) => `${shop.shopName}(${shop.shopId}): ${shop.reason}`)
      .join('；')
      .slice(0, 800);
    this.logger.warn(
      `日终对账失败 ${summary.failedShops.length} 家门店（${summary.date}）：${detail}`,
    );
    await this.audit.write({
      shopId: null,
      actor: null,
      appSource: 'SYSTEM',
      action: 'FINANCE_RECONCILE_ALERT',
      objectType: 'payment_reconcile',
      objectId: 0,
      reason: '日终对账失败告警',
      after: {
        date: summary.date,
        status: summary.status,
        failedShops: summary.failedShops,
        result: 'FAILED',
        at: nowLocal(),
      },
    });
  }

  /** 单店 × 日对账：RUNNING → 计算 → 差异入队 → MATCHED/DIFF/RESOLVED */
  async reconcileShop(
    shop: ShopRef,
    date: string,
    trigger: TriggerType,
    user: AuthUser | null,
  ): Promise<Record<string, unknown>> {
    if (shop.status && shop.status !== 'ACTIVE') {
      throw new UnprocessableEntityException({
        code: 42200,
        message: `门店已停用（${shop.status}），不参与日终对账`,
      });
    }
    const startedAt = nowLocal();
    await this.markRunning(shop, date, trigger, user, startedAt);

    const from = `${date} 00:00:00`;
    const to = addDays(from, 1);
    const online = this.onlineChannel();
    const includeWechat = online.connected === true;

    const payment = await this.paymentTotals(shop.id, from, to, includeWechat);
    const refund = await this.refundTotals(shop.id, from, to);
    const ledger = await this.ledgerTotals(shop.id, date, includeWechat);
    const counts: ReconcileCounts = { ...payment, ...refund, ...ledger };
    const verdict = reconcileVerdict(counts);

    const reconcileId = await this.upsertBatch(
      shop,
      date,
      trigger,
      user,
      startedAt,
      counts,
      verdict,
    );
    let openDiffCount = 0;
    let resolvedDiffCount = 0;

    if (verdict.status === 'DIFF') {
      const candidates = await this.collectDiffs(shop.id, date, from, to, includeWechat, verdict);
      await this.enqueueDiffs(reconcileId, candidates);
      const stats = await this.diffStatsOf([reconcileId]);
      openDiffCount = stats.get(reconcileId)?.openCount ?? 0;
      resolvedDiffCount = stats.get(reconcileId)?.resolvedCount ?? 0;
      const finalStatus = openDiffCount === 0 && resolvedDiffCount > 0 ? 'RESOLVED' : 'DIFF';
      await this.db.execute(
        `UPDATE payment_reconcile
            SET status = ?, diff_count = ?, diff_fen = ?, finished_at = ?, fail_reason = NULL
          WHERE id = ?`,
        [finalStatus, Math.abs(verdict.countDelta), verdict.netDelta, nowLocal(), reconcileId],
      );
    } else {
      await this.db.execute(
        `UPDATE payment_reconcile
            SET status = 'MATCHED', diff_count = 0, diff_fen = 0, finished_at = ?, fail_reason = NULL
          WHERE id = ?`,
        [nowLocal(), reconcileId],
      );
      const stats = await this.diffStatsOf([reconcileId]);
      openDiffCount = stats.get(reconcileId)?.openCount ?? 0;
      resolvedDiffCount = stats.get(reconcileId)?.resolvedCount ?? 0;
    }

    const row = await this.getRun(reconcileId);
    if (!row) {
      throw new UnprocessableEntityException({ code: 42200, message: '对账批次写入失败，请重试' });
    }
    return {
      ...this.presentRun(row, { openCount: openDiffCount, resolvedCount: resolvedDiffCount }),
      onlineChannel: online,
    };
  }

  private async runShops(
    shops: ShopRef[],
    date: string,
    trigger: TriggerType,
    user: AuthUser | null,
  ): Promise<RunSummary> {
    const results: Record<string, unknown>[] = [];
    const failedShops: FailedShop[] = [];
    const failures: Array<{ shop: ShopRef; reason: string }> = [];

    for (const shop of shops) {
      try {
        const key = `${shop.id}:${date}`;
        let task = this.inflight.get(key);
        if (!task) {
          task = this.reconcileShop(shop, date, trigger, user).finally(() => {
            this.inflight.delete(key);
          });
          this.inflight.set(key, task);
        }
        results.push(await task);
      } catch (error) {
        const reason = this.errorMessage(error);
        this.logger.warn(`日终对账失败 shop=${shop.id} date=${date}：${reason}`);
        failures.push({ shop, reason });
        failedShops.push({ shopId: String(shop.id), shopName: shop.name, reason });
      }
    }

    let status: RunSummary['status'];
    if (failedShops.length > 0) {
      status = results.length === 0 ? 'FAILED' : 'PARTIAL';
    } else if (results.every((item) => item.status === 'MATCHED')) {
      status = 'MATCHED';
    } else if (results.every((item) => item.status === 'MATCHED' || item.status === 'RESOLVED')) {
      status = 'RESOLVED';
    } else {
      status = 'DIFF';
    }

    // 失败门店落库：全部失败标 FAILED；部分失败标 PARTIAL（AC-B32-08 整体部分失败）
    for (const failure of failures) {
      await this.markFailed(
        failure.shop,
        date,
        trigger,
        user,
        failure.reason,
        status === 'FAILED' ? 'FAILED' : 'PARTIAL',
      );
    }

    return {
      date,
      timezone: TIMEZONE,
      triggerType: trigger,
      status,
      results,
      failedShops,
      onlineChannel: this.onlineChannel(),
    };
  }

  private async resolveShops(user: AuthUser, dto: CreateReconcileRunDto): Promise<ShopRef[]> {
    const requested = dto.shopIds?.length ? dto.shopIds : dto.shopId ? [dto.shopId] : user.shopIds;
    const ids = [...new Set(requested.map((value) => Number(value)).filter(Number.isFinite))];
    if (!ids.length) {
      throw new UnprocessableEntityException({ code: 42200, message: '请选择门店' });
    }
    if (ids.length > 50) {
      throw new UnprocessableEntityException({ code: 42200, message: '单次最多对账 50 家门店' });
    }
    for (const shopId of ids) {
      assertShopAccess(user, shopId);
    }

    const rows = await this.db.query<ShopRef>(
      `SELECT id, name, status FROM shop WHERE id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    const byId = new Map(rows.map((row) => [Number(row.id), row]));
    return ids.map((id) => byId.get(id) ?? { id, name: `门店${id}`, status: null });
  }

  private async paymentTotals(
    shopId: number,
    from: string,
    to: string,
    includeWechat: boolean,
  ): Promise<PaymentTotals> {
    const scope = includeWechat ? '' : OFFLINE_PAYMENT_SCOPE;
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT SUM(p.pay_type IN ('DEPOSIT','FULL')) AS ticketCount,
              COALESCE(SUM(CASE WHEN p.pay_type IN ('DEPOSIT','FULL') THEN p.amount END), 0) AS ticketFen,
              SUM(p.pay_type = 'EXTRA') AS addonCount,
              COALESCE(SUM(CASE WHEN p.pay_type = 'EXTRA' THEN p.amount END), 0) AS addonFen
         FROM payment_record p
         JOIN booking_order o ON o.id = p.order_id
        WHERE p.status = 'SUCCESS' AND p.paid_at >= ? AND p.paid_at < ?
          AND o.shop_id = ?${scope}`,
      [from, to, shopId],
    );
    return {
      ticketCount: Number(row?.ticketCount ?? 0),
      ticketFen: Number(row?.ticketFen ?? 0),
      addonCount: Number(row?.addonCount ?? 0),
      addonFen: Number(row?.addonFen ?? 0),
    };
  }

  private async refundTotals(shopId: number, from: string, to: string): Promise<RefundTotals> {
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT COUNT(*) AS refundCount, COALESCE(SUM(amount), 0) AS refundFen
         FROM refund_record
        WHERE shop_id = ? AND status = 'SUCCESS'
          AND finished_at >= ? AND finished_at < ?`,
      [shopId, from, to],
    );
    return {
      refundCount: Number(row?.refundCount ?? 0),
      refundFen: Number(row?.refundFen ?? 0),
    };
  }

  private async ledgerTotals(
    shopId: number,
    date: string,
    includeWechat: boolean,
  ): Promise<LedgerTotals> {
    const scope = includeWechat
      ? ''
      : " AND (l.entry_type = 'REFUND' COLLATE utf8mb4_general_ci OR (p.provider <> 'WECHAT' OR p.collected_by IS NOT NULL))";
    const row = await this.db.queryOne<Record<string, unknown>>(
      `SELECT COUNT(*) AS ledgerCount, COALESCE(SUM(l.amount_fen), 0) AS ledgerFen
         FROM v_revenue_ledger l
         LEFT JOIN payment_record p ON l.entry_type = 'PAY' COLLATE utf8mb4_general_ci AND p.id = l.source_id
        WHERE l.shop_id = ? AND l.biz_date = ?${scope}`,
      [shopId, date],
    );
    return {
      ledgerCount: Number(row?.ledgerCount ?? 0),
      ledgerFen: Number(row?.ledgerFen ?? 0),
    };
  }

  /** 明细差异：票款/加购按订单或加购单聚合，退款按退款单号；同键金额相等不入队 */
  private async collectDiffs(
    shopId: number,
    date: string,
    from: string,
    to: string,
    includeWechat: boolean,
    verdict: ReconcileVerdict,
  ): Promise<DiffCandidate[]> {
    const payScope = includeWechat ? '' : OFFLINE_PAYMENT_SCOPE;
    const ledgerScope = includeWechat ? '' : OFFLINE_PAYMENT_SCOPE;
    const limit = MAX_DIFF_ROWS_PER_TYPE;

    const paymentBiz = await this.db.query<Record<string, unknown>>(
      `SELECT o.order_no AS bizKey, COALESCE(SUM(p.amount), 0) AS amountFen, MIN(o.id) AS orderId
         FROM payment_record p
         JOIN booking_order o ON o.id = p.order_id
        WHERE o.shop_id = ? AND p.status = 'SUCCESS' AND p.paid_at >= ? AND p.paid_at < ?
          AND p.pay_type IN ('DEPOSIT','FULL')${payScope}
        GROUP BY o.order_no
        ORDER BY o.order_no ASC
        LIMIT ${limit}`,
      [shopId, from, to],
    );
    const paymentLedger = await this.db.query<Record<string, unknown>>(
      `SELECT o.order_no AS bizKey, COALESCE(SUM(l.amount_fen), 0) AS amountFen, MIN(o.id) AS orderId
         FROM v_revenue_ledger l
         JOIN payment_record p ON l.entry_type = 'PAY' COLLATE utf8mb4_general_ci AND p.id = l.source_id
         JOIN booking_order o ON o.id = l.order_id
        WHERE l.shop_id = ? AND l.biz_date = ? AND p.pay_type IN ('DEPOSIT','FULL')${ledgerScope}
        GROUP BY o.order_no
        ORDER BY o.order_no ASC
        LIMIT ${limit}`,
      [shopId, date],
    );
    const addonBiz = await this.db.query<Record<string, unknown>>(
      `SELECT COALESCE(CAST(ap.order_addon_id AS CHAR), p.out_trade_no) AS bizKey,
              COALESCE(SUM(p.amount), 0) AS amountFen, MIN(o.id) AS orderId
         FROM payment_record p
         JOIN booking_order o ON o.id = p.order_id
         LEFT JOIN addon_payment ap ON ap.payment_id = p.id
        WHERE o.shop_id = ? AND p.status = 'SUCCESS' AND p.paid_at >= ? AND p.paid_at < ?
          AND p.pay_type = 'EXTRA'${payScope}
        GROUP BY bizKey
        ORDER BY bizKey ASC
        LIMIT ${limit}`,
      [shopId, from, to],
    );
    const addonLedger = await this.db.query<Record<string, unknown>>(
      `SELECT COALESCE(CAST(ap.order_addon_id AS CHAR), p.out_trade_no) AS bizKey,
              COALESCE(SUM(l.amount_fen), 0) AS amountFen, MIN(o.id) AS orderId
         FROM v_revenue_ledger l
         JOIN payment_record p ON l.entry_type = 'PAY' COLLATE utf8mb4_general_ci AND p.id = l.source_id
         JOIN booking_order o ON o.id = l.order_id
         LEFT JOIN addon_payment ap ON ap.payment_id = p.id
        WHERE l.shop_id = ? AND l.biz_date = ? AND p.pay_type = 'EXTRA'${ledgerScope}
        GROUP BY bizKey
        ORDER BY bizKey ASC
        LIMIT ${limit}`,
      [shopId, date],
    );
    const refundBiz = await this.db.query<Record<string, unknown>>(
      `SELECT r.refund_no AS bizKey, -CAST(r.amount AS SIGNED) AS amountFen, r.order_id AS orderId
         FROM refund_record r
        WHERE r.shop_id = ? AND r.status = 'SUCCESS'
          AND r.finished_at >= ? AND r.finished_at < ?
        ORDER BY r.refund_no ASC
        LIMIT ${limit}`,
      [shopId, from, to],
    );
    const refundLedger = await this.db.query<Record<string, unknown>>(
      `SELECT r.refund_no AS bizKey, l.amount_fen AS amountFen, r.order_id AS orderId
         FROM v_revenue_ledger l
         JOIN refund_record r ON l.entry_type = 'REFUND' COLLATE utf8mb4_general_ci AND r.id = l.source_id
        WHERE l.shop_id = ? AND l.biz_date = ?
        ORDER BY r.refund_no ASC
        LIMIT ${limit}`,
      [shopId, date],
    );

    const toBuckets = (rows: Record<string, unknown>[]): BucketRow[] =>
      rows.map((row) => ({
        bizKey: String(row.bizKey),
        amountFen: Number(row.amountFen ?? 0),
        orderId: row.orderId === null || row.orderId === undefined ? null : Number(row.orderId),
      }));

    const candidates = [
      ...bucketDiffs('PAYMENT', toBuckets(paymentBiz), toBuckets(paymentLedger)),
      ...bucketDiffs('ADDON', toBuckets(addonBiz), toBuckets(addonLedger)),
      ...bucketDiffs('REFUND', toBuckets(refundBiz), toBuckets(refundLedger)),
    ];

    // 明细为空但汇总仍有差（典型：仅笔数差/明细被截断）→ 落汇总行，保证"差多少"可追
    if (candidates.length === 0 && (verdict.countDelta !== 0 || verdict.netDelta !== 0)) {
      candidates.push({
        bizType: 'PAYMENT',
        bizKey: '__SUMMARY__',
        diffType: verdict.netDelta > 0 ? 'MISSING_PROVIDER' : 'MISSING_LOCAL',
        bizFen: verdict.businessFen,
        ledgerFen: verdict.businessFen - verdict.netDelta,
        deltaFen: verdict.netDelta,
        amountFen: Math.abs(verdict.netDelta),
        orderId: null,
      });
    }
    return candidates;
  }

  private async enqueueDiffs(reconcileId: number, candidates: DiffCandidate[]): Promise<void> {
    for (const item of candidates) {
      const bizKey = item.bizKey.slice(0, 64);
      // B3-2 数据层 uk_diff_biz 实际为非唯一索引，这里用反连接保证重复执行不重复入队
      await this.db.execute(
        `INSERT INTO payment_reconcile_diff
           (reconcile_id, biz_type, biz_key, diff_type, amount_fen, status,
            biz_fen, ledger_fen, delta_fen, order_id, out_trade_no)
         SELECT ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, ?
           FROM DUAL
          WHERE NOT EXISTS (
            SELECT 1 FROM payment_reconcile_diff
             WHERE reconcile_id = ? AND biz_type = ? AND biz_key = ? AND diff_type = ?
          )`,
        [
          reconcileId,
          item.bizType,
          bizKey,
          item.diffType,
          Math.min(Math.abs(item.amountFen), 2147483647),
          item.bizFen,
          item.ledgerFen,
          item.deltaFen,
          item.orderId,
          null,
          reconcileId,
          item.bizType,
          bizKey,
          item.diffType,
        ],
      );
    }
  }

  private async markRunning(
    shop: ShopRef,
    date: string,
    trigger: TriggerType,
    user: AuthUser | null,
    startedAt: string,
  ): Promise<void> {
    await this.db.execute(
      `INSERT INTO payment_reconcile
         (reconcile_date, shop_id, provider, timezone, trigger_type, operator_id, status, started_at)
       VALUES (?, ?, 'OFFLINE', ?, ?, ?, 'RUNNING', ?)
       ON DUPLICATE KEY UPDATE
         id = LAST_INSERT_ID(id),
         status = 'RUNNING',
         timezone = VALUES(timezone),
         trigger_type = VALUES(trigger_type),
         operator_id = VALUES(operator_id),
         started_at = VALUES(started_at),
         finished_at = NULL,
         fail_reason = NULL`,
      [date, shop.id, TIMEZONE, trigger, user ? Number(user.userId) : null, startedAt],
    );
  }

  private async upsertBatch(
    shop: ShopRef,
    date: string,
    trigger: TriggerType,
    user: AuthUser | null,
    startedAt: string,
    counts: ReconcileCounts,
    verdict: ReconcileVerdict,
  ): Promise<number> {
    const note = `${OFFLINE_NOTE}${this.onlineChannel().connected ? '' : '；线上通道未接入，mock 支付不计入'}`;
    const result = await this.db.execute(
      `INSERT INTO payment_reconcile
         (reconcile_date, shop_id, provider, timezone, trigger_type, operator_id, status,
          ticket_count, ticket_fen, addon_count, addon_fen, refund_count, refund_fen,
          ledger_count, ledger_fen, diff_fen, diff_count, note, started_at, finished_at, fail_reason)
       VALUES (?, ?, 'OFFLINE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
       ON DUPLICATE KEY UPDATE
         id = LAST_INSERT_ID(id),
         timezone = VALUES(timezone),
         trigger_type = VALUES(trigger_type),
         operator_id = VALUES(operator_id),
         status = VALUES(status),
         ticket_count = VALUES(ticket_count), ticket_fen = VALUES(ticket_fen),
         addon_count = VALUES(addon_count), addon_fen = VALUES(addon_fen),
         refund_count = VALUES(refund_count), refund_fen = VALUES(refund_fen),
         ledger_count = VALUES(ledger_count), ledger_fen = VALUES(ledger_fen),
         diff_fen = VALUES(diff_fen), diff_count = VALUES(diff_count),
         note = VALUES(note), started_at = VALUES(started_at), fail_reason = NULL`,
      [
        date,
        shop.id,
        TIMEZONE,
        trigger,
        user ? Number(user.userId) : null,
        verdict.status,
        counts.ticketCount,
        counts.ticketFen,
        counts.addonCount,
        counts.addonFen,
        counts.refundCount,
        counts.refundFen,
        counts.ledgerCount,
        counts.ledgerFen,
        verdict.netDelta,
        Math.abs(verdict.countDelta),
        note.slice(0, 200),
        startedAt,
      ],
    );
    return result.insertId;
  }

  private async markFailed(
    shop: ShopRef,
    date: string,
    trigger: TriggerType,
    user: AuthUser | null,
    reason: string,
    status: 'FAILED' | 'PARTIAL',
  ): Promise<void> {
    try {
      await this.db.execute(
        `INSERT INTO payment_reconcile
           (reconcile_date, shop_id, provider, timezone, trigger_type, operator_id, status,
            started_at, finished_at, fail_reason)
         VALUES (?, ?, 'OFFLINE', ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           id = LAST_INSERT_ID(id),
           status = VALUES(status),
           trigger_type = VALUES(trigger_type),
           operator_id = VALUES(operator_id),
           ticket_count = 0, ticket_fen = 0,
           addon_count = 0, addon_fen = 0,
           refund_count = 0, refund_fen = 0,
           ledger_count = 0, ledger_fen = 0,
           diff_fen = 0, diff_count = 0,
           started_at = VALUES(started_at),
           finished_at = VALUES(finished_at),
           fail_reason = VALUES(fail_reason)`,
        [
          date,
          shop.id,
          TIMEZONE,
          trigger,
          user ? Number(user.userId) : null,
          status,
          nowLocal(),
          nowLocal(),
          reason.slice(0, 500),
        ],
      );
    } catch (error) {
      this.logger.error(`记录对账失败状态失败：${(error as Error).message}`);
    }
  }

  private async collectRun(where: string, params: unknown[]): Promise<ReconcileRunRow | null> {
    return this.db.queryOne<ReconcileRunRow>(`${RUN_SELECT} WHERE ${where} LIMIT 1`, params);
  }

  private async getRun(id: number): Promise<ReconcileRunRow | null> {
    return this.collectRun('r.id = ?', [id]);
  }

  private async diffById(id: number): Promise<DiffRow | null> {
    return this.db.queryOne<DiffRow>(
      `SELECT d.id, d.reconcile_id AS reconcileId, d.biz_type AS bizType, d.biz_key AS bizKey,
              d.diff_type AS diffType, d.biz_fen AS bizFen, d.ledger_fen AS ledgerFen,
              d.delta_fen AS deltaFen, d.amount_fen AS amountFen, d.order_id AS orderId,
              d.out_trade_no AS outTradeNo, d.status, d.resolution_code AS resolutionCode,
              d.resolved_by AS resolvedBy, COALESCE(u.nickname, u.phone) AS resolvedByName,
              d.resolved_at AS resolvedAt, d.note, d.created_at AS createdAt, d.updated_at AS updatedAt
         FROM payment_reconcile_diff d
         LEFT JOIN user_account u ON u.id = d.resolved_by
        WHERE d.id = ?`,
      [id],
    );
  }

  private async resolveRunForDiffs(
    user: AuthUser,
    query: { reconcileId?: string; shopId?: string; date?: string },
  ): Promise<ReconcileRunRow> {
    let run: ReconcileRunRow | null = null;
    if (query.reconcileId) {
      run = await this.getRun(Number(query.reconcileId));
      if (!run) {
        throw new NotFoundException({ code: 40400, message: '对账批次不存在' });
      }
    } else if (query.shopId) {
      const shopId = Number(query.shopId);
      assertShopAccess(user, shopId);
      if (query.date) {
        run = await this.collectRun(
          "r.shop_id = ? AND r.reconcile_date = ? AND r.provider = 'OFFLINE'",
          [shopId, this.normalizeDate(query.date)],
        );
      } else {
        run = await this.collectRun(
          "r.shop_id = ? AND r.provider = 'OFFLINE' ORDER BY r.reconcile_date DESC, r.id DESC",
          [shopId],
        );
      }
      if (!run) {
        throw new NotFoundException({
          code: 40400,
          message: query.date ? '该门店该日尚未执行日终对账' : '该门店尚未执行日终对账',
        });
      }
    } else {
      throw new UnprocessableEntityException({
        code: 42200,
        message: '请选择对账批次或门店',
      });
    }

    if (run.provider !== 'OFFLINE') {
      throw new NotFoundException({ code: 40400, message: '线上渠道对账批次暂不支持差异队列' });
    }
    assertShopAccess(user, run.shopId);
    return run;
  }

  private async diffStatsOf(
    reconcileIds: number[],
  ): Promise<Map<number, { openCount: number; resolvedCount: number }>> {
    const stats = new Map<number, { openCount: number; resolvedCount: number }>();
    if (!reconcileIds.length) {
      return stats;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT reconcile_id AS reconcileId,
              SUM(status = 'OPEN') AS openCount,
              SUM(status <> 'OPEN') AS resolvedCount
         FROM payment_reconcile_diff
        WHERE reconcile_id IN (${reconcileIds.map(() => '?').join(',')})
        GROUP BY reconcile_id`,
      reconcileIds,
    );
    for (const row of rows) {
      stats.set(Number(row.reconcileId), {
        openCount: Number(row.openCount ?? 0),
        resolvedCount: Number(row.resolvedCount ?? 0),
      });
    }
    return stats;
  }

  private async heartbeat(shopIds: number[]): Promise<Record<string, unknown>> {
    if (!shopIds.length) {
      return {
        source: 'CRON',
        lastRunDate: null,
        lastFinishedAt: null,
        lagDays: null,
        healthy: false,
        failedShops: [],
        note: '尚未执行日终任务',
      };
    }
    const scope = `AND shop_id IN (${shopIds.map(() => '?').join(',')})`;
    const latest = await this.db.queryOne<Record<string, unknown>>(
      `SELECT MAX(reconcile_date) AS lastRunDate, MAX(finished_at) AS lastFinishedAt
         FROM payment_reconcile
        WHERE provider = 'OFFLINE' AND trigger_type = 'CRON' ${scope}`,
      shopIds,
    );
    const lastRunDate = latest?.lastRunDate ? String(latest.lastRunDate).slice(0, 10) : null;
    const yesterday = this.yesterday();
    const lagDays = lastRunDate ? this.daysBetween(lastRunDate, yesterday) : null;
    let failedShops: Array<{ shopId: string; shopName: string; reason: string | null }> = [];
    if (lastRunDate) {
      const rows = await this.db.query<Record<string, unknown>>(
        `SELECT r.shop_id AS shopId, s.name AS shopName, r.fail_reason AS reason
           FROM payment_reconcile r
           JOIN shop s ON s.id = r.shop_id
          WHERE r.provider = 'OFFLINE' AND r.trigger_type = 'CRON'
            AND r.reconcile_date = ? AND r.status IN ('FAILED','PARTIAL') ${scope.replace('shop_id', 'r.shop_id')}
          ORDER BY r.shop_id ASC`,
        [lastRunDate, ...shopIds],
      );
      failedShops = rows.map((row) => ({
        shopId: String(row.shopId),
        shopName: String(row.shopName ?? ''),
        reason: row.reason === null || row.reason === undefined ? null : String(row.reason),
      }));
    }
    const healthy = Boolean(lastRunDate && Number(lagDays) <= 0 && failedShops.length === 0);
    return {
      source: 'CRON',
      lastRunDate,
      lastFinishedAt: toIso((latest?.lastFinishedAt as string | null) ?? null),
      lagDays,
      healthy,
      failedShops,
      note: lastRunDate
        ? healthy
          ? '日终任务正常'
          : failedShops.length
            ? `日终任务有 ${failedShops.length} 家门店失败`
            : `日终任务滞后 ${lagDays} 天`
        : '尚未执行日终任务',
    };
  }

  private presentSummary(summary: RunSummary): Record<string, unknown> {
    return {
      date: summary.date,
      timezone: summary.timezone,
      triggerType: summary.triggerType,
      status: summary.status,
      results: summary.results,
      failedShops: summary.failedShops,
      onlineChannel: summary.onlineChannel,
      depositNotice: DEPOSIT_NOTICE,
      note: OFFLINE_NOTE,
      generatedAt: toIso(nowLocal()),
    };
  }

  private presentRun(
    row: ReconcileRunRow,
    stats?: { openCount: number; resolvedCount: number },
  ): Record<string, unknown> {
    const ticketCount = Number(row.ticketCount ?? 0);
    const ticketFen = Number(row.ticketFen ?? 0);
    const addonCount = Number(row.addonCount ?? 0);
    const addonFen = Number(row.addonFen ?? 0);
    const refundCount = Number(row.refundCount ?? 0);
    const refundFen = Number(row.refundFen ?? 0);
    const ledgerCount = Number(row.ledgerCount ?? 0);
    const ledgerFen = Number(row.ledgerFen ?? 0);
    const businessCount = ticketCount + addonCount + refundCount;
    const businessFen = ticketFen + addonFen - refundFen;
    return {
      id: String(row.id),
      date: dateOnly(row.reconcileDate),
      shopId: String(row.shopId),
      shopName: row.shopName ?? null,
      provider: row.provider,
      status: row.status,
      timezone: row.timezone,
      triggerType: row.triggerType,
      operatorId: row.operatorId === null ? null : String(row.operatorId),
      operatorName: row.operatorName ?? null,
      ticketCount,
      ticketFen,
      addonCount,
      addonFen,
      refundCount,
      refundFen,
      ledgerCount,
      ledgerFen,
      businessCount,
      businessFen,
      countDelta: businessCount - ledgerCount,
      netDelta: businessFen - ledgerFen,
      diffFen: Number(row.diffFen ?? 0),
      diffCount: Number(row.diffCount ?? 0),
      openDiffCount: stats?.openCount ?? 0,
      resolvedDiffCount: stats?.resolvedCount ?? 0,
      failReason: row.failReason,
      note: row.note,
      startedAt: toIso(row.startedAt),
      finishedAt: toIso(row.finishedAt),
      updatedAt: toIso(row.updatedAt),
      depositNotice: DEPOSIT_NOTICE,
    };
  }

  private presentDiff(row: DiffRow): Record<string, unknown> {
    return {
      id: String(row.id),
      reconcileId: String(row.reconcileId),
      bizType: row.bizType,
      bizTypeLabel: row.bizType ? (RECONCILE_BIZ_TYPE_LABELS[row.bizType] ?? row.bizType) : '汇总',
      bizKey: row.bizKey,
      diffType: row.diffType,
      diffTypeLabel: RECONCILE_DIFF_TYPE_LABELS[row.diffType] ?? row.diffType,
      bizFen: row.bizFen === null ? null : Number(row.bizFen),
      ledgerFen: row.ledgerFen === null ? null : Number(row.ledgerFen),
      deltaFen: row.deltaFen === null ? null : Number(row.deltaFen),
      amountFen: Number(row.amountFen ?? 0),
      orderId: row.orderId === null ? null : String(row.orderId),
      outTradeNo: row.outTradeNo,
      status: row.status,
      resolutionCode: row.resolutionCode,
      resolutionLabel: row.resolutionCode
        ? (RECONCILE_RESOLUTION_LABELS[row.resolutionCode] ?? row.resolutionCode)
        : null,
      resolvedBy: row.resolvedBy === null ? null : String(row.resolvedBy),
      resolvedByName: row.resolvedByName ?? null,
      resolvedAt: toIso(row.resolvedAt),
      note: row.note,
      createdAt: toIso(row.createdAt),
      updatedAt: toIso(row.updatedAt),
    };
  }

  private presentResolveResult(
    row: DiffRow,
    extra: { alreadyResolved: boolean; run?: Record<string, unknown> | null },
  ): Record<string, unknown> {
    return {
      diff: this.presentDiff(row),
      alreadyResolved: extra.alreadyResolved,
      run: extra.run ?? null,
    };
  }

  private scopedShopIds(user: AuthUser, shopId?: string): number[] {
    if (shopId) {
      const target = Number(shopId);
      if (!Number.isFinite(target)) {
        throw new UnprocessableEntityException({ code: 42200, message: '门店 ID 不合法' });
      }
      assertShopAccess(user, target);
      return [target];
    }
    const scoped = user.shopIds.map(Number).filter(Number.isFinite);
    if (!scoped.length) {
      throw new ForbiddenException({
        code: 40300,
        message: '当前账号未绑定门店，无法查看对账批次',
      });
    }
    return scoped;
  }

  private normalizeDate(value: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new UnprocessableEntityException({ code: 42200, message: '日期格式需为 YYYY-MM-DD' });
    }
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      throw new UnprocessableEntityException({ code: 42200, message: '不是有效日期' });
    }
    return value;
  }

  private normalizeRunStatus(value: string): string {
    const status = value.toUpperCase();
    const allowed = ['PENDING', 'RUNNING', 'MATCHED', 'DIFF', 'RESOLVED', 'PARTIAL', 'FAILED'];
    if (!allowed.includes(status)) {
      throw new UnprocessableEntityException({ code: 42200, message: '对账状态筛选不合法' });
    }
    return status;
  }

  private daysBetween(fromDate: string, toDate: string): number {
    const start = new Date(`${fromDate}T00:00:00+08:00`).getTime();
    const end = new Date(`${toDate}T00:00:00+08:00`).getTime();
    return Math.round((end - start) / 86400000);
  }

  /** 昨日业务日（YYYY-MM-DD）；addDays 返回带时间的本地字符串，这里只取日期 */
  private yesterday(): string {
    return addDays(todayLocal(), -1).slice(0, 10);
  }

  /** 线上通道状态：mock 时只覆盖线下登记口径（AC-B32-11） */
  private onlineChannel(): Record<string, unknown> {
    const provider = this.config.get('payment.provider', { infer: true });
    if (provider === 'mock') {
      return {
        provider,
        connected: false,
        mockPaymentsExcluded: true,
        label: '线上通道未接入',
        notice:
          '线上通道未接入（PAYMENT_PROVIDER=mock）：当前只对账线下登记口径，mock 支付不计入支付成功数',
      };
    }
    return {
      provider,
      connected: true,
      mockPaymentsExcluded: false,
      label: '线上通道已配置',
      notice: '线上通道已配置：对账包含微信支付流水，线下登记口径照常核对',
    };
  }

  private errorMessage(error: unknown): string {
    const withResponse = error as { getResponse?: () => unknown; message?: unknown };
    const response = withResponse?.getResponse?.();
    if (response && typeof response === 'object' && 'message' in response) {
      return String((response as { message: unknown }).message).slice(0, 500);
    }
    if (response && typeof response === 'string') {
      return response.slice(0, 500);
    }
    if (typeof withResponse?.message === 'string') {
      return withResponse.message.slice(0, 500);
    }
    return '对账执行失败';
  }
}
