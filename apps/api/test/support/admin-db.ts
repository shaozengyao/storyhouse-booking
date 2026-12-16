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
    // MySQL 8.4 默认 caching_sha2_password：首连需取服务端公钥，否则报
    // PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED；与运行时连接（database.module.ts）保持一致
    allowPublicKeyRetrieval: true,
  });
  try {
    const [result] = await connection.execute(sql, params as never[]);
    return result;
  } finally {
    await connection.end();
  }
}
