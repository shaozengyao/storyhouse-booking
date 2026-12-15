import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import { ErrorCode } from '../enums/error-code.enum';

const ID_PATTERN = /^\d+$/;
const QUERY_ID_KEYS = new Set(['shopId', 'themeId', 'slotId', 'orderId', 'taskId', 'roomId', 'staffId']);

/**
 * 路径/查询参数中的 ID 统一校验为纯数字：
 * 避免 Number('abc') = NaN 直接进入 SQL 后被兜底成 500。
 */
@Injectable()
export class ParamValidationInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();

    for (const [key, value] of Object.entries(request.params ?? {})) {
      if ((key === 'id' || key.endsWith('Id')) && !ID_PATTERN.test(String(value))) {
        throw new BadRequestException({
          code: ErrorCode.BAD_REQUEST,
          message: `参数 ${key} 不合法，应为数字 ID`,
        });
      }
    }

    for (const key of QUERY_ID_KEYS) {
      const value = request.query?.[key];
      if (value !== undefined && value !== '' && !ID_PATTERN.test(String(value))) {
        throw new BadRequestException({
          code: ErrorCode.BAD_REQUEST,
          message: `参数 ${key} 不合法，应为数字 ID`,
        });
      }
    }

    return next.handle();
  }
}
