import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import type { AppConfiguration } from '../../config/configuration';

/** 演示/公开图片只接受这四类静态图片，其余扩展名一律 404（避免下发布局文件等敏感内容）。 */
const CONTENT_TYPES: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

export interface MediaFile {
  absolutePath: string;
  contentType: string;
  size: number;
}

/**
 * 公开媒体文件解析（B3 演示内容包）：
 * - MEDIA_ROOT 为唯一图片根目录，演示资源位于 MEDIA_ROOT/sh-demo/；
 * - 只读：不接受上传/删除，未命中统一 404；
 * - 防路径穿越：逐段校验 + 归一化后必须仍在根目录内；
 * - 只放行图片扩展名，天然杜绝目录列表与源码/配置外泄。
 */
@Injectable()
export class MediaService {
  private readonly root: string;
  private readonly cacheMaxAge: number;

  constructor(configService: ConfigService<AppConfiguration, true>) {
    this.root = resolve(process.cwd(), configService.get('media.root', { infer: true }));
    this.cacheMaxAge = configService.get('media.cacheMaxAgeSeconds', { infer: true });
  }

  get cacheControl(): string {
    return `public, max-age=${this.cacheMaxAge}`;
  }

  async resolve(segments: string[]): Promise<MediaFile> {
    const parts = segments.flatMap((segment) => String(segment ?? '').split('/'));
    if (!parts.length) {
      throw notFound();
    }

    for (const part of parts) {
      // 空段（//）、. / ..、反斜杠、NUL 一律拒绝：既挡穿越也挡目录探测
      if (!part || part === '.' || part === '..' || part.includes('\\') || part.includes('\0')) {
        throw notFound();
      }
    }

    const absolutePath = resolve(this.root, ...parts);
    if (!absolutePath.startsWith(this.root + sep)) {
      throw notFound();
    }

    const contentType = CONTENT_TYPES[extname(absolutePath).toLowerCase()];
    if (!contentType) {
      throw notFound();
    }

    const info = await stat(absolutePath).catch(() => null);
    if (!info?.isFile()) {
      throw notFound();
    }

    return { absolutePath, contentType, size: info.size };
  }

  open(file: MediaFile): ReturnType<typeof createReadStream> {
    return createReadStream(file.absolutePath);
  }
}

function notFound(): NotFoundException {
  return new NotFoundException({ code: 40400, message: '资源不存在' });
}
