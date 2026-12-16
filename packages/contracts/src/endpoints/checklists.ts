/**
 * 检查单端点登记（checklists）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { CompleteChecklistDtoSchema, SaveChecklistDtoSchema } from '../schemas/bodies.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const checklistsEndpoints: ContractEndpoint[] = [
  {
    method: 'GET',
    paths: ['/api/checklists/:slotId'],
    summary: '检查单：get',
    tag: '检查单',
    controller: 'ChecklistsController',
    handler: 'get',
    source: 'apps/api/src/modules/checklists/checklists.controller.ts',
    auth: { kind: 'store' },
    request: {
      query: queryOf(['type']),
      params: paramsOf(['slotId']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 404, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/checklists/:slotId/complete'],
    summary: '检查单：complete',
    tag: '检查单',
    controller: 'ChecklistsController',
    handler: 'complete',
    source: 'apps/api/src/modules/checklists/checklists.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER', 'FRONT_DESK', 'VENUE'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['slotId']),
      body: CompleteChecklistDtoSchema,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 404, 422, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/checklists/:slotId/save'],
    summary: '检查单：save',
    tag: '检查单',
    controller: 'ChecklistsController',
    handler: 'save',
    source: 'apps/api/src/modules/checklists/checklists.controller.ts',
    auth: { kind: 'store' },
    request: {
      query: queryOf([]),
      params: paramsOf(['slotId']),
      body: SaveChecklistDtoSchema,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 404, 422, 500]),
  },
];
