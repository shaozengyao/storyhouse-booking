/**
 * 数据导入端点登记（imports）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { ValidateImportDtoSchema } from '../schemas/bodies.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const importsEndpoints: ContractEndpoint[] = [
  {
    method: 'GET',
    paths: ['/api/imports/:batchNo', '/api/store/imports/:batchNo'],
    summary: '数据导入：detail',
    tag: '数据导入',
    controller: 'ImportsController',
    handler: 'detail',
    source: 'apps/api/src/modules/imports/imports.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['batchNo']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/imports/:batchNo/confirm', '/api/store/imports/:batchNo/confirm'],
    summary: '数据导入：confirm',
    tag: '数据导入',
    controller: 'ImportsController',
    handler: 'confirm',
    source: 'apps/api/src/modules/imports/imports.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['batchNo']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 409, 422, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/imports/:batchNo/errors.csv', '/api/store/imports/:batchNo/errors.csv'],
    summary: '数据导入：async',
    tag: '数据导入',
    controller: 'ImportsController',
    handler: 'async',
    source: 'apps/api/src/modules/imports/imports.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['batchNo']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/imports/templates', '/api/store/imports/templates'],
    summary: '数据导入：template',
    tag: '数据导入',
    controller: 'ImportsController',
    handler: 'template',
    source: 'apps/api/src/modules/imports/imports.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf(['type']),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(paged(jsonObject())) },
    errors: errorsOf([400, 401, 403, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/imports/validate', '/api/store/imports/validate'],
    summary: '数据导入：validate',
    tag: '数据导入',
    controller: 'ImportsController',
    handler: 'validate',
    source: 'apps/api/src/modules/imports/imports.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: ValidateImportDtoSchema,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 409, 422, 500]),
  },
];
