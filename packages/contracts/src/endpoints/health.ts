/**
 * 健康检查端点登记（health）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { HealthStatusSchema } from '../schemas/responses.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const healthEndpoints: ContractEndpoint[] = [
  {
    method: 'GET',
    paths: ['/api/health'],
    summary: '健康检查：check',
    tag: '健康检查',
    controller: 'HealthController',
    handler: 'check',
    source: 'apps/api/src/health/health.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(HealthStatusSchema) },
    errors: errorsOf([500]),
  },
  {
    method: 'GET',
    paths: ['/api/health/ready'],
    summary: '健康检查：async',
    tag: '健康检查',
    controller: 'HealthController',
    handler: 'async',
    source: 'apps/api/src/health/health.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(HealthStatusSchema) },
    errors: errorsOf([500]),
  },
];
