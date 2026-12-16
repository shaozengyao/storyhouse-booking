/**
 * 收银端点登记（cashier）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { CashierCreateOrderDtoSchema, RegisterPaymentDtoSchema } from '../schemas/bodies.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const cashierEndpoints: ContractEndpoint[] = [
  {
    method: 'POST',
    paths: ['/api/store/cashier/orders'],
    summary: '收银：createOrder',
    tag: '收银',
    controller: 'CashierController',
    handler: 'createOrder',
    source: 'apps/api/src/modules/cashier/cashier.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FRONT_DESK'] },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: CashierCreateOrderDtoSchema,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 409, 422, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/store/cashier/slots'],
    summary: '收银：slots',
    tag: '收银',
    controller: 'CashierController',
    handler: 'slots',
    source: 'apps/api/src/modules/cashier/cashier.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FRONT_DESK'] },
    request: {
      query: queryOf(['from', 'includeFull', 'keyword', 'shopId', 'to']),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/store/orders/:orderId/payments'],
    summary: '收银：list',
    tag: '收银',
    controller: 'CashierPaymentsController',
    handler: 'list',
    source: 'apps/api/src/modules/cashier/cashier.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FRONT_DESK', 'FINANCE'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['orderId']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/store/orders/:orderId/payments'],
    summary: '收银：register',
    tag: '收银',
    controller: 'CashierPaymentsController',
    handler: 'register',
    source: 'apps/api/src/modules/cashier/cashier.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FRONT_DESK'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['orderId']),
      body: RegisterPaymentDtoSchema,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 404, 409, 422, 500]),
  },
];
