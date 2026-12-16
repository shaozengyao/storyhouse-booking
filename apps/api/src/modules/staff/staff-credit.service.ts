import { Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { AuditService } from '../../common/audit/audit.service';
import { DatabaseService } from '../../database/database.service';
import {
  CREDIT_DEFAULT,
  CREDIT_DELTA,
  CREDIT_EVENT_LABEL,
  counterColumnOf,
  creditLevel,
  isOnTime,
  ON_TIME_GRACE_MIN,
  type CreditEvent,
} from './staff-credit.util';

export interface CreditView {
  staffId: number;
  score: number;
  level: 'PRIORITY' | 'NORMAL' | 'RISK';
  acceptCount: number;
  declineCount: number;
  noShowCount: number;
  onTimeCount: number;
  lateCount: number;
  lastAttendAt: string | null;
}

export interface CreditApplyInput {
  staffId: number;
  shopId: number;
  event: CreditEvent;
  /** 事件来源：任务（爽约/准时/迟到）或补位邀请（接受/拒绝） */
  refType: 'TASK' | 'INVITE';
  refId: number;
  taskId?: number | null;
  reason?: string | null;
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
              last_attend_at AS lastAttendAt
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
   * 记一次信用变动：唯一键（ref_type + ref_id + event）保证幂等。
   * 返回 applied=false 表示该事件已经记过（重复调用不重复加减分）。
   */
  async apply(
    input: CreditApplyInput,
  ): Promise<{ applied: boolean; score: number; delta: number }> {
    const delta = CREDIT_DELTA[input.event];
    if (!this.db.enabled) {
      return { applied: false, score: CREDIT_DEFAULT, delta };
    }

    let scoreAfter = CREDIT_DEFAULT;
    let applied = false;
    try {
      applied = await this.db.transaction(async (runner) => {
        await runner.query(
          `INSERT INTO staff_credit (staff_id, shop_id) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE staff_id = staff_id`,
          [input.staffId, input.shopId],
        );

        // 先落流水占位，唯一键冲突即视为已记过，直接结束（不重复加减分）
        try {
          await runner.query(
            `INSERT INTO staff_credit_log
               (staff_id, shop_id, task_id, ref_type, ref_id, event, delta, score_after, reason)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              input.staffId,
              input.shopId,
              input.taskId ?? null,
              input.refType,
              input.refId,
              input.event,
              delta,
              CREDIT_DEFAULT,
              input.reason?.slice(0, 200) ?? CREDIT_EVENT_LABEL[input.event],
            ],
          );
        } catch (error) {
          if (this.isDuplicate(error)) {
            return false;
          }
          throw error;
        }

        const counter = counterColumnOf(input.event);
        const counterSql = counter ? `, ${counter} = ${counter} + 1` : '';
        const attendSql =
          input.event === 'ON_TIME' || input.event === 'LATE'
            ? ', last_attend_at = NOW()'
            : '';
        await runner.query(
          `UPDATE staff_credit
              SET score = LEAST(GREATEST(score + ?, 0), 120)${counterSql}${attendSql}
            WHERE staff_id = ?`,
          [delta, input.staffId],
        );

        const row = (await runner.query(
          'SELECT score FROM staff_credit WHERE staff_id = ?',
          [input.staffId],
        )) as Array<{ score: number }>;
        scoreAfter = Number(row[0]?.score ?? CREDIT_DEFAULT);

        await runner.query(
          `UPDATE staff_credit_log
              SET score_after = ?
            WHERE ref_type = ? AND ref_id = ? AND event = ?`,
          [scoreAfter, input.refType, input.refId, input.event],
        );
        return true;
      });
    } catch (error) {
      // 记分失败不影响接单/拒绝主流程，由日志兜底
      this.logger.warn(`信用记分失败：${(error as Error).message}`);
      return { applied: false, score: CREDIT_DEFAULT, delta };
    }

    if (applied) {
      await this.audit.write({
        shopId: input.shopId,
        actor: input.actor ?? null,
        appSource: input.actor ? undefined : 'SYSTEM',
        action: 'STAFF_CREDIT_CHANGE',
        objectType: 'staff_credit',
        objectId: input.staffId,
        reason: input.reason ?? CREDIT_EVENT_LABEL[input.event],
        after: {
          event: input.event,
          delta,
          scoreAfter,
          taskId: input.taskId ?? null,
          refType: input.refType,
          refId: input.refId,
        },
      });
    }

    return { applied, score: scoreAfter, delta };
  }

  /** 到岗记分：准时 +2 / 迟到 −1；无法判定时间时跳过（不臆造） */
  async recordArrival(input: {
    staffId: number;
    shopId: number;
    taskId: number;
    arrivedAt: string;
    callTime: string | null;
    actor?: AuthUser | null;
  }): Promise<{ event: CreditEvent | null; score: number }> {
    const onTime = isOnTime(input.arrivedAt, input.callTime);
    if (onTime === null) {
      return { event: null, score: CREDIT_DEFAULT };
    }
    const event: CreditEvent = onTime ? 'ON_TIME' : 'LATE';
    const result = await this.apply({
      staffId: input.staffId,
      shopId: input.shopId,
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
    return { event, score: result.score };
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
