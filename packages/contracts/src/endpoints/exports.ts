/**
 * 导出中心端点登记（exports）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { CreateExportDtoSchema } from '../schemas/bodies.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const exportsEndpoints: ContractEndpoint[] = [
  {
    method: 'GET',
    paths: ['/api/store/exports'],
    summary: '导出中心：list',
    tag: '导出中心',
    controller: 'ExportsController',
    handler: 'list',
    source: 'apps/api/src/modules/exports/exports.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FINANCE', 'REGIONAL_OPS'] },
    request: {
      query: queryOf(['exportType', 'from', 'page', 'pageSize', 'shopId', 'status', 'to']),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(paged(jsonObject())) },
    errors: errorsOf([400, 401, 403, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/store/exports'],
    summary: '导出中心：create',
    tag: '导出中心',
    controller: 'ExportsController',
    handler: 'create',
    source: 'apps/api/src/modules/exports/exports.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FINANCE'] },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: CreateExportDtoSchema,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 422, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/store/exports/:id'],
    summary: '导出中心：detail',
    tag: '导出中心',
    controller: 'ExportsController',
    handler: 'detail',
    source: 'apps/api/src/modules/exports/exports.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FINANCE', 'REGIONAL_OPS'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['id']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/store/exports/:id/download'],
    summary: '导出中心：async',
    tag: '导出中心',
    controller: 'ExportsController',
    handler: 'async',
    source: 'apps/api/src/modules/exports/exports.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FINANCE', 'REGIONAL_OPS'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['id']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/store/exports/:id/retry'],
    summary: '导出中心：retry',
    tag: '导出中心',
    controller: 'ExportsController',
    handler: 'retry',
    source: 'apps/api/src/modules/exports/exports.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FINANCE'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['id']),
      body: null,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 422, 500]),
  },
];
