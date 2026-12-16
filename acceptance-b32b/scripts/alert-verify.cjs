process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '3307';
process.env.DB_USERNAME = 'sh_app';
process.env.DB_PASSWORD = 'AcceptB32b-Str0ng!';
process.env.DB_DATABASE = 'storyhouse_fresh';
process.env.JWT_SECRET = 'acceptance-jwt-secret-0123456789abcdef';
process.env.AUTH_MOCK_CODE = '123456';
process.env.PAYMENT_PROVIDER = 'mock';
process.env.PAYMENT_CALLBACK_SECRET = 'acceptance-payment-secret-0123456789';
process.env.RECONCILE_DAILY_ENABLED = 'false';
process.env.LOG_LEVEL = 'error';

const { Test } = require('@nestjs/testing');
const { AppModule } = require('./apps/api/dist/app.module');
const { ReconcileRunsService } = require('./apps/api/dist/modules/finance/reconcile-runs.service');
const { DatabaseService } = require('./apps/api/dist/database/database.service');

(async () => {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication();
  await app.init();
  const svc = app.get(ReconcileRunsService);
  const db = app.get(DatabaseService);
  await svc.raiseDailyAlert({
    date: '2026-12-16', timezone: 'Asia/Shanghai', triggerType: 'CRON', status: 'PARTIAL',
    results: [], failedShops: [{ shopId: '999', shopName: '告警验收店', reason: '模拟数据库超时' }],
    onlineChannel: {},
  });
  const row = await db.queryOne(
    `SELECT id, action, object_type, reason, after_data FROM audit_log WHERE action='FINANCE_RECONCILE_ALERT' ORDER BY id DESC LIMIT 1`);
  console.log('ALERT_AUDIT', JSON.stringify(row));
  console.log(row && row.action === 'FINANCE_RECONCILE_ALERT' && JSON.stringify(row.after_data).includes('模拟数据库超时') ? 'ALERT_PASS' : 'ALERT_FAIL');
  await app.close();
})().catch((error) => { console.error(error); process.exit(1); });
