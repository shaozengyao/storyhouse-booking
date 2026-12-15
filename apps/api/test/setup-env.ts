// e2e 依赖本地 MySQL 与种子数据（npm run seed -w @storyhouse/server）
process.env.NODE_ENV = 'test';
process.env.DB_ENABLED = 'true';
process.env.DB_HOST = process.env.DB_HOST ?? '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT ?? '3306';
process.env.DB_USERNAME = process.env.DB_USERNAME ?? 'storyhouse';
process.env.DB_PASSWORD = process.env.DB_PASSWORD ?? 'storyhouse';
process.env.DB_DATABASE = process.env.DB_DATABASE ?? 'storyhouse';
process.env.JWT_SECRET = 'test-only-storyhouse-jwt-secret-0123456789';
process.env.AUTH_MOCK_CODE = '123456';
process.env.PAYMENT_PROVIDER = 'mock';
process.env.PAYMENT_CALLBACK_SECRET = 'test-only-payment-callback-secret-0123456789';
process.env.PAYMENT_CALLBACK_TOLERANCE_SECONDS = '300';
process.env.WECHAT_MOCK_ENABLED = 'true';
process.env.WECHAT_MOCK_PHONE_MAP = 'demo2:13900000002';
process.env.LOG_LEVEL = 'error';
