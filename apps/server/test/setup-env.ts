// e2e 不依赖真实 MySQL：关闭数据库连接，保证 CI 可独立运行
process.env.NODE_ENV = 'test';
process.env.DB_ENABLED = 'false';
process.env.JWT_SECRET = 'test-only-storyhouse-jwt-secret';
process.env.AUTH_MOCK_CODE = '123456';
process.env.LOG_LEVEL = 'error';
