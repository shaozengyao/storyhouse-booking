import { Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { DatabaseService } from '../../database/database.service';
import {
  clampDailyDelta,
  CREDIT_DEFAULT,
  CREDIT_DELTA,
  CREDIT_EVENT_LABEL,
  CREDIT_MAX,
  CREDIT_MIN,
  counterColumnOf,
  creditLevel,
  isOnTime,
  ON_TIME_GRACE_MIN,
  type CreditEvent,
} from './staff-credit.util';

export interface CreditApplyResult {
  /** 是否真正写入流水并改分；false 可能是重复事件、日上限命中或记分失败（看 error） */
  applied: boolean;
  /** true = 该 ref+event 之前已经记过（幂等命中） */
  duplicate: boolean;
  /** true = 单日上限已用完，本次不记流水 */
  capped: boolean;
  scoreBefore: number | null;
  scoreAfter: number | null;
  delta: number;
  /** 仅 applyQuiet 失败时出现 */
  error?: string;
}

export interface CreditView {
  staffId: number;
  score: number;
  level: 'PRIORITY' | 'NORMAL' | 'RISK';
  acceptCount: number;
  declineCount: number;
  noShowCount: number;
  onTimeCount: number;
  lateCount: number;
  completeCount: number;
  lastAttendAt: string | null;
}

export interface CreditApplyInput {
  staffId: number;
  shopId: number;
  slotId?: number | null;
  event: CreditEvent;
  /** 事件来源：任务（准时/迟到/爽约/完成）或补位邀请（接受/拒绝） */
  refType: 'TASK' | 'INVITE';
  refId: number;
  taskId?: number | null;
  reason?: string | null;
  /** NO_SHOW 升级：该场已记过 LATE，需要把 −1 一并回滚（§4.1.1 L598） */
  reverseLate?: boolean;
  actor?: AuthUser | null;
}

/**
 * 出勤信用（B2.5 ⑤）：
 * - 只做「记分 + 排序依据」，不做任何自动惩罚；
 * - 同一来源同一事件只记一次（staff_credit_log 唯一键兜底，重放幂等）；
 * - 每次变动写 audit_log，并带 taskId，满足 AC-NPC-07 的追溯要求；
 * - 记分失败不阻断主流程（与通知一致：派单/接单不能因信用写失败而回滚）。
 */
@Injectable()
export class StaffCreditService {
  private readonly logger = new Logger('StaffCredit');

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  /** 批量取信用视图；无记录的人按默认 100 分返回（AC-NPC-03 新人不排最后） */
  async views(staffIds: number[]): Promise<Map<number, CreditView>> {
    const map = new Map<number, CreditView>();
    const ids = [...new Set(staffIds.filter((id) => Number.isInteger(id) && id > 0))];
    if (!ids.length) {
      return map;
    }
    if (!this.db.enabled) {
      for (const id of ids) {
        map.set(id, this.emptyView(id));
      }
      return map;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT staff_id AS staffId, score, accept_count AS acceptCount, decline_count AS declineCount,
              no_show_count AS noShowCount, on_time_count AS onTimeCount, late_count AS lateCount,
              complete_count AS completeCount, last_attend_at AS lastAttendAt
         FROM staff_credit
        WHERE staff_id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    for (const row of rows) {
      const score = Number(row.score ?? CREDIT_DEFAULT);
      map.set(Number(row.staffId), {
        staffId: Number(row.staffId),
        score,
        level: creditLevel(score),
        acceptCount: Number(row.acceptCount ?? 0),
        declineCount: Number(row.declineCount ?? 0),
        noShowCount: Number(row.noShowCount ?? 0),
        onTimeCount: Number(row.onTimeCount ?? 0),
        lateCount: Number(row.lateCount ?? 0),
        completeCount: Number(row.completeCount ?? 0),
        lastAttendAt: row.lastAttendAt ? String(row.lastAttendAt).replace(' ', 'T') : null,
      });
    }
    for (const id of ids) {
      if (!map.has(id)) {
        map.set(id, this.emptyView(id));
      }
    }
    return map;
  }

  /**
   * 记一次信用变动（只追加流水，不 UPDATE 旧行）：
   * - 事务内 `SELECT ... FOR UPDATE` 取当前分 → 按单日上限裁剪 delta → 算 score_before/score_after → 一次 INSERT；
   * - 流水唯一键（ref_type + ref_id + event_code / task_id + event_code）冲突 = 该事件已记过，返回 duplicate；
   * - 失败**不再静默**：抛出原始异常，由 applyQuiet 记 error 日志 + 审计失败记录，或由调用方直接感知。
   */
  async apply(input: CreditApplyInput): Promise<CreditApplyResult> {
    const baseDelta = CREDIT_DELTA[input.event];
    if (!this.db.enabled) {
      throw new Error('数据库未启用，信用记分未执行');
    }

    const result = await this.db.transaction(async (runner) => {
      await runner.query(
        `INSERT INTO staff_credit (staff_id, shop_id) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE staff_id = staff_id`,
        [input.staffId, input.shopId],
      );
      const current = (await runner.query(
        'SELECT score FROM staff_credit WHERE staff_id = ? FOR UPDATE',
        [input.staffId],
      )) as Array<{ score: number }>;
      const scoreBefore = Number(current[0]?.score ?? CREDIT_DEFAULT);

      // 单日上限（ACCEPT 最多 +3 / DECLINE 最多 −4）：按当日流水条数与累加值裁剪
      const today = (await runner.query(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(delta), 0) AS sumDelta FROM staff_credit_log
          WHERE staff_id = ? AND event_code = ? AND created_at >= CURDATE()`,
        [input.staffId, input.event],
      )) as Array<{ cnt: number; sumDelta: number }>;
      const capped = clampDailyDelta(
        input.event,
        baseDelta,
        Number(today[0]?.cnt ?? 0),
        Number(today[0]?.sumDelta ?? 0),
      );
      if (capped === 0) {
        return { applied: false, duplicate: false, capped: true, scoreBefore, scoreAfter: scoreBefore, delta: 0 };
      }

      // 迟到升级爽约：把已记的 LATE −1 一并回滚，最终该场净 −5（§4.1.1 L598）
      const delta = input.event === 'NO_SHOW' && input.reverseLate ? capped + 1 : capped;
      const scoreAfter = Math.min(CREDIT_MAX, Math.max(CREDIT_MIN, scoreBefore + delta));

      try {
        await runner.query(
          `INSERT INTO staff_credit_log
             (staff_id, shop_id, slot_id, task_id, ref_type, ref_id, event_code, delta,
              score_before, score_after, reason)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            input.staffId,
            input.shopId,
            input.slotId ?? null,
            input.taskId ?? null,
            input.refType,
            input.refId,
            input.event,
            delta,
            scoreBefore,
            scoreAfter,
            (input.reason ?? CREDIT_EVENT_LABEL[input.event]).slice(0, 200),
          ],
        );
      } catch (error) {
        if (this.isDuplicate(error)) {
          return { applied: false, duplicate: true, capped: false, scoreBefore, scoreAfter, delta };
        }
        throw error;
      }

      const counter = counterColumnOf(input.event);
      const counterSql = counter ? `, ${counter} = ${counter} + 1` : '';
      const attendSql =
        input.event === 'ON_TIME' || input.event === 'LATE' ? ', last_attend_at = NOW()' : '';
      await runner.query(
        `UPDATE staff_credit SET score = ?${counterSql}${attendSql} WHERE staff_id = ?`,
        [scoreAfter, input.staffId],
      );

      return { applied: true, duplicate: false, capped: false, scoreBefore, scoreAfter, delta };
    });

    if (result.applied) {
      await this.audit.write({
        shopId: input.shopId,
        actor: input.actor ?? null,
        appSource: input.actor ? undefined : 'SYSTEM',
        action: 'STAFF_CREDIT_CHANGE',
        objectType: 'staff_credit',
        objectId: input.staffId,
        reason: input.reason ?? CREDIT_EVENT_LABEL[input.event],
        before: { score: result.scoreBefore },
        after: {
          score: result.scoreAfter,
          event: input.event,
          delta: result.delta,
          taskId: input.taskId ?? null,
          slotId: input.slotId ?? null,
          refType: input.refType,
          refId: input.refId,
        },
      });
    }

    return result;
  }

  /**
   * 非关键路径（打卡、接单、拒单、爽约扫描）的记分入口：
   * 记分失败不影响主流程，但必须**留下 error 日志与审计失败记录**，并把错误回传调用方。
   */
  async applyQuiet(input: CreditApplyInput): Promise<CreditApplyResult> {
    try {
      return await this.apply(input);
    } catch (error) {
      const message = (error as Error).message;
      this.logger.error(
        `信用记分失败 staff=${input.staffId} event=${input.event} ref=${input.refType}:${input.refId} → ${message}`,
        (error as Error).stack,
      );
      await this.audit.write({
        shopId: input.shopId,
        actor: input.actor ?? null,
        appSource: input.actor ? undefined : 'SYSTEM',
        action: 'STAFF_CREDIT_FAILED',
        objectType: 'staff_credit',
        objectId: input.staffId,
        reason: message.slice(0, 190),
        after: {
          event: input.event,
          refType: input.refType,
          refId: input.refId,
          taskId: input.taskId ?? null,
        },
      });
      return {
        applied: false,
        duplicate: false,
        capped: false,
        scoreBefore: null,
        scoreAfter: null,
        delta: CREDIT_DELTA[input.event],
        error: message,
      };
    }
  }

  /** 到岗记分：准时 +2 / 迟到 −1；无法判定时间时跳过（不臆造） */
  async recordArrival(input: {
    staffId: number;
    shopId: number;
    slotId?: number | null;
    taskId: number;
    arrivedAt: string;
    callTime: string | null;
    actor?: AuthUser | null;
  }): Promise<{ event: CreditEvent | null; score: number | null; error?: string }> {
    const onTime = isOnTime(input.arrivedAt, input.callTime);
    if (onTime === null) {
      return { event: null, score: null };
    }
    const event: CreditEvent = onTime ? 'ON_TIME' : 'LATE';
    // 到岗记分不阻断打卡：失败写 error 日志 + 审计失败记录，并把错误回传
    const result = await this.applyQuiet({
      staffId: input.staffId,
      shopId: input.shopId,
      slotId: input.slotId ?? null,
      event,
      refType: 'TASK',
      refId: input.taskId,
      taskId: input.taskId,
      reason:
        event === 'ON_TIME'
          ? `准时到岗（宽限 ${ON_TIME_GRACE_MIN} 分钟）`
          : `迟到到岗（call time ${input.callTime ?? '—'}）`,
      actor: input.actor ?? null,
    });
    return { event, score: result.scoreAfter, error: result.error };
  }

  private emptyView(staffId: number): CreditView {
    return {
      staffId,
      score: CREDIT_DEFAULT,
      level: creditLevel(CREDIT_DEFAULT),
      acceptCount: 0,
      declineCount: 0,
      noShowCount: 0,
      onTimeCount: 0,
      lateCount: 0,
      completeCount: 0,
      lastAttendAt: null,
    };
  }

  private isDuplicate(error: unknown): boolean {
    return Boolean(
      error &&
        typeof error === 'object' &&
        'code' in error &&
        String((error as { code?: string }).code) === 'ER_DUP_ENTRY',
    );
  }
}
