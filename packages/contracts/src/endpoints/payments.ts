/**
 * 支付端点登记（payments）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { MockSettleDtoSchema, PaymentCallbackDtoSchema, PrepayDtoSchema } from '../schemas/bodies.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const paymentsEndpoints: ContractEndpoint[] = [
  {
    method: 'POST',
    paths: ['/api/payments/callback'],
    summary: '支付：callback',
    tag: '支付',
    controller: 'PaymentsController',
    handler: 'callback',
    source: 'apps/api/src/modules/payments/payments.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: PaymentCallbackDtoSchema,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 409, 422, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/payments/mock/settle'],
    summary: '支付：mockSettle',
    tag: '支付',
    controller: 'PaymentsController',
    handler: 'mockSettle',
    source: 'apps/api/src/modules/payments/payments.controller.ts',
    auth: { kind: 'player', roles: ['PLAYER'] },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: MockSettleDtoSchema,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 409, 422, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/payments/prepay'],
    summary: '支付：prepay',
    tag: '支付',
    controller: 'PaymentsController',
    handler: 'prepay',
    source: 'apps/api/src/modules/payments/payments.controller.ts',
    auth: { kind: 'store' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: PrepayDtoSchema,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 409, 422, 500]),
  },
];
