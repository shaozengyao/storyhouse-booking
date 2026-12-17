/**
 * 订阅消息端点登记（subscriptions）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { GrantSubscriptionDtoSchema, TestSubscriptionDtoSchema } from '../schemas/bodies.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const subscriptionsEndpoints: ContractEndpoint[] = [
  {
    method: 'GET',
    paths: ['/api/mini/subscriptions'],
    summary: '订阅消息：list',
    tag: '订阅消息',
    controller: 'SubscriptionsController',
    handler: 'list',
    source: 'apps/api/src/modules/subscriptions/subscriptions.controller.ts',
    auth: { kind: 'player', roles: ['PLAYER'] },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/mini/subscriptions'],
    summary: '订阅消息：grant',
    tag: '订阅消息',
    controller: 'SubscriptionsController',
    handler: 'grant',
    source: 'apps/api/src/modules/subscriptions/subscriptions.controller.ts',
    auth: { kind: 'player', roles: ['PLAYER'] },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: GrantSubscriptionDtoSchema,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/public/subscription-templates'],
    summary: '订阅消息：templates',
    tag: '订阅消息',
    controller: 'SubscriptionsController',
    handler: 'templates',
    source: 'apps/api/src/modules/subscriptions/subscriptions.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([500]),
  },
  {
    method: 'GET',
    paths: ['/api/store/notifications/subscriptions'],
    summary: '订阅消息：summary',
    tag: '订阅消息',
    controller: 'SubscriptionsController',
    handler: 'summary',
    source: 'apps/api/src/modules/subscriptions/subscriptions.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FRONT_DESK', 'REGIONAL_OPS'] },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/store/notifications/subscriptions/test'],
    summary: '订阅消息：test',
    tag: '订阅消息',
    controller: 'SubscriptionsController',
    handler: 'test',
    source: 'apps/api/src/modules/subscriptions/subscriptions.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: TestSubscriptionDtoSchema,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 500]),
  },
];
