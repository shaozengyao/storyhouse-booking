import { config as loadDotenv } from 'dotenv';
import { resolve } from 'node:path';

/**
 * 在 Nest 模块求值前加载 .env。
 * 数据库模块需要根据 DB_ENABLED 决定是否注册连接，因此不能等到 ConfigModule 初始化。
 */
loadDotenv({ path: resolve(process.cwd(), '.env') });
