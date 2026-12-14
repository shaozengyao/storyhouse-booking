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
