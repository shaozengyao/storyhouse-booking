import Joi from 'joi';

/**
 * 环境变量校验：缺省值集中在这里，业务代码不读取 process.env。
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
    JWT_SECRET: Joi.string().min(16).default('dev-only-storyhouse-jwt-secret-change-me'),
    JWT_EXPIRES_IN: Joi.number().integer().positive().default(7200),
    AUTH_MOCK_CODE: Joi.string().pattern(/^\d{4,6}$/).default('123456'),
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
    AI_MONTHLY_BUDGET_CNY: Joi.number().integer().min(0).default(0),
    AI_FEATURE_FLAGS: Joi.string().allow('').default('AI-01,AI-03,AI-07,AI-08'),
    AI_MOCK_DELAY_MS: Joi.number().integer().min(0).default(120),
    AI_MOCK_FAIL_RATE: Joi.number().min(0).max(1).default(0),

    // 微信小程序登录占位（V2.0 不接真实微信）
    WECHAT_MOCK_ENABLED: Joi.boolean().truthy('true').falsy('false').default(true),
    WECHAT_APPID: Joi.string().allow('').default(''),
    WECHAT_SECRET: Joi.string().allow('').default(''),
  });

  const { error, value } = schema.validate(config, {
    allowUnknown: true,
    abortEarly: false,
    convert: true,
  });

  if (error) {
    throw new Error(`环境变量校验失败: ${error.details.map((item) => item.message).join('; ')}`);
  }

  return value as Record<string, unknown>;
}
