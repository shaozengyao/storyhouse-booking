/**
 * 端点登记汇总：OpenAPI 生成与校验都从这里取全量登记。
 */
import type { ContractEndpoint } from './registry.js';
import { addonsEndpoints } from './endpoints/addons.js';
import { aiEndpoints } from './endpoints/ai.js';
import { auditLogsEndpoints } from './endpoints/audit-logs.js';
import { authEndpoints } from './endpoints/auth.js';
import { cashierEndpoints } from './endpoints/cashier.js';
import { castingEndpoints } from './endpoints/casting.js';
import { charactersEndpoints } from './endpoints/characters.js';
import { checklistsEndpoints } from './endpoints/checklists.js';
import { exportsEndpoints } from './endpoints/exports.js';
import { financeEndpoints } from './endpoints/finance.js';
import { healthEndpoints } from './endpoints/health.js';
import { importsEndpoints } from './endpoints/imports.js';
import { mediaEndpoints } from './endpoints/media.js';
import { miniEndpoints } from './endpoints/mini.js';
import { notificationsEndpoints } from './endpoints/notifications.js';
import { offersEndpoints } from './endpoints/offers.js';
import { opsAuthEndpoints } from './endpoints/ops-auth.js';
import { opsConsoleEndpoints } from './endpoints/ops-console.js';
import { ordersEndpoints } from './endpoints/orders.js';
import { paymentsEndpoints } from './endpoints/payments.js';
import { publicEndpoints } from './endpoints/public.js';
import { refundsEndpoints } from './endpoints/refunds.js';
import { reportsEndpoints } from './endpoints/reports.js';
import { shopsEndpoints } from './endpoints/shops.js';
import { slotsEndpoints } from './endpoints/slots.js';
import { staffEndpoints } from './endpoints/staff.js';
import { subscriptionsEndpoints } from './endpoints/subscriptions.js';
import { tasksEndpoints } from './endpoints/tasks.js';

export const endpoints: ContractEndpoint[] = [
  ...addonsEndpoints,
  ...aiEndpoints,
  ...auditLogsEndpoints,
  ...authEndpoints,
  ...cashierEndpoints,
  ...castingEndpoints,
  ...charactersEndpoints,
  ...checklistsEndpoints,
  ...exportsEndpoints,
  ...financeEndpoints,
  ...healthEndpoints,
  ...importsEndpoints,
  ...mediaEndpoints,
  ...miniEndpoints,
  ...notificationsEndpoints,
  ...offersEndpoints,
  ...opsAuthEndpoints,
  ...opsConsoleEndpoints,
  ...ordersEndpoints,
  ...paymentsEndpoints,
  ...publicEndpoints,
  ...refundsEndpoints,
  ...reportsEndpoints,
  ...shopsEndpoints,
  ...slotsEndpoints,
  ...staffEndpoints,
  ...subscriptionsEndpoints,
  ...tasksEndpoints,
];
