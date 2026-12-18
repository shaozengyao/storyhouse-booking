/**
 * 公开媒体（演示图片）端点登记。
 *
 * 该路由直出二进制图片流，不走统一 JSON 信封；OpenAPI 侧以
 * `image/*` + `type: string, format: binary` 表达，实际 Content-Type 由扩展名决定。
 */
import { z } from 'zod';
import { errorsOf, paramsOf, queryOf, type ContractEndpoint } from '../registry.js';

export const mediaEndpoints: ContractEndpoint[] = [
  {
    method: 'GET',
    paths: ['/api/media/*path'],
    summary: '公开媒体：serve',
    tag: '玩家公开接口',
    controller: 'MediaController',
    handler: 'serve',
    source: 'apps/api/src/modules/media/media.controller.ts',
    auth: { kind: 'public' },
    request: {
      query: queryOf([]),
      // 通配段在控制器里以 @Param('path') 读取，登记时同样声明为路径参数
      params: paramsOf(['path']),
      body: null,
    },
    success: {
      status: 200,
      schema: z.unknown(),
      mediaType: 'image/webp',
      description: '图片二进制流（webp/png/jpeg/svg，Content-Type 随扩展名）',
    },
    errors: errorsOf([404, 500]),
  },
];
