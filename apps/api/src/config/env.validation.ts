import Joi from 'joi';

/** 示例/历史弱密钥：生产环境禁止继续使用。 */
const WEAK_SECRETS = new Set([
  'dev-only-storyhouse-jwt-secret-change-me',
  'please-change-this-production-secret',
  'change-me',
  'storyhouse',
]);

/**
 * 环境变量校验：缺省值集中在这里，业务代码不读取 process.env。
 *
 * 安全约定（Batch 0）：
 * - JWT_SECRET / PAYMENT_CALLBACK_SECRET 必须显式配置，不再提供硬编码默认值；
 * - 生产环境禁止 mock 验证码、mock 微信登录、mock 支付与示例弱密钥；
 * - 任一条件不满足直接拒绝启动，避免带病上线。
 */
export function validateEnv(config: Record<string, unknown>): Record<string, unknown> {
  const schema = Joi.object({
    NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
    PORT: Joi.number().port().default(3000),
    API_PREFIX: Joi.string().default('api'),
    CORS_ORIGINS: Joi.string().allow('').default('http://localhost:5173'),
    LOG_LEVEL: Joi.string()
      .valid('error', 'warn', 'log', 'debug', 'verbose')
      .default('log'),

    // 生产必须在部署环境显式注入，长度不足或缺失都直接启动失败
    JWT_SECRET: Joi.string().min(32).required().messages({
      'any.required': 'JWT_SECRET 必须显式配置（长度 >= 32）',
      'string.min': 'JWT_SECRET 长度必须 >= 32',
    }),
    JWT_EXPIRES_IN: Joi.number().integer().positive().default(7200),

    // 仅非生产可用；生产环境由下方二次校验拒绝
    AUTH_MOCK_CODE: Joi.string().pattern(/^\d{4,6}$/).allow('').optional(),

    DB_ENABLED: Joi.boolean().truthy('true').falsy('false').default(true),
    DB_HOST: Joi.string().default('127.0.0.1'),
    DB_PORT: Joi.number().port().default(3306),
    DB_USERNAME: Joi.string().default('storyhouse'),
    DB_PASSWORD: Joi.string().allow('').default('storyhouse'),
    DB_DATABASE: Joi.string().default('storyhouse'),
    DB_LOGGING: Joi.boolean().truthy('true').falsy('false').default(false),
    DB_TIMEZONE: Joi.string().default('+08:00'),

    // AI：开发期统一 mock；切换真实模型只改环境变量
    AI_PROVIDER: Joi.string().valid('mock', 'openai-compatible').default('mock'),
    AI_BASE_URL: Joi.string().allow('').default(''),
    AI_API_KEY: Joi.string().allow('').default(''),
    AI_MODEL: Joi.string().default('gpt-4o-mini'),
    AI_IMAGE_MODEL: Joi.string().allow('').default(''),
    AI_TIMEOUT_MS: Joi.number().integer().positive().default(60000),
    // 保守默认月度预算（元）；0 仅开发/测试可显式关闭，生产必须 > 0
    AI_MONTHLY_BUDGET_CNY: Joi.number().integer().min(0).default(200),
    AI_FEATURE_FLAGS: Joi.string().allow('').default('AI-01,AI-03,AI-07,AI-08'),
    AI_MOCK_DELAY_MS: Joi.number().integer().min(0).default(120),
    AI_MOCK_FAIL_RATE: Joi.number().min(0).max(1).default(0),
    // 图片链路：mock 用门店素材合成概念图；real 仅保留接口，未接入供应商时明确报错
    AI_IMAGE_PROVIDER: Joi.string().valid('mock', 'real').default('mock'),
    AI_IMAGE_BASE_URL: Joi.string().allow('').default(''),
    AI_IMAGE_API_KEY: Joi.string().allow('').default(''),

    // B2.5 块④：Q-12 默认「编辑已上架主题即生成复审，不中断售卖」；
    // 置为 false 可隔离回退为直接保存（后续 Q-12 定稿时再调整）
    THEME_REVIEW_EDIT_APPROVED_REVIEW: Joi.boolean().truthy('true').falsy('false').default(true),

    // 支付：mock 仅非生产可用；真实回调必须验签
    PAYMENT_PROVIDER: Joi.string().valid('mock', 'wechat').default('mock'),
    PAYMENT_CALLBACK_SECRET: Joi.string().min(32).required().messages({
      'any.required': 'PAYMENT_CALLBACK_SECRET 必须显式配置（长度 >= 32）',
      'string.min': 'PAYMENT_CALLBACK_SECRET 长度必须 >= 32',
    }),
    PAYMENT_CALLBACK_TOLERANCE_SECONDS: Joi.number().integer().min(30).max(3600).default(300),

    // 微信小程序登录占位（V2.0 不接真实微信）；仅非生产可用
    WECHAT_MOCK_ENABLED: Joi.boolean().truthy('true').falsy('false').default(true),
    // 受控 code → 手机号映射，例如 demo:13900000001；未命中的 code 一律拒绝
    WECHAT_MOCK_PHONE_MAP: Joi.string().allow('').default(''),
    WECHAT_APPID: Joi.string().allow('').default(''),
    WECHAT_SECRET: Joi.string().allow('').default(''),

    // 退款：worker 默认关闭，保留 REFUNDING 人工兜底；审批角色按环境配置
    REFUND_WORKER_ENABLED: Joi.boolean().truthy('true').falsy('false').default(false),
    REFUND_APPROVER_ROLE: Joi.string()
      .valid(
        'SHOP_MANAGER',
        'FRONT_DESK',
        'FINANCE',
        'REGIONAL_OPS',
        'VENUE',
        'DM',
        'NPC',
        'WRITER',
      )
      .default('SHOP_MANAGER'),
    REFUND_RETRY_LIMIT: Joi.number().integer().min(0).max(10).default(3),
    // 仅测试用：模拟通道失败次数，验证重试与人工队列；0=不失败
    REFUND_MOCK_FAIL_TIMES: Joi.number().integer().min(0).max(10).default(0),

    // B3-2 导出中心：超过阈值转异步；文件默认保留 7 天
    EXPORT_DIR: Joi.string().default('storage/exports'),
    EXPORT_ASYNC_THRESHOLD: Joi.number().integer().min(1).max(100000).default(5000),
    EXPORT_MAX_ROWS: Joi.number().integer().min(1).max(500000).default(50000),
    EXPORT_TTL_HOURS: Joi.number().integer().min(1).max(720).default(168),
    EXPORT_AUDIT_MAX_ROWS: Joi.number().integer().min(1).max(50000).default(5000),
    EXPORT_TIMEOUT_MS: Joi.number().integer().min(1000).max(600000).default(60000),

    // B3-2b 日终对账：每日 00:10 后自动对昨日营业门店执行；测试可关闭以保证确定性
    RECONCILE_DAILY_ENABLED: Joi.boolean().truthy('true').falsy('false').default(true),

    // 公开媒体目录：演示图片单份托管根目录（相对启动目录或绝对路径）
    MEDIA_ROOT: Joi.string().default('media'),
    // 图片缓存时长（秒），演示替换图片时用 ?v=2 规避缓存
    MEDIA_CACHE_MAX_AGE_SECONDS: Joi.number().integer().min(0).max(2592000).default(86400),

    // B3-3c 客户端版本门禁：空值表示不启用最低版本限制
    MINI_MIN_SUPPORTED_VERSION: Joi.string()
      .allow('')
      .pattern(/^\d+(\.\d+){0,2}$/)
      .default('')
      .messages({ 'string.pattern.base': 'MINI_MIN_SUPPORTED_VERSION 必须形如 1.3.0' }),
    // 灰度只读：低于最低版本的玩家端仍可浏览/查订单，写操作被拦截
    MINI_READONLY_MODE: Joi.boolean().truthy('true').falsy('false').default(false),
    // 白名单手机号（英文逗号分隔）；仅内部账号生效，每次使用写审计
    MINI_VERSION_WHITELIST: Joi.string().allow('').default(''),
    // 可选：升级指引附加地址（应用商店/公告页），为空时仅给站内升级步骤
    MINI_UPGRADE_URL: Joi.string().allow('').default(''),
  });

  const { error, value } = schema.validate(config, {
    allowUnknown: true,
    abortEarly: false,
    convert: true,
  });

  if (error) {
    throw new Error(`环境变量校验失败: ${error.details.map((item) => item.message).join('; ')}`);
  }

  const validated = value as Record<string, unknown>;
  const failures = collectProductionViolations(validated);
  if (failures.length) {
    throw new Error(`环境变量校验失败: ${failures.join('; ')}`);
  }

  return validated;
}

function collectProductionViolations(env: Record<string, unknown>): string[] {
  const failures: string[] = [];
  const isProduction = env.NODE_ENV === 'production';

  if (!isProduction && !env.AUTH_MOCK_CODE) {
    failures.push('非生产环境必须显式配置 AUTH_MOCK_CODE');
  }

  if (!isProduction) {
    return failures;
  }

  if (env.AUTH_MOCK_CODE) {
    failures.push('生产环境禁止配置 AUTH_MOCK_CODE（mock 验证码仅非生产可用）');
  }
  if (env.WECHAT_MOCK_ENABLED) {
    failures.push('生产环境必须设置 WECHAT_MOCK_ENABLED=false');
  }
  if (env.PAYMENT_PROVIDER === 'mock') {
    failures.push('生产环境禁止使用 PAYMENT_PROVIDER=mock');
  }
  if (WEAK_SECRETS.has(String(env.JWT_SECRET))) {
    failures.push('生产环境 JWT_SECRET 不能使用示例或弱密钥');
  }
  if (WEAK_SECRETS.has(String(env.PAYMENT_CALLBACK_SECRET))) {
    failures.push('生产环境 PAYMENT_CALLBACK_SECRET 不能使用示例或弱密钥');
  }
  if (env.DB_PASSWORD === 'storyhouse') {
    failures.push('生产环境 DB_PASSWORD 不能使用默认弱口令');
  }
  if (!(Number(env.AI_MONTHLY_BUDGET_CNY) > 0)) {
    failures.push('生产环境必须配置 AI_MONTHLY_BUDGET_CNY > 0（0 表示关闭预算熔断，仅开发/测试可用）');
  }

  return failures;
}
