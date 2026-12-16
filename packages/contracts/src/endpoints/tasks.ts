/**
 * 任务端点登记（tasks）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { DeclineTaskDtoSchema } from '../schemas/bodies.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const tasksEndpoints: ContractEndpoint[] = [
  {
    method: 'GET',
    paths: ['/api/store/tasks', '/api/tasks'],
    summary: '任务：list',
    tag: '任务',
    controller: 'TasksController',
    handler: 'list',
    source: 'apps/api/src/modules/tasks/tasks.controller.ts',
    auth: { kind: 'store' },
    request: {
      query: queryOf(['date', 'role', 'shopId', 'staffId', 'status']),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/store/tasks/:taskId/accept', '/api/tasks/:taskId/accept'],
    summary: '任务：accept',
    tag: '任务',
    controller: 'TasksController',
    handler: 'accept',
    source: 'apps/api/src/modules/tasks/tasks.controller.ts',
    auth: { kind: 'store' },
    request: {
      query: queryOf([]),
      params: paramsOf(['taskId']),
      body: null,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 404, 422, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/store/tasks/:taskId/checkin', '/api/tasks/:taskId/checkin'],
    summary: '任务：checkin',
    tag: '任务',
    controller: 'TasksController',
    handler: 'checkin',
    source: 'apps/api/src/modules/tasks/tasks.controller.ts',
    auth: { kind: 'store' },
    request: {
      query: queryOf([]),
      params: paramsOf(['taskId']),
      body: null,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 404, 422, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/store/tasks/:taskId/decline', '/api/tasks/:taskId/decline'],
    summary: '任务：decline',
    tag: '任务',
    controller: 'TasksController',
    handler: 'decline',
    source: 'apps/api/src/modules/tasks/tasks.controller.ts',
    auth: { kind: 'store' },
    request: {
      query: queryOf([]),
      params: paramsOf(['taskId']),
      body: DeclineTaskDtoSchema,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 404, 422, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/store/tasks/:taskId/hold/confirm', '/api/tasks/:taskId/hold/confirm'],
    summary: '任务：confirmHold',
    tag: '任务',
    controller: 'TasksController',
    handler: 'confirmHold',
    source: 'apps/api/src/modules/tasks/tasks.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['taskId']),
      body: null,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 422, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/store/tasks/:taskId/hold/reassign', '/api/tasks/:taskId/hold/reassign'],
    summary: '任务：reassignHold',
    tag: '任务',
    controller: 'TasksController',
    handler: 'reassignHold',
    source: 'apps/api/src/modules/tasks/tasks.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['taskId']),
      body: null,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 422, 500]),
  },
];
