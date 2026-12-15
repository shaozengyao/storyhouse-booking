import { Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { DataSource, QueryRunner } from 'typeorm';
import { ErrorCode } from '../common/enums/error-code.enum';

/**
 * 数据访问入口：V1 直接使用参数化 SQL（表结构由 DBA 的 schema.sql 维护），
 * 不额外维护 30+ 张表的实体映射，避免样板代码掩盖业务规则。
 * 事务统一通过 transaction() 传入 QueryRunner，保证「扣名额 + 建订单」等组合操作原子。
 */
@Injectable()
export class DatabaseService {
  constructor(@Optional() private readonly dataSource?: DataSource) {}

  get enabled(): boolean {
    return Boolean(this.dataSource?.isInitialized);
  }

  private get ds(): DataSource {
    if (!this.dataSource?.isInitialized) {
      throw new ServiceUnavailableException({
        code: ErrorCode.SERVICE_UNAVAILABLE,
        message: '数据库未启用或连接不可用，请检查 DB_ENABLED 与 MySQL 状态',
      });
    }
    return this.dataSource;
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.ds.query(sql, params) as Promise<T[]>;
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: unknown[] = []): Promise<{ affectedRows: number; insertId: number }> {
    const result = await this.ds.query(sql, params);
    const header = Array.isArray(result) ? result[0] : result;
    return {
      affectedRows: Number(header?.affectedRows ?? 0),
      insertId: Number(header?.insertId ?? 0),
    };
  }

  async transaction<T>(work: (runner: QueryRunner) => Promise<T>): Promise<T> {
    const runner = this.ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const result = await work(runner);
      await runner.commitTransaction();
      return result;
    } catch (error) {
      await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }
}
