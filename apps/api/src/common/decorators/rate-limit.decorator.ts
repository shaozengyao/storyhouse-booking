import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_KEY = 'rate_limit';

export interface RateLimitOptions {
  /** 窗口内允许的请求次数 */
  limit: number;
  /** 窗口大小（毫秒） */
  windowMs: number;
}

/** 声明式限流：与 RateLimitGuard 配合使用。 */
export const RateLimit = (options: RateLimitOptions) => SetMetadata(RATE_LIMIT_KEY, options);
