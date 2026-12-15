import mysql from 'mysql2/promise';

/**
 * e2e 清理/造数专用连接：运行时账号（sh_app）无 DELETE 权限，
 * 清理必须走 DBA/owner 账号，避免用高权限账号掩盖最小权限问题。
 */
export async function adminExecute(
  sql: string,
  params: unknown[] = [],
): Promise<unknown> {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_ADMIN_USERNAME ?? 'storyhouse',
    password: process.env.DB_ADMIN_PASSWORD ?? 'storyhouse',
    database: process.env.DB_DATABASE ?? 'storyhouse',
    multipleStatements: false,
  });
  try {
    const [result] = await connection.execute(sql, params as never[]);
    return result;
  } finally {
    await connection.end();
  }
}
