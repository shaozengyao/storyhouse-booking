import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AuthUser } from '../../auth/interfaces/auth-user.interface';
import {
  RATE_LIMIT_KEY,
  type RateLimitOptions,
} from '../decorators/rate-limit.decorator';
import { ErrorCode } from '../enums/error-code.enum';

/**
 * 进程内滑动窗口限流：按「路由 + 用户/IP」计数。
 * 单实例足够拦住匿名刷配额；多实例部署时需替换为 Redis 等共享存储。
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const options = this.reflector.getAllAndOverride<RateLimitOptions>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!options) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const route = (request as unknown as { route?: { path?: string } }).route?.path ?? request.url;
    const actor = request.user?.userId ?? request.ip ?? 'anonymous';
    const key = `${request.method}:${route}:${actor}`;
    const now = Date.now();
    const windowStart = now - options.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((at) => at > windowStart);

    if (recent.length >= options.limit) {
      this.hits.set(key, recent);
      throw new HttpException(
        {
          code: ErrorCode.TOO_MANY_REQUESTS,
          message: '请求过于频繁，请稍后再试',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) {
      this.prune(windowStart);
    }
    return true;
  }

  private prune(windowStart: number): void {
    for (const [key, times] of this.hits) {
      const recent = times.filter((at) => at > windowStart);
      if (recent.length) {
        this.hits.set(key, recent);
      } else {
        this.hits.delete(key);
      }
    }
  }
}
