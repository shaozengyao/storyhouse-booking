/**
 * 平台登录端点登记（ops-auth）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { PlatformLoginDtoSchema } from '../schemas/bodies.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const opsAuthEndpoints: ContractEndpoint[] = [
  {
    method: 'POST',
    paths: ['/api/ops/auth/login'],
    summary: '平台登录：login',
    tag: '平台登录',
    controller: 'OpsAuthController',
    handler: 'login',
    source: 'apps/api/src/modules/ops-auth/ops-auth.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: PlatformLoginDtoSchema,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/ops/auth/logout'],
    summary: '平台登录：logout',
    tag: '平台登录',
    controller: 'OpsAuthController',
    handler: 'logout',
    source: 'apps/api/src/modules/ops-auth/ops-auth.controller.ts',
    auth: { kind: 'platform' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 204, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/ops/auth/me'],
    summary: '平台登录：me',
    tag: '平台登录',
    controller: 'OpsAuthController',
    handler: 'me',
    source: 'apps/api/src/modules/ops-auth/ops-auth.controller.ts',
    auth: { kind: 'platform' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/ops/me'],
    summary: '平台登录：me',
    tag: '平台登录',
    controller: 'OpsMeController',
    handler: 'me',
    source: 'apps/api/src/modules/ops-auth/ops-me.controller.ts',
    auth: { kind: 'platform' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 500]),
  },
];
