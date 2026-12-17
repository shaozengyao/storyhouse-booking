/**
 * 登录鉴权端点登记（auth）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { LoginDtoSchema } from '../schemas/bodies.js';
import { LoginResultSchema } from '../schemas/responses.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const authEndpoints: ContractEndpoint[] = [
  {
    method: 'POST',
    paths: ['/api/auth/login'],
    summary: '登录鉴权：login',
    tag: '登录鉴权',
    controller: 'AuthController',
    handler: 'login',
    source: 'apps/api/src/auth/auth.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: LoginDtoSchema,
    },
    success: { status: 200, schema: envelope(LoginResultSchema) },
    errors: errorsOf([400, 409, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/auth/me'],
    summary: '登录鉴权：me',
    tag: '登录鉴权',
    controller: 'AuthController',
    handler: 'me',
    source: 'apps/api/src/auth/auth.controller.ts',
    auth: { kind: 'store' },
    request: {
      query: queryOf([]),
      params: paramsOf([]),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 500]),
  },
];
