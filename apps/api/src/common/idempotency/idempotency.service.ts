import { ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DatabaseService } from '../../database/database.service';
import { addMinutes, nowLocal } from '../utils/datetime';

export interface IdempotencyOptions {
  /** 成功记录里写入的资源类型，默认沿用收银台口径 booking_order */
  resourceType?: string;
}

/**
 * 通用写接口幂等（PRD R19 / 块① AC-02，B2.7-1 复用）：
 * - 同 scope+key+同请求体：直接返回首次成功结果，不再触发任何写入；
 * - 同 key 不同请求体：42200；
 * - PROCESSING 并发：40900；
 * - 首次失败允许原 key 重试（FAILED → PROCESSING），成功结果永久复用。
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly db: DatabaseService) {}

  async run<T extends Record<string, unknown>>(
    scope: string,
    key: string,
    payload: unknown,
    run: () => Promise<T>,
    onReplay?: (replayed: T) => Promise<void>,
    options: IdempotencyOptions = {},
  ): Promise<T> {
    const requestHash = createHash('sha256').update(stableStringify(payload)).digest('hex');
    const existing = await this.db.queryOne<{
      id: number;
      status: string;
      requestHash: string | null;
      responseBody: unknown;
    }>(
      `SELECT id, status, request_hash AS requestHash, response_body AS responseBody
         FROM idempotency_record WHERE request_scope = ? AND idempotency_key = ?`,
      [scope, key],
    );

    if (existing) {
      if (existing.requestHash && existing.requestHash !== requestHash) {
        throw new UnprocessableEntityException({
          code: 42200,
          message: '同一 Idempotency-Key 已用于不同请求，请刷新页面后重试',
        });
      }
      if (existing.status === 'SUCCESS') {
        const replayed = parseStoredBody<T>(existing.responseBody);
        if (replayed) {
          if (onReplay) {
            await onReplay(replayed);
          }
          return replayed;
        }
      }
      if (existing.status === 'PROCESSING') {
        throw new ConflictException({
          code: 40900,
          message: '这笔操作正在处理中，请稍后刷新查看结果',
        });
      }
      // FAILED：允许同 key 重试，重置为 PROCESSING
      const reset = await this.db.execute(
        `UPDATE idempotency_record
            SET status = 'PROCESSING', request_hash = ?, response_code = NULL, response_body = NULL,
                expire_at = ?, updated_at = NOW()
          WHERE id = ? AND status = 'FAILED'`,
        [requestHash, addMinutes(nowLocal(), 72 * 60), existing.id],
      );
      if (Number(reset.affectedRows ?? 0) !== 1) {
        throw new ConflictException({ code: 40900, message: '这笔操作正在处理中，请稍后刷新' });
      }
    } else {
      try {
        await this.db.execute(
          `INSERT INTO idempotency_record
             (request_scope, idempotency_key, request_hash, status, expire_at)
           VALUES (?, ?, ?, 'PROCESSING', ?)`,
          [scope, key, requestHash, addMinutes(nowLocal(), 72 * 60)],
        );
      } catch (error) {
        // 并发同 Key：唯一键挡住第二次，交由先到者返回结果
        if (isDuplicateKey(error)) {
          throw new ConflictException({
            code: 40900,
            message: '这笔操作正在处理中，请稍后刷新查看结果',
          });
        }
        throw error;
      }
    }

    try {
      const result = await run();
      await this.db.execute(
        `UPDATE idempotency_record
            SET status = 'SUCCESS', response_code = 201, response_body = ?, resource_type = ?,
                updated_at = NOW()
          WHERE request_scope = ? AND idempotency_key = ?`,
        [JSON.stringify(result), options.resourceType ?? 'booking_order', scope, key],
      );
      return result;
    } catch (error) {
      await this.db.execute(
        `UPDATE idempotency_record
            SET status = 'FAILED', response_code = ?, response_body = ?, updated_at = NOW()
          WHERE request_scope = ? AND idempotency_key = ?`,
        [
          Number((error as { status?: number }).status ?? 500),
          JSON.stringify({ message: (error as Error).message }),
          scope,
          key,
        ],
      );
      throw error;
    }
  }
  /**
   * 清理长时间停留在 PROCESSING 的幂等记录（进程崩溃/请求中断会留下死记录）：
   * 超时后置 FAILED，允许同一 Key 重试，避免前端「刷新页面」后一直卡在 409。
   */
  async cleanupStaleProcessing(minutes = 30): Promise<number> {
    const result = await this.db.execute(
      `UPDATE idempotency_record
          SET status = 'FAILED', response_code = 409,
              response_body = ?, updated_at = NOW()
        WHERE status = 'PROCESSING'
          AND updated_at < DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
      [JSON.stringify({ message: '处理超时，已释放幂等键，可重新提交' }), minutes],
    );
    return Number(result.affectedRows ?? 0);
  }
}

function isDuplicateKey(error: unknown): boolean {
  const errno = Number(
    (error as { errno?: number; driverError?: { errno?: number } })?.errno ??
      (error as { driverError?: { errno?: number } })?.driverError?.errno ??
      0,
  );
  const code = String(
    (error as { code?: string })?.code ??
      (error as { driverError?: { code?: string } })?.driverError?.code ??
      '',
  );
  return errno === 1062 || code === 'ER_DUP_ENTRY';
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

function parseStoredBody<T>(body: unknown): T | null {
  if (!body) return null;
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as T;
    } catch {
      return null;
    }
  }
  return body as T;
}
