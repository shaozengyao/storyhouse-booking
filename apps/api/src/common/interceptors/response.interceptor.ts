import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { ErrorCode } from '../enums/error-code.enum';
import type { ApiResponse } from '../interfaces/api-response.interface';
import { getTraceId } from '../trace/trace.storage';

/**
 * 统一成功响应：{ code, message, data, traceId }
 * 异常响应由 AllExceptionsFilter 处理。
 */
@Injectable()
export class ResponseInterceptor<T> implements NestInterceptor<T, ApiResponse<T>> {
  intercept(_context: ExecutionContext, next: CallHandler<T>): Observable<ApiResponse<T>> {
    return next.handle().pipe(
      map((data) => ({
        code: ErrorCode.OK,
        message: 'ok',
        data: data ?? null,
        traceId: getTraceId(),
      })),
    );
  }
}
