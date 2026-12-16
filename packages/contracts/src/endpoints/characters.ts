/**
 * 角色端点登记（characters）。
 *
 * 只登记现网行为：路径/方法/请求/响应/错误码与 apps/api 控制器一致；
 * 修改本文件后必须执行 npm run generate，再 npm run verify。
 */
import { CharacterIntentBodySchema, SaveCharactersDtoSchema } from '../schemas/bodies.js';
import { envelope, jsonObject, paged } from '../common/envelope.js';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const charactersEndpoints: ContractEndpoint[] = [
  {
    method: 'GET',
    paths: ['/api/mini/me/character-intents'],
    summary: '角色：myIntents',
    tag: '角色',
    controller: 'CharactersMiniController',
    handler: 'myIntents',
    source: 'apps/api/src/modules/characters/characters.mini.controller.ts',
    auth: { kind: 'store' },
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
    paths: ['/api/mini/orders/:orderId/character-intents'],
    summary: '角色：orderIntents',
    tag: '角色',
    controller: 'CharactersMiniController',
    handler: 'orderIntents',
    source: 'apps/api/src/modules/characters/characters.mini.controller.ts',
    auth: { kind: 'store' },
    request: {
      query: queryOf([]),
      params: paramsOf(['orderId']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 404, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/mini/orders/:orderId/character-intents'],
    summary: '角色：saveIntents',
    tag: '角色',
    controller: 'CharactersMiniController',
    handler: 'saveIntents',
    source: 'apps/api/src/modules/characters/characters.mini.controller.ts',
    auth: { kind: 'store' },
    request: {
      query: queryOf([]),
      params: paramsOf(['orderId']),
      body: CharacterIntentBodySchema,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 404, 422, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/public/characters/:characterId'],
    summary: '角色：detail',
    tag: '角色',
    controller: 'CharactersPublicController',
    handler: 'detail',
    source: 'apps/api/src/modules/characters/characters.public.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf([]),
      params: paramsOf(['characterId']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([404, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/public/themes/:themeId/characters'],
    summary: '角色：listByTheme',
    tag: '角色',
    controller: 'CharactersPublicController',
    handler: 'listByTheme',
    source: 'apps/api/src/modules/characters/characters.public.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf([]),
      params: paramsOf(['themeId']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([404, 500]),
  },
  {
    method: 'GET',
    paths: ['/api/store/themes/:themeId/characters'],
    summary: '角色：list',
    tag: '角色',
    controller: 'CharactersStoreController',
    handler: 'list',
    source: 'apps/api/src/modules/characters/characters.store.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['themeId']),
      body: null,
    },
    success: { status: 200, schema: envelope(jsonObject()) },
    errors: errorsOf([401, 403, 404, 500]),
  },
  {
    method: 'POST',
    paths: ['/api/store/themes/:themeId/characters'],
    summary: '角色：save',
    tag: '角色',
    controller: 'CharactersStoreController',
    handler: 'save',
    source: 'apps/api/src/modules/characters/characters.store.controller.ts',
    auth: { kind: 'store', roles: ['SHOP_MANAGER'] },
    request: {
      query: queryOf([]),
      params: paramsOf(['themeId']),
      body: SaveCharactersDtoSchema,
    },
    success: { status: 201, schema: envelope(jsonObject()) },
    errors: errorsOf([400, 401, 403, 404, 422, 500]),
  },
];
