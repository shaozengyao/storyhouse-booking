/**
 * 审计查询端点登记（audit-logs）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const auditLogsEndpoints: ContractEndpoint[] = [
  {
    method: 'GET',
    paths: ['/api/store/audit-logs'],
    summary: '审计查询：list',
    tag: '审计查询',
    controller: 'StoreAuditController',
    handler: 'list',
    source: 'apps/api/src/modules/audit-logs/store-audit.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FINANCE', 'REGIONAL_OPS'] },
    request: {
      query: queryOf(['action', 'actor', 'from', 'objectId', 'objectType', 'page', 'pageSize', 'result', 'shopId', 'to']),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(paged(jsonObject())) },
    errors: errorsOf([400, 401, 403, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/store/audit-logs/:id'],
    summary: '审计查询：detail',
    tag: '审计查询',
    controller: 'StoreAuditController',
    handler: 'detail',
    source: 'apps/api/src/modules/audit-logs/store-audit.controller.ts',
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
    paths: ['/api/store/audit-logs/export'],
    summary: '审计查询：async',
    tag: '审计查询',
    controller: 'StoreAuditController',
    handler: 'async',
    source: 'apps/api/src/modules/audit-logs/store-audit.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FINANCE', 'REGIONAL_OPS'] },
    request: {
      query: queryOf(['action', 'actor', 'from', 'objectId', 'objectType', 'result', 'shopId', 'to']),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 500]),
  },
];
