import type { QueryRunner } from 'typeorm';

/** DatabaseService 与 QueryRunner 的查询能力抽象，便于同一段 SQL 在事务内外复用 */
export interface SqlExecutor {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

export type Executor = SqlExecutor | QueryRunner;
