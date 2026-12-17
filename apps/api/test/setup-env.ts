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
process.env.REFUND_WORKER_ENABLED = 'true';
process.env.REFUND_APPROVER_ROLE = 'SHOP_MANAGER';
process.env.REFUND_RETRY_LIMIT = '3';
process.env.REFUND_MOCK_FAIL_TIMES = '0';
process.env.LOG_LEVEL = 'error';
// B3-2 导出中心：测试用小阈值验证“同步/异步”两条路径，文件写到临时目录
process.env.EXPORT_DIR = process.env.EXPORT_DIR ?? '/tmp/storyhouse-b32a-exports';
process.env.EXPORT_ASYNC_THRESHOLD = process.env.EXPORT_ASYNC_THRESHOLD ?? '2';
// B3-2b 日终对账：e2e 需要确定性，关闭启动时的自动日终任务，由用例显式触发
process.env.RECONCILE_DAILY_ENABLED = process.env.RECONCILE_DAILY_ENABLED ?? 'false';
