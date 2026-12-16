/**
 * 每日特惠端点登记（offers）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { PublishOfferDtoSchema } from '../schemas/bodies.js';
import { DailyOfferSchema } from '../schemas/responses.js';
import { envelope, jsonArray, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const offersEndpoints: ContractEndpoint[] = [
  {
    method: 'GET',
    paths: ['/api/public/daily-offers'],
    summary: '每日特惠：publicList',
    tag: '每日特惠',
    controller: 'OffersController',
    handler: 'publicList',
    source: 'apps/api/src/modules/offers/offers.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf(['date', 'shopId']),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonArray(DailyOfferSchema)) },
    errors: errorsOf([400, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/public/daily-offers/:offerId/click'],
    summary: '每日特惠：click',
    tag: '每日特惠',
    controller: 'OffersController',
    handler: 'click',
    source: 'apps/api/src/modules/offers/offers.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf([]),
      params: paramsOf(['offerId']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([404, 409, 422, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/public/daily-offers/feature'],
    summary: '每日特惠：feature',
    tag: '每日特惠',
    controller: 'OffersController',
    handler: 'feature',
    source: 'apps/api/src/modules/offers/offers.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf(['shopId']),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonArray(DailyOfferSchema)) },
    errors: errorsOf([400, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/shops/:shopId/daily-offers'],
    summary: '每日特惠：publish',
    tag: '每日特惠',
    controller: 'OffersController',
    handler: 'publish',
    source: 'apps/api/src/modules/offers/offers.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FRONT_DESK'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['shopId']),
      body: PublishOfferDtoSchema,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 404, 409, 422, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/shops/:shopId/daily-offers/:offerId/notify'],
    summary: '每日特惠：notify',
    tag: '每日特惠',
    controller: 'OffersController',
    handler: 'notify',
    source: 'apps/api/src/modules/offers/offers.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['offerId', 'shopId']),
      body: null,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 409, 422, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/shops/:shopId/daily-offers/:offerId/offline'],
    summary: '每日特惠：offline',
    tag: '每日特惠',
    controller: 'OffersController',
    handler: 'offline',
    source: 'apps/api/src/modules/offers/offers.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FRONT_DESK'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['offerId', 'shopId']),
      body: null,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 409, 422, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/shops/:shopId/daily-offers/candidates'],
    summary: '每日特惠：candidates',
    tag: '每日特惠',
    controller: 'OffersController',
    handler: 'candidates',
    source: 'apps/api/src/modules/offers/offers.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FRONT_DESK'] },
    request: {
      query: queryOf(['date']),
      params: paramsOf(['shopId']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 404, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/shops/:shopId/daily-offers/settings'],
    summary: '每日特惠：settings',
    tag: '每日特惠',
    controller: 'OffersController',
    handler: 'settings',
    source: 'apps/api/src/modules/offers/offers.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FRONT_DESK'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['shopId']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 500]),
  },
];
