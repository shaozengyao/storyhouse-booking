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

(async () => {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication();
  await app.init();
  const svc = app.get(ReconcileRunsService);
  const summary = await svc.runDaily('2026-12-16');
  console.log('DAILY_SUMMARY', JSON.stringify({
    status: summary.status,
    triggerType: summary.triggerType,
    resultCount: summary.results.length,
    failedShops: summary.failedShops,
    samples: summary.results.slice(0, 3).map((r) => ({ shopId: r.shopId, status: r.status, triggerType: r.triggerType, operatorId: r.operatorId })),
  }));
  await app.close();
})().catch((error) => { console.error(error); process.exit(1); });
