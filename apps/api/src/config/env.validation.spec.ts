import { validateEnv } from './env.validation';

const DEV_BASE = {
  NODE_ENV: 'test',
  JWT_SECRET: 'unit-test-jwt-secret-0123456789abcdef',
  AUTH_MOCK_CODE: '123456',
  PAYMENT_CALLBACK_SECRET: 'unit-test-payment-secret-0123456789',
};

const PROD_BASE = {
  NODE_ENV: 'production',
  JWT_SECRET: 'prod-jwt-secret-0123456789abcdefghij',
  PAYMENT_PROVIDER: 'wechat',
  PAYMENT_CALLBACK_SECRET: 'prod-payment-callback-secret-0123456789',
  WECHAT_MOCK_ENABLED: 'false',
  DB_PASSWORD: 'prod-db-password-not-default',
};

describe('validateEnv', () => {
  it('非生产：显式配置密钥与 mock 验证码后通过', () => {
    const value = validateEnv({ ...DEV_BASE });
    expect(value.JWT_SECRET).toBe(DEV_BASE.JWT_SECRET);
    expect(value.AUTH_MOCK_CODE).toBe('123456');
    expect(value.PAYMENT_PROVIDER).toBe('mock');
  });

  it('缺少 JWT_SECRET 时启动失败', () => {
    const { JWT_SECRET: _ignored, ...rest } = DEV_BASE;
    expect(() => validateEnv(rest)).toThrow(/JWT_SECRET/);
  });

  it('非生产缺少 AUTH_MOCK_CODE 时启动失败', () => {
    const { AUTH_MOCK_CODE: _ignored, ...rest } = DEV_BASE;
    expect(() => validateEnv(rest)).toThrow(/AUTH_MOCK_CODE/);
  });

  it('缺少 PAYMENT_CALLBACK_SECRET 时启动失败', () => {
    const { PAYMENT_CALLBACK_SECRET: _ignored, ...rest } = DEV_BASE;
    expect(() => validateEnv(rest)).toThrow(/PAYMENT_CALLBACK_SECRET/);
  });

  it('生产：关闭全部 mock 后通过', () => {
    const value = validateEnv({ ...PROD_BASE });
    expect(value.PAYMENT_PROVIDER).toBe('wechat');
    expect(value.WECHAT_MOCK_ENABLED).toBe(false);
  });

  it('生产：配置 AUTH_MOCK_CODE 时启动失败', () => {
    expect(() => validateEnv({ ...PROD_BASE, AUTH_MOCK_CODE: '123456' })).toThrow(
      /AUTH_MOCK_CODE/,
    );
  });

  it('生产：WECHAT_MOCK_ENABLED=true 时启动失败', () => {
    expect(() => validateEnv({ ...PROD_BASE, WECHAT_MOCK_ENABLED: 'true' })).toThrow(
      /WECHAT_MOCK_ENABLED/,
    );
  });

  it('生产：PAYMENT_PROVIDER=mock 时启动失败', () => {
    expect(() => validateEnv({ ...PROD_BASE, PAYMENT_PROVIDER: 'mock' })).toThrow(
      /PAYMENT_PROVIDER/,
    );
  });

  it('生产：未显式配置 PAYMENT_PROVIDER 时按 mock 拒绝', () => {
    const { PAYMENT_PROVIDER: _ignored, ...rest } = PROD_BASE;
    expect(() => validateEnv(rest)).toThrow(/PAYMENT_PROVIDER/);
  });

  it('退款 worker 默认关闭，审批角色默认 SHOP_MANAGER', () => {
    const value = validateEnv({ ...DEV_BASE });
    expect(value.REFUND_WORKER_ENABLED).toBe(false);
    expect(value.REFUND_APPROVER_ROLE).toBe('SHOP_MANAGER');
  });

  it('退款 worker 与审批角色可按环境配置', () => {
    const value = validateEnv({
      ...DEV_BASE,
      REFUND_WORKER_ENABLED: 'true',
      REFUND_APPROVER_ROLE: 'FINANCE',
      REFUND_RETRY_LIMIT: '5',
    });
    expect(value.REFUND_WORKER_ENABLED).toBe(true);
    expect(value.REFUND_APPROVER_ROLE).toBe('FINANCE');
    expect(value.REFUND_RETRY_LIMIT).toBe(5);
  });

  it('非法退款审批角色启动失败', () => {
    expect(() =>
      validateEnv({ ...DEV_BASE, REFUND_APPROVER_ROLE: 'ROOT' }),
    ).toThrow(/REFUND_APPROVER_ROLE/);
  });

  it('生产：拒绝示例 JWT 密钥与默认数据库口令', () => {
    expect(() =>
      validateEnv({
        ...PROD_BASE,
        JWT_SECRET: 'dev-only-storyhouse-jwt-secret-change-me',
      }),
    ).toThrow(/JWT_SECRET/);

    expect(() => validateEnv({ ...PROD_BASE, DB_PASSWORD: 'storyhouse' })).toThrow(
      /DB_PASSWORD/,
    );
  });
});
