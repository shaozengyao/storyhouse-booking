export type PaymentProvider = 'mock' | 'wechat';

export interface AppConfiguration {
  nodeEnv: string;
  appName: string;
  appVersion: string;
  port: number;
  apiPrefix: string;
  corsOrigins: string[];
  logLevel: string;
  jwt: {
    secret: string;
    expiresIn: number;
  };
  auth: {
    mockCode: string;
  };
  payment: {
    provider: PaymentProvider;
    callbackSecret: string;
    toleranceSeconds: number;
  };
  wechat: {
    mockEnabled: boolean;
    mockPhoneMap: string;
  };
  refund: {
    workerEnabled: boolean;
    approverRole: string;
    retryLimit: number;
    mockFailTimes: number;
  };
  db: {
    enabled: boolean;
    host: string;
    port: number;
    username: string;
    password: string;
    database: string;
    logging: boolean;
    timezone: string;
  };
  /** B3-2 导出中心：超阈值转异步、文件落盘目录与保留时长 */
  exportTask: {
    dir: string;
    asyncThreshold: number;
    maxRows: number;
    ttlHours: number;
    auditMaxRows: number;
    timeoutMs: number;
  };
  /** B3-2b 日终对账：每日 00:10 后对全部营业门店跑昨日对账 */
  reconcile: {
    dailyEnabled: boolean;
  };
  /** 公开媒体：演示图片唯一的文件根目录（相对启动目录或绝对路径） */
  media: {
    root: string;
    cacheMaxAgeSeconds: number;
  };
  /** B3-3c 客户端版本门禁 */
  clientGate: {
    minSupportedVersion: string;
    readOnlyMode: boolean;
    whitelist: string[];
    upgradeUrl: string;
  };
}

const toInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const toList = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

export default (): AppConfiguration => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  appName: 'storyhouse-booking-api',
  appVersion: process.env.APP_VERSION ?? '0.1.0',
  port: toInt(process.env.PORT, 3000),
  apiPrefix: process.env.API_PREFIX ?? 'api',
  corsOrigins: toList(process.env.CORS_ORIGINS) || ['http://localhost:5173'],
  logLevel: process.env.LOG_LEVEL ?? 'log',
  jwt: {
    // 不再提供硬编码兜底：缺失时 env.validation 会在启动阶段直接失败
    secret: process.env.JWT_SECRET ?? '',
    expiresIn: toInt(process.env.JWT_EXPIRES_IN, 7200),
  },
  auth: {
    // 仅非生产可用：生产环境由 env.validation 拒绝配置
    mockCode: process.env.AUTH_MOCK_CODE ?? '',
  },
  payment: {
    provider: process.env.PAYMENT_PROVIDER === 'wechat' ? 'wechat' : 'mock',
    callbackSecret: process.env.PAYMENT_CALLBACK_SECRET ?? '',
    toleranceSeconds: toInt(process.env.PAYMENT_CALLBACK_TOLERANCE_SECONDS, 300),
  },
  wechat: {
    mockEnabled: process.env.WECHAT_MOCK_ENABLED !== 'false',
    mockPhoneMap: process.env.WECHAT_MOCK_PHONE_MAP ?? '',
  },
  refund: {
    workerEnabled: process.env.REFUND_WORKER_ENABLED === 'true',
    approverRole: process.env.REFUND_APPROVER_ROLE ?? 'SHOP_MANAGER',
    retryLimit: toInt(process.env.REFUND_RETRY_LIMIT, 3),
    mockFailTimes: toInt(process.env.REFUND_MOCK_FAIL_TIMES, 0),
  },
  db: {
    enabled: process.env.DB_ENABLED !== 'false',
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: toInt(process.env.DB_PORT, 3306),
    username: process.env.DB_USERNAME ?? 'storyhouse',
    password: process.env.DB_PASSWORD ?? 'storyhouse',
    database: process.env.DB_DATABASE ?? 'storyhouse',
    logging: process.env.DB_LOGGING === 'true',
    timezone: process.env.DB_TIMEZONE ?? '+08:00',
  },
  exportTask: {
    dir: process.env.EXPORT_DIR ?? 'storage/exports',
    asyncThreshold: toInt(process.env.EXPORT_ASYNC_THRESHOLD, 5000),
    maxRows: toInt(process.env.EXPORT_MAX_ROWS, 50000),
    ttlHours: toInt(process.env.EXPORT_TTL_HOURS, 168),
    auditMaxRows: toInt(process.env.EXPORT_AUDIT_MAX_ROWS, 5000),
    timeoutMs: toInt(process.env.EXPORT_TIMEOUT_MS, 60000),
  },
  reconcile: {
    dailyEnabled: process.env.RECONCILE_DAILY_ENABLED !== 'false',
  },
  media: {
    root: process.env.MEDIA_ROOT ?? 'media',
    cacheMaxAgeSeconds: toInt(process.env.MEDIA_CACHE_MAX_AGE_SECONDS, 86400),
  },
  clientGate: {
    minSupportedVersion: process.env.MINI_MIN_SUPPORTED_VERSION ?? '',
    readOnlyMode: process.env.MINI_READONLY_MODE === 'true',
    whitelist: toList(process.env.MINI_VERSION_WHITELIST),
    upgradeUrl: process.env.MINI_UPGRADE_URL ?? '',
  },
});
