import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { Public } from '../../common/decorators/public.decorator';
import { MediaService } from './media.service';

/**
 * 公开只读媒体路由（演示内容包）：
 * - 免 JWT、免客户端版本门禁、免平台范围校验：`<image>` 请求无法携带任何 Header；
 * - 用 @Res() 直出文件流，避免被全局 ResponseInterceptor 包装成 JSON；
 * - GET/HEAD 均可（Express 对 GET 路由自动响应 HEAD），其余方法不注册即 404/405；
 * - 不提供目录列表、上传、删除。
 */
@Public()
@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Get('*path')
  serve(
    @Param('path') rawPath: string | string[],
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    return this.send(rawPath, req, res);
  }

  private async send(
    rawPath: string | string[],
    req: Request,
    res: Response,
  ): Promise<void> {
    const segments = Array.isArray(rawPath) ? rawPath : [rawPath];
    const file = await this.media.resolve(segments);

    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Length', String(file.size));
    res.setHeader('Cache-Control', this.media.cacheControl);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method.toUpperCase() === 'HEAD') {
      res.status(200).end();
      return;
    }

    await pipeline(this.media.open(file), res);
  }
}
